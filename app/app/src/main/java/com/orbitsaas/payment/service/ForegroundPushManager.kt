package com.orbitsaas.payment.service

import android.content.Context
import android.util.Log
import com.orbitsaas.payment.BuildConfig
import com.orbitsaas.payment.data.local.PreferencesManager
import com.orbitsaas.payment.data.remote.OrbitApiClient
import com.orbitsaas.payment.data.remote.UnauthorizedException
import com.orbitsaas.payment.update.AppUpdateManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

/**
 * Maintains an in-process WebSocket push stream in Quiet Mode (when StickyForegroundService is off),
 * avoiding any persistent notification in the shade. Keeps the socket alive briefly after backgrounding
 * so quick app switches still receive instant push, while re-checking updates on reconnect.
 *
 * In Monitor Mode, NEVER connects to /api/v1/device/ws or sends X-Device-Key; instead fetches a
 * short-lived ticket via POST /api/v1/realtime/ticket and connects to /api/v1/realtime/ws?ticket=...
 */
object ForegroundPushManager {

    private const val TAG = "ForegroundPushManager"
    private const val BACKGROUND_GRACE_MS = 3 * 60 * 1000L
    private const val MONITOR_PING_INTERVAL_MS = 45_000L
    private val MONITOR_BACKOFF_MS = longArrayOf(2_000L, 4_000L, 8_000L, 16_000L, 30_000L, 60_000L)
    private val USER_AGENT = "OrbitPay-Android/${BuildConfig.VERSION_NAME}"

    private val lock = Any()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var client: PushWebSocketClient? = null
    private var activeAppContext: Context? = null
    private var pendingDisconnectJob: Job? = null

