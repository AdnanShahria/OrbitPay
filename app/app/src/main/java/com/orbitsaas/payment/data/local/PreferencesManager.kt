package com.orbitsaas.payment.data.local

import android.content.Context
import android.content.SharedPreferences
import android.os.Build
import android.util.Log
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File
import java.security.KeyStore
import java.util.Collections
import java.util.concurrent.ConcurrentHashMap

@Serializable
data class CachedMerchantStats(
    val merchantId: String = "",
    val totalVerifiedVolume: Double = 0.0,
    val verifiedCount: Int = 0,
    val unclaimedCount: Int = 0,
    val currentMonthKey: String = "",
    val lastMonthKey: String = "",
    val lastMonthVerifiedVolume: Double = 0.0,
    val lastMonthVerifiedCount: Int = 0,
    val allTimeVerifiedVolume: Double = 0.0,
    val allTimeVerifiedCount: Int = 0,
    val updatedAtMs: Long = 0L
)

@Serializable
data class ConfirmedSimSlot(
    val slotIndex: Int,
    val carrierName: String = "",
    val phoneNumber: String = ""
)

class PreferencesManager(context: Context) {

    private val prefs: SharedPreferences = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    private val secureStorageInit: Pair<SharedPreferences, Boolean> =
        initSecurePreferences(context.applicationContext, prefs)
    private val securePrefs: SharedPreferences = secureStorageInit.first
    val isSecureStorageAvailable: Boolean = secureStorageInit.second
    private val simJson = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    private val _serverUrlFlow = MutableStateFlow(serverUrl)
    val serverUrlFlow: StateFlow<String> = _serverUrlFlow.asStateFlow()

    private val _merchantIdFlow = MutableStateFlow(merchantId)
    val merchantIdFlow: StateFlow<String> = _merchantIdFlow.asStateFlow()

    private val _deviceKeyFlow = MutableStateFlow(deviceKey)
    val deviceKeyFlow: StateFlow<String> = _deviceKeyFlow.asStateFlow()

    private val _isDarkThemeFlow = MutableStateFlow(isDarkTheme)
    val isDarkThemeFlow: StateFlow<Boolean> = _isDarkThemeFlow.asStateFlow()

    private val _authTokenFlow = MutableStateFlow(authToken)
    val authTokenFlow: StateFlow<String> = _authTokenFlow.asStateFlow()

    private val _userEmailFlow = MutableStateFlow(userEmail)
    val userEmailFlow: StateFlow<String> = _userEmailFlow.asStateFlow()

    private val _storeNameFlow = MutableStateFlow(storeName)
    val storeNameFlow: StateFlow<String> = _storeNameFlow.asStateFlow()

    private val _isForegroundServiceEnabledFlow = MutableStateFlow(isForegroundServiceEnabled)
    val isForegroundServiceEnabledFlow: StateFlow<Boolean> = _isForegroundServiceEnabledFlow.asStateFlow()

    private val _extraTrustedSendersFlow = MutableStateFlow(extraTrustedSenders)
    val extraTrustedSendersFlow: StateFlow<String> = _extraTrustedSendersFlow.asStateFlow()

    private val _appLanguageFlow = MutableStateFlow(appLanguage)
    val appLanguageFlow: StateFlow<String> = _appLanguageFlow.asStateFlow()

    private val _adminAccessTokenFlow = MutableStateFlow(adminAccessToken)
    val adminAccessTokenFlow: StateFlow<String> = _adminAccessTokenFlow.asStateFlow()

    private val _adminEmailFlow = MutableStateFlow(adminEmail)
    val adminEmailFlow: StateFlow<String> = _adminEmailFlow.asStateFlow()

    private val _adminRoleFlow = MutableStateFlow(adminRole)
    val adminRoleFlow: StateFlow<String> = _adminRoleFlow.asStateFlow()

    private val _isMonitorModeFlow = MutableStateFlow(isMonitorMode)
    val isMonitorModeFlow: StateFlow<Boolean> = _isMonitorModeFlow.asStateFlow()

    private val _activeMonitorAccessModeFlow = MutableStateFlow(activeMonitorAccessMode)
    val activeMonitorAccessModeFlow: StateFlow<String> = _activeMonitorAccessModeFlow.asStateFlow()

    private val _canUseSupportModeFlow = MutableStateFlow(canUseSupportMode)
    val canUseSupportModeFlow: StateFlow<Boolean> = _canUseSupportModeFlow.asStateFlow()

    private val _impersonatedMerchantIdFlow = MutableStateFlow(impersonatedMerchantId)
    val impersonatedMerchantIdFlow: StateFlow<String> = _impersonatedMerchantIdFlow.asStateFlow()

    private val _impersonatedMerchantNameFlow = MutableStateFlow(impersonatedMerchantName)
    val impersonatedMerchantNameFlow: StateFlow<String> = _impersonatedMerchantNameFlow.asStateFlow()

    private val _impersonatedMerchantSlugFlow = MutableStateFlow(impersonatedMerchantSlug)
    val impersonatedMerchantSlugFlow: StateFlow<String> = _impersonatedMerchantSlugFlow.asStateFlow()

    private val _cachedMonitorProjectsJsonFlow = MutableStateFlow(cachedMonitorProjectsJson)
    val cachedMonitorProjectsJsonFlow: StateFlow<String> = _cachedMonitorProjectsJsonFlow.asStateFlow()

    var serverUrl: String
        get() = prefs.getString(KEY_SERVER_URL, DEFAULT_SERVER_URL) ?: DEFAULT_SERVER_URL
        set(value) {
            val sanitized = normalizeServerUrl(value)
            prefs.edit().putString(KEY_SERVER_URL, sanitized).apply()
            _serverUrlFlow.value = sanitized
        }

