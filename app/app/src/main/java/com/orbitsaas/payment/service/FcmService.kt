package com.orbitsaas.payment.service

import android.util.Log
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import com.orbitsaas.payment.data.local.PreferencesManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Handles Firebase Cloud Messaging data-only and notification payloads sent from ORBIT Central Hub.
 * Delegates universal server-driven push routing, channel selection, and notification actions to
 * [DynamicPushDispatcher].
 */
class FcmService : FirebaseMessagingService() {

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        Log.i(TAG, "New FCM Token received.")
        val prefs = PreferencesManager(applicationContext)
        if (prefs.isMonitorMode) return
        prefs.fcmToken = token

        // Enqueue sync to report new token to backend
        SyncWorker.enqueueImmediateSync(applicationContext)
    }

    override fun onMessageReceived(remoteMessage: RemoteMessage) {
        super.onMessageReceived(remoteMessage)
        val prefs = PreferencesManager(applicationContext)
        if (prefs.isMonitorMode) return
        Log.d(TAG, "FCM Message received from: ${remoteMessage.from}")

        val data = remoteMessage.data
        val eventType = data["event"] ?: data["eventType"] ?: data["type"]
        val notifTitle = remoteMessage.notification?.title ?: data["title"]?.takeIf { it.isNotBlank() }
        val notifBody = remoteMessage.notification?.body ?: data["body"]?.takeIf { it.isNotBlank() }

        runBlocking(Dispatchers.IO) {
            withTimeoutOrNull(12_000L) {
                DynamicPushDispatcher.handlePush(
                    context = applicationContext,
                    id = remoteMessage.messageId.orEmpty(),
                    event = eventType,
                    title = notifTitle,
                    body = notifBody,
                    data = data
                )
            }
        }
    }

    companion object {
        private const val TAG = "FcmService"
    }
}
