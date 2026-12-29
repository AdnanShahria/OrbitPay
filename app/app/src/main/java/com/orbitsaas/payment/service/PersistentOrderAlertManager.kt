package com.orbitsaas.payment.service

import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.util.Log
import androidx.core.app.NotificationCompat
import com.orbitsaas.payment.OrbitApplication
import com.orbitsaas.payment.R
import com.orbitsaas.payment.data.local.PreferencesManager
import com.orbitsaas.payment.ui.MainActivity
import com.orbitsaas.payment.ui.locale.LocaleHelper

/**
 * Manages a single consolidated notification for new and confirmed orders.
 * - Tapping OR swiping/deleting marks all included order/payment keys as permanently handled
 *   so seen, approved, or deleted notifications never reappear on sync, reconnect, or restart.
 */
object PersistentOrderAlertManager {

    private const val TAG = "PersistentOrderAlert"
    const val ORDER_ALERT_NOTIFICATION_ID = 88401
    const val EXTRA_ACKNOWLEDGE_ORDER_ALERTS = "extra_acknowledge_order_alerts"

    @Synchronized
    fun recordAndShow(
        context: Context,
        refKey: String,
        title: String,
        body: String,
        paymentIntentId: String = "",
        externalRefId: String = "",
        adminDeepLink: String = "",
        targetTab: String = "orders",
        relatedHandledKeys: Collection<String> = emptyList()
    ) {
        val appContext = context.applicationContext
        val prefs = PreferencesManager(appContext)
        if (prefs.isMonitorMode) return
        val keysToCheck = buildList {
            if (refKey.isNotBlank()) add(refKey)
            if (paymentIntentId.isNotBlank()) add("intent_$paymentIntentId")
            if (externalRefId.isNotBlank()) add("order_$externalRefId")
            addAll(relatedHandledKeys)
        }
        if (prefs.isAnyNotificationHandled(keysToCheck)) {
            Log.d(TAG, "Skipping already-handled/dismissed alert [$refKey]")
            return
        }
        prefs.recordPendingOrderAlert(
            refKey = refKey,
            title = title,
            body = body,
            paymentIntentId = paymentIntentId,
            externalRefId = externalRefId,
            adminDeepLink = adminDeepLink,
            targetTab = targetTab
        )
        showCurrentAlert(appContext)
    }

    @Synchronized
    fun repostIfPending(context: Context) {
        val appContext = context.applicationContext
        val prefs = PreferencesManager(appContext)
        if (prefs.isMonitorMode || !prefs.isLoggedIn()) return
        val unhandledRefs = prefs.pendingOrderAlertRefs.filterNot { prefs.isNotificationHandled(it) }
        if (unhandledRefs.isEmpty()) {
            if (prefs.pendingOrderAlertRefs.isNotEmpty()) {
                prefs.clearPendingOrderAlerts()
                cancelAlertNotification(appContext)
            }
            return
        }
        if (unhandledRefs.size != prefs.pendingOrderAlertRefs.size) {
            val handledToRemove = prefs.pendingOrderAlertRefs.filter { prefs.isNotificationHandled(it) }
            prefs.removePendingOrderAlertRefs(handledToRemove)
        }
        showCurrentAlert(appContext)
    }

    @Synchronized
    fun acknowledgeAll(context: Context) {
        val appContext = context.applicationContext
        val prefs = PreferencesManager(appContext)
        val currentRefs = prefs.pendingOrderAlertRefs
        if (currentRefs.isNotEmpty()) {
            prefs.markNotificationsHandled(currentRefs)
        }
        val intentId = prefs.pendingOrderAlertIntentId
        val refId = prefs.pendingOrderAlertRefId
        if (intentId.isNotBlank()) prefs.markNotificationHandled("intent_$intentId")
        if (refId.isNotBlank()) prefs.markNotificationHandled("order_$refId")
        prefs.clearPendingOrderAlerts()
        cancelAlertNotification(appContext)
    }

    @Synchronized
    fun dismissAndMarkHandledAll(context: Context) {
        acknowledgeAll(context)
    }