    var merchantId: String
        get() = prefs.getString(KEY_MERCHANT_ID, "") ?: ""
        set(value) {
            val sanitized = value.trim()
            prefs.edit().putString(KEY_MERCHANT_ID, sanitized).apply()
            _merchantIdFlow.value = sanitized
        }

    var deviceKey: String
        get() = securePrefs.getString(KEY_DEVICE_KEY, "") ?: ""
        set(value) {
            val sanitized = value.trim()
            securePrefs.edit().putString(KEY_DEVICE_KEY, sanitized).apply()
            _deviceKeyFlow.value = sanitized
        }

    var authToken: String
        get() = securePrefs.getString(KEY_AUTH_TOKEN, "") ?: ""
        set(value) {
            val sanitized = value.trim()
            securePrefs.edit().putString(KEY_AUTH_TOKEN, sanitized).apply()
            _authTokenFlow.value = sanitized
        }

    var sessionId: String
        get() = securePrefs.getString(KEY_SESSION_ID, "") ?: ""
        set(value) {
            securePrefs.edit().putString(KEY_SESSION_ID, value.trim()).apply()
        }

    var adminAccessToken: String
        get() = securePrefs.getString(KEY_ADMIN_ACCESS_TOKEN, "") ?: ""
        set(value) {
            val sanitized = value.trim()
            securePrefs.edit().putString(KEY_ADMIN_ACCESS_TOKEN, sanitized).apply()
            _adminAccessTokenFlow.value = sanitized
        }

    var adminSessionId: String
        get() = securePrefs.getString(KEY_ADMIN_SESSION_ID, "") ?: ""
        set(value) {
            securePrefs.edit().putString(KEY_ADMIN_SESSION_ID, value.trim()).apply()
        }

    var adminEmail: String
        get() = prefs.getString(KEY_ADMIN_EMAIL, "") ?: ""
        set(value) {
            val sanitized = value.trim()
            prefs.edit().putString(KEY_ADMIN_EMAIL, sanitized).apply()
            _adminEmailFlow.value = sanitized
        }

    var adminRole: String
        get() = prefs.getString(KEY_ADMIN_ROLE, "") ?: ""
        set(value) {
            val sanitized = value.trim()
            prefs.edit().putString(KEY_ADMIN_ROLE, sanitized).apply()
            _adminRoleFlow.value = sanitized
        }

    var isMonitorMode: Boolean
        get() = prefs.getBoolean(KEY_IS_MONITOR_MODE, false)
        set(value) {
            prefs.edit().putBoolean(KEY_IS_MONITOR_MODE, value).apply()
            _isMonitorModeFlow.value = value
        }

    var activeMonitorAccessMode: String
        get() {
            val raw = prefs.getString(KEY_ACTIVE_MONITOR_ACCESS_MODE, ACCESS_MODE_READ_ONLY)
                ?: ACCESS_MODE_READ_ONLY
            return if (raw.equals(ACCESS_MODE_SUPPORT, ignoreCase = true)) {
                ACCESS_MODE_SUPPORT
            } else {
                ACCESS_MODE_READ_ONLY
            }
        }
        set(value) {
            val normalized = if (value.trim().equals(ACCESS_MODE_SUPPORT, ignoreCase = true)) {
                ACCESS_MODE_SUPPORT
            } else {
                ACCESS_MODE_READ_ONLY
            }
            prefs.edit().putString(KEY_ACTIVE_MONITOR_ACCESS_MODE, normalized).apply()
            _activeMonitorAccessModeFlow.value = normalized
        }

    var canUseSupportMode: Boolean
        get() = prefs.getBoolean(KEY_CAN_USE_SUPPORT_MODE, false)
        set(value) {
            prefs.edit().putBoolean(KEY_CAN_USE_SUPPORT_MODE, value).apply()
            _canUseSupportModeFlow.value = value
        }

    var impersonatedMerchantId: String
        get() = prefs.getString(KEY_IMPERSONATED_MERCHANT_ID, "") ?: ""
        set(value) {
            val sanitized = value.trim()
            prefs.edit().putString(KEY_IMPERSONATED_MERCHANT_ID, sanitized).apply()
            _impersonatedMerchantIdFlow.value = sanitized
        }

    var impersonatedMerchantName: String
        get() = prefs.getString(KEY_IMPERSONATED_MERCHANT_NAME, "") ?: ""
        set(value) {
            val sanitized = value.trim()
            prefs.edit().putString(KEY_IMPERSONATED_MERCHANT_NAME, sanitized).apply()
            _impersonatedMerchantNameFlow.value = sanitized
        }

    var impersonatedMerchantSlug: String
        get() = prefs.getString(KEY_IMPERSONATED_MERCHANT_SLUG, "") ?: ""
        set(value) {
            val sanitized = value.trim()
            prefs.edit().putString(KEY_IMPERSONATED_MERCHANT_SLUG, sanitized).apply()
            _impersonatedMerchantSlugFlow.value = sanitized
        }

    var lastMonitorMerchantId: String
        get() = prefs.getString(KEY_LAST_MONITOR_MERCHANT_ID, "") ?: ""
        set(value) {
            prefs.edit().putString(KEY_LAST_MONITOR_MERCHANT_ID, value.trim()).apply()
        }

    var impersonationSessionId: String
        get() = securePrefs.getString(KEY_IMPERSONATION_SESSION_ID, "") ?: ""
        set(value) {
            securePrefs.edit().putString(KEY_IMPERSONATION_SESSION_ID, value.trim()).apply()
        }

    var cachedMonitorProjectsJson: String
        get() = prefs.getString(KEY_CACHED_MONITOR_PROJECTS_JSON, "[]") ?: "[]"
        set(value) {
            val normalized = value.ifBlank { "[]" }
            prefs.edit().putString(KEY_CACHED_MONITOR_PROJECTS_JSON, normalized).apply()
            _cachedMonitorProjectsJsonFlow.value = normalized
        }

