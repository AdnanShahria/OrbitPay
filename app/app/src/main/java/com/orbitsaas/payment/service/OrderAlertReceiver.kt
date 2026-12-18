package com.orbitsaas.payment.service

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Re-posts the persistent order alert if the user dismisses or swipes it away
 * without tapping to acknowledge it.
 */
class OrderAlertReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == ACTION_REPOST_ORDER_ALERT) {
            PersistentOrderAlertManager.repostIfPending(context.applicationContext)
        }
    }

    companion object {
        const val ACTION_REPOST_ORDER_ALERT = "com.orbitsaas.payment.action.REPOST_ORDER_ALERT"
    }
}