    private val monitorHttpClient: OkHttpClient = OkHttpClient.Builder()
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .connectTimeout(15, TimeUnit.SECONDS)
        .build()

    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        coerceInputValues = true
    }

    private var monitorSocket: WebSocket? = null
    private var monitorConnectJob: Job? = null
    private var monitorReconnectJob: Job? = null
    private var monitorPingJob: Job? = null
    private var monitorGeneration: Long = 0L
    private var monitorReconnectAttempt: Int = 0
    private var monitorManuallyDisconnected: Boolean = false

    fun onAppForegrounded(context: Context) {
        synchronized(lock) {
            pendingDisconnectJob?.cancel()
            pendingDisconnectJob = null
        }
        val appContext = context.applicationContext
        val prefs = PreferencesManager(appContext)
        if (!prefs.isLoggedIn()) {
            disconnect()
            return
        }
        if (prefs.isMonitorMode) {
            disconnectDeviceClient()
            connectMonitorRealtime(appContext, prefs, forceReconnect = false)
            return
        }
        disconnectMonitorClient()
        if (prefs.isForegroundServiceEnabled) {
            disconnectDeviceClient()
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
        if (!prefs.isLoggedIn()) {
            disconnect()
            return
        }
        if (prefs.isMonitorMode) {
            disconnectDeviceClient()
            connectMonitorRealtime(appContext, prefs, forceReconnect = true)
            return
        }
        disconnectMonitorClient()
        if (prefs.isForegroundServiceEnabled) return
        ensureClient(appContext, prefs).reconnectNow()
    }

    fun disconnect() {
        synchronized(lock) {
            pendingDisconnectJob?.cancel()
            pendingDisconnectJob = null
        }
        disconnectDeviceClient()
        disconnectMonitorClient()
    }

    private fun disconnectDeviceClient() {
        val existing = synchronized(lock) {
            val current = client
            client = null
            current
        }
        existing?.disconnect()
    }

    private fun disconnectMonitorClient() {
        val socketToClose: WebSocket?
        synchronized(lock) {
            monitorManuallyDisconnected = true
            monitorGeneration++
            monitorReconnectAttempt = 0
            monitorConnectJob?.cancel()
            monitorConnectJob = null
            monitorReconnectJob?.cancel()
            monitorReconnectJob = null
            monitorPingJob?.cancel()
            monitorPingJob = null
            socketToClose = monitorSocket
            monitorSocket = null
        }
        socketToClose?.close(1000, "Client disconnect")
    }

    private fun connectMonitorRealtime(
        appContext: Context,
        prefs: PreferencesManager,
        forceReconnect: Boolean
    ) {
        if (prefs.authToken.isBlank() || prefs.impersonatedMerchantId.isBlank()) {
            disconnectMonitorClient()
            return
        }

        val generation: Long
        val oldSocket: WebSocket?
        synchronized(lock) {
            activeAppContext = appContext
            if (!forceReconnect && (monitorSocket != null || monitorConnectJob?.isActive == true)) {
                return
            }
            monitorManuallyDisconnected = false
            monitorReconnectJob?.cancel()
            monitorReconnectJob = null
            monitorConnectJob?.cancel()
            monitorPingJob?.cancel()
            monitorPingJob = null
            if (forceReconnect) {
                monitorReconnectAttempt = 0
            }
            oldSocket = monitorSocket
            monitorSocket = null
            generation = ++monitorGeneration
        }
        oldSocket?.close(1000, "Reconnecting monitor stream")

        val job = scope.launch {
            val ticketResult = OrbitApiClient(prefs).requestRealtimeTicket()
            ticketResult.fold(
                onSuccess = { ticketData ->
                    val ticket = ticketData.ticket.trim()
                    if (ticket.isBlank()) {
                        Log.w(TAG, "Realtime ticket response was empty.")
                        scheduleMonitorReconnect(appContext)
                        return@fold
                    }
                    val encodedTicket = URLEncoder.encode(ticket, "UTF-8")
                    val wsUrl = "${buildWsBase(prefs.serverUrl)}/api/v1/realtime/ws?ticket=$encodedTicket"
                    val request = Request.Builder()
                        .url(wsUrl)
                        .header("User-Agent", USER_AGENT)
                        .build()

                    synchronized(lock) {
                        if (generation != monitorGeneration || monitorManuallyDisconnected) {
                            return@launch
                        }
                        Log.d(TAG, "Opening monitor realtime WebSocket (gen=$generation)")
                        monitorSocket = monitorHttpClient.newWebSocket(
                            request,
                            createMonitorListener(appContext, generation)
                        )
                    }
                },
                onFailure = { err ->
                    if (err is UnauthorizedException) {
                        Log.w(TAG, "Impersonation expired while requesting realtime ticket.")
                        PreferencesManager(appContext).clearImpersonationOnly()
                        disconnectMonitorClient()
                    } else {
                        Log.w(TAG, "Failed to request realtime ticket: ${err.message}")
                        scheduleMonitorReconnect(appContext)
                    }
                }
            )
        }

        synchronized(lock) {
            if (generation == monitorGeneration && !monitorManuallyDisconnected) {
                monitorConnectJob = job
            }
        }
    }

    private fun createMonitorListener(appContext: Context, generation: Long): WebSocketListener {
        return object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                synchronized(lock) {
                    if (generation != monitorGeneration || monitorManuallyDisconnected) {
                        webSocket.close(1000, "Stale monitor socket")
                        return
                    }
                    monitorPingJob?.cancel()
                    monitorPingJob = scope.launch {
                        while (isActive) {
                            delay(MONITOR_PING_INTERVAL_MS)
                            val active = synchronized(lock) {
                                generation == monitorGeneration &&
                                    !monitorManuallyDisconnected &&
                                    monitorSocket === webSocket
                            }
                            if (!active) break
                            val sent = runCatching { webSocket.send("ping") }.getOrDefault(false)
                            if (!sent) break
                        }
                    }
                }
                Log.d(TAG, "Monitor realtime WebSocket opened (gen=$generation)")
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                synchronized(lock) {
                    if (generation != monitorGeneration || monitorManuallyDisconnected) return
                }
                if (text.trim() == "pong") return

                val root = runCatching { json.parseToJsonElement(text) as? JsonObject }.getOrNull()
                    ?: return
                val frameType = (root["type"] as? JsonPrimitive)?.contentOrNull.orEmpty()
                when (frameType) {
                    "connected" -> {
                        synchronized(lock) {
                            if (generation == monitorGeneration && !monitorManuallyDisconnected) {
                                monitorReconnectAttempt = 0
                            }
                        }
                        scope.launch {
                            DynamicPushDispatcher.notifyRefreshNeeded("ws_connected")
                        }
                    }
                    "push" -> {
                        val id = (root["id"] as? JsonPrimitive)?.contentOrNull.orEmpty()
                        val event = (root["event"] as? JsonPrimitive)?.contentOrNull.orEmpty()
                        val title = (root["title"] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() }
                        val body = (root["body"] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() }
                        val dataMap = (root["data"] as? JsonObject)
                            ?.mapNotNull { (key, value) ->
                                val strVal = (value as? JsonPrimitive)?.contentOrNull
                                if (strVal != null) key to strVal else null
                            }
                            ?.toMap()
                            ?: emptyMap()
                        scope.launch {
                            DynamicPushDispatcher.handlePush(
                                context = appContext,
                                id = id,
                                event = event,
                                title = title,
                                body = body,
                                data = dataMap
                            )
                        }
                    }
                }
            }

            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                webSocket.close(code, reason)
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                synchronized(lock) {
                    if (generation != monitorGeneration) return
                    monitorPingJob?.cancel()
                    monitorPingJob = null
                    monitorSocket = null
                }
                if (!monitorManuallyDisconnected) {
                    scheduleMonitorReconnect(appContext)
                }
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                val httpCode = response?.code
                synchronized(lock) {
                    if (generation != monitorGeneration) return
                    monitorPingJob?.cancel()
                    monitorPingJob = null
                    monitorSocket = null
                }
                if (monitorManuallyDisconnected) return
                if (httpCode == 401) {
                    Log.w(TAG, "Monitor realtime WebSocket rejected with HTTP 401.")
                    PreferencesManager(appContext).clearImpersonationOnly()
                    disconnectMonitorClient()
                } else {
                    Log.w(TAG, "Monitor realtime WebSocket failure (http=$httpCode): ${t.message}")
                    scheduleMonitorReconnect(appContext)
                }
            }
        }
    }

    private fun scheduleMonitorReconnect(appContext: Context) {
        synchronized(lock) {
            if (monitorManuallyDisconnected) return
            val prefs = PreferencesManager(appContext)
            if (!prefs.isLoggedIn() || !prefs.isMonitorMode ||
                prefs.authToken.isBlank() || prefs.impersonatedMerchantId.isBlank()
            ) {
                return
            }
            val delayMs = MONITOR_BACKOFF_MS[monitorReconnectAttempt.coerceAtMost(MONITOR_BACKOFF_MS.lastIndex)]
            monitorReconnectAttempt++
            monitorReconnectJob?.cancel()
            monitorReconnectJob = scope.launch {
                delay(delayMs)
                val latestPrefs = PreferencesManager(appContext)
                if (!monitorManuallyDisconnected &&
                    latestPrefs.isLoggedIn() &&
                    latestPrefs.isMonitorMode &&
                    latestPrefs.authToken.isNotBlank() &&
                    latestPrefs.impersonatedMerchantId.isNotBlank()
                ) {
                    connectMonitorRealtime(appContext, latestPrefs, forceReconnect = false)
                }
            }
        }
    }

    private fun buildWsBase(serverUrl: String): String {
        val normalized = PreferencesManager.normalizeServerUrl(serverUrl)
        return when {
            normalized.startsWith("https://", ignoreCase = true) ->
                "wss://" + normalized.substring("https://".length)
            normalized.startsWith("http://", ignoreCase = true) ->
                "ws://" + normalized.substring("http://".length)
            else -> "wss://$normalized"
        }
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
                    if (p.isMonitorMode) {
                        disconnectDeviceClient()
                        return@PushWebSocketClient
                    }
                    scope.launch {
                        OrderSyncHelper.performIncrementalSync(ctx, p, OrbitApiClient(p))
                        DynamicPushDispatcher.notifyRefreshNeeded("ws_connected")
                        runCatching { AppUpdateManager.checkForUpdatesOnResume(ctx) }
                    }
                },
                onUnauthorized = {
                    val ctx = activeAppContext ?: return@PushWebSocketClient
                    val p = PreferencesManager(ctx)
                    if (p.isMonitorMode) {
                        p.clearImpersonationOnly()
                    } else {
                        p.clearAuthSession()
                    }
                    disconnect()
                }
            )
            client = created
            return created
        }
    }
}