    var userEmail: String
        get() = prefs.getString(KEY_USER_EMAIL, "") ?: ""
        set(value) {
            val sanitized = value.trim()
            prefs.edit().putString(KEY_USER_EMAIL, sanitized).apply()
            _userEmailFlow.value = sanitized
        }

    var storeName: String
        get() = prefs.getString(KEY_STORE_NAME, "") ?: ""
        set(value) {
            val sanitized = value.trim()
            prefs.edit().putString(KEY_STORE_NAME, sanitized).apply()
            _storeNameFlow.value = sanitized
        }

    var fcmToken: String
        get() = prefs.getString(KEY_FCM_TOKEN, "") ?: ""
        set(value) {
            prefs.edit().putString(KEY_FCM_TOKEN, value).apply()
        }

    var isOnboardingCompleted: Boolean
        get() = prefs.getBoolean(KEY_ONBOARDING_COMPLETED, false)
        set(value) {
            prefs.edit().putBoolean(KEY_ONBOARDING_COMPLETED, value).apply()
        }

    var isForegroundServiceEnabled: Boolean
        get() = prefs.getBoolean(KEY_FG_SERVICE_ENABLED, false)
        set(value) {
            prefs.edit().putBoolean(KEY_FG_SERVICE_ENABLED, value).apply()
            _isForegroundServiceEnabledFlow.value = value
        }

    fun ensureBackgroundResilienceDefaults() {
        if (!prefs.getBoolean(KEY_BG_QUIET_MODE_MIGRATED_V3, false)) {
            prefs.edit()
                .putBoolean(KEY_FG_SERVICE_ENABLED, false)
                .putBoolean(KEY_BG_QUIET_MODE_MIGRATED_V3, true)
                .apply()
            _isForegroundServiceEnabledFlow.value = false
        }
    }

    var lastHeartbeatTime: Long
        get() = prefs.getLong(KEY_LAST_HEARTBEAT, 0L)
        set(value) {
            prefs.edit().putLong(KEY_LAST_HEARTBEAT, value).apply()
        }

    var lastHeartbeatAt: Long
        get() = prefs.getLong(KEY_LAST_HEARTBEAT_AT, 0L)
        set(value) {
            prefs.edit().putLong(KEY_LAST_HEARTBEAT_AT, value).apply()
        }

    var lastUpdateCheckAt: Long
        get() = prefs.getLong(KEY_LAST_UPDATE_CHECK_AT, 0L)
        set(value) {
            prefs.edit().putLong(KEY_LAST_UPDATE_CHECK_AT, value).apply()
        }

    var lastNotifiedUpdateVersionCode: Int
        get() = prefs.getInt(KEY_LAST_NOTIFIED_UPDATE_VERSION_CODE, 0)
        set(value) {
            prefs.edit().putInt(KEY_LAST_NOTIFIED_UPDATE_VERSION_CODE, value).apply()
        }

    var lastNotifiedReadyUpdateVersionCode: Int
        get() = prefs.getInt(KEY_LAST_NOTIFIED_READY_UPDATE_VERSION_CODE, 0)
        set(value) {
            prefs.edit().putInt(KEY_LAST_NOTIFIED_READY_UPDATE_VERSION_CODE, value).apply()
        }

    var pendingInstallVersionCode: Int
        get() = prefs.getInt(KEY_PENDING_INSTALL_VERSION_CODE, 0)
        set(value) {
            prefs.edit().putInt(KEY_PENDING_INSTALL_VERSION_CODE, value).apply()
        }

    var pendingInstallRequestedAt: Long
        get() = prefs.getLong(KEY_PENDING_INSTALL_REQUESTED_AT, 0L)
        set(value) {
            prefs.edit().putLong(KEY_PENDING_INSTALL_REQUESTED_AT, value).apply()
        }

    var pendingInstallReleaseJson: String
        get() = prefs.getString(KEY_PENDING_INSTALL_RELEASE_JSON, "") ?: ""
        set(value) {
            prefs.edit().putString(KEY_PENDING_INSTALL_RELEASE_JSON, value).apply()
        }

    fun clearPendingInstall() {
        prefs.edit()
            .remove(KEY_PENDING_INSTALL_VERSION_CODE)
            .remove(KEY_PENDING_INSTALL_REQUESTED_AT)
            .remove(KEY_PENDING_INSTALL_RELEASE_JSON)
            .apply()
    }

    var pendingOrderAlertRefs: Set<String>
        get() {
            val raw = prefs.getString(KEY_PENDING_ORDER_ALERT_REFS, "") ?: ""
            if (raw.isBlank()) return emptySet()
            return raw.split("\n")
                .map { it.trim() }
                .filter { it.isNotEmpty() }
                .toCollection(LinkedHashSet())
        }
        private set(value) {
            prefs.edit().putString(KEY_PENDING_ORDER_ALERT_REFS, value.joinToString("\n")).apply()
        }

    var pendingOrderAlertTitle: String
        get() = prefs.getString(KEY_PENDING_ORDER_ALERT_TITLE, "") ?: ""
        private set(value) {
            prefs.edit().putString(KEY_PENDING_ORDER_ALERT_TITLE, value).apply()
        }

    var pendingOrderAlertBody: String
        get() = prefs.getString(KEY_PENDING_ORDER_ALERT_BODY, "") ?: ""
        private set(value) {
            prefs.edit().putString(KEY_PENDING_ORDER_ALERT_BODY, value).apply()
        }

    var pendingOrderAlertIntentId: String
        get() = prefs.getString(KEY_PENDING_ORDER_ALERT_INTENT_ID, "") ?: ""
        private set(value) {
            prefs.edit().putString(KEY_PENDING_ORDER_ALERT_INTENT_ID, value).apply()
        }

