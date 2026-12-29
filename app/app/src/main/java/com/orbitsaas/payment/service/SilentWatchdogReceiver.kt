package com.orbitsaas.payment.service

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import com.orbitsaas.payment.OrbitApplication
import com.orbitsaas.payment.data.local.PreferencesManager

/**
 * Silent 20-minute recovery and quick-restart receiver.
 * Re-arms WorkManager periodic sync, runs an immediate silent inbox/heartbeat sync,
 * rebinds the Notification Listener if needed, and silently restarts the background service
 * without posting any user pop-up or "restarting" notification.
 */
class SilentWatchdogReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val appContext = context.applicationContext
        val prefs = runCatching { PreferencesManager(appContext) }.getOrNull() ?: return
        if (!prefs.isLoggedIn() || prefs.isMonitorMode) {
            SilentWatchdogScheduler.cancel(appContext)
            return
        }

        val action = intent.action.orEmpty()
        Log.d(TAG, "Silent watchdog fired ($action); refreshing background sync without UI alerts.")

        SilentWatchdogScheduler.scheduleNext(appContext)
        OrbitApplication.ensurePeriodicSyncWorker(appContext)
        SyncWorker.enqueueImmediateSync(appContext)
        SilentWatchdogScheduler.requestNotificationListenerRebind(appContext)

        if (prefs.isForegroundServiceEnabled && prefs.isConfigured()) {
            runCatching {
                if (action == SilentWatchdogScheduler.ACTION_SILENT_WATCHDOG) {
                    StickyForegroundService.silentRefreshService(appContext)
                } else {
                    StickyForegroundService.startService(appContext)
                }
            }.onFailure { err ->
                Log.w(TAG, "Background foreground-service restart skipped by OS: ${err.message}")
            }
        }
    }

    companion object {
        private const val TAG = "SilentWatchdogReceiver"
    }
}
