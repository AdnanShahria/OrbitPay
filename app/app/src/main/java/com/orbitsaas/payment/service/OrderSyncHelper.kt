package com.orbitsaas.payment.service

import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.util.Log
import androidx.core.app.NotificationCompat
import com.orbitsaas.payment.OrbitApplication
import com.orbitsaas.payment.R
import com.orbitsaas.payment.data.local.OrbitDatabase
import com.orbitsaas.payment.data.local.PreferencesManager
import com.orbitsaas.payment.data.remote.MerchantOrderDto
import com.orbitsaas.payment.data.remote.OrbitApiClient
import com.orbitsaas.payment.data.remote.UnauthorizedException
import com.orbitsaas.payment.ui.MainActivity
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * Shared incremental sync helper used by both [StickyForegroundService] and [SyncWorker].
 * Marks verified transactions in Room DB and posts notifications only when an unseen order arrives.
 */
object OrderSyncHelper {

    private const val TAG = "OrderSyncHelper"
    private val syncMutex = Mutex()

    suspend fun performIncrementalSync(
        context: Context,
        preferencesManager: PreferencesManager,
        apiClient: OrbitApiClient
    ): Result<Unit> {
        if (!preferencesManager.isLoggedIn()) return Result.success(Unit)
        val appContext = context.applicationContext
        return syncMutex.withLock {
            if (!preferencesManager.isLoggedIn()) return@withLock Result.success(Unit)
            val since = preferencesManager.lastSyncAt.takeIf { it > 0L }
            val result = apiClient.syncSince(since)
            result.fold(
                onSuccess = { syncData ->
                    val db = OrbitDatabase.getDatabase(appContext)
                    for (event in syncData.verified) {
                        if (event.trxId.isNotBlank()) {
                            db.smsDao().markVerifiedByTrxId(
                                trxId = event.trxId,
                                externalOrderId = event.externalOrderId
                            )
                        }
                    }

                    for (order in syncData.orders) {
                        if (order.externalOrderId.isNotBlank() &&
                            preferencesManager.markOrderSeen(order.externalOrderId)
                        ) {
                            notifyUnseenOrder(appContext, order)
                        }
                    }

                    if (syncData.serverTime > 0L) {
                        preferencesManager.lastSyncAt = syncData.serverTime
                    }
                    Result.success(Unit)
                },
                onFailure = { err ->
                    if (err !is UnauthorizedException) {
                        Log.d(TAG, "Incremental sync failed: ${err.message}")
                    }
                    Result.failure(err)
                }
            )
        }
    }

    private fun notifyUnseenOrder(context: Context, order: MerchantOrderDto) {
        val openAppIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val requestCode = ("sync_order_${order.externalOrderId}").hashCode()
        val pendingIntent = PendingIntent.getActivity(
            context,
            requestCode,
            openAppIntent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )

        val title = context.getString(
            R.string.core_notif_new_order_title,
            order.paymentMethod.uppercase(),
            order.externalOrderId
        )
        val body = context.getString(
            R.string.core_notif_new_order_body,
            String.format("%.0f", order.baseAmount)
        )

        val notification = NotificationCompat.Builder(context, OrbitApplication.ORBIT_ALERT_CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_orbit)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)
            .build()

        try {
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.notify(requestCode, notification)
        } catch (se: SecurityException) {
            Log.w(TAG, "Notification permission missing: ${se.message}")
        }
    }
}
