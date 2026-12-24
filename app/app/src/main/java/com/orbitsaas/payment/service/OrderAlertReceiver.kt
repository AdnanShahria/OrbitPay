package com.orbitsaas.payment.service

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Handles swipe/delete dismissal of the consolidated order alert notification.
 * Permanently marks dismissed refs as handled so they never reappear again.
 */
class OrderAlertReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            ACTION_DISMISS_ORDER_ALERT,
            ACTION_REPOST_ORDER_ALERT -> {
                PersistentOrderAlertManager.dismissAndMarkHandledAll(context.applicationContext)
            }
        }
    }

    companion object {
        const val ACTION_DISMISS_ORDER_ALERT = "com.orbitsaas.payment.action.DISMISS_ORDER_ALERT"
        const val ACTION_REPOST_ORDER_ALERT = "com.orbitsaas.payment.action.REPOST_ORDER_ALERT"
    }
}
