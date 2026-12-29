package com.orbitsaas.payment.service

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.SystemClock
import android.service.notification.NotificationListenerService
import android.util.Log
import androidx.core.app.NotificationManagerCompat
import com.orbitsaas.payment.data.local.PreferencesManager
import com.orbitsaas.payment.interceptors.PushListener

/**
 * Schedules a completely silent 20-minute background wakeup/restart alarm using AlarmManager.
 * Runs without posting any pop-up, toast, or "restarting" notification, helping recover from
 * OEM background kills, Recents swipe-away, or Doze sleep.
 */
object SilentWatchdogScheduler {

    private const val TAG = "SilentWatchdog"
    private const val REQUEST_CODE = 44035
    private const val QUICK_RESTART_REQUEST_CODE = 44036
    const val ACTION_SILENT_WATCHDOG = "com.orbitsaas.payment.action.SILENT_WATCHDOG"
    const val ACTION_SILENT_QUICK_RESTART = "com.orbitsaas.payment.action.SILENT_QUICK_RESTART"

    // 20-minute silent background recovery & refresh cycle
    const val WATCHDOG_INTERVAL_MS = 20L * 60L * 1000L

    fun scheduleNext(context: Context, delayMs: Long = WATCHDOG_INTERVAL_MS) {
        scheduleAlarm(
            context = context,
            requestCode = REQUEST_CODE,
            action = ACTION_SILENT_WATCHDOG,
            delayMs = delayMs.coerceAtLeast(60_000L)
        )
    }

    fun scheduleQuickRestart(context: Context, delayMs: Long = 2_000L) {
        scheduleAlarm(
            context = context,
            requestCode = QUICK_RESTART_REQUEST_CODE,
            action = ACTION_SILENT_QUICK_RESTART,
            delayMs = delayMs.coerceAtLeast(1_500L)
        )
    }

    fun requestNotificationListenerRebind(context: Context) {
        val appContext = context.applicationContext
        val prefs = runCatching { PreferencesManager(appContext) }.getOrNull()
        if (prefs?.isMonitorMode == true) return
        runCatching {
            val enabled = NotificationManagerCompat
                .getEnabledListenerPackages(appContext)
                .contains(appContext.packageName)
            if (enabled) {
                NotificationListenerService.requestRebind(
                    ComponentName(appContext, PushListener::class.java)
                )
            }
        }.onFailure { err ->
            Log.d(TAG, "PushListener rebind skipped: ${err.message}")
        }
    }

    fun cancel(context: Context) {
        val appContext = context.applicationContext
        val alarmManager = appContext.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
        listOf(
            REQUEST_CODE to ACTION_SILENT_WATCHDOG,
            QUICK_RESTART_REQUEST_CODE to ACTION_SILENT_QUICK_RESTART
        ).forEach { (code, action) ->
            val existing = buildPendingIntent(appContext, code, action, PendingIntent.FLAG_NO_CREATE)
                ?: return@forEach
            runCatching {
                alarmManager.cancel(existing)
                existing.cancel()
            }
        }
    }

    private fun scheduleAlarm(
        context: Context,
        requestCode: Int,
        action: String,
        delayMs: Long
    ) {
        val appContext = context.applicationContext
        val prefs = runCatching { PreferencesManager(appContext) }.getOrNull() ?: return
        if (!prefs.isLoggedIn() || prefs.isMonitorMode) {
            cancel(appContext)
            return
        }

        val alarmManager = appContext.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
        val pendingIntent = buildPendingIntent(
            appContext,
            requestCode,
            action,
            PendingIntent.FLAG_UPDATE_CURRENT
        ) ?: return

        val triggerAtElapsed = SystemClock.elapsedRealtime() + delayMs
        val canUseExact = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            runCatching { alarmManager.canScheduleExactAlarms() }.getOrDefault(false)
        } else {
            true
        }

        runCatching {
            if (canUseExact) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    alarmManager.setExactAndAllowWhileIdle(
                        AlarmManager.ELAPSED_REALTIME_WAKEUP,
                        triggerAtElapsed,
                        pendingIntent
                    )
                } else {
                    alarmManager.setExact(
                        AlarmManager.ELAPSED_REALTIME_WAKEUP,
                        triggerAtElapsed,
                        pendingIntent
                    )
                }
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                alarmManager.setAndAllowWhileIdle(
                    AlarmManager.ELAPSED_REALTIME_WAKEUP,
                    triggerAtElapsed,
                    pendingIntent
                )
            } else {
                alarmManager.set(
                    AlarmManager.ELAPSED_REALTIME_WAKEUP,
                    triggerAtElapsed,
                    pendingIntent
                )
            }
            Log.d(TAG, "Scheduled silent alarm [$action] in ${delayMs / 1000L}s (exact=$canUseExact)")
        }.onFailure { err ->
            Log.w(TAG, "Unable to schedule silent watchdog [$action]: ${err.message}")
        }
    }

    private fun buildPendingIntent(
        context: Context,
        requestCode: Int,
        action: String,
        flags: Int
    ): PendingIntent? {
        val intent = Intent(context, SilentWatchdogReceiver::class.java).apply {
            this.action = action
        }
        return PendingIntent.getBroadcast(
            context,
            requestCode,
            intent,
            flags or PendingIntent.FLAG_IMMUTABLE
        )
    }
}
