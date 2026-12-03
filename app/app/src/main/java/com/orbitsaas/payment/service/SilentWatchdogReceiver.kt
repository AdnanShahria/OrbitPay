package com.orbitsaas.payment.service

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import com.orbitsaas.payment.OrbitApplication
import com.orbitsaas.payment.data.local.PreferencesManager

/**
 * Silent 3.5-hour recovery wakeup receiver.
 * Re-arms WorkManager periodic sync, runs an immediate silent inbox/heartbeat sync,
 * and reschedules the next 3.5-hour wakeup without posting any user notification.
 */
class SilentWatchdogReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val appContext = context.applicationContext
        val prefs = runCatching { PreferencesManager(appContext) }.getOrNull() ?: return
        if (!prefs.isLoggedIn()) {
            SilentWatchdogScheduler.cancel(appContext)
            return
        }

        Log.i(TAG, "Silent 3.5h watchdog fired; running quiet sync and rescheduling.")
        SilentWatchdogScheduler.scheduleNext(appContext)
        OrbitApplication.ensurePeriodicSyncWorker(appContext)
        SyncWorker.enqueueImmediateSync(appContext)

        // Only restart StickyForegroundService if the user explicitly enabled Always-On Mode
        if (prefs.isForegroundServiceEnabled && prefs.isConfigured()) {
            runCatching {
                StickyForegroundService.startService(appContext)
            }.onFailure { err ->
                Log.w(TAG, "Background foreground-service restart skipped by OS: ${err.message}")
            }
        }
    }

    companion object {
        private const val TAG = "SilentWatchdogReceiver"
    }
}