    var pendingOrderAlertRefId: String
        get() = prefs.getString(KEY_PENDING_ORDER_ALERT_REF_ID, "") ?: ""
        private set(value) {
            prefs.edit().putString(KEY_PENDING_ORDER_ALERT_REF_ID, value).apply()
        }

    var pendingOrderAlertAdminLink: String
        get() = prefs.getString(KEY_PENDING_ORDER_ALERT_ADMIN_LINK, "") ?: ""
        private set(value) {
            prefs.edit().putString(KEY_PENDING_ORDER_ALERT_ADMIN_LINK, value).apply()
        }

    var pendingOrderAlertTab: String
        get() = prefs.getString(KEY_PENDING_ORDER_ALERT_TAB, "orders") ?: "orders"
        private set(value) {
            prefs.edit().putString(KEY_PENDING_ORDER_ALERT_TAB, value).apply()
        }

    fun recordPendingOrderAlert(
        refKey: String,
        title: String,
        body: String,
        paymentIntentId: String,
        externalRefId: String,
        adminDeepLink: String,
        targetTab: String
    ): Int {
        val normalizedKey = refKey.trim().ifBlank { "order_${System.currentTimeMillis()}" }
        val updated = pendingOrderAlertRefs.toMutableSet()
        updated.add(normalizedKey)
        prefs.edit()
            .putString(KEY_PENDING_ORDER_ALERT_REFS, updated.joinToString("\n"))
            .putString(KEY_PENDING_ORDER_ALERT_TITLE, title)
            .putString(KEY_PENDING_ORDER_ALERT_BODY, body)
            .putString(KEY_PENDING_ORDER_ALERT_INTENT_ID, paymentIntentId)
            .putString(KEY_PENDING_ORDER_ALERT_REF_ID, externalRefId)
            .putString(KEY_PENDING_ORDER_ALERT_ADMIN_LINK, adminDeepLink)
            .putString(KEY_PENDING_ORDER_ALERT_TAB, targetTab)
            .apply()
        return updated.size
    }

    fun removePendingOrderAlertRefs(keysToRemove: Collection<String>): Set<String> {
        val normalized = keysToRemove.map { it.trim() }.filter { it.isNotEmpty() }.toSet()
        if (normalized.isEmpty()) return pendingOrderAlertRefs
        val remaining = pendingOrderAlertRefs.filterNot { it in normalized }.toCollection(LinkedHashSet())
        if (remaining.isEmpty()) {
            clearPendingOrderAlerts()
        } else {
            prefs.edit().putString(KEY_PENDING_ORDER_ALERT_REFS, remaining.joinToString("\n")).apply()
        }
        return remaining
    }

    fun clearPendingOrderAlerts() {
        prefs.edit()
            .remove(KEY_PENDING_ORDER_ALERT_REFS)
            .remove(KEY_PENDING_ORDER_ALERT_TITLE)
            .remove(KEY_PENDING_ORDER_ALERT_BODY)
            .remove(KEY_PENDING_ORDER_ALERT_INTENT_ID)
            .remove(KEY_PENDING_ORDER_ALERT_REF_ID)
            .remove(KEY_PENDING_ORDER_ALERT_ADMIN_LINK)
            .remove(KEY_PENDING_ORDER_ALERT_TAB)
            .apply()
    }

    private fun readRingSet(key: String): LinkedHashSet<String> {
        val raw = prefs.getString(key, "") ?: ""
        if (raw.isBlank()) return LinkedHashSet()
        return raw.split("\n")
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .toCollection(LinkedHashSet())
    }

    private fun addToRingSet(key: String, values: Collection<String>, maxSize: Int): Boolean {
        val cleaned = values.map { it.trim() }.filter { it.isNotEmpty() }
        if (cleaned.isEmpty()) return false
        val current = readRingSet(key).toMutableList()
        var addedAny = false
        for (v in cleaned) {
            if (!current.contains(v)) {
                current.add(v)
                addedAny = true
            }
        }
        if (addedAny) {
            val capped = if (current.size > maxSize) current.takeLast(maxSize) else current
            prefs.edit().putString(key, capped.joinToString("\n")).apply()
        }
        return addedAny
    }

    fun isNotificationHandled(key: String): Boolean {
        val trimmed = key.trim()
        if (trimmed.isEmpty()) return false
        return readRingSet(KEY_HANDLED_NOTIFICATION_KEYS).contains(trimmed)
    }

    fun isAnyNotificationHandled(keys: Collection<String>): Boolean {
        val cleaned = keys.map { it.trim() }.filter { it.isNotEmpty() }
        if (cleaned.isEmpty()) return false
        val handled = readRingSet(KEY_HANDLED_NOTIFICATION_KEYS)
        return cleaned.any { it in handled }
    }

    fun markNotificationHandled(key: String): Boolean {
        return addToRingSet(KEY_HANDLED_NOTIFICATION_KEYS, listOf(key), MAX_NOTIFICATION_HISTORY)
    }

    fun markNotificationsHandled(keys: Collection<String>): Boolean {
        return addToRingSet(KEY_HANDLED_NOTIFICATION_KEYS, keys, MAX_NOTIFICATION_HISTORY)
    }

    fun markNotificationEventSeen(eventKey: String): Boolean {
        return addToRingSet(KEY_SEEN_NOTIFICATION_EVENTS, listOf(eventKey), MAX_NOTIFICATION_HISTORY)
    }

    fun isNotificationEventSeen(eventKey: String): Boolean {
        val trimmed = eventKey.trim()
        if (trimmed.isEmpty()) return false
        return readRingSet(KEY_SEEN_NOTIFICATION_EVENTS).contains(trimmed)
    }

