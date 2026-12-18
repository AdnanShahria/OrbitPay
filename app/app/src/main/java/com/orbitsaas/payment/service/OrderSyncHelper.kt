package com.orbitsaas.payment.service

import android.content.Context
import android.util.Log
import com.orbitsaas.payment.R
import com.orbitsaas.payment.data.local.OrbitDatabase
import com.orbitsaas.payment.data.local.PreferencesManager
import com.orbitsaas.payment.data.remote.MerchantOrderDto
import com.orbitsaas.payment.data.remote.OrbitApiClient
import com.orbitsaas.payment.data.remote.UnauthorizedException
import com.orbitsaas.payment.ui.locale.LocaleHelper
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * Shared incremental sync helper used by both [StickyForegroundService] and [SyncWorker].
 * Marks verified transactions in Room DB and posts a persistent tap-to-clear alert when an unseen order arrives.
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
        val title = LocaleHelper.string(
            context,
            R.string.core_notif_new_order_title,
            order.paymentMethod.uppercase(),
            order.externalOrderId
        )
        val body = LocaleHelper.string(
            context,
            R.string.core_notif_new_order_body,
            String.format("%.0f", order.baseAmount)
        )
        PersistentOrderAlertManager.recordAndShow(
            context = context,
            refKey = "order_${order.externalOrderId}",
            title = title,
            body = body,
            externalRefId = order.externalOrderId,
            targetTab = "orders"
        )
    }
}
