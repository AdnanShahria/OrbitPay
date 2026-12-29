package com.orbitsaas.payment.service

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat
import com.orbitsaas.payment.OrbitApplication
import com.orbitsaas.payment.R
import com.orbitsaas.payment.data.local.OrbitDatabase
import com.orbitsaas.payment.data.local.PreferencesManager
import com.orbitsaas.payment.data.remote.IngestSmsItem
import com.orbitsaas.payment.data.remote.OrbitApiClient
import com.orbitsaas.payment.data.remote.UnauthorizedException
import com.orbitsaas.payment.interceptors.InboxScanner
import com.orbitsaas.payment.ui.MainActivity
import com.orbitsaas.payment.update.AppUpdateManager
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Sticky Foreground Service ensuring persistent background execution,
 * self-hosted WebSocket instant push, and adaptive incremental /sync polling fallback.
 */
class StickyForegroundService : Service() {

    private var wakeLock: PowerManager.WakeLock? = null
    private lateinit var preferencesManager: PreferencesManager
    private lateinit var apiClient: OrbitApiClient
    private lateinit var pushWebSocketClient: PushWebSocketClient

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var pollingJob: Job? = null
    private var wsObserverJob: Job? = null
    private var maintenanceJob: Job? = null
    private val stoppingUnauthorized = AtomicBoolean(false)
    private val explicitStop = AtomicBoolean(false)
    @Volatile
    private var lastNotifiedConnected: Boolean? = null

    override fun onCreate() {
        super.onCreate()
        preferencesManager = PreferencesManager(this)
        apiClient = OrbitApiClient(preferencesManager)
        pushWebSocketClient = PushWebSocketClient(
            context = this,
            preferencesManager = preferencesManager,
            scope = serviceScope,
            onConnected = { triggerCatchUpSync() },
            onUnauthorized = { handleUnauthorizedAndStop() }
        )
        acquireWakeLock()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP_SERVICE || preferencesManager.isMonitorMode) {
            explicitStop.set(true)
            maintenanceJob?.cancel()
            maintenanceJob = null
            pollingJob?.cancel()
            pollingJob = null
            wsObserverJob?.cancel()
            wsObserverJob = null
            pushWebSocketClient.disconnect()
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }

