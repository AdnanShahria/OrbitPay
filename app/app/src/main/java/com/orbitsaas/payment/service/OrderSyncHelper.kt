package com.orbitsaas.payment.service

import android.content.Context
import android.util.Log
import com.orbitsaas.payment.R
import com.orbitsaas.payment.data.local.OrbitDatabase
import com.orbitsaas.payment.data.local.PreferencesManager
import com.orbitsaas.payment.data.remote.MerchantOrderDto
import com.orbitsaas.payment.data.remote.OrbitApiClient
import com.orbitsaas.payment.data.remote.SyncReviewIntentDto
import com.orbitsaas.payment.data.remote.UnauthorizedException
import com.orbitsaas.payment.data.remote.VerifiedEventDto
import com.orbitsaas.payment.ui.locale.LocaleHelper
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * Shared incremental sync helper used by both [StickyForegroundService], [ForegroundPushManager], and [SyncWorker].
 * Marks verified transactions in Room DB and posts consolidated persistent alerts when
 * unseen orders, confirmed orders, verified payments, or manual-review payments arrive in Quiet Mode.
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
                            val trxRef = "trx_${event.trxId}"
                            val orderRef = event.externalOrderId.takeIf { it.isNotBlank() }?.let { "order_$it" }
                            val related = listOfNotNull(trxRef, orderRef)
                            val eventKey = "trx_verified_${event.trxId}"
                            if (preferencesManager.markOrderSeen(eventKey) &&
                                preferencesManager.markNotificationEventSeen(eventKey) &&
                                !preferencesManager.isAnyNotificationHandled(related)
                            ) {
                                notifyVerifiedPayment(appContext, event)
                            }
                        }
                    }

                    for (order in syncData.orders) {
                        if (order.externalOrderId.isBlank()) continue
                        val orderRef = "order_${order.externalOrderId}"
                        if (preferencesManager.isNotificationHandled(orderRef)) {
                            preferencesManager.markOrderSeen(order.externalOrderId)
                            preferencesManager.markOrderSeen("order_confirmed_${order.externalOrderId}")
                            continue
                        }
                        val firstTimeOrder = preferencesManager.markOrderSeen(order.externalOrderId)
                        val isConfirmedOrPaid =
                            order.orderStatus.equals("CONFIRMED", ignoreCase = true) ||
                                order.paymentStatus.equals("PAID", ignoreCase = true)
                        if (firstTimeOrder && preferencesManager.markNotificationEventSeen("order_created_${order.externalOrderId}")) {
                            if (isConfirmedOrPaid) {
                                preferencesManager.markOrderSeen("order_confirmed_${order.externalOrderId}")
                                preferencesManager.markNotificationEventSeen("order_confirmed_${order.externalOrderId}")
                            }
                            notifyUnseenOrder(appContext, order)
                        } else if (isConfirmedOrPaid &&
                            preferencesManager.markOrderSeen("order_confirmed_${order.externalOrderId}") &&
                            preferencesManager.markNotificationEventSeen("order_confirmed_${order.externalOrderId}")
                        ) {
                            notifyConfirmedOrder(appContext, order)
                        }
                    }

                    for (reviewIntent in syncData.reviewIntents) {
                        val key = reviewIntent.id.ifBlank { reviewIntent.externalRefId }
                        val intentRef = reviewIntent.id.takeIf { it.isNotBlank() }?.let { "intent_$it" }
                        val orderRef = reviewIntent.externalRefId.takeIf { it.isNotBlank() }?.let { "order_$it" }
                        val related = listOfNotNull(intentRef, orderRef)
                        val eventKey = "intent_review_$key"
                        if (key.isNotBlank() &&
                            preferencesManager.markOrderSeen(eventKey) &&
                            preferencesManager.markNotificationEventSeen(eventKey) &&
                            !preferencesManager.isAnyNotificationHandled(related)
                        ) {
                            notifyManualReviewIntent(appContext, reviewIntent)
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

    private fun notifyConfirmedOrder(context: Context, order: MerchantOrderDto) {
        val title = LocaleHelper.string(
            context,
            R.string.sync_notif_order_confirmed_title,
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

    private fun notifyVerifiedPayment(context: Context, event: VerifiedEventDto) {
        val provider = event.provider.ifBlank { "MFS" }
        val ref = event.externalOrderId.ifBlank { event.trxId }
        val title = LocaleHelper.string(context, R.string.core_notif_verified_title, provider)
        val body = LocaleHelper.string(
            context,
            R.string.core_notif_verified_body,
            ref,
            provider,
            event.trxId,
            String.format("%.0f", event.amount)
        )
        PersistentOrderAlertManager.recordAndShow(
            context = context,
            refKey = "trx_${event.trxId}",
            title = title,
            body = body,
            externalRefId = event.externalOrderId,
            targetTab = "payments"
        )
    }

    private fun notifyManualReviewIntent(context: Context, intent: SyncReviewIntentDto) {
        val provider = intent.provider.ifBlank { "MFS" }
        val ref = intent.externalRefId.ifBlank { intent.id }
        val title = intent.title.takeIf { it.isNotBlank() }
            ?: LocaleHelper.string(context, R.string.sync_notif_manual_review_title, provider)
        val body = LocaleHelper.string(
            context,
            R.string.sync_notif_manual_review_body,
            String.format("%.0f", intent.amount),
            ref
        )
        PersistentOrderAlertManager.recordAndShow(
            context = context,
            refKey = "intent_${intent.id}",
            title = title,
            body = body,
            paymentIntentId = intent.id,
            externalRefId = intent.externalRefId,
            targetTab = "payments"
        )
    }
}