    @Synchronized
    fun markEntityHandledAndClearIfMatches(
        context: Context,
        keys: Collection<String>
    ) {
        val appContext = context.applicationContext
        val prefs = PreferencesManager(appContext)
        val cleaned = keys.map { it.trim() }.filter { it.isNotEmpty() }
        if (cleaned.isEmpty()) return
        prefs.markNotificationsHandled(cleaned)
        val remaining = prefs.removePendingOrderAlertRefs(cleaned)
        if (remaining.isEmpty()) {
            cancelAlertNotification(appContext)
        } else {
            showCurrentAlert(appContext)
        }
    }

    private fun cancelAlertNotification(appContext: Context) {
        runCatching {
            val nm = appContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.cancel(ORDER_ALERT_NOTIFICATION_ID)
        }
    }

    private fun showCurrentAlert(appContext: Context) {
        val prefs = PreferencesManager(appContext)
        val pendingCount = prefs.pendingOrderAlertRefs.size
        if (pendingCount <= 0) return

        val latestTitle = prefs.pendingOrderAlertTitle.ifBlank {
            LocaleHelper.string(appContext, R.string.app_name)
        }
        val latestBody = prefs.pendingOrderAlertBody.ifBlank {
            LocaleHelper.string(appContext, R.string.core_notif_order_tap_review)
        }

        val displayTitle = if (pendingCount > 1) {
            LocaleHelper.string(appContext, R.string.notif_order_alert_multi_title, pendingCount)
        } else {
            latestTitle
        }
        val displayBody = if (pendingCount > 1) {
            LocaleHelper.string(
                appContext,
                R.string.notif_order_alert_multi_body,
                "$latestTitle — $latestBody"
            )
        } else {
            "$latestBody • ${LocaleHelper.string(appContext, R.string.notif_order_alert_single_hint)}"
        }

        val tapIntent = Intent(appContext, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_NEW_TASK
            putExtra(EXTRA_ACKNOWLEDGE_ORDER_ALERTS, true)
            putExtra(DynamicPushDispatcher.EXTRA_OPEN_TAB, prefs.pendingOrderAlertTab)
            val intentId = prefs.pendingOrderAlertIntentId
            val refId = prefs.pendingOrderAlertRefId
            val adminLink = prefs.pendingOrderAlertAdminLink
            if (intentId.isNotBlank()) putExtra(DynamicPushDispatcher.EXTRA_PAYMENT_INTENT_ID, intentId)
            if (refId.isNotBlank()) putExtra(DynamicPushDispatcher.EXTRA_EXTERNAL_REF_ID, refId)
            if (DynamicPushDispatcher.isValidHttpsUrl(adminLink)) {
                putExtra(DynamicPushDispatcher.EXTRA_ADMIN_DEEP_LINK, adminLink)
            }
        }
        val tapPendingIntent = PendingIntent.getActivity(
            appContext,
            ORDER_ALERT_NOTIFICATION_ID,
            tapIntent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )

        val dismissIntent = Intent(appContext, OrderAlertReceiver::class.java).apply {
            action = OrderAlertReceiver.ACTION_DISMISS_ORDER_ALERT
        }
        val dismissPendingIntent = PendingIntent.getBroadcast(
            appContext,
            ORDER_ALERT_NOTIFICATION_ID + 1,
            dismissIntent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )

        val notification = NotificationCompat.Builder(appContext, OrbitApplication.ORBIT_PAYMENTS_URGENT_CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_orbit)
            .setContentTitle(displayTitle)
            .setContentText(displayBody)
            .setStyle(NotificationCompat.BigTextStyle().bigText(displayBody))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setOngoing(false)
            .setAutoCancel(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(tapPendingIntent)
            .setDeleteIntent(dismissPendingIntent)
            .build()

        try {
            val nm = appContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.notify(ORDER_ALERT_NOTIFICATION_ID, notification)
        } catch (se: SecurityException) {
            Log.w(TAG, "Notification permission missing: ${se.message}")
        }
    }
}
