package com.orbitsaas.payment.service

import android.content.Context
import com.orbitsaas.payment.data.local.PreferencesManager
import com.orbitsaas.payment.data.remote.OrbitApiClient
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/**
 * Maintains an in-process WebSocket push stream only while the app is open in Quiet Mode
 * (when StickyForegroundService is off), avoiding any persistent notification in the shade.
 */
object ForegroundPushManager {

    private val lock = Any()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var client: PushWebSocketClient? = null
    private var activeAppContext: Context? = null

    fun onAppForegrounded(context: Context) {
        val appContext = context.applicationContext
        val prefs = PreferencesManager(appContext)
        if (!prefs.isLoggedIn() || prefs.isForegroundServiceEnabled) {
            disconnect()
            return
        }
        ensureClient(appContext, prefs).connectIfReady()
    }

    fun onAppBackgrounded() {
        disconnect()
    }

    fun reconnectNow(context: Context) {
        val appContext = context.applicationContext
        val prefs = PreferencesManager(appContext)
        if (!prefs.isLoggedIn() || prefs.isForegroundServiceEnabled) return
        ensureClient(appContext, prefs).reconnectNow()
    }

    fun disconnect() {
        val existing = synchronized(lock) {
            val current = client
            client = null
            current
        }
        existing?.disconnect()
    }

    private fun ensureClient(context: Context, prefs: PreferencesManager): PushWebSocketClient {
        synchronized(lock) {
            val existing = client
            if (existing != null) return existing
            activeAppContext = context
            val created = PushWebSocketClient(
                context = context,
                preferencesManager = prefs,
                scope = scope,
                onConnected = {
                    val ctx = activeAppContext ?: return@PushWebSocketClient
                    val p = PreferencesManager(ctx)
                    scope.launch {
                        OrderSyncHelper.performIncrementalSync(ctx, p, OrbitApiClient(p))
                        DynamicPushDispatcher.notifyRefreshNeeded("ws_connected")
                    }
                },
                onUnauthorized = {
                    val ctx = activeAppContext ?: return@PushWebSocketClient
                    PreferencesManager(ctx).clearAuthSession()
                    disconnect()
                }
            )
            client = created
            return created
        }
    }
}
