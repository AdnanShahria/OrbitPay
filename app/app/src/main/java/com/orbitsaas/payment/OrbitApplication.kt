package com.orbitsaas.payment

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.os.Build
import android.util.Log
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import com.orbitsaas.payment.data.local.OrbitDatabase
import com.orbitsaas.payment.data.local.PreferencesManager
import com.orbitsaas.payment.data.remote.OrbitApiClient
import com.orbitsaas.payment.service.FcmTokenRegistrar
import com.orbitsaas.payment.service.SilentWatchdogScheduler
import com.orbitsaas.payment.service.StickyForegroundService
import com.orbitsaas.payment.service.SyncWorker
import com.orbitsaas.payment.ui.locale.LocaleHelper
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import java.util.concurrent.TimeUnit

class OrbitApplication : Application() {

    val database: OrbitDatabase by lazy { OrbitDatabase.getDatabase(this) }
    val preferencesManager: PreferencesManager by lazy { PreferencesManager(this) }
    val apiClient: OrbitApiClient by lazy { OrbitApiClient(preferencesManager) }

    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun attachBaseContext(base: Context) {
        super.attachBaseContext(LocaleHelper.wrapContext(base))
    }

    override fun onCreate() {
        super.onCreate()
        instance = this
        LocaleHelper.applyAutoCountryLocaleIfUnset(this)
        preferencesManager.ensureBackgroundResilienceDefaults()

        createNotificationChannels()
        ensurePeriodicSyncWorker(this)

        appScope.launch {
            FcmTokenRegistrar.refreshToken(this@OrbitApplication)
        }

        if (preferencesManager.isLoggedIn() && !preferencesManager.isMonitorMode) {
            // Silent 20m background watchdog & auto-recovery (zero notifications/pop-ups)
            SilentWatchdogScheduler.scheduleNext(this)
            SilentWatchdogScheduler.requestNotificationListenerRebind(this)

            // Start sticky background service only when Always-On Mode is explicitly enabled
            if (preferencesManager.isForegroundServiceEnabled && preferencesManager.isConfigured()) {
                try {
                    StickyForegroundService.startService(this)
                } catch (e: Exception) {
                    Log.w(TAG, "Unable to auto-start foreground service on app launch: ${e.message}")
                }
            } else {
                StickyForegroundService.cancelForegroundNotification(this)
            }
        } else {
            SilentWatchdogScheduler.cancel(this)
            StickyForegroundService.cancelForegroundNotification(this)
        }
    }

    private fun createNotificationChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val notificationManager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

            // 1. Sync Channel (Min importance, completely silent without pop-ups or sound)
            notificationManager.deleteNotificationChannel("orbit_sync_channel")
            val syncChannel = NotificationChannel(
                ORBIT_SYNC_CHANNEL,
                getString(R.string.sync_channel_name),
                NotificationManager.IMPORTANCE_MIN
            ).apply {
                description = getString(R.string.sync_channel_desc)
                setShowBadge(false)
                setSound(null, null)
                enableVibration(false)
                enableLights(false)
            }

            // 2. Alert Channel (High importance, legacy compatibility)
            val alertChannel = NotificationChannel(
                ORBIT_ALERT_CHANNEL,
                getString(R.string.alert_channel_name),
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = getString(R.string.alert_channel_desc)
                enableVibration(true)
                setShowBadge(true)
            }

            // 3. Urgent Payment Reviews Channel (High importance + sound & vibration)
            val urgentPaymentsChannel = NotificationChannel(
                ORBIT_PAYMENTS_URGENT_CHANNEL,
                getString(R.string.channel_urgent_name),
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = getString(R.string.channel_urgent_desc)
                enableVibration(true)
                setShowBadge(true)
            }

            // 4. Verified Payments Channel (Default importance)
            val verifiedPaymentsChannel = NotificationChannel(
                ORBIT_PAYMENTS_VERIFIED_CHANNEL,
                getString(R.string.channel_verified_name),
                NotificationManager.IMPORTANCE_DEFAULT
            ).apply {
                description = getString(R.string.channel_verified_desc)
                setShowBadge(true)
            }

            // 5. Payment Status & Updates Channel (Low/quiet importance)
            val statusPaymentsChannel = NotificationChannel(
                ORBIT_PAYMENTS_STATUS_CHANNEL,
                getString(R.string.channel_status_name),
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = getString(R.string.channel_status_desc)
                setShowBadge(false)
            }

            notificationManager.createNotificationChannels(
                listOf(
                    syncChannel,
                    alertChannel,
                    urgentPaymentsChannel,
                    verifiedPaymentsChannel,
                    statusPaymentsChannel
                )
            )
            Log.d(TAG, "Notification channels registered successfully.")
        }
    }

    companion object {
        private const val TAG = "OrbitApplication"

        fun ensurePeriodicSyncWorker(context: Context) {
            val appContext = context.applicationContext
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()

            val periodicSyncRequest = PeriodicWorkRequestBuilder<SyncWorker>(
                15, TimeUnit.MINUTES,
                5, TimeUnit.MINUTES // Flex interval
            )
                .setConstraints(constraints)
                .build()

            WorkManager.getInstance(appContext).enqueueUniquePeriodicWork(
                SyncWorker.UNIQUE_WORK_NAME,
                ExistingPeriodicWorkPolicy.UPDATE,
                periodicSyncRequest
            )
            Log.d(TAG, "Periodic WorkManager sync configured (15m interval).")
        }

        const val ORBIT_SYNC_CHANNEL = "orbit_sync_silent_channel"
        const val ORBIT_ALERT_CHANNEL = "orbit_alert_channel"
        const val ORBIT_PAYMENTS_URGENT_CHANNEL = "orbit_payments_urgent"
        const val ORBIT_PAYMENTS_VERIFIED_CHANNEL = "orbit_payments_verified"
        const val ORBIT_PAYMENTS_STATUS_CHANNEL = "orbit_payments_status"

        lateinit var instance: OrbitApplication
            private set
    }
}
