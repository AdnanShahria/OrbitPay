package com.orbitsaas.payment.service

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.BatteryManager
import android.util.Log
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.orbitsaas.payment.data.local.OrbitDatabase
import com.orbitsaas.payment.data.local.PreferencesManager
import com.orbitsaas.payment.data.remote.IngestSmsItem
import com.orbitsaas.payment.data.remote.OrbitApiClient
import com.orbitsaas.payment.data.remote.UnauthorizedException
import com.orbitsaas.payment.interceptors.InboxScanner
import com.orbitsaas.payment.update.AppUpdateManager
import com.orbitsaas.payment.util.SimSlotReader
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * Robust background sync worker for recovering missed inbox SMS, ingesting offline MFS
 * transactions to the ORBIT SaaS Central Hub, and reporting device capability telemetry.
 */
class SyncWorker(
    appContext: Context,
    workerParams: WorkerParameters
) : CoroutineWorker(appContext, workerParams) {

    private val database = OrbitDatabase.getDatabase(appContext)
    private val preferencesManager = PreferencesManager(appContext)
    private val apiClient = OrbitApiClient(preferencesManager)

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        if (preferencesManager.isMonitorMode) {
            Log.d(TAG, "Monitor Mode active; skipping background device sync.")
            return@withContext Result.success()
        }
        if (!preferencesManager.isLoggedIn()) {
            Log.w(TAG, "Device not signed in or configured. Skipping sync.")
            return@withContext Result.success()
        }

        try {
            // Recover any missed MFS SMS from device Inbox before uploading pending queue
            InboxScanner.scan(applicationContext)

            val pendingUploads = database.smsDao().getPendingUploads()
            Log.d(TAG, "Pending SMS uploads to ingest: ${pendingUploads.size}")

            if (pendingUploads.isNotEmpty()) {
                var totalUploaded = 0
                var totalAutoVerified = 0
                var totalFlagged = 0
                for (chunk in pendingUploads.chunked(OrbitApiClient.INGEST_BATCH_CHUNK_SIZE)) {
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
                        val response = result.getOrThrow()
                        database.smsDao().markUploaded(chunk.map { it.id })
                        if (response.verifiedTrxIds.isNotEmpty()) {
                            response.verifiedTrxIds.chunked(50).forEach { trxChunk ->
                                database.smsDao().markVerifiedTrxIds(trxChunk)
                            }
                        }
                        totalUploaded += chunk.size
                        totalAutoVerified += response.autoVerifiedCount
                        totalFlagged += response.flaggedCount
                    } else {
                        val err = result.exceptionOrNull()
                        if (err is UnauthorizedException) {
                            Log.w(TAG, "Background ingest returned 401 Unauthorized; clearing stale session.")
                            preferencesManager.clearAuthSession()
                            StickyForegroundService.stopService(applicationContext)
                            return@withContext Result.failure()
                        }
                        Log.e(TAG, "Ingest chunk failed (uploaded $totalUploaded/${pendingUploads.size}): ${err?.message}")
                        if (runAttemptCount < 5) {
                            return@withContext Result.retry()
                        }
                        break
                    }
                }
                if (totalUploaded > 0) {
                    Log.i(
                        TAG,
                        "Successfully ingested $totalUploaded/${pendingUploads.size} transactions. Auto-verified: $totalAutoVerified, Flagged: $totalFlagged"
                    )
                }
            }

            // Sync stats (skip redundant call when WebSocket push is healthy and nothing was uploaded) & heartbeat
            val shouldFetchStats = PushWebSocketClient.connectionState.value != WsPushState.CONNECTED ||
                pendingUploads.isNotEmpty()
            if (shouldFetchStats) {
                val statsRes = apiClient.fetchStats()
                statsRes.onSuccess { stats ->
                    val verifiedFromServer = stats.recentTransactions
                        .filter { it.status == "VERIFIED" || it.status == "MANUAL_VERIFIED" }
                        .map { it.trxId.trim().uppercase() }
                        .filter { it.isNotBlank() }
                    if (verifiedFromServer.isNotEmpty()) {
                        verifiedFromServer.chunked(50).forEach { trxChunk ->
                            database.smsDao().markVerifiedTrxIds(trxChunk)
                        }
                    }
                    if (stats.merchantId.isNotBlank()) {
                        preferencesManager.saveCachedMerchantStats(
                            merchantId = stats.merchantId,
                            totalVerifiedVolume = stats.totalVerifiedVolume,
                            verifiedCount = stats.verifiedCount,
                            unclaimedCount = stats.unclaimedCount,
                            currentMonthKey = stats.currentMonthKey,
                            lastMonthKey = stats.lastMonthKey,
                            lastMonthVerifiedVolume = stats.lastMonthVerifiedVolume,
                            lastMonthVerifiedCount = stats.lastMonthVerifiedCount,
                            allTimeVerifiedVolume = stats.allTimeVerifiedVolume,
                            allTimeVerifiedCount = stats.allTimeVerifiedCount
                        )
                    }
                }
                if (statsRes.exceptionOrNull() is UnauthorizedException) {
                    Log.w(TAG, "Background stats returned 401 Unauthorized; clearing stale session.")
                    preferencesManager.clearAuthSession()
                    StickyForegroundService.stopService(applicationContext)
                    return@withContext Result.failure()
                }
            } else {
                Log.d(TAG, "Skipping redundant stats fetch: WebSocket connected and no pending SMS uploaded.")
            }

            val wsConnected = PushWebSocketClient.connectionState.value == WsPushState.CONNECTED
            val elapsedSinceHeartbeat = System.currentTimeMillis() - preferencesManager.lastHeartbeatAt
            val shouldSendHeartbeat = !wsConnected ||
                pendingUploads.isNotEmpty() ||
                elapsedSinceHeartbeat >= CONNECTED_HEARTBEAT_INTERVAL_MS

            if (shouldSendHeartbeat) {
                val hbRes = sendDeviceHeartbeat(applicationContext, preferencesManager, apiClient)
                if (hbRes.isSuccess) {
                    preferencesManager.lastHeartbeatAt = System.currentTimeMillis()
                } else if (hbRes.exceptionOrNull() is UnauthorizedException) {
                    Log.w(TAG, "Background heartbeat returned 401 Unauthorized; clearing stale session.")
                    preferencesManager.clearAuthSession()
                    StickyForegroundService.stopService(applicationContext)
                    return@withContext Result.failure()
                }
            } else {
                Log.d(
                    TAG,
                    "Skipping redundant heartbeat: WebSocket connected, no pending SMS uploaded, elapsed=${elapsedSinceHeartbeat}ms"
                )
            }

            val incrementalRes = OrderSyncHelper.performIncrementalSync(
                context = applicationContext,
                preferencesManager = preferencesManager,
                apiClient = apiClient
            )
            if (incrementalRes.exceptionOrNull() is UnauthorizedException) {
                Log.w(TAG, "Background incremental sync returned 401 Unauthorized; clearing stale session.")
                preferencesManager.clearAuthSession()
                StickyForegroundService.stopService(applicationContext)
                return@withContext Result.failure()
            }

            SilentWatchdogScheduler.scheduleNext(applicationContext)
            SilentWatchdogScheduler.requestNotificationListenerRebind(applicationContext)

            runCatching {
                AppUpdateManager.checkForUpdates(
                    context = applicationContext,
                    userInitiated = false,
                    autoDownload = true,
                    forceCheck = false
                )
            }

            Result.success()
        } catch (e: Exception) {
            Log.e(TAG, "SyncWorker error: ${e.message}", e)
            if (runAttemptCount < 3) Result.retry() else Result.failure()
        }
    }

    companion object {
        private const val TAG = "SyncWorker"
        private const val CONNECTED_HEARTBEAT_INTERVAL_MS = 15 * 60 * 1000L
        const val UNIQUE_WORK_NAME = "orbit_sync_worker"

        suspend fun sendDeviceHeartbeat(
            context: Context,
            preferencesManager: PreferencesManager,
            apiClient: OrbitApiClient
        ): kotlin.Result<Unit> {
            if (preferencesManager.isMonitorMode) {
                return kotlin.Result.success(Unit)
            }
            val appContext = context.applicationContext
            val batteryStatus = appContext.registerReceiver(
                null,
                IntentFilter(Intent.ACTION_BATTERY_CHANGED)
            )
            val level = batteryStatus?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
            val scale = batteryStatus?.getIntExtra(BatteryManager.EXTRA_SCALE, -1) ?: -1
            val batteryPct = if (level >= 0 && scale > 0) (level * 100 / scale) else 100

            val status = batteryStatus?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
            val isCharging = status == BatteryManager.BATTERY_STATUS_CHARGING ||
                status == BatteryManager.BATTERY_STATUS_FULL

            val fcmEnabled = FcmTokenRegistrar.isFirebaseAvailable(appContext) &&
                preferencesManager.fcmToken.isNotBlank()
            val smsPermission = ContextCompat.checkSelfPermission(
                appContext,
                Manifest.permission.RECEIVE_SMS
            ) == PackageManager.PERMISSION_GRANTED
            val listenerEnabled = NotificationManagerCompat
                .getEnabledListenerPackages(appContext)
                .contains(appContext.packageName)
            val networkType = detectNetworkType(appContext)
            val simSlots = runCatching {
                SimSlotReader.toPreflightSimSlots(
                    SimSlotReader.readSimSlots(appContext, preferencesManager)
                )
            }.getOrNull()

            return apiClient.sendHeartbeat(
                batteryLevel = batteryPct,
                isCharging = isCharging,
                fcmEnabled = fcmEnabled,
                smsPermission = smsPermission,
                listenerEnabled = listenerEnabled,
                networkType = networkType,
                simSlots = simSlots
            ).map { }
        }

        private fun detectNetworkType(appContext: Context): String? {
            val cm = appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                ?: return null
            val activeNetwork = cm.activeNetwork ?: return null
            val caps = cm.getNetworkCapabilities(activeNetwork) ?: return null
            return when {
                caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "WIFI"
                caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "CELLULAR"
                else -> null
            }
        }

        /**
         * Enqueues an immediate one-time sync with network constraint.
         */
        fun enqueueImmediateSync(context: Context) {
            val prefs = runCatching { PreferencesManager(context.applicationContext) }.getOrNull()
            if (prefs?.isMonitorMode == true) return
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()

            val syncRequest = OneTimeWorkRequestBuilder<SyncWorker>()
                .setConstraints(constraints)
                .build()

            WorkManager.getInstance(context).enqueueUniqueWork(
                "${UNIQUE_WORK_NAME}_immediate",
                ExistingWorkPolicy.REPLACE,
                syncRequest
            )
        }
    }
}