    var isDarkTheme: Boolean
        get() = prefs.getBoolean(KEY_IS_DARK_THEME, false)
        set(value) {
            prefs.edit().putBoolean(KEY_IS_DARK_THEME, value).apply()
            _isDarkThemeFlow.value = value
        }

    var extraTrustedSenders: String
        get() = prefs.getString(KEY_EXTRA_TRUSTED_SENDERS, "") ?: ""
        set(value) {
            val sanitized = value.trim()
            prefs.edit().putString(KEY_EXTRA_TRUSTED_SENDERS, sanitized).apply()
            _extraTrustedSendersFlow.value = sanitized
        }

    var lastInboxScanAt: Long
        get() = prefs.getLong(KEY_LAST_INBOX_SCAN_AT, 0L)
        set(value) {
            prefs.edit().putLong(KEY_LAST_INBOX_SCAN_AT, value).apply()
        }

    var lastSyncAt: Long
        get() = prefs.getLong(KEY_LAST_SYNC_AT, 0L)
        set(value) {
            prefs.edit().putLong(KEY_LAST_SYNC_AT, value).apply()
        }

    var seenOrderIds: Set<String>
        get() {
            val raw = prefs.getString(KEY_SEEN_ORDER_IDS, "") ?: ""
            if (raw.isBlank()) return emptySet()
            return raw.split("\n")
                .map { it.trim() }
                .filter { it.isNotEmpty() }
                .toCollection(LinkedHashSet())
        }
        set(value) {
            val capped = value
                .map { it.trim() }
                .filter { it.isNotEmpty() }
                .takeLast(MAX_SEEN_ORDER_IDS)
            prefs.edit().putString(KEY_SEEN_ORDER_IDS, capped.joinToString("\n")).apply()
        }

    /**
     * Records [orderId] in the bounded seen-order ring buffer (max 200).
     * Returns true if [orderId] was NOT previously seen.
     */
    fun markOrderSeen(orderId: String): Boolean {
        val trimmed = orderId.trim()
        if (trimmed.isEmpty()) return false
        val current = seenOrderIds.toMutableList()
        if (current.contains(trimmed)) return false
        current.add(trimmed)
        val capped = if (current.size > MAX_SEEN_ORDER_IDS) {
            current.takeLast(MAX_SEEN_ORDER_IDS)
        } else {
            current
        }
        prefs.edit().putString(KEY_SEEN_ORDER_IDS, capped.joinToString("\n")).apply()
        return true
    }

    var appLanguage: String
        get() {
            val stored = prefs.getString(KEY_APP_LANGUAGE, LANG_SYSTEM) ?: LANG_SYSTEM
            return if (stored in VALID_LANGUAGES) stored else LANG_SYSTEM
        }
        set(value) {
            val normalized = value.trim().lowercase().let { if (it in VALID_LANGUAGES) it else LANG_SYSTEM }
            prefs.edit().putString(KEY_APP_LANGUAGE, normalized).apply()
            _appLanguageFlow.value = normalized
        }

    var confirmedSimNumbersJson: String
        get() = prefs.getString(KEY_CONFIRMED_SIM_NUMBERS, "[]") ?: "[]"
        set(value) {
            prefs.edit().putString(KEY_CONFIRMED_SIM_NUMBERS, value).apply()
        }

    fun getConfirmedSimSlots(): List<ConfirmedSimSlot> {
        val raw = confirmedSimNumbersJson
        if (raw.isBlank()) return emptyList()
        return runCatching {
            simJson.decodeFromString<List<ConfirmedSimSlot>>(raw)
        }.getOrDefault(emptyList())
    }

    fun saveConfirmedSimSlot(slotIndex: Int, number: String, carrierName: String = "") {
        val trimmedNumber = number.trim()
        val updated = getConfirmedSimSlots()
            .filterNot { it.slotIndex == slotIndex }
            .toMutableList()
        if (trimmedNumber.isNotBlank()) {
            updated.add(
                ConfirmedSimSlot(
                    slotIndex = slotIndex,
                    carrierName = carrierName.trim(),
                    phoneNumber = trimmedNumber
                )
            )
        }
        updated.sortBy { it.slotIndex }
        confirmedSimNumbersJson = simJson.encodeToString(updated)
    }

    fun clearConfirmedSimSlots() {
        confirmedSimNumbersJson = "[]"
    }

    fun isConfigured(): Boolean = !isMonitorMode && merchantId.isNotBlank() && deviceKey.isNotBlank()

    fun isLoggedIn(): Boolean = authToken.isNotBlank() || adminAccessToken.isNotBlank() || isConfigured()

    fun isSmsCaptureAllowed(): Boolean = !isMonitorMode && isConfigured()

    fun clearImpersonationOnly() {
        securePrefs.edit()
            .remove(KEY_AUTH_TOKEN)
            .remove(KEY_DEVICE_KEY)
            .remove(KEY_IMPERSONATION_SESSION_ID)
            .apply()
        prefs.edit()
            .remove(KEY_IMPERSONATED_MERCHANT_ID)
            .remove(KEY_IMPERSONATED_MERCHANT_NAME)
            .remove(KEY_IMPERSONATED_MERCHANT_SLUG)
            .apply()
        clearPendingOrderAlerts()
        _authTokenFlow.value = ""
        _deviceKeyFlow.value = ""
        _impersonatedMerchantIdFlow.value = ""
        _impersonatedMerchantNameFlow.value = ""
        _impersonatedMerchantSlugFlow.value = ""
    }

