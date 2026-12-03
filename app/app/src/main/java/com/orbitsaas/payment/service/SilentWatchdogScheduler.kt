package com.orbitsaas.payment.service

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.SystemClock
import android.util.Log
import com.orbitsaas.payment.data.local.PreferencesManager

/**
 * Schedules a completely silent 3.5-hour (210-minute) background wakeup alarm using AlarmManager.
 * Runs without posting any persistent notification, helping recover from OEM background kills
 * or missed/delayed BOOT_COMPLETED broadcasts after device reboot.
 */
object SilentWatchdogScheduler {

    private const val TAG = "SilentWatchdog"
    private const val REQUEST_CODE = 44035
    const val ACTION_SILENT_WATCHDOG = "com.orbitsaas.payment.action.SILENT_WATCHDOG"

    // 3 hours 30 minutes (within the 3-4 hour silent recovery window)
    const val WATCHDOG_INTERVAL_MS = (3L * 60L + 30L) * 60L * 1000L

    fun scheduleNext(context: Context, delayMs: Long = WATCHDOG_INTERVAL_MS) {
        val appContext = context.applicationContext
        val prefs = runCatching { PreferencesManager(appContext) }.getOrNull() ?: return
        if (!prefs.isLoggedIn()) {
            cancel(appContext)
            return
        }

        val alarmManager = appContext.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
        val pendingIntent = buildPendingIntent(appContext, PendingIntent.FLAG_UPDATE_CURRENT)
            ?: return

        val triggerAtElapsed = SystemClock.elapsedRealtime() + delayMs.coerceAtLeast(60_000L)
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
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
            Log.d(TAG, "Scheduled silent background watchdog in ${delayMs / 60_000L}m")
        }.onFailure { err ->
            Log.w(TAG, "Unable to schedule silent watchdog: ${err.message}")
        }
    }

    fun cancel(context: Context) {
        val appContext = context.applicationContext
        val alarmManager = appContext.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
        val existing = buildPendingIntent(appContext, PendingIntent.FLAG_NO_CREATE) ?: return
        runCatching {
            alarmManager.cancel(existing)
            existing.cancel()
        }
    }

    private fun buildPendingIntent(context: Context, flags: Int): PendingIntent? {
        val intent = Intent(context, SilentWatchdogReceiver::class.java).apply {
            action = ACTION_SILENT_WATCHDOG
        }
        return PendingIntent.getBroadcast(
            context,
            REQUEST_CODE,
            intent,
            flags or PendingIntent.FLAG_IMMUTABLE
        )
    }
}