        explicitStop.set(false)
        stoppingUnauthorized.set(false)
        val notification = createForegroundNotification()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }

        when (intent?.action) {
            ACTION_RECONNECT_WS -> pushWebSocketClient.reconnectNow()
            ACTION_SILENT_REFRESH -> {
                serviceScope.launch {
                    runSilentMaintenanceCycle(forceWsReconnect = true)
                }
            }
            else -> pushWebSocketClient.connectIfReady()
        }

        observeWebSocketState()
        startSilentMaintenanceLoop()
        Log.i(TAG, "StickyForegroundService started in foreground.")
        return START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        if (!explicitStop.get() &&
            preferencesManager.isLoggedIn() &&
            preferencesManager.isForegroundServiceEnabled &&
            preferencesManager.isConfigured()
        ) {
            Log.d(TAG, "Task removed from Recents; scheduling silent background restart.")
            SilentWatchdogScheduler.scheduleQuickRestart(applicationContext, 2_000L)
            SyncWorker.enqueueImmediateSync(applicationContext)
        }
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        maintenanceJob?.cancel()
        maintenanceJob = null
        pollingJob?.cancel()
        pollingJob = null
        wsObserverJob?.cancel()
        wsObserverJob = null
        pushWebSocketClient.disconnect()
        serviceScope.cancel()
        releaseWakeLock()
        if (!explicitStop.get() &&
            !stoppingUnauthorized.get() &&
            preferencesManager.isLoggedIn() &&
            preferencesManager.isForegroundServiceEnabled &&
            preferencesManager.isConfigured()
        ) {
            SilentWatchdogScheduler.scheduleQuickRestart(applicationContext, 5_000L)
        }
        super.onDestroy()
        Log.i(TAG, "StickyForegroundService destroyed.")
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun observeWebSocketState() {
        if (wsObserverJob?.isActive == true) return
        wsObserverJob = serviceScope.launch {
            PushWebSocketClient.connectionState.collect { state ->
                val isConnected = state == WsPushState.CONNECTED
                // Only update the ongoing notification on settled state changes (not transient CONNECTING)
                if (state != WsPushState.CONNECTING && lastNotifiedConnected != null && lastNotifiedConnected != isConnected) {
                    updateForegroundNotification()
                }
                if (state != WsPushState.CONNECTING) {
                    lastNotifiedConnected = isConnected
                }

                when (state) {
                    WsPushState.CONNECTED,
                    WsPushState.UNAUTHORIZED -> {
                        pollingJob?.cancel()
                        pollingJob = null
                    }
                    WsPushState.DISCONNECTED,
                    WsPushState.CONNECTING -> {
                        ensureFallbackPollingLoop()
                    }
                }
            }
        }
    }

    private fun startSilentMaintenanceLoop() {
        if (maintenanceJob?.isActive == true) return
        maintenanceJob = serviceScope.launch {
            while (isActive) {
                delay(MAINTENANCE_INTERVAL_MS)
                runSilentMaintenanceCycle(forceWsReconnect = true)
            }
        }
    }

    private suspend fun runSilentMaintenanceCycle(forceWsReconnect: Boolean) {
        if (preferencesManager.isMonitorMode || !preferencesManager.isLoggedIn() || stoppingUnauthorized.get()) return
        try {
            refreshWakeLock()
            SilentWatchdogScheduler.scheduleNext(applicationContext)
            SilentWatchdogScheduler.requestNotificationListenerRebind(applicationContext)

            InboxScanner.scan(applicationContext)
            uploadPendingSms()
            performIncrementalSync()
            runCatching {
                AppUpdateManager.checkForUpdates(
                    context = applicationContext,
                    userInitiated = false,
                    autoDownload = true,
                    forceCheck = false
                )
            }

            val hbRes = SyncWorker.sendDeviceHeartbeat(applicationContext, preferencesManager, apiClient)
            if (hbRes.isSuccess) {
                preferencesManager.lastHeartbeatAt = System.currentTimeMillis()
            } else if (hbRes.exceptionOrNull() is UnauthorizedException) {
                handleUnauthorizedAndStop()
                return
            }

            if (forceWsReconnect || PushWebSocketClient.connectionState.value != WsPushState.CONNECTED) {
                pushWebSocketClient.reconnectNow()
            } else {
                pushWebSocketClient.connectIfReady()
            }
        } catch (ce: CancellationException) {
            throw ce
        } catch (e: Exception) {
            Log.w(TAG, "Silent maintenance cycle warning: ${e.message}")
        }
    }

    private suspend fun uploadPendingSms() {
        if (!preferencesManager.isSmsCaptureAllowed()) return
        val db = OrbitDatabase.getDatabase(applicationContext)
        val pending = db.smsDao().getPendingUploads()
        if (pending.isEmpty()) return

        for (chunk in pending.chunked(OrbitApiClient.INGEST_BATCH_CHUNK_SIZE)) {
            val ingestItems = chunk.map { entity ->
                IngestSmsItem(
                    provider = entity.provider,
                    trxId = entity.trxId,
                    amount = entity.amount,
                    senderNumber = entity.senderNumber,
                    rawSms = entity.rawSms,
                    receivedAt = entity.receivedAt,
                    smsSender = entity.smsSender.ifBlank { null },
                    source = entity.source,
                    simSlotIndex = entity.simSlotIndex,
                    receiverNumber = entity.receiverNumber
                )
            }
            val result = apiClient.ingestBatch(ingestItems)
            if (result.isSuccess) {
                db.smsDao().markUploaded(chunk.map { it.id })
            } else if (result.exceptionOrNull() is UnauthorizedException) {
                handleUnauthorizedAndStop()
                return
            } else {
                break
            }
        }
    }

    private fun triggerCatchUpSync() {
        serviceScope.launch {
            try {
                performIncrementalSync()
            } catch (ce: CancellationException) {
                throw ce
            } catch (e: Exception) {
                Log.w(TAG, "Catch-up sync after WebSocket connect failed: ${e.message}")
            }
        }
    }

    private fun ensureFallbackPollingLoop() {
        if (pollingJob?.isActive == true) return
        pollingJob = serviceScope.launch {
            // Grace period so brief WebSocket reconnects do not trigger redundant /sync polls
            delay(INITIAL_FALLBACK_GRACE_MS)

            while (
                isActive &&
                PushWebSocketClient.connectionState.value != WsPushState.CONNECTED &&
                PushWebSocketClient.connectionState.value != WsPushState.UNAUTHORIZED
            ) {
                try {
                    performIncrementalSync()
                } catch (ce: CancellationException) {
                    throw ce
                } catch (e: Exception) {
                    Log.w(TAG, "Error in polling fallback loop: ${e.message}")
                }

                val intervalMs = if (FcmTokenRegistrar.isFirebaseAvailable(this@StickyForegroundService)) {
                    POLL_INTERVAL_WITH_FCM_MS
                } else {
                    POLL_INTERVAL_NO_FCM_MS
                }

                delay(intervalMs)
            }
        }
    }

    private suspend fun performIncrementalSync() {
        val result = OrderSyncHelper.performIncrementalSync(
            context = this@StickyForegroundService,
            preferencesManager = preferencesManager,
            apiClient = apiClient
        )
        if (result.exceptionOrNull() is UnauthorizedException) {
            handleUnauthorizedAndStop()
        }
    }

    private fun handleUnauthorizedAndStop() {
        if (!stoppingUnauthorized.compareAndSet(false, true)) return
        explicitStop.set(true)
        Log.w(TAG, "Received 401 Unauthorized; clearing auth session and stopping.")
        maintenanceJob?.cancel()
        maintenanceJob = null
        pollingJob?.cancel()
        pollingJob = null
        wsObserverJob?.cancel()
        wsObserverJob = null
        preferencesManager.clearAuthSession()
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun acquireWakeLock() {
        try {
            val powerManager = getSystemService(Context.POWER_SERVICE) as PowerManager
            wakeLock = powerManager.newWakeLock(
                PowerManager.PARTIAL_WAKE_LOCK,
                "OrbitPay::StickySyncWakeLock"
            ).apply {
                setReferenceCounted(false)
                acquire(10 * 60 * 1000L) // 10 minutes rolling timeout
            }
        } catch (e: Exception) {
            Log.w(TAG, "Failed to acquire WakeLock: ${e.message}")
        }
    }

    private fun refreshWakeLock() {
        try {
            val existing = wakeLock
            if (existing == null) {
                acquireWakeLock()
            } else {
                existing.acquire(10 * 60 * 1000L)
            }
        } catch (e: Exception) {
            Log.w(TAG, "Failed to refresh WakeLock: ${e.message}")
        }
    }

    private fun releaseWakeLock() {
        try {
            wakeLock?.let {
                if (it.isHeld) it.release()
            }
            wakeLock = null
        } catch (e: Exception) {
            Log.w(TAG, "Error releasing WakeLock: ${e.message}")
        }
    }

    private fun updateForegroundNotification() {
        try {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.notify(NOTIFICATION_ID, createForegroundNotification())
        } catch (se: SecurityException) {
            Log.w(TAG, "Notification permission missing: ${se.message}")
        } catch (e: Exception) {
            Log.w(TAG, "Unable to update foreground notification: ${e.message}")
        }
    }

    private fun createForegroundNotification(): Notification {
        val openAppIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }

        val pendingIntent = PendingIntent.getActivity(
            this,
            0,
            openAppIntent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )

        val merchantName = preferencesManager.merchantId.ifBlank {
            getString(R.string.core_fg_merchant_fallback)
        }
        val statusText = if (PushWebSocketClient.connectionState.value == WsPushState.CONNECTED) {
            getString(R.string.core_fg_instant_push_active, merchantName)
        } else {
            getString(R.string.core_fg_polling_fallback, merchantName)
        }

        return NotificationCompat.Builder(this, OrbitApplication.ORBIT_SYNC_CHANNEL)
            .setContentTitle(getString(R.string.foreground_service_title))
            .setContentText(statusText)
            .setSmallIcon(R.drawable.ic_stat_orbit)
            .setOngoing(true)
            .setSilent(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(pendingIntent)
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .build()
    }

    companion object {
        private const val TAG = "StickyForegroundService"
        private const val NOTIFICATION_ID = 1001
        private const val INITIAL_FALLBACK_GRACE_MS = 20_000L
        private const val POLL_INTERVAL_NO_FCM_MS = 120_000L
        private const val POLL_INTERVAL_WITH_FCM_MS = 300_000L
        private const val MAINTENANCE_INTERVAL_MS = 20L * 60L * 1000L

        const val ACTION_START_SERVICE = "com.orbitsaas.payment.action.START_SERVICE"
        const val ACTION_STOP_SERVICE = "com.orbitsaas.payment.action.STOP_SERVICE"
        const val ACTION_RECONNECT_WS = "com.orbitsaas.payment.action.RECONNECT_WS"
        const val ACTION_SILENT_REFRESH = "com.orbitsaas.payment.action.SILENT_REFRESH"

        fun startService(context: Context) {
            val prefs = runCatching { PreferencesManager(context.applicationContext) }.getOrNull()
            if (prefs?.isMonitorMode == true) {
                stopService(context)
                return
            }
            val intent = Intent(context, StickyForegroundService::class.java).apply {
                action = ACTION_START_SERVICE
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        }

        fun silentRefreshService(context: Context) {
            val prefs = runCatching { PreferencesManager(context.applicationContext) }.getOrNull()
            if (prefs?.isMonitorMode == true) return
            val intent = Intent(context, StickyForegroundService::class.java).apply {
                action = ACTION_SILENT_REFRESH
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        }

        fun reconnectWebSocket(context: Context) {
            val prefs = runCatching { PreferencesManager(context.applicationContext) }.getOrNull()
            if (prefs?.isMonitorMode == true) return
            val intent = Intent(context, StickyForegroundService::class.java).apply {
                action = ACTION_RECONNECT_WS
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        }

        fun stopService(context: Context) {
            val intent = Intent(context, StickyForegroundService::class.java).apply {
                action = ACTION_STOP_SERVICE
            }
            runCatching { context.startService(intent) }
            cancelForegroundNotification(context)
        }

        fun cancelForegroundNotification(context: Context) {
            runCatching {
                val nm = context.applicationContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                nm.cancel(NOTIFICATION_ID)
            }
        }
    }
}
