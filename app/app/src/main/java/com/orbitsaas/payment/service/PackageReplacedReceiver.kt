package com.orbitsaas.payment.service

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import com.orbitsaas.payment.OrbitApplication
import com.orbitsaas.payment.data.local.PreferencesManager
import com.orbitsaas.payment.update.AppUpdateManager
import com.orbitsaas.payment.widget.PendingPaymentsWidgetProvider

/**
 * Automatically cleans up cached APK installers and restores silent sync / watchdog
 * immediately after ORBIT Pay finishes self-updating (ACTION_MY_PACKAGE_REPLACED).
 */
class PackageReplacedReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return

        Log.i(TAG, "App updated (MY_PACKAGE_REPLACED). Cleaning update cache and resuming sync...")
        val appContext = context.applicationContext
        AppUpdateManager.cleanupUpdateCache(appContext)
        PendingPaymentsWidgetProvider.updateAllWidgets(appContext)

        val prefs = runCatching { PreferencesManager(appContext) }.getOrNull() ?: return
        prefs.clearPendingInstall()
        if (!prefs.isLoggedIn() || prefs.isMonitorMode) {
            SilentWatchdogScheduler.cancel(appContext)
            StickyForegroundService.cancelForegroundNotification(appContext)
            return
        }

        OrbitApplication.ensurePeriodicSyncWorker(appContext)
        SilentWatchdogScheduler.scheduleNext(appContext)
        SilentWatchdogScheduler.requestNotificationListenerRebind(appContext)
        SyncWorker.enqueueImmediateSync(appContext)

        if (prefs.isForegroundServiceEnabled && prefs.isConfigured()) {
            runCatching {
                StickyForegroundService.startService(appContext)
            }.onFailure { err ->
                Log.w(TAG, "Unable to restart StickyForegroundService after update: ${err.message}")
            }
        } else {
            StickyForegroundService.cancelForegroundNotification(appContext)
        }
    }

    companion object {
        private const val TAG = "PackageReplacedReceiver"
    }
}
