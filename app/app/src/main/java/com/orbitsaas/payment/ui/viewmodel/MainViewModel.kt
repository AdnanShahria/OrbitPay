package com.orbitsaas.payment.ui.viewmodel

import android.app.Application
import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Build
import android.util.Log
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import androidx.work.WorkManager
import com.orbitsaas.payment.data.local.LocalStats
import com.orbitsaas.payment.data.local.OrbitDatabase
import com.orbitsaas.payment.data.local.PreferencesManager
import com.orbitsaas.payment.data.local.SmsEntity
import com.orbitsaas.payment.data.remote.ConnectedDeviceDto
import com.orbitsaas.payment.data.remote.CreatePaymentLinkRequest
import com.orbitsaas.payment.data.remote.CreateWalletRequest
import com.orbitsaas.payment.data.remote.DevicePreflightData
import com.orbitsaas.payment.data.remote.IngestSmsItem
import com.orbitsaas.payment.data.remote.MerchantOrderDto
import com.orbitsaas.payment.data.remote.MerchantProjectDto
import com.orbitsaas.payment.data.remote.MonitorMerchantSummaryDto
import com.orbitsaas.payment.data.remote.OrbitApiClient
import com.orbitsaas.payment.data.remote.PaymentIntentDto
import com.orbitsaas.payment.data.remote.PaymentLinkDto
import com.orbitsaas.payment.data.remote.UnauthorizedException
import com.orbitsaas.payment.data.remote.UpdatePaymentLinkRequest
import com.orbitsaas.payment.data.remote.UpdateWalletRequest
import com.orbitsaas.payment.data.remote.WalletRotationDto
import com.orbitsaas.payment.data.remote.WalletsOverviewSummaryDto
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import com.orbitsaas.payment.OrbitApplication
import com.orbitsaas.payment.R
import com.orbitsaas.payment.interceptors.InboxScanner
import com.orbitsaas.payment.service.DynamicPushDispatcher
import com.orbitsaas.payment.service.FcmTokenRegistrar
import com.orbitsaas.payment.service.ForegroundPushManager
import com.orbitsaas.payment.service.PersistentOrderAlertManager
import com.orbitsaas.payment.service.SilentWatchdogScheduler
import com.orbitsaas.payment.service.StickyForegroundService
import com.orbitsaas.payment.ui.locale.LocaleHelper
import com.orbitsaas.payment.util.SimSlotReader
import com.orbitsaas.payment.widget.PendingPaymentsWidgetProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

data class DashboardUiState(
    val isOnline: Boolean = true,
    val isSyncing: Boolean = false,
    val isDarkTheme: Boolean = false,
    val totalVerifiedVolume: Double = 0.0,
    val verifiedCount: Int = 0,
    val unclaimedCount: Int = 0,
    val currentMonthKey: String = "",
    val lastMonthKey: String = "",
    val lastMonthVerifiedVolume: Double = 0.0,
    val lastMonthVerifiedCount: Int = 0,
    val allTimeVerifiedVolume: Double = 0.0,
    val allTimeVerifiedCount: Int = 0,
    val hasServerStats: Boolean = false,
    val pendingUploadCount: Int = 0,
    val transactions: List<SmsEntity> = emptyList(),
    val orders: List<MerchantOrderDto> = emptyList(),
    val pendingOrderCount: Int = 0,
    val isOrdersLoading: Boolean = false,
    val actionInProgressOrderId: String? = null,
    val paymentIntents: List<PaymentIntentDto> = emptyList(),
    val isIntentsLoading: Boolean = false,
    val actionInProgressIntentId: String? = null,
    val focusedPaymentIntentId: String? = null,
    val merchantId: String = "",
    val serverUrl: String = "",
    val deviceKey: String = "",
    val isLoggedIn: Boolean = false,
    val storeName: String = "",
    val userEmail: String = "",
    val isLoggingIn: Boolean = false,
    val loginError: String? = null,
    val isForegroundEnabled: Boolean = true,
    val isOnboardingCompleted: Boolean = false,
    val feedbackMessage: String? = null,
    val preflightState: DevicePreflightData? = null,
    val isCheckingPreflight: Boolean = false,
    val onlineDeviceCount: Int = 0,
    val totalDeviceCount: Int = 0,
    val connectedDevices: List<ConnectedDeviceDto> = emptyList(),
    val wallets: List<WalletRotationDto> = emptyList(),
    val walletSummary: WalletsOverviewSummaryDto = WalletsOverviewSummaryDto(),
    val isWalletsLoading: Boolean = false,
    val isWalletMutating: Boolean = false,
    val paymentLinks: List<PaymentLinkDto> = emptyList(),
    val isLinksLoading: Boolean = false,
    val isLinkMutating: Boolean = false,
    val projects: List<MerchantProjectDto> = emptyList(),
    val isProjectsLoading: Boolean = false,
    val isMonitorMode: Boolean = false,
    val adminEmail: String = "",
    val adminRole: String = "",
    val activeMonitorAccessMode: String = "READ_ONLY",
    val canUseSupportMode: Boolean = false,
    val impersonatedMerchantId: String = "",
    val impersonatedMerchantName: String = "",
    val impersonatedMerchantSlug: String = "",
    val monitorMerchants: List<MonitorMerchantSummaryDto> = emptyList(),
    val isMonitorMerchantsLoading: Boolean = false,
    val isSwitchingMerchant: Boolean = false,
    val switchMerchantError: String? = null,
    val merchantSwitchVersion: Int = 0,
    val shouldOpenMerchantSwitcher: Boolean = false
)

private data class MonitorPrefsBundle(
    val isMonitorMode: Boolean,
    val adminAccessToken: String,
    val adminEmail: String,
    val adminRole: String,
    val activeMonitorAccessMode: String,
    val canUseSupportMode: Boolean,
    val impersonatedMerchantId: String,
    val impersonatedMerchantName: String,
    val impersonatedMerchantSlug: String
)

private data class MonitorUiBundle(
    val prefs: MonitorPrefsBundle,
    val merchants: List<MonitorMerchantSummaryDto>,
    val isLoading: Boolean,
    val isSwitching: Boolean,
    val switchError: String?,
    val switchVersion: Int,
    val shouldOpenSwitcher: Boolean
)

private data class ServerPeriodStats(
    val currentMonthKey: String = "",
    val lastMonthKey: String = "",
    val lastMonthVerifiedVolume: Double = 0.0,
    val lastMonthVerifiedCount: Int = 0,
    val allTimeVerifiedVolume: Double = 0.0,
    val allTimeVerifiedCount: Int = 0
)

private data class DeviceTelemetryBundle(
    val onlineDeviceCount: Int,
    val totalDeviceCount: Int,
    val connectedDevices: List<ConnectedDeviceDto>,
    val wallets: List<WalletRotationDto>,
    val serverTotalVerifiedVolume: Double? = null,
    val serverVerifiedCount: Int? = null,
    val serverUnclaimedCount: Int? = null,
    val periodStats: ServerPeriodStats = ServerPeriodStats()
)

private data class MerchantModulesBundle(
    val walletSummary: WalletsOverviewSummaryDto,
    val isWalletsLoading: Boolean,
    val isWalletMutating: Boolean,
    val paymentLinks: List<PaymentLinkDto>,
    val isLinksLoading: Boolean,
    val isLinkMutating: Boolean,
    val projects: List<MerchantProjectDto>,
    val isProjectsLoading: Boolean
)

private data class CoreStatusBundle(
    val isOnline: Boolean,
    val isSyncing: Boolean,
    val feedbackMessage: String?,
    val isDarkTheme: Boolean
)

private data class OrdersBundle(
    val orders: List<MerchantOrderDto>,
    val pendingOrderCount: Int,
    val isOrdersLoading: Boolean,
    val actionInProgressOrderId: String?
)

private data class IntentsBundle(
    val paymentIntents: List<PaymentIntentDto>,
    val isIntentsLoading: Boolean,
    val actionInProgressIntentId: String?,
    val focusedPaymentIntentId: String?
)

private data class AuthBundle(
    val authToken: String,
    val userEmail: String,
    val storeName: String,
    val merchantId: String,
    val deviceKey: String
)

private data class LoginProgressBundle(
    val isLoggingIn: Boolean,
    val loginError: String?,
    val serverUrl: String,
    val isForegroundEnabled: Boolean
)

class MainViewModel(application: Application) : AndroidViewModel(application) {

    private val database = OrbitDatabase.getDatabase(application)
    private val preferences = PreferencesManager(application)
    private val apiClient = OrbitApiClient(preferences)

    private val _isOnline = MutableStateFlow(checkInitialNetworkState())
    private val _isSyncing = MutableStateFlow(false)
    private val _feedbackMessage = MutableStateFlow<String?>(null)

    private val _orders = MutableStateFlow<List<MerchantOrderDto>>(emptyList())
    private val _pendingOrderCount = MutableStateFlow(0)
    private val _isOrdersLoading = MutableStateFlow(false)
    private val _actionInProgressOrderId = MutableStateFlow<String?>(null)

    private val _paymentIntents = MutableStateFlow<List<PaymentIntentDto>>(emptyList())
    private val _isIntentsLoading = MutableStateFlow(false)
    private val _actionInProgressIntentId = MutableStateFlow<String?>(null)
    private val _focusedPaymentIntentId = MutableStateFlow<String?>(null)

    private val _isLoggingIn = MutableStateFlow(false)
    private val _loginError = MutableStateFlow<String?>(null)

    private val _preflightState = MutableStateFlow<DevicePreflightData?>(null)
    private val _isCheckingPreflight = MutableStateFlow(false)

    private val _onlineDeviceCount = MutableStateFlow(0)
    private val _totalDeviceCount = MutableStateFlow(0)
    private val _connectedDevices = MutableStateFlow<List<ConnectedDeviceDto>>(emptyList())
    private val _wallets = MutableStateFlow<List<WalletRotationDto>>(emptyList())
    private val _serverTotalVerifiedVolume = MutableStateFlow<Double?>(null)
    private val _serverVerifiedCount = MutableStateFlow<Int?>(null)
    private val _serverUnclaimedCount = MutableStateFlow<Int?>(null)
    private val _serverPeriodStats = MutableStateFlow(ServerPeriodStats())
    private val _walletSummary = MutableStateFlow(WalletsOverviewSummaryDto())
    private val _isWalletsLoading = MutableStateFlow(false)
    private val _isWalletMutating = MutableStateFlow(false)
    private val _paymentLinks = MutableStateFlow<List<PaymentLinkDto>>(emptyList())
    private val _isLinksLoading = MutableStateFlow(false)
    private val _isLinkMutating = MutableStateFlow(false)
    private val _projects = MutableStateFlow<List<MerchantProjectDto>>(emptyList())
    private val _isProjectsLoading = MutableStateFlow(false)