    fun clearMonitorSession() {
        securePrefs.edit()
            .remove(KEY_ADMIN_ACCESS_TOKEN)
            .remove(KEY_ADMIN_SESSION_ID)
            .remove(KEY_IMPERSONATION_SESSION_ID)
            .apply()
        prefs.edit()
            .remove(KEY_ADMIN_EMAIL)
            .remove(KEY_ADMIN_ROLE)
            .remove(KEY_IS_MONITOR_MODE)
            .remove(KEY_ACTIVE_MONITOR_ACCESS_MODE)
            .remove(KEY_CAN_USE_SUPPORT_MODE)
            .remove(KEY_IMPERSONATED_MERCHANT_ID)
            .remove(KEY_IMPERSONATED_MERCHANT_NAME)
            .remove(KEY_IMPERSONATED_MERCHANT_SLUG)
            .remove(KEY_CACHED_MONITOR_PROJECTS_JSON)
            .apply()
        _adminAccessTokenFlow.value = ""
        _adminEmailFlow.value = ""
        _adminRoleFlow.value = ""
        _isMonitorModeFlow.value = false
        _activeMonitorAccessModeFlow.value = ACCESS_MODE_READ_ONLY
        _canUseSupportModeFlow.value = false
        _impersonatedMerchantIdFlow.value = ""
        _impersonatedMerchantNameFlow.value = ""
        _impersonatedMerchantSlugFlow.value = ""
        _cachedMonitorProjectsJsonFlow.value = "[]"
        clearAuthSession()
    }

    fun clearAuthSession() {
        securePrefs.edit()
            .remove(KEY_AUTH_TOKEN)
            .remove(KEY_SESSION_ID)
            .remove(KEY_DEVICE_KEY)
            .apply()
        prefs.edit()
            .remove(KEY_USER_EMAIL)
            .remove(KEY_STORE_NAME)
            .remove(KEY_MERCHANT_ID)
            .remove(KEY_LAST_INBOX_SCAN_AT)
            .remove(KEY_LAST_SYNC_AT)
            .remove(KEY_SEEN_ORDER_IDS)
            .remove(KEY_PENDING_ORDER_ALERT_REFS)
            .remove(KEY_PENDING_ORDER_ALERT_TITLE)
            .remove(KEY_PENDING_ORDER_ALERT_BODY)
            .remove(KEY_PENDING_ORDER_ALERT_INTENT_ID)
            .remove(KEY_PENDING_ORDER_ALERT_REF_ID)
            .remove(KEY_PENDING_ORDER_ALERT_ADMIN_LINK)
            .remove(KEY_PENDING_ORDER_ALERT_TAB)
            .remove(KEY_HANDLED_NOTIFICATION_KEYS)
            .remove(KEY_SEEN_NOTIFICATION_EVENTS)
            .remove(KEY_EXTRA_TRUSTED_SENDERS)
            .remove(KEY_CONFIRMED_SIM_NUMBERS)
            .remove(KEY_FCM_TOKEN)
            .remove(KEY_LAST_HEARTBEAT)
            .remove(KEY_LAST_HEARTBEAT_AT)
            .apply()
        _authTokenFlow.value = ""
        _userEmailFlow.value = ""
        _storeNameFlow.value = ""
        _merchantIdFlow.value = ""
        _deviceKeyFlow.value = ""
        _extraTrustedSendersFlow.value = ""
    }

    fun saveCachedMerchantStats(
        merchantId: String,
        totalVerifiedVolume: Double,
        verifiedCount: Int,
        unclaimedCount: Int,
        currentMonthKey: String,
        lastMonthKey: String,
        lastMonthVerifiedVolume: Double,
        lastMonthVerifiedCount: Int,
        allTimeVerifiedVolume: Double,
        allTimeVerifiedCount: Int
    ) {
        if (merchantId.isBlank()) return
        val snapshot = CachedMerchantStats(
            merchantId = merchantId,
            totalVerifiedVolume = totalVerifiedVolume,
            verifiedCount = verifiedCount,
            unclaimedCount = unclaimedCount,
            currentMonthKey = currentMonthKey,
            lastMonthKey = lastMonthKey,
            lastMonthVerifiedVolume = lastMonthVerifiedVolume,
            lastMonthVerifiedCount = lastMonthVerifiedCount,
            allTimeVerifiedVolume = allTimeVerifiedVolume,
            allTimeVerifiedCount = allTimeVerifiedCount,
            updatedAtMs = System.currentTimeMillis()
        )
        runCatching {
            prefs.edit()
                .putString("${KEY_CACHED_STATS_PREFIX}$merchantId", simJson.encodeToString(snapshot))
                .apply()
        }
    }

    fun loadCachedMerchantStats(merchantId: String): CachedMerchantStats? {
        if (merchantId.isBlank()) return null
        val raw = prefs.getString("${KEY_CACHED_STATS_PREFIX}$merchantId", null) ?: return null
        return runCatching {
            simJson.decodeFromString<CachedMerchantStats>(raw)
        }.getOrNull()
    }

    private class InMemorySharedPreferences : SharedPreferences {
        private val data = ConcurrentHashMap<String, Any?>()
        private val listeners: MutableSet<SharedPreferences.OnSharedPreferenceChangeListener> =
            Collections.synchronizedSet(mutableSetOf())

        override fun getAll(): MutableMap<String, *> = HashMap(data)

        override fun getString(key: String?, defValue: String?): String? =
            if (key == null) defValue else (data[key] as? String ?: defValue)

        @Suppress("UNCHECKED_CAST")
        override fun getStringSet(key: String?, defValues: MutableSet<String>?): MutableSet<String>? {
            if (key == null) return defValues
            val stored = data[key] as? Set<String> ?: return defValues
            return HashSet(stored)
        }

        override fun getInt(key: String?, defValue: Int): Int =
            if (key == null) defValue else (data[key] as? Int ?: defValue)

        override fun getLong(key: String?, defValue: Long): Long =
            if (key == null) defValue else (data[key] as? Long ?: defValue)

