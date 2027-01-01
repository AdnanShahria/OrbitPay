package com.orbitsaas.payment.ui.viewmodel

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.orbitsaas.payment.data.local.PreferencesManager
import com.orbitsaas.payment.data.remote.AnalyticsHistoryItemDto
import com.orbitsaas.payment.data.remote.AnalyticsOverviewDto
import com.orbitsaas.payment.data.remote.OrbitApiClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

data class AnalyticsUiState(
    val selectedPeriod: String = "this_month",
    val selectedMonth: String? = null,
    val selectedSection: Int = 0, // 0 = Insights, 1 = Monthly & Daily, 2 = Full History
    val overview: AnalyticsOverviewDto? = null,
    val isLoadingOverview: Boolean = false,
    val overviewError: String? = null,
    val historySource: String = "payments", // "payments" or "sms"
    val historySearchQuery: String = "",
    val historyStatusFilter: String? = null,
    val historyProviderFilter: String? = null,
    val historyItems: List<AnalyticsHistoryItemDto> = emptyList(),
    val historyTotal: Int = 0,
    val historyVerifiedVolume: Double = 0.0,
    val historyVerifiedCount: Int = 0,
    val isLoadingHistory: Boolean = false,
    val isLoadingMoreHistory: Boolean = false,
    val historyError: String? = null
) {
    val hasMoreHistory: Boolean
        get() = historyItems.size < historyTotal
}

class AnalyticsViewModel(application: Application) : AndroidViewModel(application) {

    private val preferences = PreferencesManager(application)
    private val apiClient = OrbitApiClient(preferences)

    private val _uiState = MutableStateFlow(AnalyticsUiState())
    val uiState: StateFlow<AnalyticsUiState> = _uiState.asStateFlow()

    private var overviewJob: Job? = null
    private var historyJob: Job? = null
    private var searchDebounceJob: Job? = null
    private var lastLoadedMerchantKey: String = ""

    fun ensureLoadedForMerchant(merchantId: String, switchVersion: Int) {
        val key = "$merchantId:$switchVersion"
        if (key == lastLoadedMerchantKey && _uiState.value.overview != null) return
        val merchantChanged = lastLoadedMerchantKey.isNotBlank() && lastLoadedMerchantKey != key
        lastLoadedMerchantKey = key
        if (merchantChanged) {
            _uiState.value = AnalyticsUiState()
        }
        refreshAll()
    }

    fun refreshAll() {
        loadOverview()
        loadHistory(reset = true)
    }

    fun selectSection(section: Int) {
        if (_uiState.value.selectedSection == section) return
        _uiState.update { it.copy(selectedSection = section) }
        if (section == 2 && _uiState.value.historyItems.isEmpty() && !_uiState.value.isLoadingHistory) {
            loadHistory(reset = true)
        }
    }

    fun selectPeriod(period: String, month: String? = null) {
        val current = _uiState.value
        if (current.selectedPeriod == period && current.selectedMonth == month) return
        _uiState.update {
            it.copy(
                selectedPeriod = period,
                selectedMonth = if (period == "month") month else null
            )
        }
        loadOverview()
        loadHistory(reset = true)
    }

    fun drillIntoMonth(monthKey: String, openHistoryTab: Boolean = false) {
        _uiState.update {
            it.copy(
                selectedPeriod = "month",
                selectedMonth = monthKey,
                selectedSection = if (openHistoryTab) 2 else it.selectedSection
            )
        }
        loadOverview()
        loadHistory(reset = true)
    }

    fun selectHistorySource(source: String) {
        if (_uiState.value.historySource == source) return
        _uiState.update {
            it.copy(
                historySource = source,
                historyStatusFilter = null
            )
        }
        loadHistory(reset = true)
    }

    fun updateHistorySearch(query: String) {
        _uiState.update { it.copy(historySearchQuery = query) }
        searchDebounceJob?.cancel()
        searchDebounceJob = viewModelScope.launch {
            delay(320L)
            loadHistory(reset = true)
        }
    }

    fun selectHistoryStatus(status: String?) {
        val next = if (_uiState.value.historyStatusFilter == status) null else status
        _uiState.update { it.copy(historyStatusFilter = next) }
        loadHistory(reset = true)
    }

    fun selectHistoryProvider(provider: String?) {
        val next = if (_uiState.value.historyProviderFilter == provider) null else provider
        _uiState.update { it.copy(historyProviderFilter = next) }
        loadHistory(reset = true)
    }

    fun loadMoreHistory() {
        val state = _uiState.value
        if (state.isLoadingHistory || state.isLoadingMoreHistory || !state.hasMoreHistory) return
        loadHistory(reset = false)
    }

    fun loadOverview() {
        if (!preferences.isLoggedIn()) return
        if (preferences.isMonitorMode && preferences.impersonatedMerchantId.isBlank()) return
        val snapshot = _uiState.value
        overviewJob?.cancel()
        overviewJob = viewModelScope.launch {
            _uiState.update { it.copy(isLoadingOverview = true, overviewError = null) }
            val result = withContext(Dispatchers.IO) {
                apiClient.fetchAnalyticsOverview(
                    period = snapshot.selectedPeriod,
                    month = snapshot.selectedMonth
                )
            }
            result.onSuccess { data ->
                _uiState.update {
                    it.copy(
                        overview = data,
                        isLoadingOverview = false,
                        overviewError = null
                    )
                }
            }.onFailure { err ->
                _uiState.update {
                    it.copy(
                        isLoadingOverview = false,
                        overviewError = err.message ?: "Unable to load analytics"
                    )
                }
            }
        }
    }

    fun loadHistory(reset: Boolean) {
        if (!preferences.isLoggedIn()) return
        if (preferences.isMonitorMode && preferences.impersonatedMerchantId.isBlank()) return
        val snapshot = _uiState.value
        if (reset) {
            historyJob?.cancel()
        }
        val offset = if (reset) 0 else snapshot.historyItems.size
        historyJob = viewModelScope.launch {
            if (reset) {
                _uiState.update { it.copy(isLoadingHistory = true, historyError = null) }
            } else {
                _uiState.update { it.copy(isLoadingMoreHistory = true, historyError = null) }
            }
            val result = withContext(Dispatchers.IO) {
                apiClient.fetchAnalyticsHistory(
                    source = snapshot.historySource,
                    period = snapshot.selectedPeriod,
                    month = snapshot.selectedMonth,
                    status = snapshot.historyStatusFilter,
                    provider = snapshot.historyProviderFilter,
                    search = snapshot.historySearchQuery.trim().ifBlank { null },
                    limit = PAGE_SIZE,
                    offset = offset
                )
            }
            result.onSuccess { page ->
                _uiState.update { current ->
                    val merged = if (reset) {
                        page.items
                    } else {
                        val seen = current.historyItems.mapTo(HashSet()) { it.id }
                        current.historyItems + page.items.filter { it.id !in seen }
                    }
                    current.copy(
                        historyItems = merged,
                        historyTotal = page.total,
                        historyVerifiedVolume = page.summary.verifiedVolume,
                        historyVerifiedCount = page.summary.verifiedCount,
                        isLoadingHistory = false,
                        isLoadingMoreHistory = false,
                        historyError = null
                    )
                }
            }.onFailure { err ->
                _uiState.update {
                    it.copy(
                        isLoadingHistory = false,
                        isLoadingMoreHistory = false,
                        historyError = err.message ?: "Unable to load history"
                    )
                }
            }
        }
    }

    companion object {
        private const val PAGE_SIZE = 30
    }
}