    private val _monitorMerchants = MutableStateFlow<List<MonitorMerchantSummaryDto>>(emptyList())
    private val _isMonitorMerchantsLoading = MutableStateFlow(false)
    private val _isSwitchingMerchant = MutableStateFlow(false)
    private val _switchMerchantError = MutableStateFlow<String?>(null)
    private val _merchantSwitchVersion = MutableStateFlow(0)
    private val _shouldOpenMerchantSwitcher = MutableStateFlow(false)

    private val monitorJson = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    @Volatile
    private var switchEpoch = 0L

    private var lastStatsFetchMs = 0L
    private var lastOrdersFetchMs = 0L
    private var lastIntentsFetchMs = 0L
    private var lastLinksFetchMs = 0L
    private var lastProjectsFetchMs = 0L
    private var lastWalletsFetchMs = 0L
    private var lastPreflightFetchMs = 0L
    private var isStatsRefreshing = false
    @Volatile
    private var wasNetworkLost = !_isOnline.value

    // Flow of recent 50 transactions
    val recentTransactions: StateFlow<List<SmsEntity>> = database.smsDao()
        .getRecentTransactions(50)
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())

    // Flow of local aggregated stats (scoped to current Asia/Dhaka month so offline fallback never shows all-time sum)
    private val currentBdMonthStartMs: Long = run {
        val tz = java.util.TimeZone.getTimeZone("Asia/Dhaka")
        val cal = java.util.Calendar.getInstance(tz)
        cal.set(java.util.Calendar.DAY_OF_MONTH, 1)
        cal.set(java.util.Calendar.HOUR_OF_DAY, 0)
        cal.set(java.util.Calendar.MINUTE, 0)
        cal.set(java.util.Calendar.SECOND, 0)
        cal.set(java.util.Calendar.MILLISECOND, 0)
        cal.timeInMillis
    }
    private val statsFlow = database.smsDao()
        .getMonthlyStatsSummaryFlow(currentBdMonthStartMs)
        .stateIn(
            viewModelScope,
            SharingStarted.WhileSubscribed(5000),
            LocalStats(0.0, 0, 0, 0)
        )

    private val coreBundleFlow = combine(
        _isOnline,
        _isSyncing,
        _feedbackMessage,
        preferences.isDarkThemeFlow
    ) { isOnline, isSyncing, feedback, isDarkTheme ->
        CoreStatusBundle(isOnline, isSyncing, feedback, isDarkTheme)
    }

    private val ordersBundleFlow = combine(
        _orders,
        _pendingOrderCount,
        _isOrdersLoading,
        _actionInProgressOrderId
    ) { orders, pendingCount, isLoading, actionOrderId ->
        OrdersBundle(orders, pendingCount, isLoading, actionOrderId)
    }

    private val intentsBundleFlow = combine(
        _paymentIntents,
        _isIntentsLoading,
        _actionInProgressIntentId,
        _focusedPaymentIntentId
    ) { intents, isLoading, actionIntentId, focusedIntentId ->
        IntentsBundle(intents, isLoading, actionIntentId, focusedIntentId)
    }

    private val authBundleFlow = combine(
        preferences.authTokenFlow,
        preferences.userEmailFlow,
        preferences.storeNameFlow,
        preferences.merchantIdFlow,
        preferences.deviceKeyFlow
    ) { authToken, userEmail, storeName, merchantId, deviceKey ->
        AuthBundle(authToken, userEmail, storeName, merchantId, deviceKey)
    }

    private val loginProgressBundleFlow = combine(
        _isLoggingIn,
        _loginError,
        preferences.serverUrlFlow,
        preferences.isForegroundServiceEnabledFlow
    ) { isLoggingIn, loginError, serverUrl, isFgEnabled ->
        LoginProgressBundle(isLoggingIn, loginError, serverUrl, isFgEnabled)
    }

    private val preflightBundleFlow = combine(
        _preflightState,
        _isCheckingPreflight,
        ::Pair
    )

    private val deviceTelemetryBundleFlow = combine(
        combine(_onlineDeviceCount, _totalDeviceCount, _connectedDevices, _wallets) { onlineCount, totalCount, devices, wallets ->
            DeviceTelemetryBundle(onlineCount, totalCount, devices, wallets)
        },
        combine(_serverTotalVerifiedVolume, _serverVerifiedCount, _serverUnclaimedCount, _serverPeriodStats) { serverVol, serverVerifiedCnt, serverUnclaimedCnt, periodStats ->
            Pair(Triple(serverVol, serverVerifiedCnt, serverUnclaimedCnt), periodStats)
        }
    ) { base, (counts, periodStats) ->
        base.copy(
            serverTotalVerifiedVolume = counts.first,
            serverVerifiedCount = counts.second,
            serverUnclaimedCount = counts.third,
            periodStats = periodStats
        )
    }

    private val merchantModulesBundleFlow = combine(
        combine(_walletSummary, _isWalletsLoading, _isWalletMutating, ::Triple),
        combine(_paymentLinks, _isLinksLoading, _isLinkMutating, ::Triple),
        combine(_projects, _isProjectsLoading, ::Pair)
    ) { (summary, wLoading, wMutating), (links, lLoading, lMutating), (projects, pLoading) ->
        MerchantModulesBundle(
            walletSummary = summary,
            isWalletsLoading = wLoading,
            isWalletMutating = wMutating,
            paymentLinks = links,
            isLinksLoading = lLoading,
            isLinkMutating = lMutating,
            projects = projects,
            isProjectsLoading = pLoading
        )
    }

    private val monitorPrefsBundleFlow = combine(
        combine(
            preferences.isMonitorModeFlow,
            preferences.adminAccessTokenFlow,
            preferences.adminEmailFlow,
            preferences.adminRoleFlow
        ) { isMonitor, adminToken, adminEmail, adminRole ->
            arrayOf<Any>(isMonitor, adminToken, adminEmail, adminRole)
        },
        combine(
            preferences.activeMonitorAccessModeFlow,
            preferences.canUseSupportModeFlow,
            preferences.impersonatedMerchantIdFlow,
            preferences.impersonatedMerchantNameFlow,
            preferences.impersonatedMerchantSlugFlow
        ) { mode, canSupport, impId, impName, impSlug ->
            arrayOf<Any>(mode, canSupport, impId, impName, impSlug)
        }
    ) { left, right ->
        MonitorPrefsBundle(
            isMonitorMode = left[0] as Boolean,
            adminAccessToken = left[1] as String,
            adminEmail = left[2] as String,
            adminRole = left[3] as String,
            activeMonitorAccessMode = right[0] as String,
            canUseSupportMode = right[1] as Boolean,
            impersonatedMerchantId = right[2] as String,
            impersonatedMerchantName = right[3] as String,
            impersonatedMerchantSlug = right[4] as String
        )
    }

    private val monitorUiBundleFlow = combine(
        monitorPrefsBundleFlow,
        combine(_monitorMerchants, _isMonitorMerchantsLoading, _isSwitchingMerchant, ::Triple),
        combine(_switchMerchantError, _merchantSwitchVersion, _shouldOpenMerchantSwitcher, ::Triple)
    ) { prefsBundle, (merchants, loading, switching), (err, version, shouldOpen) ->
        MonitorUiBundle(
            prefs = prefsBundle,
            merchants = merchants,
            isLoading = loading,
            isSwitching = switching,
            switchError = err,
            switchVersion = version,
            shouldOpenSwitcher = shouldOpen
        )
    }

    // Combined UI State
    val uiState: StateFlow<DashboardUiState> = combine(
        combine(coreBundleFlow, ordersBundleFlow, intentsBundleFlow) { core, orders, intents ->
            Triple(core, orders, intents)
        },
        combine(authBundleFlow, loginProgressBundleFlow, monitorUiBundleFlow, ::Triple),
        recentTransactions,
        statsFlow,
        combine(preflightBundleFlow, deviceTelemetryBundleFlow, merchantModulesBundleFlow, ::Triple)
    ) { (core, ordersBundle, intentsBundle), (auth, loginProg, monitor), transactions, stats, (preflightBundle, telemetry, modules) ->
        val mPrefs = monitor.prefs
        val loggedIn = if (mPrefs.isMonitorMode) {
            mPrefs.adminAccessToken.isNotBlank()
        } else {
            auth.authToken.isNotBlank() || (auth.merchantId.isNotBlank() && auth.deviceKey.isNotBlank())
        }
        val effectiveMerchantId = if (mPrefs.isMonitorMode) mPrefs.impersonatedMerchantId else auth.merchantId
        val effectiveStoreName = if (mPrefs.isMonitorMode) mPrefs.impersonatedMerchantName else auth.storeName

        DashboardUiState(
            isOnline = core.isOnline,
            isSyncing = core.isSyncing,
            isDarkTheme = core.isDarkTheme,
            totalVerifiedVolume = telemetry.serverTotalVerifiedVolume ?: if (mPrefs.isMonitorMode) 0.0 else stats.totalVerifiedVolume,
            verifiedCount = telemetry.serverVerifiedCount ?: if (mPrefs.isMonitorMode) 0 else stats.verifiedCount,
            unclaimedCount = telemetry.serverUnclaimedCount ?: if (mPrefs.isMonitorMode) 0 else stats.unclaimedCount,
            currentMonthKey = telemetry.periodStats.currentMonthKey,
            lastMonthKey = telemetry.periodStats.lastMonthKey,
            lastMonthVerifiedVolume = telemetry.periodStats.lastMonthVerifiedVolume,
            lastMonthVerifiedCount = telemetry.periodStats.lastMonthVerifiedCount,
            allTimeVerifiedVolume = telemetry.periodStats.allTimeVerifiedVolume,
            allTimeVerifiedCount = telemetry.periodStats.allTimeVerifiedCount,
            hasServerStats = telemetry.serverTotalVerifiedVolume != null,
            pendingUploadCount = if (mPrefs.isMonitorMode) 0 else stats.pendingCount,
            transactions = if (mPrefs.isMonitorMode) emptyList() else transactions,
            orders = ordersBundle.orders,
            pendingOrderCount = ordersBundle.pendingOrderCount,
            isOrdersLoading = ordersBundle.isOrdersLoading,
            actionInProgressOrderId = ordersBundle.actionInProgressOrderId,
            paymentIntents = intentsBundle.paymentIntents,
            isIntentsLoading = intentsBundle.isIntentsLoading,
            actionInProgressIntentId = intentsBundle.actionInProgressIntentId,
            focusedPaymentIntentId = intentsBundle.focusedPaymentIntentId,
            merchantId = effectiveMerchantId,
            serverUrl = loginProg.serverUrl,
            deviceKey = if (mPrefs.isMonitorMode) "" else auth.deviceKey,
            isLoggedIn = loggedIn,
            storeName = effectiveStoreName,
            userEmail = if (mPrefs.isMonitorMode) mPrefs.adminEmail else auth.userEmail,
            isLoggingIn = loginProg.isLoggingIn,
            loginError = loginProg.loginError,
            isForegroundEnabled = loginProg.isForegroundEnabled,
            isOnboardingCompleted = preferences.isOnboardingCompleted,
            feedbackMessage = core.feedbackMessage,
            preflightState = if (mPrefs.isMonitorMode) null else preflightBundle.first,
            isCheckingPreflight = if (mPrefs.isMonitorMode) false else preflightBundle.second,
            onlineDeviceCount = telemetry.onlineDeviceCount,
            totalDeviceCount = telemetry.totalDeviceCount,
            connectedDevices = telemetry.connectedDevices,
            wallets = telemetry.wallets,
            walletSummary = modules.walletSummary,
            isWalletsLoading = modules.isWalletsLoading,
            isWalletMutating = modules.isWalletMutating,
            paymentLinks = modules.paymentLinks,
            isLinksLoading = modules.isLinksLoading,
            isLinkMutating = modules.isLinkMutating,
            projects = modules.projects,
            isProjectsLoading = modules.isProjectsLoading,
            isMonitorMode = mPrefs.isMonitorMode,
            adminEmail = mPrefs.adminEmail,
            adminRole = mPrefs.adminRole,
            activeMonitorAccessMode = mPrefs.activeMonitorAccessMode,
            canUseSupportMode = mPrefs.canUseSupportMode,
            impersonatedMerchantId = mPrefs.impersonatedMerchantId,
            impersonatedMerchantName = mPrefs.impersonatedMerchantName,
            impersonatedMerchantSlug = mPrefs.impersonatedMerchantSlug,
            monitorMerchants = monitor.merchants,
            isMonitorMerchantsLoading = monitor.isLoading,
            isSwitchingMerchant = monitor.isSwitching,
            switchMerchantError = monitor.switchError,
            merchantSwitchVersion = monitor.switchVersion,
            shouldOpenMerchantSwitcher = monitor.shouldOpenSwitcher
        )
    }.stateIn(
        viewModelScope,
        SharingStarted.WhileSubscribed(5000),
        DashboardUiState(
            isDarkTheme = preferences.isDarkTheme,
            merchantId = if (preferences.isMonitorMode) preferences.impersonatedMerchantId else preferences.merchantId,
            serverUrl = preferences.serverUrl,
            deviceKey = if (preferences.isMonitorMode) "" else preferences.deviceKey,
            isLoggedIn = if (preferences.isMonitorMode) preferences.adminAccessToken.isNotBlank() else preferences.isLoggedIn(),
            storeName = if (preferences.isMonitorMode) preferences.impersonatedMerchantName else preferences.storeName,
            userEmail = if (preferences.isMonitorMode) preferences.adminEmail else preferences.userEmail,
            isForegroundEnabled = preferences.isForegroundServiceEnabled,
            isOnboardingCompleted = preferences.isOnboardingCompleted,
            isMonitorMode = preferences.isMonitorMode,
            adminEmail = preferences.adminEmail,
            adminRole = preferences.adminRole,
            activeMonitorAccessMode = preferences.activeMonitorAccessMode,
            canUseSupportMode = preferences.canUseSupportMode,
            impersonatedMerchantId = preferences.impersonatedMerchantId,
            impersonatedMerchantName = preferences.impersonatedMerchantName,
            impersonatedMerchantSlug = preferences.impersonatedMerchantSlug
        )
    )

    init {
        apiClient.onImpersonationExpired = {
            viewModelScope.launch(Dispatchers.Main) {
                handleImpersonationExpired()
            }
        }
        registerNetworkCallback()
        if (preferences.isMonitorMode) {
            hydrateCachedStats(preferences.impersonatedMerchantId)
            loadCachedMonitorMerchants()
            refreshMonitorMerchants(force = true)
            if (preferences.impersonatedMerchantId.isNotBlank() && preferences.authToken.isNotBlank()) {
                refreshStatsFromServer()
                refreshOrders()
                refreshPaymentIntents()
                refreshPaymentLinks()
                refreshProjects()
                refreshWalletsOverview()
            } else if (preferences.adminAccessToken.isNotBlank()) {
                _shouldOpenMerchantSwitcher.value = true
            }
        } else {
            hydrateCachedStats(preferences.merchantId)
            refreshStatsFromServer()
            refreshOrders()
            refreshPaymentIntents()
            refreshPaymentLinks()
            refreshProjects()
            refreshWalletsOverview()
            refreshPreflight()
        }
        observePushRefreshEvents()
    }

    private fun hydrateCachedStats(merchantId: String) {
        val cached = preferences.loadCachedMerchantStats(merchantId) ?: return
        _serverTotalVerifiedVolume.value = cached.totalVerifiedVolume
        _serverVerifiedCount.value = cached.verifiedCount
        _serverUnclaimedCount.value = cached.unclaimedCount
        _serverPeriodStats.value = ServerPeriodStats(
            currentMonthKey = cached.currentMonthKey,
            lastMonthKey = cached.lastMonthKey,
            lastMonthVerifiedVolume = cached.lastMonthVerifiedVolume,
            lastMonthVerifiedCount = cached.lastMonthVerifiedCount,
            allTimeVerifiedVolume = cached.allTimeVerifiedVolume,
            allTimeVerifiedCount = cached.allTimeVerifiedCount
        )
    }

    private suspend fun applyServerStatsSnapshot(stats: com.orbitsaas.payment.data.remote.DeviceStatsResponse) {
        _onlineDeviceCount.value = stats.onlineDeviceCount
        _totalDeviceCount.value = stats.totalDeviceCount
        _connectedDevices.value = stats.devices
        _wallets.value = stats.wallets
        _serverTotalVerifiedVolume.value = stats.totalVerifiedVolume
        _serverVerifiedCount.value = stats.verifiedCount
        _serverUnclaimedCount.value = stats.unclaimedCount
        _serverPeriodStats.value = ServerPeriodStats(
            currentMonthKey = stats.currentMonthKey,
            lastMonthKey = stats.lastMonthKey,
            lastMonthVerifiedVolume = stats.lastMonthVerifiedVolume,
            lastMonthVerifiedCount = stats.lastMonthVerifiedCount,
            allTimeVerifiedVolume = stats.allTimeVerifiedVolume,
            allTimeVerifiedCount = stats.allTimeVerifiedCount
        )
        if (stats.merchantId.isNotBlank()) {
            preferences.saveCachedMerchantStats(
                merchantId = stats.merchantId,
                totalVerifiedVolume = stats.totalVerifiedVolume,
                verifiedCount = stats.verifiedCount,
                unclaimedCount = stats.unclaimedCount,
                currentMonthKey = stats.currentMonthKey,
                lastMonthKey = stats.lastMonthKey,
                lastMonthVerifiedVolume = stats.lastMonthVerifiedVolume,
                lastMonthVerifiedCount = stats.lastMonthVerifiedCount,
                allTimeVerifiedVolume = stats.allTimeVerifiedVolume,
                allTimeVerifiedCount = stats.allTimeVerifiedCount
            )
        }
        if (!preferences.isMonitorMode) {
            val verifiedTrxIds = stats.recentTransactions
                .filter { it.status == "VERIFIED" || it.status == "MANUAL_VERIFIED" }
                .map { it.trxId.trim().uppercase() }
                .filter { it.isNotBlank() }
            if (verifiedTrxIds.isNotEmpty()) {
                withContext(Dispatchers.IO) {
                    verifiedTrxIds.chunked(50).forEach { trxChunk ->
                        database.smsDao().markVerifiedTrxIds(trxChunk)
                    }
                }
            }
        }
    }

    private fun observePushRefreshEvents() {
        viewModelScope.launch {
            DynamicPushDispatcher.refreshEvents.collect { reason ->
                when {
                    reason.startsWith("order.") -> {
                        refreshOrders(force = false)
                    }
                    reason.startsWith("payment.") -> {
                        refreshPaymentIntents(force = false)
                        refreshStatsFromServer(force = false)
                    }
                    else -> {
                        refreshPaymentIntents(force = false)
                        refreshOrders(force = false)
                        refreshStatsFromServer(force = false)
                    }
                }
            }
        }
    }

    private fun checkInitialNetworkState(): Boolean {
        val connectivityManager = getApplication<Application>().getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
        val network = connectivityManager?.activeNetwork ?: return false
        val capabilities = connectivityManager.getNetworkCapabilities(network) ?: return false
        return capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    private fun registerNetworkCallback() {
        val connectivityManager = getApplication<Application>().getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
        val request = NetworkRequest.Builder()
            .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .build()

        connectivityManager?.registerNetworkCallback(request, object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                _isOnline.value = true
                if (wasNetworkLost) {
                    wasNetworkLost = false
                    viewModelScope.launch {
                        syncNow()
                    }
                }
            }

            override fun onLost(network: Network) {
                wasNetworkLost = true
                _isOnline.value = false
            }
        })
    }

    /**
     * Authenticates merchant credentials with ORBIT Hub and persists session + device credentials.
     */
    fun loginMerchant(
        serverUrl: String,
        email: String,
        password: String,
        onSuccess: () -> Unit = {}
    ) {
        if (_isLoggingIn.value) return

        val trimmedEmail = email.trim()
        if (trimmedEmail.isBlank() || password.isBlank()) {
            _loginError.value = "Please enter your merchant email and password."
            return
        }

        val sanitizedUrl = PreferencesManager.normalizeServerUrl(serverUrl)
        preferences.serverUrl = sanitizedUrl

        viewModelScope.launch {
            _isLoggingIn.value = true
            _loginError.value = null

            val deviceName = "${Build.MANUFACTURER} ${Build.MODEL}".trim().ifBlank { "Android Device" }
            val result = withContext(Dispatchers.IO) {
                apiClient.login(trimmedEmail, password, deviceName)
            }

            result.onSuccess { data ->
                preferences.authToken = data.accessToken
                preferences.sessionId = data.sessionId
                preferences.userEmail = data.user.email.ifBlank { trimmedEmail }
                preferences.storeName = data.merchant.storeName
                preferences.merchantId = data.merchant.id.ifBlank { data.user.merchantId }
                data.deviceApiKey?.takeIf { it.isNotBlank() }?.let { key ->
                    preferences.deviceKey = key
                }

                OrbitApplication.ensurePeriodicSyncWorker(getApplication())
                SilentWatchdogScheduler.scheduleNext(getApplication())

                if (preferences.isForegroundServiceEnabled && preferences.isConfigured()) {
                    ForegroundPushManager.disconnect()
                    try {
                        StickyForegroundService.startService(getApplication())
                    } catch (e: Exception) {
                        Log.w(TAG, "Unable to start foreground service after login: ${e.message}")
                    }
                } else {
                    StickyForegroundService.cancelForegroundNotification(getApplication())
                    ForegroundPushManager.onAppForegrounded(getApplication())
                }

                viewModelScope.launch(Dispatchers.IO) {
                    runCatching { FcmTokenRegistrar.refreshToken(getApplication()) }
                    runCatching { InboxScanner.scheduleNow(getApplication()) }
                }

                _isLoggingIn.value = false
                refreshStatsFromServer()
                refreshOrders()
                refreshPaymentIntents()
                refreshPaymentLinks()
                refreshProjects()
                refreshWalletsOverview()
                refreshPreflight()
                onSuccess()
            }.onFailure { err ->
                _isLoggingIn.value = false
                _loginError.value = err.message ?: "Unable to sign in. Please verify your credentials."
            }
        }
    }

    fun clearLoginError() {
        _loginError.value = null
    }

    /**
     * Signs out from ORBIT Hub, clears local session tokens immediately, stops foreground sync,
     * and revokes the server-side session & paired device key in the background.
     */
    private fun loadCachedMonitorMerchants() {
        val raw = preferences.cachedMonitorProjectsJson
        if (raw.isBlank()) return
        runCatching {
            val decoded = monitorJson.decodeFromString<List<MonitorMerchantSummaryDto>>(raw)
            _monitorMerchants.value = sortMonitorMerchants(decoded)
        }
    }

    private fun sortMonitorMerchants(items: List<MonitorMerchantSummaryDto>): List<MonitorMerchantSummaryDto> {
        return items.sortedWith(
            compareByDescending<MonitorMerchantSummaryDto> { it.stuckCount }
                .thenByDescending { it.isOnline }
                .thenBy { it.storeName.lowercase() }
        )
    }

    private fun clearMerchantInMemoryState() {
        _orders.value = emptyList()
        _pendingOrderCount.value = 0
        _isOrdersLoading.value = false
        _actionInProgressOrderId.value = null
        _paymentIntents.value = emptyList()
        _isIntentsLoading.value = false
        _actionInProgressIntentId.value = null
        _focusedPaymentIntentId.value = null
        _preflightState.value = null
        _isCheckingPreflight.value = false
        _onlineDeviceCount.value = 0
        _totalDeviceCount.value = 0
        _connectedDevices.value = emptyList()
        _wallets.value = emptyList()
        _serverTotalVerifiedVolume.value = null
        _serverVerifiedCount.value = null
        _serverUnclaimedCount.value = null
        _serverPeriodStats.value = ServerPeriodStats()
        _walletSummary.value = WalletsOverviewSummaryDto()
        _isWalletsLoading.value = false
        _isWalletMutating.value = false
        _paymentLinks.value = emptyList()
        _isLinksLoading.value = false
        _isLinkMutating.value = false
        _projects.value = emptyList()
        _isProjectsLoading.value = false
        lastStatsFetchMs = 0L
        lastOrdersFetchMs = 0L
        lastIntentsFetchMs = 0L
        lastLinksFetchMs = 0L
        lastProjectsFetchMs = 0L
        lastWalletsFetchMs = 0L
        lastPreflightFetchMs = 0L
        isStatsRefreshing = false
        PendingPaymentsWidgetProvider.saveAndRefresh(getApplication(), emptyList(), "")
    }

    private fun canMutateCurrentMerchant(): Boolean {
        return !preferences.isMonitorMode ||
            preferences.activeMonitorAccessMode.equals("SUPPORT", ignoreCase = true)
    }

    /**
     * Authenticates a Support/Monitor operator via /api/v1/admin/auth/login without registering
     * this phone as an SMS listener device.
     */
    fun loginMonitorAdmin(
        serverUrl: String,
        email: String,
        password: String,
        onSuccess: () -> Unit = {}
    ) {
        if (_isLoggingIn.value) return
        val appCtx = getApplication<Application>()
        val trimmedEmail = email.trim()
        if (trimmedEmail.isBlank() || password.isBlank()) {
            _loginError.value = LocaleHelper.string(appCtx, R.string.monitor_login_empty_error)
            return
        }

        val sanitizedUrl = PreferencesManager.normalizeServerUrl(serverUrl)
        preferences.serverUrl = sanitizedUrl

        viewModelScope.launch {
            _isLoggingIn.value = true
            _loginError.value = null

            val deviceName = "${Build.MANUFACTURER} ${Build.MODEL}".trim().ifBlank { "Android Device" }
            val result = withContext(Dispatchers.IO) {
                apiClient.adminLogin(sanitizedUrl, trimmedEmail, password, deviceName)
            }

            result.onSuccess { data ->
                switchEpoch++
                PersistentOrderAlertManager.acknowledgeAll(appCtx)
                SilentWatchdogScheduler.cancel(appCtx)
                ForegroundPushManager.disconnect()
                StickyForegroundService.stopService(appCtx)
                WorkManager.getInstance(appCtx).cancelAllWork()

                preferences.clearAuthSession()
                preferences.deviceKey = ""
                preferences.clearImpersonationOnly()

                preferences.adminAccessToken = data.accessToken
                preferences.adminSessionId = data.session?.id.orEmpty()
                preferences.adminEmail = data.admin?.email?.ifBlank { trimmedEmail } ?: trimmedEmail
                preferences.adminRole = data.admin?.role?.ifBlank {
                    data.session?.role.orEmpty()
                }.orEmpty()
                preferences.canUseSupportMode = data.canUseSupportMode
                preferences.activeMonitorAccessMode = "READ_ONLY"
                preferences.isMonitorMode = true

                clearMerchantInMemoryState()
                _switchMerchantError.value = null
                _isLoggingIn.value = false

                _isMonitorMerchantsLoading.value = true
                val projectsResult = withContext(Dispatchers.IO) {
                    apiClient.fetchMonitorProjects()
                }
                _isMonitorMerchantsLoading.value = false

                projectsResult.onSuccess { list ->
                    val sorted = sortMonitorMerchants(list)
                    _monitorMerchants.value = sorted
                    runCatching {
                        preferences.cachedMonitorProjectsJson = monitorJson.encodeToString(sorted)
                    }
                    val lastId = preferences.lastMonitorMerchantId
                    if (lastId.isNotBlank() && sorted.any { it.id == lastId }) {
                        switchMonitorMerchant(lastId, "READ_ONLY")
                    } else {
                        _shouldOpenMerchantSwitcher.value = true
                    }
                }.onFailure { err ->
                    _switchMerchantError.value = err.message
                    _shouldOpenMerchantSwitcher.value = true
                }

                onSuccess()
            }.onFailure { err ->
                _isLoggingIn.value = false
                _loginError.value = err.message ?: "Unable to sign in. Please verify your credentials."
            }
        }
    }

    fun refreshMonitorMerchants(force: Boolean = true) {
        if (!preferences.isMonitorMode || preferences.adminAccessToken.isBlank()) return
        if (!force && _isMonitorMerchantsLoading.value) return
        viewModelScope.launch {
            _isMonitorMerchantsLoading.value = true
            _switchMerchantError.value = null
            val result = withContext(Dispatchers.IO) {
                apiClient.fetchMonitorProjects()
            }
            result.onSuccess { list ->
                val sorted = sortMonitorMerchants(list)
                _monitorMerchants.value = sorted
                runCatching {
                    preferences.cachedMonitorProjectsJson = monitorJson.encodeToString(sorted)
                }
            }.onFailure { err ->
                _switchMerchantError.value = err.message
            }
            _isMonitorMerchantsLoading.value = false
        }
    }

    /**
     * Atomically switches Monitor Mode to the target merchant.
     * Calls impersonateMerchant FIRST; on failure keeps the previous merchant completely intact.
     */
    fun switchMonitorMerchant(
        targetMerchantId: String,
        accessMode: String = "READ_ONLY",
        onResult: (Boolean) -> Unit = {}
    ) {
        if (!preferences.isMonitorMode || _isSwitchingMerchant.value) return
        val normalizedMode = if (
            accessMode.equals("SUPPORT", ignoreCase = true) && preferences.canUseSupportMode
        ) {
            "SUPPORT"
        } else {
            "READ_ONLY"
        }

        viewModelScope.launch {
            val appCtx = getApplication<Application>()
            _isSwitchingMerchant.value = true
            _switchMerchantError.value = null

            val result = withContext(Dispatchers.IO) {
                apiClient.impersonateMerchant(targetMerchantId, normalizedMode)
            }

            result.onSuccess { data ->
                switchEpoch++
                ForegroundPushManager.disconnect()
                StickyForegroundService.stopService(appCtx)
                PersistentOrderAlertManager.acknowledgeAll(appCtx)
                SilentWatchdogScheduler.cancel(appCtx)

                preferences.impersonationSessionId = data.impersonationSessionId
                preferences.impersonatedMerchantId = data.merchant.id
                preferences.impersonatedMerchantName = data.merchant.storeName
                preferences.impersonatedMerchantSlug = data.merchant.slug
                preferences.lastMonitorMerchantId = data.merchant.id
                preferences.activeMonitorAccessMode = data.accessMode
                preferences.authToken = data.impersonationToken
                preferences.merchantId = data.merchant.id
                preferences.storeName = data.merchant.storeName
                preferences.deviceKey = ""

                clearMerchantInMemoryState()
                hydrateCachedStats(data.merchant.id)
                _shouldOpenMerchantSwitcher.value = false
                _switchMerchantError.value = null
                _isSwitchingMerchant.value = false
                _merchantSwitchVersion.value = _merchantSwitchVersion.value + 1

                val modeLabel = if (data.accessMode.equals("SUPPORT", ignoreCase = true)) {
                    LocaleHelper.string(appCtx, R.string.monitor_mode_support)
                } else {
                    LocaleHelper.string(appCtx, R.string.monitor_mode_read_only)
                }
                _feedbackMessage.value = LocaleHelper.string(
                    appCtx,
                    R.string.monitor_switched_feedback,
                    data.merchant.storeName,
                    modeLabel
                )

                ForegroundPushManager.onAppForegrounded(appCtx)
                refreshStatsFromServer(force = true)
                refreshOrders(force = true)
                refreshPaymentIntents(force = true)
                refreshPaymentLinks(force = true)
                refreshProjects(force = true)
                refreshWalletsOverview(force = true)
                onResult(true)
            }.onFailure { err ->
                _isSwitchingMerchant.value = false
                _switchMerchantError.value = err.message ?: "Unable to switch merchant."
                onResult(false)
            }
        }
    }

    fun setMonitorAccessMode(targetMode: String) {
        if (!preferences.isMonitorMode || !preferences.canUseSupportMode) return
        val normalized = if (targetMode.equals("SUPPORT", ignoreCase = true)) "SUPPORT" else "READ_ONLY"
        if (normalized.equals(preferences.activeMonitorAccessMode, ignoreCase = true)) return
        val currentId = preferences.impersonatedMerchantId
        if (currentId.isBlank()) {
            preferences.activeMonitorAccessMode = normalized
        } else {
            switchMonitorMerchant(currentId, normalized)
        }
    }

    fun consumeShouldOpenMerchantSwitcher() {
        _shouldOpenMerchantSwitcher.value = false
    }

    fun clearSwitchMerchantError() {
        _switchMerchantError.value = null
    }

    fun logoutMonitorAdmin(onComplete: () -> Unit = {}) {
        val impSessionId = preferences.impersonationSessionId.ifBlank { null }
        val impMerchantId = preferences.impersonatedMerchantId.ifBlank { null }
        val hasAdminToken = preferences.adminAccessToken.isNotBlank()
        val appCtx = getApplication<Application>()

        switchEpoch++
        PersistentOrderAlertManager.acknowledgeAll(appCtx)
        SilentWatchdogScheduler.cancel(appCtx)
        ForegroundPushManager.disconnect()
        StickyForegroundService.stopService(appCtx)
        WorkManager.getInstance(appCtx).cancelAllWork()

        preferences.clearMonitorSession()
        preferences.clearAuthSession()
        _monitorMerchants.value = emptyList()
        _isMonitorMerchantsLoading.value = false
        _isSwitchingMerchant.value = false
        _switchMerchantError.value = null
        _shouldOpenMerchantSwitcher.value = false
        _loginError.value = null
        clearMerchantInMemoryState()
        _merchantSwitchVersion.value = _merchantSwitchVersion.value + 1
        _feedbackMessage.value = LocaleHelper.string(appCtx, R.string.feedback_signed_out)
        onComplete()

        if (hasAdminToken) {
            viewModelScope.launch(Dispatchers.IO) {
                if (impSessionId != null || impMerchantId != null) {
                    runCatching { apiClient.exitImpersonation(impSessionId, impMerchantId) }
                }
                runCatching { apiClient.adminLogout() }
            }
        }
    }

    private fun handleImpersonationExpired() {
        if (!preferences.isMonitorMode) return
        val appCtx = getApplication<Application>()
        switchEpoch++
        ForegroundPushManager.disconnect()
        preferences.clearImpersonationOnly()
        clearMerchantInMemoryState()
        _merchantSwitchVersion.value = _merchantSwitchVersion.value + 1
        _switchMerchantError.value = LocaleHelper.string(appCtx, R.string.monitor_session_expired_reselect)
        _shouldOpenMerchantSwitcher.value = true
    }

    fun logoutMerchant(onComplete: () -> Unit = {}) {
        if (preferences.isMonitorMode) {
            logoutMonitorAdmin(onComplete)
            return
        }
        val tokenToRevoke = preferences.authToken
        val deviceKeyToRevoke = preferences.deviceKey

        switchEpoch++
        preferences.clearAuthSession()
        PersistentOrderAlertManager.acknowledgeAll(getApplication())
        SilentWatchdogScheduler.cancel(getApplication())
        ForegroundPushManager.disconnect()
        StickyForegroundService.stopService(getApplication())
        WorkManager.getInstance(getApplication()).cancelAllWork()
        clearMerchantInMemoryState()
        _loginError.value = null
        _feedbackMessage.value = LocaleHelper.string(getApplication(), R.string.feedback_signed_out)
        onComplete()

        if (tokenToRevoke.isNotBlank()) {
            viewModelScope.launch(Dispatchers.IO) {
                runCatching { apiClient.logout(tokenToRevoke, deviceKeyToRevoke) }
            }
        }
    }

    private fun handleUnauthorized(message: String?) {
        if (preferences.isMonitorMode) {
            handleImpersonationExpired()
            return
        }
        if (!preferences.isLoggedIn()) return
        switchEpoch++
        preferences.clearAuthSession()
        PersistentOrderAlertManager.acknowledgeAll(getApplication())
        SilentWatchdogScheduler.cancel(getApplication())
        ForegroundPushManager.disconnect()
        StickyForegroundService.stopService(getApplication())
        WorkManager.getInstance(getApplication()).cancelAllWork()
        clearMerchantInMemoryState()
        _loginError.value = message?.takeIf { it.isNotBlank() }
            ?: "Session expired or revoked. Please sign in again."
    }

    fun refreshAllIfStale(force: Boolean = false) {
        refreshStatsFromServer(force)
        refreshOrders(force = force)
        refreshPaymentIntents(force = force)
        refreshPaymentLinks(force)
        refreshProjects(force)
        refreshWalletsOverview(force)
        refreshPreflight(force)
    }

    /**
     * Fetches universal multi-vertical payment intents from ORBIT Hub.
     */
    fun refreshPaymentIntents(statusFilter: String? = null, force: Boolean = true) {
        if (!preferences.isLoggedIn() || _isIntentsLoading.value) return
        if (preferences.isMonitorMode && preferences.impersonatedMerchantId.isBlank()) return
        val now = System.currentTimeMillis()
        if (!force && statusFilter == null && now - lastIntentsFetchMs < REFRESH_COOLDOWN_MS) return
        lastIntentsFetchMs = now
        val epoch = switchEpoch

        viewModelScope.launch {
            _isIntentsLoading.value = true
            val result = withContext(Dispatchers.IO) {
                apiClient.listPaymentIntents(status = statusFilter, limit = 50)
            }
            if (epoch != switchEpoch) {
                _isIntentsLoading.value = false
                return@launch
            }
            result.onSuccess { data ->
                _paymentIntents.value = data.items
                if (!preferences.isMonitorMode) {
                    PendingPaymentsWidgetProvider.saveAndRefresh(
                        getApplication(),
                        data.items,
                        preferences.storeName
                    )
                }
            }.onFailure { err ->
                if (err is UnauthorizedException) {
                    handleUnauthorized(err.message)
                } else {
                    Log.w(TAG, "Failed to refresh payment intents: ${err.message}")
                }
            }
            _isIntentsLoading.value = false
        }
    }

    /**
     * Atomically approves or rejects a universal payment intent with CAS stateVersion.
     */
    fun resolvePaymentIntent(
        intentId: String,
        decision: String,
        expectedStateVersion: Int? = null,
        reason: String? = null,
        isCorrection: Boolean = false
    ) {
        if (!canMutateCurrentMerchant()) return
        if (_actionInProgressIntentId.value != null) return

        viewModelScope.launch {
            _actionInProgressIntentId.value = intentId
            val result = withContext(Dispatchers.IO) {
                apiClient.resolvePaymentIntent(
                    intentId = intentId,
                    decision = decision,
                    expectedStateVersion = expectedStateVersion,
                    reason = reason,
                    isCorrection = isCorrection
                )
            }

            result.onSuccess { data ->
                data.paymentIntent?.let { updated ->
                    _paymentIntents.value = _paymentIntents.value.map { existing ->
                        if (existing.id == updated.id) updated else existing
                    }
                }
                val appCtx = getApplication<Application>()
                val verb = when {
                    decision.equals("UNVERIFY", ignoreCase = true) -> LocaleHelper.string(appCtx, R.string.feedback_payment_verb_unverified)
                    decision.equals("APPROVE", ignoreCase = true) && isCorrection -> LocaleHelper.string(appCtx, R.string.feedback_payment_verb_verified_corr)
                    decision.equals("APPROVE", ignoreCase = true) -> LocaleHelper.string(appCtx, R.string.feedback_payment_verb_approved)
                    else -> LocaleHelper.string(appCtx, R.string.feedback_payment_verb_rejected)
                }
                val ref = data.paymentIntent?.externalRefId ?: intentId
                _feedbackMessage.value = LocaleHelper.string(appCtx, R.string.feedback_payment_resolved, ref, verb)
                PersistentOrderAlertManager.markEntityHandledAndClearIfMatches(
                    appCtx,
                    buildList {
                        add("intent_$intentId")
                        if (ref.isNotBlank()) add("order_$ref")
                    }
                )
                refreshPaymentIntents()
                refreshOrders()
                refreshStatsFromServer(force = true)
            }.onFailure { err ->
                if (err is UnauthorizedException) {
                    handleUnauthorized(err.message)
                } else {
                    val appCtx = getApplication<Application>()
                    val rawMessage = err.message.orEmpty()
                    val isVersionConflict = rawMessage.contains("State version mismatch", ignoreCase = true) ||
                        rawMessage.contains("concurrently", ignoreCase = true) ||
                        rawMessage.contains("already", ignoreCase = true)
                    _feedbackMessage.value = if (isVersionConflict) {
                        LocaleHelper.string(appCtx, R.string.feedback_payment_conflict)
                    } else {
                        LocaleHelper.string(
                            appCtx,
                            R.string.feedback_resolve_failed,
                            rawMessage.ifBlank { LocaleHelper.string(appCtx, R.string.feedback_unknown_error) }
                        )
                    }
                    if (isVersionConflict) {
                        refreshPaymentIntents()
                        refreshOrders()
                    }
                }
            }

            _actionInProgressIntentId.value = null
        }
    }

    /**
     * Triggers a server-declared dynamic webhook action on a universal payment intent.
     */
    fun triggerPaymentIntentAction(
        intentId: String,
        actionId: String,
        actionLabel: String,
        note: String? = null
    ) {
        if (!canMutateCurrentMerchant()) return
        if (_actionInProgressIntentId.value != null) return

        viewModelScope.launch {
            _actionInProgressIntentId.value = intentId
            val result = withContext(Dispatchers.IO) {
                apiClient.triggerPaymentAction(intentId, actionId, note)
            }

            result.onSuccess { data ->
                val appCtx = getApplication<Application>()
                val syncSuffix = if (data.webhookDispatched) {
                    LocaleHelper.string(appCtx, R.string.feedback_webhook_dispatched_suffix)
                } else {
                    ""
                }
                _feedbackMessage.value = "$actionLabel (${data.externalRefId})$syncSuffix"
                refreshPaymentIntents()
            }.onFailure { err ->
                if (err is UnauthorizedException) {
                    handleUnauthorized(err.message)
                } else {
                    val appCtx = getApplication<Application>()
                    _feedbackMessage.value = LocaleHelper.string(
                        appCtx,
                        R.string.feedback_action_failed,
                        actionLabel,
                        err.message ?: LocaleHelper.string(appCtx, R.string.feedback_unknown_error)
                    )
                }
            }

            _actionInProgressIntentId.value = null
        }
    }

    fun handleDeepLinkNotification(paymentIntentId: String?, externalRefId: String?) {
        val target = paymentIntentId?.takeIf { it.isNotBlank() }
            ?: externalRefId?.takeIf { it.isNotBlank() }
            ?: return
        _focusedPaymentIntentId.value = target
        refreshPaymentIntents()
    }

    fun clearFocusedPaymentIntent() {
        _focusedPaymentIntentId.value = null
    }

    /**
     * Fetches merchant orders and pending confirmation count from ORBIT Hub.
     */
    fun refreshOrders(statusFilter: String? = null, force: Boolean = true) {
        if (!preferences.isLoggedIn() || _isOrdersLoading.value) return
        if (preferences.isMonitorMode && preferences.impersonatedMerchantId.isBlank()) return
        val now = System.currentTimeMillis()
        if (!force && statusFilter == null && now - lastOrdersFetchMs < REFRESH_COOLDOWN_MS) return
        lastOrdersFetchMs = now
        val epoch = switchEpoch

        viewModelScope.launch {
            _isOrdersLoading.value = true
            val result = withContext(Dispatchers.IO) {
                apiClient.fetchOrders(statusFilter)
            }
            if (epoch != switchEpoch) {
                _isOrdersLoading.value = false
                return@launch
            }
            result.onSuccess { data ->
                _orders.value = data.items
                _pendingOrderCount.value = data.pendingConfirmationCount
            }.onFailure { err ->
                if (err is UnauthorizedException) {
                    handleUnauthorized(err.message)
                } else {
                    Log.w(TAG, "Failed to refresh orders: ${err.message}")
                }
            }
            _isOrdersLoading.value = false
        }
    }

    /**
     * Executes a 1-tap bi-directional order status action (CONFIRM, READY_TO_SHIP, SHIP, MARK_PAID, CANCEL).
     */
    fun performOrderAction(externalOrderId: String, action: String, note: String? = null) {
        if (!canMutateCurrentMerchant()) return
        if (_actionInProgressOrderId.value != null) return

        viewModelScope.launch {
            _actionInProgressOrderId.value = externalOrderId
            val result = withContext(Dispatchers.IO) {
                apiClient.performOrderAction(externalOrderId, action, note)
            }

            result.onSuccess { data ->
                data.order?.let { updatedOrder ->
                    _orders.value = _orders.value.map { existing ->
                        if (existing.externalOrderId == updatedOrder.externalOrderId) updatedOrder else existing
                    }
                }
                val appCtx = getApplication<Application>()
                val actionLabel = when (action.uppercase()) {
                    "CONFIRM" -> LocaleHelper.string(appCtx, R.string.feedback_order_action_confirmed)
                    "READY_TO_SHIP" -> LocaleHelper.string(appCtx, R.string.feedback_order_action_ready)
                    "SHIP" -> LocaleHelper.string(appCtx, R.string.feedback_order_action_shipped)
                    "MARK_PAID" -> LocaleHelper.string(appCtx, R.string.feedback_order_action_paid)
                    "CANCEL" -> LocaleHelper.string(appCtx, R.string.feedback_order_action_cancelled)
                    else -> action.lowercase()
                }
                val syncSuffix = if (data.webhookDispatched) {
                    LocaleHelper.string(appCtx, R.string.feedback_storefront_updated_suffix)
                } else {
                    ""
                }
                _feedbackMessage.value = LocaleHelper.string(
                    appCtx,
                    R.string.feedback_order_updated,
                    externalOrderId,
                    actionLabel,
                    syncSuffix
                )
                PersistentOrderAlertManager.markEntityHandledAndClearIfMatches(
                    appCtx,
                    listOf("order_$externalOrderId")
                )
                refreshOrders()
            }.onFailure { err ->
                if (err is UnauthorizedException) {
                    handleUnauthorized(err.message)
                } else {
                    val appCtx = getApplication<Application>()
                    _feedbackMessage.value = LocaleHelper.string(
                        appCtx,
                        R.string.feedback_order_update_failed,
                        err.message ?: LocaleHelper.string(appCtx, R.string.feedback_unknown_error)
                    )
                }
            }

            _actionInProgressOrderId.value = null
        }
    }

    /**
     * Executes an immediate full sync of pending SMS records, stats, and orders with ORBIT Central Hub.
     */
    fun syncNow() {
        if (_isSyncing.value) return
        if (preferences.isMonitorMode) {
            refreshMonitorMerchants(force = true)
            if (preferences.impersonatedMerchantId.isNotBlank()) {
                refreshStatsFromServer(force = true)
                refreshOrders(force = true)
                refreshPaymentIntents(force = true)
                refreshPaymentLinks(force = true)
                refreshProjects(force = true)
                refreshWalletsOverview(force = true)
            }
            return
        }

        viewModelScope.launch {
            val appCtx = getApplication<Application>()
            _isSyncing.value = true
            _feedbackMessage.value = LocaleHelper.string(appCtx, R.string.feedback_syncing)

            try {
                withContext(Dispatchers.IO) {
                    val pending = database.smsDao().getPendingUploads()
                    if (pending.isNotEmpty() && preferences.isConfigured()) {
                        var uploadedCount = 0
                        var autoVerifiedTotal = 0
                        var lastErrorMsg: String? = null
                        for (chunk in pending.chunked(OrbitApiClient.INGEST_BATCH_CHUNK_SIZE)) {
                            val items = chunk.map {
                                IngestSmsItem(
                                    provider = it.provider,
                                    trxId = it.trxId,
                                    amount = it.amount,
                                    senderNumber = it.senderNumber,
                                    rawSms = it.rawSms,
                                    receivedAt = it.receivedAt,
                                    smsSender = it.smsSender.ifBlank { null },
                                    source = it.source,
                                    simSlotIndex = it.simSlotIndex,
                                    receiverNumber = it.receiverNumber
                                )
                            }

                            val result = apiClient.ingestBatch(items)
                            if (result.isSuccess) {
                                val res = result.getOrThrow()
                                database.smsDao().markUploaded(chunk.map { it.id })
                                if (res.verifiedTrxIds.isNotEmpty()) {
                                    res.verifiedTrxIds.chunked(50).forEach { trxChunk ->
                                        database.smsDao().markVerifiedTrxIds(trxChunk)
                                    }
                                }
                                uploadedCount += chunk.size
                                autoVerifiedTotal += res.autoVerifiedCount
                            } else {
                                val err = result.exceptionOrNull()
                                if (err is UnauthorizedException) {
                                    withContext(Dispatchers.Main) { handleUnauthorized(err.message) }
                                    return@withContext
                                }
                                lastErrorMsg = err?.message ?: LocaleHelper.string(appCtx, R.string.feedback_unknown_error)
                                break
                            }
                        }
                        _feedbackMessage.value = if (lastErrorMsg == null) {
                            LocaleHelper.string(appCtx, R.string.feedback_synced_sms, uploadedCount, autoVerifiedTotal)
                        } else {
                            LocaleHelper.string(appCtx, R.string.feedback_sync_error, lastErrorMsg)
                        }
                    } else if (pending.isEmpty()) {
                        _feedbackMessage.value = LocaleHelper.string(appCtx, R.string.feedback_up_to_date)
                    } else if (!preferences.isLoggedIn()) {
                        _feedbackMessage.value = LocaleHelper.string(appCtx, R.string.feedback_sign_in_or_key)
                    } else {
                        _feedbackMessage.value = LocaleHelper.string(appCtx, R.string.feedback_refreshed_telemetry)
                    }

                    if (preferences.isLoggedIn()) {
                        apiClient.fetchStats().onSuccess { stats ->
                            if (stats.storeName.isNotBlank() && preferences.storeName.isBlank()) {
                                preferences.storeName = stats.storeName
                            }
                            applyServerStatsSnapshot(stats)
                            Log.d(TAG, "Backend stats refreshed: verified=${stats.verifiedCount}, vol=${stats.totalVerifiedVolume}")
                        }.onFailure { err ->
                            if (err is UnauthorizedException) {
                                withContext(Dispatchers.Main) { handleUnauthorized(err.message) }
                                return@withContext
                            }
                        }

                        apiClient.fetchOrders().onSuccess { ordersData ->
                            _orders.value = ordersData.items
                            _pendingOrderCount.value = ordersData.pendingConfirmationCount
                        }.onFailure { err ->
                            if (err is UnauthorizedException) {
                                withContext(Dispatchers.Main) { handleUnauthorized(err.message) }
                                return@withContext
                            }
                        }

                        apiClient.listPaymentIntents(limit = 50).onSuccess { intentsData ->
                            _paymentIntents.value = intentsData.items
                            PendingPaymentsWidgetProvider.saveAndRefresh(
                                getApplication(),
                                intentsData.items,
                                preferences.storeName
                            )
                        }.onFailure { err ->
                            if (err is UnauthorizedException) {
                                withContext(Dispatchers.Main) { handleUnauthorized(err.message) }
                                return@withContext
                            }
                        }
                    }
                }
            } catch (e: Exception) {
                _feedbackMessage.value = "Sync failed: ${e.message}"
            } finally {
                _isSyncing.value = false
            }
        }
    }

    fun refreshStatsFromServer(force: Boolean = true) {
        if (!preferences.isLoggedIn() || isStatsRefreshing) return
        if (preferences.isMonitorMode && preferences.impersonatedMerchantId.isBlank()) return
        val now = System.currentTimeMillis()
        if (!force && now - lastStatsFetchMs < REFRESH_COOLDOWN_MS) return
        lastStatsFetchMs = now
        isStatsRefreshing = true
        val epoch = switchEpoch

        viewModelScope.launch {
            val result = withContext(Dispatchers.IO) {
                apiClient.fetchStats()
            }
            if (epoch != switchEpoch) {
                isStatsRefreshing = false
                return@launch
            }
            result.onSuccess { stats ->
                if (!preferences.isMonitorMode && stats.storeName.isNotBlank() && preferences.storeName.isBlank()) {
                    preferences.storeName = stats.storeName
                }
                applyServerStatsSnapshot(stats)
            }.onFailure { err ->
                if (err is UnauthorizedException) {
                    handleUnauthorized(err.message)
                } else {
                    Log.w(TAG, "Failed to refresh stats: ${err.message}")
                }
            }
            isStatsRefreshing = false
        }
    }

    fun saveSettings(serverUrl: String, merchantId: String, deviceKey: String, enableForeground: Boolean) {
        val trimmedMerchantId = merchantId.trim()
        val trimmedDeviceKey = deviceKey.trim()
        if (preferences.merchantId.isNotBlank() &&
            trimmedMerchantId.isNotBlank() &&
            preferences.merchantId != trimmedMerchantId
        ) {
            preferences.clearAuthSession()
        }

        preferences.serverUrl = PreferencesManager.normalizeServerUrl(serverUrl)
        preferences.merchantId = trimmedMerchantId
        preferences.deviceKey = trimmedDeviceKey
        preferences.isForegroundServiceEnabled = enableForeground
        _loginError.value = null

        if (enableForeground && preferences.isConfigured()) {
            ForegroundPushManager.disconnect()
            StickyForegroundService.startService(getApplication())
        } else {
            StickyForegroundService.stopService(getApplication())
            ForegroundPushManager.onAppForegrounded(getApplication())
        }
        if (preferences.isLoggedIn()) {
            SilentWatchdogScheduler.scheduleNext(getApplication())
        }

        _feedbackMessage.value = LocaleHelper.string(getApplication(), R.string.feedback_settings_saved)
        refreshStatsFromServer()
        refreshOrders()
        refreshPaymentIntents()
        refreshPreflight()
    }

    /**
     * Checks device readiness & number profile match against ORBIT Hub.
     */
    fun refreshPreflight(force: Boolean = true) {
        if (preferences.isMonitorMode) return
        if (!preferences.isLoggedIn() || _isCheckingPreflight.value) return
        val now = System.currentTimeMillis()
        if (!force && now - lastPreflightFetchMs < REFRESH_COOLDOWN_MS) return
        lastPreflightFetchMs = now

        viewModelScope.launch {
            _isCheckingPreflight.value = true
            val result = withContext(Dispatchers.IO) {
                val request = SimSlotReader.buildPreflightCheckRequest(getApplication(), preferences)
                apiClient.runPreflightCheck(request)
            }
            result.onSuccess { data ->
                _preflightState.value = data
            }.onFailure { err ->
                if (err is UnauthorizedException) {
                    handleUnauthorized(err.message)
                } else {
                    Log.w(TAG, "Failed to refresh preflight: ${err.message}")
                }
            }
            _isCheckingPreflight.value = false
        }
    }

    fun testConnection(
        serverUrl: String? = null,
        merchantId: String? = null,
        deviceKey: String? = null,
        onResult: (Boolean, String) -> Unit
    ) {
        viewModelScope.launch {
            try {
                val result = withContext(Dispatchers.IO) {
                    apiClient.testConnection(serverUrl, merchantId, deviceKey)
                }
                if (result.isSuccess && result.getOrThrow()) {
                    onResult(true, "Connection successful! ORBIT Central Hub reachable.")
                } else {
                    val err = result.exceptionOrNull()?.message ?: "Handshake error"
                    onResult(false, "Connection failed: $err")
                }
            } catch (e: Exception) {
                onResult(false, "Connection error: ${e.message}")
            }
        }
    }

    fun completeOnboarding() {
        preferences.isOnboardingCompleted = true
        if (preferences.isForegroundServiceEnabled && preferences.isConfigured()) {
            StickyForegroundService.startService(getApplication())
        }
    }

    fun clearFeedbackMessage() {
        _feedbackMessage.value = null
    }

    fun setDarkTheme(enabled: Boolean) {
        preferences.isDarkTheme = enabled
    }

    fun refreshProjects(force: Boolean = true) {
        if (!preferences.isLoggedIn() || _isProjectsLoading.value) return
        if (preferences.isMonitorMode && preferences.impersonatedMerchantId.isBlank()) return
        val now = System.currentTimeMillis()
        if (!force && now - lastProjectsFetchMs < REFRESH_COOLDOWN_MS) return
        lastProjectsFetchMs = now
        val epoch = switchEpoch

        viewModelScope.launch {
            _isProjectsLoading.value = true
            val result = withContext(Dispatchers.IO) {
                apiClient.fetchProjects()
            }
            if (epoch != switchEpoch) {
                _isProjectsLoading.value = false
                return@launch
            }
            result.onSuccess { items ->
                _projects.value = items
            }.onFailure { err ->
                if (err is UnauthorizedException) {
                    handleUnauthorized(err.message)
                } else {
                    Log.w(TAG, "Failed to load projects: ${err.message}")
                }
            }
            _isProjectsLoading.value = false
        }
    }

    fun refreshPaymentLinks(force: Boolean = true) {
        if (!preferences.isLoggedIn() || _isLinksLoading.value) return
        if (preferences.isMonitorMode && preferences.impersonatedMerchantId.isBlank()) return
        val now = System.currentTimeMillis()
        if (!force && now - lastLinksFetchMs < REFRESH_COOLDOWN_MS) return
        lastLinksFetchMs = now
        val epoch = switchEpoch

        viewModelScope.launch {
            _isLinksLoading.value = true
            val result = withContext(Dispatchers.IO) {
                apiClient.listPaymentLinks()
            }
            if (epoch != switchEpoch) {
                _isLinksLoading.value = false
                return@launch
            }
            result.onSuccess { items ->
                _paymentLinks.value = items
            }.onFailure { err ->
                if (err is UnauthorizedException) {
                    handleUnauthorized(err.message)
                } else {
                    Log.w(TAG, "Failed to load payment links: ${err.message}")
                }
            }
            _isLinksLoading.value = false
        }
    }

    fun createPaymentLink(
        title: String,
        description: String?,
        amountType: String,
        fixedAmount: Double?,
        minAmount: Double?,
        maxAmount: Double?,
        projectId: String? = null,
        vertical: String = "custom",
        slug: String? = null,
        verificationMode: String? = null,
        maxUses: Int? = null,
        returnUrl: String? = null,
        onDone: (Boolean) -> Unit = {}
    ) {
        if (!canMutateCurrentMerchant()) {
            onDone(false)
            return
        }
        if (_isLinkMutating.value) return
        viewModelScope.launch {
            _isLinkMutating.value = true
            val result = withContext(Dispatchers.IO) {
                apiClient.createPaymentLink(
                    CreatePaymentLinkRequest(
                        projectId = projectId?.trim()?.ifBlank { null },
                        slug = slug?.trim()?.ifBlank { null },
                        title = title.trim(),
                        description = description?.trim()?.ifBlank { null },
                        vertical = vertical.trim().ifBlank { "custom" },
                        amountType = amountType,
                        fixedAmount = if (amountType == "FIXED") fixedAmount else null,
                        minAmount = if (amountType == "OPEN") minAmount else null,
                        maxAmount = if (amountType == "OPEN") maxAmount else null,
                        verificationMode = verificationMode?.trim()?.ifBlank { null },
                        maxUses = maxUses,
                        returnUrl = returnUrl?.trim()?.ifBlank { null }
                    )
                )
            }
            result.onSuccess { created ->
                _paymentLinks.value = listOf(created) + _paymentLinks.value
                _feedbackMessage.value = LocaleHelper.string(getApplication(), R.string.feedback_link_created)
                onDone(true)
            }.onFailure { err ->
                if (err is UnauthorizedException) {
                    handleUnauthorized(err.message)
                } else {
                    _feedbackMessage.value = err.message ?: LocaleHelper.string(getApplication(), R.string.feedback_link_create_failed)
                }
                onDone(false)
            }
            _isLinkMutating.value = false
        }
    }

    fun updatePaymentLinkDetails(
        linkId: String,
        title: String,
        description: String?,
        amountType: String,
        fixedAmount: Double?,
        minAmount: Double?,
        maxAmount: Double?,
        projectId: String?,
        vertical: String,
        slug: String?,
        verificationMode: String?,
        maxUses: Int?,
        returnUrl: String?,
        onDone: (Boolean) -> Unit = {}
    ) {
        if (!canMutateCurrentMerchant()) {
            onDone(false)
            return
        }
        if (_isLinkMutating.value) return
        viewModelScope.launch {
            _isLinkMutating.value = true
            val result = withContext(Dispatchers.IO) {
                apiClient.updatePaymentLink(
                    linkId,
                    UpdatePaymentLinkRequest(
                        projectId = projectId?.trim()?.ifBlank { null },
                        slug = slug?.trim()?.ifBlank { null },
                        title = title.trim(),
                        description = description?.trim()?.ifBlank { null },
                        vertical = vertical.trim().ifBlank { "custom" },
                        amountType = amountType,
                        fixedAmount = if (amountType == "FIXED") fixedAmount else null,
                        minAmount = if (amountType == "OPEN") minAmount else null,
                        maxAmount = if (amountType == "OPEN") maxAmount else null,
                        verificationMode = verificationMode?.trim()?.ifBlank { null },
                        maxUses = maxUses,
                        returnUrl = returnUrl?.trim()?.ifBlank { null }
                    )
                )
            }
            result.onSuccess { updated ->
                _paymentLinks.value = _paymentLinks.value.map { if (it.id == updated.id) updated else it }
                _feedbackMessage.value = LocaleHelper.string(getApplication(), R.string.feedback_link_updated)
                onDone(true)
            }.onFailure { err ->
                if (err is UnauthorizedException) {
                    handleUnauthorized(err.message)
                } else {
                    _feedbackMessage.value = err.message ?: LocaleHelper.string(getApplication(), R.string.feedback_link_update_failed)
                }
                onDone(false)
            }
            _isLinkMutating.value = false
        }
    }

    fun togglePaymentLinkActive(linkId: String, isActive: Boolean) {
        if (!canMutateCurrentMerchant()) return
        if (_isLinkMutating.value) return
        viewModelScope.launch {
            _isLinkMutating.value = true
            val result = withContext(Dispatchers.IO) {
                apiClient.updatePaymentLink(linkId, UpdatePaymentLinkRequest(isActive = isActive))
            }
            result.onSuccess { updated ->
                _paymentLinks.value = _paymentLinks.value.map { if (it.id == updated.id) updated else it }
            }.onFailure { err ->
                if (err is UnauthorizedException) {
                    handleUnauthorized(err.message)
                } else {
                    _feedbackMessage.value = err.message ?: LocaleHelper.string(getApplication(), R.string.feedback_link_update_failed)
                }
            }
            _isLinkMutating.value = false
        }
    }

    fun deletePaymentLink(linkId: String) {
        if (!canMutateCurrentMerchant()) return
        if (_isLinkMutating.value) return
        viewModelScope.launch {
            _isLinkMutating.value = true
            val result = withContext(Dispatchers.IO) {
                apiClient.deletePaymentLink(linkId)
            }
            result.onSuccess {
                _paymentLinks.value = _paymentLinks.value.filterNot { it.id == linkId }
                _feedbackMessage.value = LocaleHelper.string(getApplication(), R.string.feedback_link_deleted)
            }.onFailure { err ->
                if (err is UnauthorizedException) {
                    handleUnauthorized(err.message)
                } else {
                    _feedbackMessage.value = err.message ?: LocaleHelper.string(getApplication(), R.string.feedback_link_delete_failed)
                }
            }
            _isLinkMutating.value = false
        }
    }

    fun refreshWalletsOverview(force: Boolean = true) {
        if (!preferences.isLoggedIn() || _isWalletsLoading.value) return
        if (preferences.isMonitorMode && preferences.impersonatedMerchantId.isBlank()) return
        val now = System.currentTimeMillis()
        if (!force && now - lastWalletsFetchMs < REFRESH_COOLDOWN_MS) return
        lastWalletsFetchMs = now
        val epoch = switchEpoch

        viewModelScope.launch {
            _isWalletsLoading.value = true
            val result = withContext(Dispatchers.IO) {
                apiClient.fetchWalletsOverview()
            }
            if (epoch != switchEpoch) {
                _isWalletsLoading.value = false
                return@launch
            }
            result.onSuccess { overview ->
                _wallets.value = overview.wallets
                _connectedDevices.value = overview.devices
                _walletSummary.value = overview.summary
                _onlineDeviceCount.value = overview.summary.onlineDeviceCount
                _totalDeviceCount.value = overview.summary.totalDeviceCount
            }.onFailure { err ->
                if (err is UnauthorizedException) {
                    handleUnauthorized(err.message)
                } else {
                    Log.w(TAG, "Failed to load SIM pool overview: ${err.message}")
                }
            }
            _isWalletsLoading.value = false
        }
    }

    fun createWallet(
        provider: String,
        walletNumber: String,
        accountType: String,
        label: String?,
        simSlotIndex: Int?,
        isPrimary: Boolean,
        onDone: (Boolean) -> Unit = {}
    ) {
        if (!canMutateCurrentMerchant()) {
            onDone(false)
            return
        }
        if (_isWalletMutating.value) return
        viewModelScope.launch {
            _isWalletMutating.value = true
            val result = withContext(Dispatchers.IO) {
                apiClient.createWallet(
                    CreateWalletRequest(
                        provider = provider,
                        walletNumber = walletNumber.trim(),
                        accountType = accountType,
                        label = label?.trim()?.ifBlank { null },
                        simSlotIndex = simSlotIndex,
                        isPrimary = isPrimary
                    )
                )
            }
            result.onSuccess {
                _feedbackMessage.value = LocaleHelper.string(getApplication(), R.string.feedback_sim_added)
                refreshWalletsOverview()
                refreshPreflight()
                onDone(true)
            }.onFailure { err ->
                if (err is UnauthorizedException) {
                    handleUnauthorized(err.message)
                } else {
                    _feedbackMessage.value = err.message ?: LocaleHelper.string(getApplication(), R.string.feedback_sim_add_failed)
                }
                onDone(false)
            }
            _isWalletMutating.value = false
        }
    }

    fun updateWallet(
        walletId: String,
        walletNumber: String,
        accountType: String,
        label: String?,
        isPrimary: Boolean,
        onDone: (Boolean) -> Unit = {}
    ) {
        if (!canMutateCurrentMerchant()) {
            onDone(false)
            return
        }
        if (_isWalletMutating.value) return
        viewModelScope.launch {
            _isWalletMutating.value = true
            val result = withContext(Dispatchers.IO) {
                apiClient.updateWallet(
                    walletId,
                    UpdateWalletRequest(
                        walletNumber = walletNumber.trim(),
                        accountType = accountType,
                        label = label?.trim()?.ifBlank { null },
                        isPrimary = isPrimary
                    )
                )
            }
            result.onSuccess {
                _feedbackMessage.value = LocaleHelper.string(getApplication(), R.string.feedback_sim_updated)
                refreshWalletsOverview()
                refreshPreflight()
                onDone(true)
            }.onFailure { err ->
                if (err is UnauthorizedException) {
                    handleUnauthorized(err.message)
                } else {
                    _feedbackMessage.value = err.message ?: LocaleHelper.string(getApplication(), R.string.feedback_sim_update_failed)
                }
                onDone(false)
            }
            _isWalletMutating.value = false
        }
    }

    fun toggleWalletActive(walletId: String, isActive: Boolean) {
        if (!canMutateCurrentMerchant()) return
        if (_isWalletMutating.value) return
        viewModelScope.launch {
            _isWalletMutating.value = true
            val result = withContext(Dispatchers.IO) {
                apiClient.updateWallet(walletId, UpdateWalletRequest(isActive = isActive))
            }
            result.onSuccess {
                refreshWalletsOverview()
                refreshPreflight()
            }.onFailure { err ->
                if (err is UnauthorizedException) {
                    handleUnauthorized(err.message)
                } else {
                    _feedbackMessage.value = err.message ?: LocaleHelper.string(getApplication(), R.string.feedback_sim_status_failed)
                }
            }
            _isWalletMutating.value = false
        }
    }

    fun setPrimaryWallet(walletId: String) {
        if (!canMutateCurrentMerchant()) return
        if (_isWalletMutating.value) return
        viewModelScope.launch {
            _isWalletMutating.value = true
            val result = withContext(Dispatchers.IO) {
                apiClient.updateWallet(walletId, UpdateWalletRequest(isPrimary = true))
            }
            result.onSuccess {
                _feedbackMessage.value = LocaleHelper.string(getApplication(), R.string.feedback_sim_primary_updated)
                refreshWalletsOverview()
                refreshPreflight()
            }.onFailure { err ->
                if (err is UnauthorizedException) {
                    handleUnauthorized(err.message)
                } else {
                    _feedbackMessage.value = err.message ?: LocaleHelper.string(getApplication(), R.string.feedback_sim_primary_failed)
                }
            }
            _isWalletMutating.value = false
        }
    }

    fun deleteWallet(walletId: String) {
        if (!canMutateCurrentMerchant()) return
        if (_isWalletMutating.value) return
        viewModelScope.launch {
            _isWalletMutating.value = true
            val result = withContext(Dispatchers.IO) {
                apiClient.deleteWallet(walletId)
            }
            result.onSuccess {
                _feedbackMessage.value = LocaleHelper.string(getApplication(), R.string.feedback_sim_removed)
                refreshWalletsOverview()
                refreshPreflight()
            }.onFailure { err ->
                if (err is UnauthorizedException) {
                    handleUnauthorized(err.message)
                } else {
                    _feedbackMessage.value = err.message ?: LocaleHelper.string(getApplication(), R.string.feedback_sim_remove_failed)
                }
            }
            _isWalletMutating.value = false
        }
    }

    fun toggleTheme() {
        preferences.isDarkTheme = !preferences.isDarkTheme
    }

    companion object {
        private const val TAG = "MainViewModel"
        private const val REFRESH_COOLDOWN_MS = 15_000L
    }
}