        override fun getFloat(key: String?, defValue: Float): Float =
            if (key == null) defValue else (data[key] as? Float ?: defValue)

        override fun getBoolean(key: String?, defValue: Boolean): Boolean =
            if (key == null) defValue else (data[key] as? Boolean ?: defValue)

        override fun contains(key: String?): Boolean = key != null && data.containsKey(key)

        override fun edit(): SharedPreferences.Editor = InMemoryEditor()

        override fun registerOnSharedPreferenceChangeListener(
            listener: SharedPreferences.OnSharedPreferenceChangeListener?
        ) {
            if (listener != null) listeners.add(listener)
        }

        override fun unregisterOnSharedPreferenceChangeListener(
            listener: SharedPreferences.OnSharedPreferenceChangeListener?
        ) {
            if (listener != null) listeners.remove(listener)
        }

        private inner class InMemoryEditor : SharedPreferences.Editor {
            private val pending = LinkedHashMap<String, Any?>()
            private var clearRequested = false

            override fun putString(key: String?, value: String?): SharedPreferences.Editor = apply {
                if (key != null) pending[key] = value
            }

            override fun putStringSet(
                key: String?,
                values: MutableSet<String>?
            ): SharedPreferences.Editor = apply {
                if (key != null) pending[key] = values?.let { HashSet(it) }
            }

            override fun putInt(key: String?, value: Int): SharedPreferences.Editor = apply {
                if (key != null) pending[key] = value
            }

            override fun putLong(key: String?, value: Long): SharedPreferences.Editor = apply {
                if (key != null) pending[key] = value
            }

            override fun putFloat(key: String?, value: Float): SharedPreferences.Editor = apply {
                if (key != null) pending[key] = value
            }

            override fun putBoolean(key: String?, value: Boolean): SharedPreferences.Editor = apply {
                if (key != null) pending[key] = value
            }

            override fun remove(key: String?): SharedPreferences.Editor = apply {
                if (key != null) pending[key] = REMOVED_SENTINEL
            }

            override fun clear(): SharedPreferences.Editor = apply {
                clearRequested = true
            }

            override fun commit(): Boolean {
                val changedKeys = LinkedHashSet<String>()
                synchronized(this@InMemorySharedPreferences) {
                    if (clearRequested) {
                        changedKeys.addAll(data.keys)
                        data.clear()
                        clearRequested = false
                    }
                    for ((key, value) in pending) {
                        if (value === REMOVED_SENTINEL || value == null) {
                            if (data.remove(key) != null) changedKeys.add(key)
                        } else {
                            data[key] = value
                            changedKeys.add(key)
                        }
                    }
                    pending.clear()
                }
                val snapshot = synchronized(listeners) { listeners.toList() }
                for (key in changedKeys) {
                    for (listener in snapshot) {
                        listener.onSharedPreferenceChanged(this@InMemorySharedPreferences, key)
                    }
                }
                return true
            }

            override fun apply() {
                commit()
            }
        }
    }

