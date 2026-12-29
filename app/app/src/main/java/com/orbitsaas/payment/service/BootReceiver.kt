package com.orbitsaas.payment.service

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import com.orbitsaas.payment.OrbitApplication
import com.orbitsaas.payment.data.local.PreferencesManager

/**
 * Silently restores background sync and schedules the 3.5-hour recovery watchdog after reboot.
 * Never posts any persistent notification unless the user explicitly enabled Always-On Mode.
 */
class BootReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action
        if (action == Intent.ACTION_BOOT_COMPLETED ||
            action == "android.intent.action.QUICKBOOT_POWERON" ||
            action == "com.htc.intent.action.QUICKBOOT_POWERON"
        ) {
            Log.i(TAG, "Boot event detected: $action. Restoring silent sync & watchdog...")
            val appContext = context.applicationContext
            val prefs = runCatching { PreferencesManager(appContext) }.getOrNull() ?: return
            if (!prefs.isLoggedIn() || prefs.isMonitorMode) return

            OrbitApplication.ensurePeriodicSyncWorker(appContext)
            SyncWorker.enqueueImmediateSync(appContext)
            SilentWatchdogScheduler.scheduleNext(appContext)
            SilentWatchdogScheduler.requestNotificationListenerRebind(appContext)

            if (prefs.isForegroundServiceEnabled && prefs.isConfigured()) {
                runCatching {
                    StickyForegroundService.startService(appContext)
                }.onFailure { err ->
                    Log.w(TAG, "Unable to start foreground service after boot: ${err.message}")
                }
            }
        }
    }

    companion object {
        private const val TAG = "BootReceiver"
    }
}
