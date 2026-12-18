package com.orbitsaas.payment.service

import android.content.Context
import com.orbitsaas.payment.data.local.PreferencesManager
import com.orbitsaas.payment.data.remote.OrbitApiClient
import com.orbitsaas.payment.update.AppUpdateManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Maintains an in-process WebSocket push stream in Quiet Mode (when StickyForegroundService is off),
 * avoiding any persistent notification in the shade. Keeps the socket alive briefly after backgrounding
 * so quick app switches still receive instant push, while re-checking updates on reconnect.
 */
object ForegroundPushManager {

    private const val BACKGROUND_GRACE_MS = 3 * 60 * 1000L

    private val lock = Any()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var client: PushWebSocketClient? = null
    private var activeAppContext: Context? = null
    private var pendingDisconnectJob: Job? = null

    fun onAppForegrounded(context: Context) {
        synchronized(lock) {
            pendingDisconnectJob?.cancel()
            pendingDisconnectJob = null
        }
        val appContext = context.applicationContext
        val prefs = PreferencesManager(appContext)
        if (!prefs.isLoggedIn() || prefs.isForegroundServiceEnabled) {
            disconnect()
            return
        }
        ensureClient(appContext, prefs).connectIfReady()
    }

    fun onAppBackgrounded() {
        synchronized(lock) {
            pendingDisconnectJob?.cancel()
            pendingDisconnectJob = scope.launch {
                delay(BACKGROUND_GRACE_MS)
                disconnect()
            }
        }
    }

    fun reconnectNow(context: Context) {
        synchronized(lock) {
            pendingDisconnectJob?.cancel()
            pendingDisconnectJob = null
        }
        val appContext = context.applicationContext
        val prefs = PreferencesManager(appContext)
        if (!prefs.isLoggedIn() || prefs.isForegroundServiceEnabled) return
        ensureClient(appContext, prefs).reconnectNow()
    }

    fun disconnect() {
        val existing = synchronized(lock) {
            pendingDisconnectJob?.cancel()
            pendingDisconnectJob = null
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
                        runCatching { AppUpdateManager.checkForUpdatesOnResume(ctx) }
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