    companion object {
        private const val TAG = "PreferencesManager"
        private val REMOVED_SENTINEL = Any()
        private const val PREFS_NAME = "orbit_payment_preferences"
        private const val SECURE_PREFS_NAME = "orbit_payment_secure_preferences"
        private const val DEFAULT_SERVER_URL = "https://payment.orbitsaas.cloud"
        private const val MAX_SEEN_ORDER_IDS = 500
        private const val MAX_NOTIFICATION_HISTORY = 500

        const val ACCESS_MODE_READ_ONLY = "READ_ONLY"
        const val ACCESS_MODE_SUPPORT = "SUPPORT"

        private fun createEncryptedPrefs(appContext: Context): SharedPreferences {
            val masterKey = MasterKey.Builder(appContext)
                .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                .build()
            return EncryptedSharedPreferences.create(
                appContext,
                SECURE_PREFS_NAME,
                masterKey,
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
            )
        }

        private fun resetCorruptedSecurePrefs(appContext: Context) {
            runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    appContext.deleteSharedPreferences(SECURE_PREFS_NAME)
                } else {
                    val prefsFile = File(appContext.applicationInfo.dataDir, "shared_prefs/$SECURE_PREFS_NAME.xml")
                    if (prefsFile.exists()) prefsFile.delete()
                }
            }.onFailure { err ->
                Log.w(TAG, "Failed deleting corrupted encrypted prefs file: ${err.javaClass.simpleName}")
            }
            runCatching {
                val keyStore = KeyStore.getInstance("AndroidKeyStore")
                keyStore.load(null)
                if (keyStore.containsAlias(MasterKey.DEFAULT_MASTER_KEY_ALIAS)) {
                    keyStore.deleteEntry(MasterKey.DEFAULT_MASTER_KEY_ALIAS)
                }
            }.onFailure { err ->
                Log.w(TAG, "Failed deleting MasterKey alias: ${err.javaClass.simpleName}")
            }
        }

        private fun initSecurePreferences(
            appContext: Context,
            legacyPrefs: SharedPreferences
        ): Pair<SharedPreferences, Boolean> {
            val encrypted = try {
                createEncryptedPrefs(appContext)
            } catch (firstErr: Exception) {
                Log.w(
                    TAG,
                    "EncryptedSharedPreferences unavailable (${firstErr.javaClass.simpleName}); resetting Keystore entry and retrying once."
                )
                resetCorruptedSecurePrefs(appContext)
                try {
                    createEncryptedPrefs(appContext)
                } catch (retryErr: Exception) {
                    Log.w(
                        TAG,
                        "EncryptedSharedPreferences retry failed (${retryErr.javaClass.simpleName}); using in-memory fallback (no plaintext token storage)."
                    )
                    return InMemorySharedPreferences() to false
                }
            }

            migrateSecretKey(legacyPrefs, encrypted, KEY_DEVICE_KEY)
            migrateSecretKey(legacyPrefs, encrypted, KEY_AUTH_TOKEN)
            migrateSecretKey(legacyPrefs, encrypted, KEY_SESSION_ID)
            return encrypted to true
        }

        private fun migrateSecretKey(
            legacy: SharedPreferences,
            encrypted: SharedPreferences,
            key: String
        ) {
            if (!encrypted.contains(key) && legacy.contains(key)) {
                val legacyValue = legacy.getString(key, null)
                if (!legacyValue.isNullOrBlank()) {
                    encrypted.edit().putString(key, legacyValue).apply()
                }
                legacy.edit().remove(key).apply()
            }
        }

        const val LANG_SYSTEM = "system"
        const val LANG_EN = "en"
        const val LANG_BN = "bn"
        private val VALID_LANGUAGES = setOf(LANG_SYSTEM, LANG_EN, LANG_BN)

        fun normalizeServerUrl(raw: String): String {
            val trimmed = raw.trim().removeSuffix("/")
            if (trimmed.isBlank()) return DEFAULT_SERVER_URL
            return if (trimmed.startsWith("http://", ignoreCase = true) ||
                trimmed.startsWith("https://", ignoreCase = true)
            ) {
                trimmed
            } else {
                "https://$trimmed"
            }
        }

        private const val KEY_SERVER_URL = "server_url"
        private const val KEY_MERCHANT_ID = "merchant_id"
        private const val KEY_DEVICE_KEY = "device_key"
        private const val KEY_AUTH_TOKEN = "auth_token"
        private const val KEY_SESSION_ID = "session_id"
        private const val KEY_USER_EMAIL = "user_email"
        private const val KEY_STORE_NAME = "store_name"
        private const val KEY_FCM_TOKEN = "fcm_token"
        private const val KEY_ONBOARDING_COMPLETED = "onboarding_completed"
        private const val KEY_FG_SERVICE_ENABLED = "fg_service_enabled"
        private const val KEY_BG_QUIET_MODE_MIGRATED_V3 = "bg_quiet_mode_migrated_v3"
        private const val KEY_LAST_HEARTBEAT = "last_heartbeat"
        private const val KEY_LAST_HEARTBEAT_AT = "last_heartbeat_at"
        private const val KEY_LAST_UPDATE_CHECK_AT = "last_update_check_at"
        private const val KEY_LAST_NOTIFIED_UPDATE_VERSION_CODE = "last_notified_update_version_code"
        private const val KEY_LAST_NOTIFIED_READY_UPDATE_VERSION_CODE = "last_notified_ready_update_version_code"
        private const val KEY_HANDLED_NOTIFICATION_KEYS = "handled_notification_keys"
        private const val KEY_SEEN_NOTIFICATION_EVENTS = "seen_notification_events"
        private const val KEY_PENDING_INSTALL_VERSION_CODE = "pending_install_version_code"
        private const val KEY_PENDING_INSTALL_REQUESTED_AT = "pending_install_requested_at"
        private const val KEY_PENDING_INSTALL_RELEASE_JSON = "pending_install_release_json"
        private const val KEY_PENDING_ORDER_ALERT_REFS = "pending_order_alert_refs"
        private const val KEY_PENDING_ORDER_ALERT_TITLE = "pending_order_alert_title"
        private const val KEY_PENDING_ORDER_ALERT_BODY = "pending_order_alert_body"
        private const val KEY_PENDING_ORDER_ALERT_INTENT_ID = "pending_order_alert_intent_id"
        private const val KEY_PENDING_ORDER_ALERT_REF_ID = "pending_order_alert_ref_id"
        private const val KEY_PENDING_ORDER_ALERT_ADMIN_LINK = "pending_order_alert_admin_link"
        private const val KEY_PENDING_ORDER_ALERT_TAB = "pending_order_alert_tab"
        private const val KEY_IS_DARK_THEME = "is_dark_theme"
        private const val KEY_EXTRA_TRUSTED_SENDERS = "extra_trusted_senders"
        private const val KEY_LAST_INBOX_SCAN_AT = "last_inbox_scan_at"
        private const val KEY_LAST_SYNC_AT = "last_sync_at"
        private const val KEY_SEEN_ORDER_IDS = "seen_order_ids"
        private const val KEY_APP_LANGUAGE = "app_language"
        private const val KEY_CONFIRMED_SIM_NUMBERS = "confirmed_sim_numbers"
        private const val KEY_ADMIN_ACCESS_TOKEN = "admin_access_token"
        private const val KEY_ADMIN_SESSION_ID = "admin_session_id"
        private const val KEY_ADMIN_EMAIL = "admin_email"
        private const val KEY_ADMIN_ROLE = "admin_role"
        private const val KEY_IS_MONITOR_MODE = "is_monitor_mode"
        private const val KEY_ACTIVE_MONITOR_ACCESS_MODE = "active_monitor_access_mode"
        private const val KEY_CAN_USE_SUPPORT_MODE = "can_use_support_mode"
        private const val KEY_IMPERSONATED_MERCHANT_ID = "impersonated_merchant_id"
        private const val KEY_IMPERSONATED_MERCHANT_NAME = "impersonated_merchant_name"
        private const val KEY_IMPERSONATED_MERCHANT_SLUG = "impersonated_merchant_slug"
        private const val KEY_LAST_MONITOR_MERCHANT_ID = "last_monitor_merchant_id"
        private const val KEY_IMPERSONATION_SESSION_ID = "impersonation_session_id"
        private const val KEY_CACHED_MONITOR_PROJECTS_JSON = "cached_monitor_projects_json"
        private const val KEY_CACHED_STATS_PREFIX = "cached_merchant_stats_"
    }
}
