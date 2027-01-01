package com.orbitsaas.payment.ui.analytics

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import com.orbitsaas.payment.R
import com.orbitsaas.payment.data.remote.AnalyticsDailyPointDto
import com.orbitsaas.payment.data.remote.AnalyticsHistoryItemDto
import com.orbitsaas.payment.data.remote.AnalyticsHourlyPointDto
import com.orbitsaas.payment.data.remote.AnalyticsMonthlyPointDto
import com.orbitsaas.payment.data.remote.AnalyticsOverviewDto
import com.orbitsaas.payment.data.remote.AnalyticsProjectShareDto
import com.orbitsaas.payment.data.remote.AnalyticsProviderShareDto
import com.orbitsaas.payment.data.remote.AnalyticsWeekdayPointDto
import com.orbitsaas.payment.ui.components.OrbitSnackbarHost
import com.orbitsaas.payment.ui.components.ProjectTagChip
import com.orbitsaas.payment.ui.components.ProviderDot
import com.orbitsaas.payment.ui.components.TriggerTimeBadge
import com.orbitsaas.payment.ui.components.formatFullTimestamp
import com.orbitsaas.payment.ui.components.intentStatusBadgeColors
import com.orbitsaas.payment.ui.components.parseIsoEpochMs
import com.orbitsaas.payment.ui.components.providerDisplayName
import com.orbitsaas.payment.ui.formatCleanBdt
import com.orbitsaas.payment.ui.locale.LocaleHelper
import com.orbitsaas.payment.ui.theme.OrbitSemanticColors
import com.orbitsaas.payment.ui.theme.StatusAmber
import com.orbitsaas.payment.ui.theme.StatusGreen
import com.orbitsaas.payment.ui.viewmodel.AnalyticsUiState
import com.orbitsaas.payment.ui.viewmodel.AnalyticsViewModel
import kotlinx.coroutines.launch
import java.text.NumberFormat
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AnalyticsScreen(
    storeName: String,
    merchantId: String,
    merchantSwitchVersion: Int = 0,
    onSearchClick: () -> Unit = {},
    viewModel: AnalyticsViewModel = viewModel()
) {
    val state by viewModel.uiState.collectAsState()
    val snackbarHostState = remember { SnackbarHostState() }
    val clipboard = LocalClipboardManager.current
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    var inspectedItem by remember { mutableStateOf<AnalyticsHistoryItemDto?>(null) }

    LaunchedEffect(merchantId, merchantSwitchVersion) {
        if (merchantId.isNotBlank()) {
            viewModel.ensureLoadedForMerchant(merchantId, merchantSwitchVersion)
        }
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(
                            text = stringResource(R.string.analytics_title),
                            style = MaterialTheme.typography.titleLarge,
                            fontWeight = FontWeight.SemiBold,
                            color = MaterialTheme.colorScheme.onBackground,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = buildList {
                                storeName.takeIf { it.isNotBlank() }?.let { add(it) }
                                add(stringResource(R.string.analytics_subtitle_tz))
                            }.joinToString(" · "),
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                },
                actions = {
                    IconButton(onClick = onSearchClick, modifier = Modifier.size(48.dp)) {
                        Icon(
                            imageVector = Icons.Default.Search,
                            contentDescription = stringResource(R.string.search_action_cd),
                            tint = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.size(20.dp)
                        )
                    }
                    IconButton(
                        onClick = { viewModel.refreshAll() },
                        enabled = !state.isLoadingOverview,
                        modifier = Modifier.size(48.dp)
                    ) {
                        if (state.isLoadingOverview && state.overview != null) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(18.dp),
                                strokeWidth = 2.dp,
                                color = MaterialTheme.colorScheme.primary
                            )
                        } else {
                            Icon(
                                imageVector = Icons.Default.Refresh,
                                contentDescription = stringResource(R.string.common_refresh),
                                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.size(20.dp)
                            )
                        }
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = MaterialTheme.colorScheme.background
                )
            )
        },
        snackbarHost = { OrbitSnackbarHost(snackbarHostState) },
        containerColor = MaterialTheme.colorScheme.background
    ) { innerPadding ->
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
                .padding(horizontal = 16.dp),
            contentPadding = PaddingValues(top = 8.dp, bottom = 28.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            // 1. Period & Month Selector Pills
            item {
                PeriodSelectorRow(
                    state = state,
                    onSelectPeriod = { period, month -> viewModel.selectPeriod(period, month) }
                )
            }

            // 2. Section Segmented Toggle: Insights | Monthly & Daily | History
            item {
                AnalyticsSectionToggle(
                    selectedSection = state.selectedSection,
                    onSelectSection = { viewModel.selectSection(it) }
                )
            }

            if (state.overviewError != null && state.overview == null) {
                item {
                    ErrorRetryCard(
                        message = state.overviewError.orEmpty(),
                        onRetry = { viewModel.refreshAll() }
                    )
                }
            } else if (state.isLoadingOverview && state.overview == null && state.selectedSection != 2) {
                item {
                    LoadingSurfaceCard()
                }
            } else {
                when (state.selectedSection) {
                    0 -> {
                        val overview = state.overview
                        if (overview != null) {
                            item {
                                HeroPeriodSummaryCard(overview = overview)
                            }
                            item {
                                KpiGridCard(overview = overview)
                            }
                            item {
                                BusinessStoryCard(overview = overview)
                            }
                            item {
                                PeakHoursCard(
                                    hourly = overview.hourlyDistribution,
                                    peakHour24 = overview.story.peakHour?.hour24
                                )
                            }
                            item {
                                WeekdayRhythmCard(weekdays = overview.weekdayDistribution)
                            }
                            if (overview.providerBreakdown.isNotEmpty()) {
                                item {
                                    ProviderBreakdownCard(providers = overview.providerBreakdown)
                                }
                            }
                            if (overview.projectBreakdown.size > 1) {
                                item {
                                    ProjectBreakdownCard(projects = overview.projectBreakdown)
                                }
                            }
                        }
                    }

                    1 -> {
                        val overview = state.overview
                        if (overview != null) {
                            item {
                                MonthlyHistoryChartAndListCard(
                                    months = overview.monthlyHistory,
                                    selectedMonthKey = overview.periodInfo.monthKey,
                                    onMonthClick = { monthKey ->
                                        viewModel.drillIntoMonth(monthKey, openHistoryTab = false)
                                    }
                                )
                            }
                            item {
                                DailyHistoryChartAndListCard(
                                    days = overview.dailyHistory,
                                    periodLabel = periodDisplayLabel(
                                        overview.periodInfo.period,
                                        overview.periodInfo.monthKey
                                    )
                                )
                            }
                        }
                    }

                    else -> {
                        item {
                            HistoryExplorerControls(
                                state = state,
                                onSourceChange = { viewModel.selectHistorySource(it) },
                                onSearchChange = { viewModel.updateHistorySearch(it) },
                                onStatusChange = { viewModel.selectHistoryStatus(it) },
                                onProviderChange = { viewModel.selectHistoryProvider(it) }
                            )
                        }
                        if (state.historyError != null && state.historyItems.isEmpty()) {
                            item {
                                ErrorRetryCard(
                                    message = state.historyError.orEmpty(),
                                    onRetry = { viewModel.loadHistory(reset = true) }
                                )
                            }
                        } else if (state.isLoadingHistory && state.historyItems.isEmpty()) {
                            item { LoadingSurfaceCard() }
                        } else if (state.historyItems.isEmpty()) {
                            item {
                                QuietEmptyCard(stringResource(R.string.analytics_history_empty))
                            }
                        } else {
                            items(state.historyItems, key = { "${it.source}_${it.id}" }) { item ->
                                AnalyticsHistoryRow(
                                    item = item,
                                    onClick = { inspectedItem = item }
                                )
                            }
                            if (state.hasMoreHistory) {
                                item {
                                    OutlinedButton(
                                        onClick = { viewModel.loadMoreHistory() },
                                        enabled = !state.isLoadingMoreHistory,
                                        shape = RoundedCornerShape(12.dp),
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .height(44.dp)
                                    ) {
                                        if (state.isLoadingMoreHistory) {
                                            CircularProgressIndicator(
                                                modifier = Modifier.size(16.dp),
                                                strokeWidth = 2.dp
                                            )
                                        } else {
                                            Text(
                                                text = stringResource(
                                                    R.string.analytics_history_load_more,
                                                    state.historyItems.size,
                                                    state.historyTotal
                                                ),
                                                style = MaterialTheme.typography.labelLarge.copy(
                                                    fontFeatureSettings = "tnum"
                                                )
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    inspectedItem?.let { item ->
        val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
        ModalBottomSheet(
            onDismissRequest = { inspectedItem = null },
            sheetState = sheetState,
            containerColor = MaterialTheme.colorScheme.surface
        ) {
            AnalyticsHistoryDetailSheet(
                item = item,
                onCopyTrx = { trxId ->
                    clipboard.setText(AnnotatedString(trxId))
                    scope.launch {
                        snackbarHostState.showSnackbar(
                            LocaleHelper.string(context, R.string.analytics_detail_copied)
                        )
                    }
                }
            )
        }
    }
}

@Composable
private fun PeriodSelectorRow(
    state: AnalyticsUiState,
    onSelectPeriod: (period: String, month: String?) -> Unit
) {
    val activeMonths = remember(state.overview?.monthlyHistory) {
        state.overview?.monthlyHistory
            ?.filter { it.verifiedCount > 0 || it.ordersCount > 0 }
            ?.sortedByDescending { it.month }
            ?.take(6)
            .orEmpty()
    }

    LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        val presets = listOf(
            "this_month" to R.string.analytics_period_this_month,
            "last_month" to R.string.analytics_period_last_month,
            "last_30d" to R.string.analytics_period_30d,
            "last_90d" to R.string.analytics_period_90d,
            "all_time" to R.string.analytics_period_all_time
        )
        items(presets, key = { it.first }) { (key, labelRes) ->
            val selected = state.selectedPeriod == key
            FilterChip(
                selected = selected,
                onClick = { onSelectPeriod(key, null) },
                label = {
                    Text(
                        text = stringResource(labelRes),
                        style = MaterialTheme.typography.labelMedium,
                        maxLines = 1,
                        softWrap = false
                    )
                },
                colors = FilterChipDefaults.filterChipColors(
                    selectedContainerColor = MaterialTheme.colorScheme.onSurface,
                    selectedLabelColor = MaterialTheme.colorScheme.surface,
                    containerColor = MaterialTheme.colorScheme.surface,
                    labelColor = MaterialTheme.colorScheme.onSurfaceVariant
                ),
                border = FilterChipDefaults.filterChipBorder(
                    enabled = true,
                    selected = selected,
                    borderColor = MaterialTheme.colorScheme.outline,
                    selectedBorderColor = MaterialTheme.colorScheme.onSurface
                ),
                shape = RoundedCornerShape(10.dp)
            )
        }
        items(activeMonths, key = { "m_${it.month}" }) { m ->
            val selected = state.selectedPeriod == "month" && state.selectedMonth == m.month
            FilterChip(
                selected = selected,
                onClick = { onSelectPeriod("month", m.month) },
                label = {
                    Text(
                        text = formatMonthLabel(m.month),
                        style = MaterialTheme.typography.labelMedium.copy(fontFeatureSettings = "tnum"),
                        maxLines = 1,
                        softWrap = false
                    )
                },
                colors = FilterChipDefaults.filterChipColors(
                    selectedContainerColor = MaterialTheme.colorScheme.onSurface,
                    selectedLabelColor = MaterialTheme.colorScheme.surface,
                    containerColor = MaterialTheme.colorScheme.surface,
                    labelColor = MaterialTheme.colorScheme.onSurfaceVariant
                ),
                border = FilterChipDefaults.filterChipBorder(
                    enabled = true,
                    selected = selected,
                    borderColor = MaterialTheme.colorScheme.outline,
                    selectedBorderColor = MaterialTheme.colorScheme.onSurface
                ),
                shape = RoundedCornerShape(10.dp)
            )
        }
    }
}

@Composable
private fun AnalyticsSectionToggle(
    selectedSection: Int,
    onSelectSection: (Int) -> Unit
) {
    val containerShape = RoundedCornerShape(14.dp)
    val pillShape = RoundedCornerShape(10.dp)
    val labels = listOf(
        stringResource(R.string.analytics_section_insights),
        stringResource(R.string.analytics_section_monthly),
        stringResource(R.string.analytics_section_history)
    )

    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .border(1.dp, MaterialTheme.colorScheme.outline, containerShape),
        color = MaterialTheme.colorScheme.surfaceVariant,
        shape = containerShape
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(4.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            labels.forEachIndexed { idx, label ->
                val selected = selectedSection == idx
                Surface(
                    modifier = Modifier
                        .weight(1f)
                        .heightIn(min = 42.dp)
                        .clip(pillShape)
                        .clickable { onSelectSection(idx) },
                    shape = pillShape,
                    color = if (selected) MaterialTheme.colorScheme.surface else Color.Transparent,
                    border = if (selected) BorderStroke(1.dp, MaterialTheme.colorScheme.outline) else null
                ) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 8.dp, vertical = 8.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            text = label,
                            style = MaterialTheme.typography.labelLarge,
                            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                            color = if (selected) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            softWrap = false,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun HeroPeriodSummaryCard(overview: AnalyticsOverviewDto) {
    val kpis = overview.kpis
    val shape = RoundedCornerShape(16.dp)
    val deltaText = kpis.volumeChangePct?.let { pct ->
        val sign = if (pct > 0) "+" else ""
        "$sign${String.format(Locale.US, "%.1f", pct)}%"
    }
    val deltaColor = when {
        kpis.volumeChangePct == null -> MaterialTheme.colorScheme.onSurfaceVariant
        kpis.volumeChangePct > 0 -> OrbitSemanticColors.statusGreen
        kpis.volumeChangePct < 0 -> OrbitSemanticColors.statusRed
        else -> MaterialTheme.colorScheme.onSurfaceVariant
    }

    Card(
        modifier = Modifier
            .fillMaxWidth()
            .border(1.dp, MaterialTheme.colorScheme.outline, shape),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        elevation = CardDefaults.cardElevation(defaultElevation = 0.dp),
        shape = shape
    ) {
        Column(
            modifier = Modifier.padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = "${stringResource(R.string.analytics_verified_volume)} · ${
                        periodDisplayLabel(overview.periodInfo.period, overview.periodInfo.monthKey)
                    }",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f)
                )
                if (deltaText != null) {
                    Text(
                        text = stringResource(R.string.analytics_vs_prev_period, deltaText),
                        style = MaterialTheme.typography.labelMedium.copy(fontFeatureSettings = "tnum"),
                        fontWeight = FontWeight.SemiBold,
                        color = deltaColor,
                        maxLines = 1
                    )
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.Bottom
            ) {
                Text(
                    text = formatCleanBdt(kpis.verifiedVolume),
                    style = MaterialTheme.typography.headlineLarge.copy(fontFeatureSettings = "tnum"),
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    text = stringResource(R.string.dashboard_verified_count_label, kpis.verifiedCount),
                    style = MaterialTheme.typography.bodyMedium.copy(fontFeatureSettings = "tnum"),
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }

            HorizontalDivider(thickness = 1.dp, color = MaterialTheme.colorScheme.outline)

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = stringResource(
                        R.string.analytics_last_month_label,
                        formatCleanBdt(kpis.lastMonthVerifiedVolume),
                        kpis.lastMonthVerifiedCount
                    ),
                    style = MaterialTheme.typography.labelSmall.copy(fontFeatureSettings = "tnum"),
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f).padding(end = 8.dp)
                )
                Text(
                    text = stringResource(
                        R.string.analytics_all_time_total,
                        formatCleanBdt(kpis.allTimeVerifiedVolume),
                        kpis.allTimeVerifiedCount
                    ),
                    style = MaterialTheme.typography.labelSmall.copy(fontFeatureSettings = "tnum"),
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1
                )
            }
        }
    }
}

@Composable
private fun KpiGridCard(overview: AnalyticsOverviewDto) {
    val kpis = overview.kpis
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            CompactMetricTile(
                label = stringResource(R.string.analytics_kpi_daily_avg),
                value = formatCleanBdt(kpis.dailyAvgVolume),
                hint = stringResource(R.string.analytics_kpi_daily_avg_hint, overview.periodInfo.activeDays),
                modifier = Modifier.weight(1f)
            )
            CompactMetricTile(
                label = stringResource(R.string.analytics_kpi_daily_orders),
                value = formatDecimal(kpis.dailyAvgOrders),
                hint = stringResource(R.string.analytics_kpi_daily_payments_hint, formatDecimal(kpis.dailyAvgPayments)),
                modifier = Modifier.weight(1f)
            )
        }
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            CompactMetricTile(
                label = stringResource(R.string.analytics_kpi_avg_ticket),
                value = formatCleanBdt(kpis.avgTicketSize),
                hint = stringResource(R.string.analytics_kpi_avg_ticket_hint, kpis.verifiedCount),
                modifier = Modifier.weight(1f)
            )
            CompactMetricTile(
                label = stringResource(R.string.analytics_kpi_auto_rate),
                value = "${String.format(Locale.US, "%.1f", kpis.autoVerifyRatePct)}%",
                hint = stringResource(
                    R.string.analytics_kpi_auto_manual_hint,
                    kpis.autoVerifiedCount,
                    kpis.manualVerifiedCount
                ),
                modifier = Modifier.weight(1f)
            )
        }
    }
}

@Composable
private fun CompactMetricTile(
    label: String,
    value: String,
    hint: String,
    modifier: Modifier = Modifier
) {
    val shape = RoundedCornerShape(14.dp)
    Card(
        modifier = modifier.border(1.dp, MaterialTheme.colorScheme.outline, shape),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        elevation = CardDefaults.cardElevation(defaultElevation = 0.dp),
        shape = shape
    ) {
        Column(
            modifier = Modifier.padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            Text(
                text = label,
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
            Text(
                text = value,
                style = MaterialTheme.typography.titleLarge.copy(fontFeatureSettings = "tnum"),
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.onSurface,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
            Text(
                text = hint,
                style = MaterialTheme.typography.labelSmall.copy(fontFeatureSettings = "tnum"),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
}

@Composable
private fun BusinessStoryCard(overview: AnalyticsOverviewDto) {
    val story = overview.story
    val kpis = overview.kpis
    val bullets = buildList {
        if (overview.periodInfo.period == "this_month" && kpis.verifiedCount == 0 && kpis.lastMonthVerifiedVolume > 0.0) {
            add(
                stringResource(
                    R.string.analytics_story_new_month_recap,
                    formatCleanBdt(kpis.lastMonthVerifiedVolume),
                    kpis.lastMonthVerifiedCount
                )
            )
        }
        story.bestDay?.let { bd ->
            add(
                stringResource(
                    R.string.analytics_story_best_day,
                    formatDateLabel(bd.date),
                    formatCleanBdt(bd.volume),
                    bd.count
                )
            )
        }
        story.peakWindow?.let { pw ->
            add(
                stringResource(
                    R.string.analytics_story_peak_window,
                    "${formatHour12(pw.startHour24)} – ${formatHour12(pw.endHour24)}",
                    pw.count
                )
            )
        }
        story.busiestWeekday?.let { wd ->
            add(
                stringResource(
                    R.string.analytics_story_busiest_day,
                    weekdayName(wd.weekday),
                    formatCleanBdt(wd.volume)
                )
            )
        }
        story.topProvider?.let { tp ->
            add(
                stringResource(
                    R.string.analytics_story_top_provider,
                    providerDisplayName(tp.provider),
                    String.format(Locale.US, "%.1f", tp.sharePct),
                    formatCleanBdt(tp.volume)
                )
            )
        }
        story.topProject?.takeIf { overview.projectBreakdown.size > 1 }?.let { tproj ->
            add(
                stringResource(
                    R.string.analytics_story_top_project,
                    tproj.projectName,
                    String.format(Locale.US, "%.1f", tproj.sharePct),
                    formatCleanBdt(tproj.volume)
                )
            )
        }
    }

    val shape = RoundedCornerShape(16.dp)
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .border(1.dp, MaterialTheme.colorScheme.outline, shape),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        elevation = CardDefaults.cardElevation(defaultElevation = 0.dp),
        shape = shape
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Text(
                text = stringResource(R.string.analytics_story_title),
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.onSurface
            )
            if (bullets.isEmpty()) {
                Text(
                    text = stringResource(R.string.analytics_story_empty),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            } else {
                bullets.forEach { line ->
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        verticalAlignment = Alignment.Top
                    ) {
                        Box(
                            modifier = Modifier
                                .padding(top = 7.dp)
                                .size(6.dp)
                                .clip(CircleShape)
                                .background(MaterialTheme.colorScheme.onSurface)
                        )
                        Text(
                            text = line,
                            style = MaterialTheme.typography.bodyMedium.copy(fontFeatureSettings = "tnum"),
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.weight(1f)
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun PeakHoursCard(
    hourly: List<AnalyticsHourlyPointDto>,
    peakHour24: Int?
) {
    val buckets = remember(hourly) {
        val labels = listOf("12a", "3a", "6a", "9a", "12p", "3p", "6p", "9p")
        (0 until 8).map { block ->
            val slice = hourly.filter { it.hour in (block * 3) until (block * 3 + 3) }
            Triple(labels[block], block, slice.sumOf { it.totalActivityCount })
        }
    }
    val maxVal = buckets.maxOfOrNull { it.third }?.coerceAtLeast(1) ?: 1
    val peakBlock = peakHour24?.let { it / 3 }
    val shape = RoundedCornerShape(16.dp)

    Card(
        modifier = Modifier
            .fillMaxWidth()
            .border(1.dp, MaterialTheme.colorScheme.outline, shape),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        elevation = CardDefaults.cardElevation(defaultElevation = 0.dp),
        shape = shape
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = stringResource(R.string.analytics_peak_hours_title),
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                    Text(
                        text = stringResource(R.string.analytics_peak_hours_subtitle),
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                if (peakHour24 != null) {
                    Surface(
                        shape = RoundedCornerShape(8.dp),
                        color = MaterialTheme.colorScheme.surfaceVariant,
                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
                    ) {
                        Text(
                            text = stringResource(R.string.analytics_peak_badge, formatHour12(peakHour24)),
                            style = MaterialTheme.typography.labelSmall.copy(fontFeatureSettings = "tnum"),
                            fontWeight = FontWeight.SemiBold,
                            color = MaterialTheme.colorScheme.onSurface,
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                            maxLines = 1,
                            softWrap = false
                        )
                    }
                }
            }

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(110.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.Bottom
            ) {
                buckets.forEach { (label, blockIdx, count) ->
                    val frac = if (count > 0) (count.toFloat() / maxVal).coerceIn(0.08f, 1f) else 0.03f
                    val isPeak = count > 0 && blockIdx == peakBlock
                    Column(
                        modifier = Modifier.weight(1f).fillMaxHeight(),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.Bottom
                    ) {
                        if (count > 0) {
                            Text(
                                text = count.toString(),
                                style = MaterialTheme.typography.labelSmall.copy(fontFeatureSettings = "tnum"),
                                color = if (isPeak) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant,
                                fontWeight = if (isPeak) FontWeight.SemiBold else FontWeight.Normal,
                                maxLines = 1
                            )
                        }
                        Spacer(modifier = Modifier.height(3.dp))
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .weight(1f),
                            contentAlignment = Alignment.BottomCenter
                        ) {
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth(0.76f)
                                    .fillMaxHeight(frac)
                                    .clip(RoundedCornerShape(topStart = 4.dp, topEnd = 4.dp))
                                    .background(
                                        when {
                                            isPeak -> MaterialTheme.colorScheme.onSurface
                                            count > 0 -> MaterialTheme.colorScheme.onSurface.copy(alpha = 0.28f)
                                            else -> MaterialTheme.colorScheme.surfaceVariant
                                        }
                                    )
                            )
                        }
                        Spacer(modifier = Modifier.height(4.dp))
                        Text(
                            text = label,
                            style = MaterialTheme.typography.labelSmall.copy(fontFeatureSettings = "tnum"),
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            softWrap = false
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun WeekdayRhythmCard(weekdays: List<AnalyticsWeekdayPointDto>) {
    val maxVol = weekdays.maxOfOrNull { it.verifiedVolume }?.coerceAtLeast(1.0) ?: 1.0
    val shape = RoundedCornerShape(16.dp)

    Card(
        modifier = Modifier
            .fillMaxWidth()
            .border(1.dp, MaterialTheme.colorScheme.outline, shape),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        elevation = CardDefaults.cardElevation(defaultElevation = 0.dp),
        shape = shape
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Text(
                text = stringResource(R.string.analytics_weekday_title),
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.onSurface
            )
            weekdays.forEach { wd ->
                val frac = (wd.verifiedVolume / maxVol).toFloat().coerceIn(0f, 1f)
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Text(
                        text = weekdayShortName(wd.weekday),
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.width(34.dp),
                        maxLines = 1
                    )
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .height(6.dp)
                            .clip(RoundedCornerShape(3.dp))
                            .background(MaterialTheme.colorScheme.surfaceVariant)
                    ) {
                        if (frac > 0f) {
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth(frac)
                                    .fillMaxHeight()
                                    .clip(RoundedCornerShape(3.dp))
                                    .background(
                                        if (wd.verifiedVolume == maxVol && wd.verifiedVolume > 0) {
                                            MaterialTheme.colorScheme.onSurface
                                        } else {
                                            MaterialTheme.colorScheme.onSurface.copy(alpha = 0.35f)
                                        }
                                    )
                            )
                        }
                    }
                    Text(
                        text = "${formatCleanBdt(wd.verifiedVolume)} · ${wd.count + wd.ordersCount}",
                        style = MaterialTheme.typography.labelSmall.copy(fontFeatureSettings = "tnum"),
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        textAlign = TextAlign.End,
                        modifier = Modifier.widthIn(min = 84.dp)
                    )
                }
            }
        }
    }
}

@Composable
private fun ProviderBreakdownCard(providers: List<AnalyticsProviderShareDto>) {
    val shape = RoundedCornerShape(16.dp)
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .border(1.dp, MaterialTheme.colorScheme.outline, shape),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        elevation = CardDefaults.cardElevation(defaultElevation = 0.dp),
        shape = shape
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text(
                text = stringResource(R.string.analytics_providers_title),
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.onSurface
            )
            providers.forEach { p ->
                val frac = (p.sharePct / 100.0).toFloat().coerceIn(0f, 1f)
                Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            ProviderDot(provider = p.provider, size = 8.dp)
                            Text(
                                text = providerDisplayName(p.provider),
                                style = MaterialTheme.typography.bodyMedium,
                                fontWeight = FontWeight.Medium,
                                color = MaterialTheme.colorScheme.onSurface
                            )
                        }
                        Text(
                            text = "${formatCleanBdt(p.verifiedVolume)} · ${String.format(Locale.US, "%.1f", p.sharePct)}%",
                            style = MaterialTheme.typography.labelMedium.copy(fontFeatureSettings = "tnum"),
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(5.dp)
                            .clip(RoundedCornerShape(3.dp))
                            .background(MaterialTheme.colorScheme.surfaceVariant)
                    ) {
                        if (frac > 0f) {
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth(frac)
                                    .fillMaxHeight()
                                    .clip(RoundedCornerShape(3.dp))
                                    .background(OrbitSemanticColors.providerColor(p.provider))
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ProjectBreakdownCard(projects: List<AnalyticsProjectShareDto>) {
    val shape = RoundedCornerShape(16.dp)
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .border(1.dp, MaterialTheme.colorScheme.outline, shape),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        elevation = CardDefaults.cardElevation(defaultElevation = 0.dp),
        shape = shape
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Text(
                text = stringResource(R.string.analytics_projects_title),
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.onSurface
            )
            projects.forEach { proj ->
                val frac = (proj.sharePct / 100.0).toFloat().coerceIn(0f, 1f)
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = proj.projectName,
                            style = MaterialTheme.typography.bodyMedium,
                            fontWeight = FontWeight.Medium,
                            color = MaterialTheme.colorScheme.onSurface,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f).padding(end = 8.dp)
                        )
                        Text(
                            text = "${formatCleanBdt(proj.verifiedVolume)} · ${proj.verifiedCount}",
                            style = MaterialTheme.typography.labelMedium.copy(fontFeatureSettings = "tnum"),
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(5.dp)
                            .clip(RoundedCornerShape(3.dp))
                            .background(MaterialTheme.colorScheme.surfaceVariant)
                    ) {
                        if (frac > 0f) {
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth(frac)
                                    .fillMaxHeight()
                                    .clip(RoundedCornerShape(3.dp))
                                    .background(MaterialTheme.colorScheme.onSurface.copy(alpha = 0.7f))
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun MonthlyHistoryChartAndListCard(
    months: List<AnalyticsMonthlyPointDto>,
    selectedMonthKey: String?,
    onMonthClick: (String) -> Unit
) {
    val maxVol = months.maxOfOrNull { it.verifiedVolume }?.coerceAtLeast(1.0) ?: 1.0
    val shape = RoundedCornerShape(16.dp)
    val recentDesc = remember(months) { months.sortedByDescending { it.month } }

    Card(
        modifier = Modifier
            .fillMaxWidth()
            .border(1.dp, MaterialTheme.colorScheme.outline, shape),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        elevation = CardDefaults.cardElevation(defaultElevation = 0.dp),
        shape = shape
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    text = stringResource(R.string.analytics_monthly_chart_title),
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.onSurface
                )
                Text(
                    text = stringResource(R.string.analytics_monthly_chart_hint),
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }

            // Horizontal scrollable bar chart of 12 months
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(110.dp)
                    .horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.Bottom
            ) {
                months.forEach { m ->
                    val frac = if (m.verifiedVolume > 0) (m.verifiedVolume / maxVol).toFloat().coerceIn(0.08f, 1f) else 0.03f
                    val isSelected = selectedMonthKey == m.month
                    Column(
                        modifier = Modifier
                            .width(34.dp)
                            .fillMaxHeight()
                            .clip(RoundedCornerShape(6.dp))
                            .clickable { onMonthClick(m.month) },
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.Bottom
                    ) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .weight(1f),
                            contentAlignment = Alignment.BottomCenter
                        ) {
                            Box(
                                modifier = Modifier
                                    .width(20.dp)
                                    .fillMaxHeight(frac)
                                    .clip(RoundedCornerShape(topStart = 4.dp, topEnd = 4.dp))
                                    .background(
                                        when {
                                            isSelected -> MaterialTheme.colorScheme.onSurface
                                            m.verifiedVolume > 0 -> StatusGreen.copy(alpha = 0.72f)
                                            else -> MaterialTheme.colorScheme.surfaceVariant
                                        }
                                    )
                            )
                        }
                        Spacer(modifier = Modifier.height(4.dp))
                        Text(
                            text = formatMonthShort(m.month),
                            style = MaterialTheme.typography.labelSmall.copy(fontFeatureSettings = "tnum"),
                            color = if (isSelected) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant,
                            fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Normal,
                            maxLines = 1,
                            softWrap = false
                        )
                    }
                }
            }

            HorizontalDivider(thickness = 1.dp, color = MaterialTheme.colorScheme.outline)

            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                recentDesc.forEach { m ->
                    val isSelected = selectedMonthKey == m.month
                    Surface(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .border(
                                width = if (isSelected) 1.5.dp else 1.dp,
                                color = if (isSelected) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.outline,
                                shape = RoundedCornerShape(12.dp)
                            )
                            .clickable { onMonthClick(m.month) },
                        color = if (isSelected) MaterialTheme.colorScheme.surfaceVariant else MaterialTheme.colorScheme.surface,
                        shape = RoundedCornerShape(12.dp)
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column(modifier = Modifier.weight(1f).padding(end = 8.dp)) {
                                Text(
                                    text = formatMonthLabel(m.month),
                                    style = MaterialTheme.typography.bodyMedium,
                                    fontWeight = FontWeight.SemiBold,
                                    color = MaterialTheme.colorScheme.onSurface
                                )
                                Text(
                                    text = stringResource(
                                        R.string.analytics_monthly_meta,
                                        m.verifiedCount,
                                        m.ordersCount,
                                        formatCleanBdt(m.dailyAvgVolume)
                                    ),
                                    style = MaterialTheme.typography.labelSmall.copy(fontFeatureSettings = "tnum"),
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(4.dp)
                            ) {
                                Text(
                                    text = formatCleanBdt(m.verifiedVolume),
                                    style = MaterialTheme.typography.titleMedium.copy(fontFeatureSettings = "tnum"),
                                    fontWeight = FontWeight.SemiBold,
                                    color = if (m.verifiedVolume > 0) OrbitSemanticColors.statusGreen else MaterialTheme.colorScheme.onSurfaceVariant
                                )
                                Icon(
                                    imageVector = Icons.Default.ChevronRight,
                                    contentDescription = null,
                                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                    modifier = Modifier.size(16.dp)
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun DailyHistoryChartAndListCard(
    days: List<AnalyticsDailyPointDto>,
    periodLabel: String
) {
    val maxVol = days.maxOfOrNull { it.verifiedVolume }?.coerceAtLeast(1.0) ?: 1.0
    val daysDesc = remember(days) { days.sortedByDescending { it.date } }
    val shape = RoundedCornerShape(16.dp)

    Card(
        modifier = Modifier
            .fillMaxWidth()
            .border(1.dp, MaterialTheme.colorScheme.outline, shape),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        elevation = CardDefaults.cardElevation(defaultElevation = 0.dp),
        shape = shape
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text(
                text = "${stringResource(R.string.analytics_daily_chart_title)} · $periodLabel",
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.onSurface,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(86.dp),
                horizontalArrangement = Arrangement.spacedBy(2.dp),
                verticalAlignment = Alignment.Bottom
            ) {
                days.forEach { d ->
                    val frac = if (d.verifiedVolume > 0) (d.verifiedVolume / maxVol).toFloat().coerceIn(0.10f, 1f) else 0.04f
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .fillMaxHeight(),
                        contentAlignment = Alignment.BottomCenter
                    ) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .fillMaxHeight(frac)
                                .clip(RoundedCornerShape(topStart = 2.dp, topEnd = 2.dp))
                                .background(
                                    if (d.verifiedVolume > 0) {
                                        MaterialTheme.colorScheme.onSurface
                                    } else {
                                        MaterialTheme.colorScheme.surfaceVariant
                                    }
                                )
                        )
                    }
                }
            }

            HorizontalDivider(thickness = 1.dp, color = MaterialTheme.colorScheme.outline)

            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                daysDesc.filter { it.verifiedCount > 0 || it.ordersCount > 0 || it.unclaimedCount > 0 }
                    .ifEmpty { daysDesc.take(7) }
                    .forEach { d ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column(modifier = Modifier.weight(1f).padding(end = 8.dp)) {
                                Text(
                                    text = formatDateLabel(d.date),
                                    style = MaterialTheme.typography.bodyMedium.copy(fontFeatureSettings = "tnum"),
                                    fontWeight = FontWeight.Medium,
                                    color = MaterialTheme.colorScheme.onSurface
                                )
                                val meta = buildString {
                                    append(stringResource(R.string.analytics_daily_meta, d.verifiedCount, d.ordersCount))
                                    if (d.unclaimedCount > 0) {
                                        append(" · ")
                                        append(stringResource(R.string.analytics_daily_unclaimed, d.unclaimedCount))
                                    }
                                }
                                Text(
                                    text = meta,
                                    style = MaterialTheme.typography.labelSmall.copy(fontFeatureSettings = "tnum"),
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                            Text(
                                text = formatCleanBdt(d.verifiedVolume),
                                style = MaterialTheme.typography.titleMedium.copy(fontFeatureSettings = "tnum"),
                                fontWeight = FontWeight.SemiBold,
                                color = if (d.verifiedVolume > 0) OrbitSemanticColors.statusGreen else MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
            }
        }
    }
}

@Composable
private fun HistoryExplorerControls(
    state: AnalyticsUiState,
    onSourceChange: (String) -> Unit,
    onSearchChange: (String) -> Unit,
    onStatusChange: (String?) -> Unit,
    onProviderChange: (String?) -> Unit
) {
    val sources = listOf(
        "payments" to R.string.analytics_history_source_payments,
        "sms" to R.string.analytics_history_source_sms
    )
    val statuses = if (state.historySource == "payments") {
        listOf(
            null to R.string.common_all,
            "VERIFIED" to R.string.status_verified,
            "MANUAL_REVIEW" to R.string.analytics_filter_manual_review,
            "REJECTED" to R.string.analytics_filter_rejected
        )
    } else {
        listOf(
            null to R.string.common_all,
            "VERIFIED" to R.string.status_verified,
            "UNCLAIMED" to R.string.status_unclaimed
        )
    }
    val providers = listOf(
        null to R.string.common_all,
        "BKASH" to R.string.provider_bkash,
        "NAGAD" to R.string.provider_nagad,
        "ROCKET" to R.string.provider_rocket,
        "UPAY" to R.string.provider_upay,
        "CELLFIN" to R.string.provider_cellfin
    )

    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            sources.forEach { (key, labelRes) ->
                val selected = state.historySource == key
                FilterChip(
                    selected = selected,
                    onClick = { onSourceChange(key) },
                    label = {
                        Text(
                            text = stringResource(labelRes),
                            style = MaterialTheme.typography.labelMedium,
                            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal
                        )
                    },
                    colors = FilterChipDefaults.filterChipColors(
                        selectedContainerColor = MaterialTheme.colorScheme.onSurface,
                        selectedLabelColor = MaterialTheme.colorScheme.surface
                    ),
                    shape = RoundedCornerShape(10.dp)
                )
            }
        }

        OutlinedTextField(
            value = state.historySearchQuery,
            onValueChange = onSearchChange,
            placeholder = {
                Text(
                    text = stringResource(R.string.analytics_history_search_hint),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            },
            leadingIcon = {
                Icon(
                    imageVector = Icons.Default.Search,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.size(18.dp)
                )
            },
            trailingIcon = {
                if (state.historySearchQuery.isNotEmpty()) {
                    IconButton(onClick = { onSearchChange("") }, modifier = Modifier.size(40.dp)) {
                        Icon(
                            imageVector = Icons.Default.Close,
                            contentDescription = stringResource(R.string.common_clear),
                            tint = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                }
            },
            singleLine = true,
            shape = RoundedCornerShape(12.dp),
            colors = OutlinedTextFieldDefaults.colors(
                focusedBorderColor = MaterialTheme.colorScheme.onSurface,
                unfocusedBorderColor = MaterialTheme.colorScheme.outline,
                focusedContainerColor = MaterialTheme.colorScheme.surface,
                unfocusedContainerColor = MaterialTheme.colorScheme.surface
            ),
            modifier = Modifier.fillMaxWidth()
        )

        LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            items(statuses, key = { "st_${it.first ?: "ALL"}" }) { (valKey, labelRes) ->
                val selected = state.historyStatusFilter == valKey
                FilterChip(
                    selected = selected,
                    onClick = { onStatusChange(valKey) },
                    label = { Text(stringResource(labelRes), style = MaterialTheme.typography.labelSmall) },
                    shape = RoundedCornerShape(8.dp)
                )
            }
            items(providers.drop(1), key = { "pr_${it.first}" }) { (valKey, labelRes) ->
                val selected = state.historyProviderFilter == valKey
                FilterChip(
                    selected = selected,
                    onClick = { onProviderChange(valKey) },
                    label = { Text(stringResource(labelRes), style = MaterialTheme.typography.labelSmall) },
                    shape = RoundedCornerShape(8.dp)
                )
            }
        }

        Text(
            text = stringResource(
                R.string.analytics_history_summary,
                state.historyTotal,
                formatCleanBdt(state.historyVerifiedVolume),
                state.historyVerifiedCount
            ),
            style = MaterialTheme.typography.labelMedium.copy(fontFeatureSettings = "tnum"),
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
    }
}

@Composable
private fun AnalyticsHistoryRow(
    item: AnalyticsHistoryItemDto,
    onClick: () -> Unit
) {
    val shape = RoundedCornerShape(14.dp)
    val epochMs = remember(item.eventAt) { parseIsoEpochMs(item.eventAt) }
    val (statusLabel, statusFg, statusBg) = intentStatusBadgeColors(item.status)
    val isVerified = item.status.equals("VERIFIED", ignoreCase = true) ||
        item.status.equals("MANUAL_VERIFIED", ignoreCase = true)

    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .clip(shape)
            .border(1.dp, MaterialTheme.colorScheme.outline, shape)
            .clickable(onClick = onClick),
        color = MaterialTheme.colorScheme.surface,
        shape = shape
    ) {
        Column(
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(
                    modifier = Modifier.weight(1f).padding(end = 6.dp),
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    item.projectName?.takeIf { it.isNotBlank() }?.let { proj ->
                        ProjectTagChip(projectName = proj, modifier = Modifier.widthIn(max = 124.dp))
                    }
                    item.provider?.takeIf { it.isNotBlank() }?.let { prov ->
                        Surface(
                            shape = RoundedCornerShape(8.dp),
                            color = MaterialTheme.colorScheme.surfaceVariant,
                            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 7.dp, vertical = 3.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(4.dp)
                            ) {
                                ProviderDot(provider = prov, size = 6.dp)
                                Text(
                                    text = providerDisplayName(prov),
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurface,
                                    maxLines = 1,
                                    softWrap = false
                                )
                            }
                        }
                    }
                }
                TriggerTimeBadge(epochMs = epochMs)
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = item.title.ifBlank { item.externalRefId },
                    style = MaterialTheme.typography.bodyLarge.copy(fontFeatureSettings = "tnum"),
                    fontWeight = FontWeight.Medium,
                    color = MaterialTheme.colorScheme.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f).padding(end = 10.dp)
                )
                Text(
                    text = formatCleanBdt(item.amount),
                    style = MaterialTheme.typography.titleMedium.copy(fontFeatureSettings = "tnum"),
                    fontWeight = FontWeight.SemiBold,
                    color = if (isVerified) OrbitSemanticColors.statusGreen else MaterialTheme.colorScheme.onSurface
                )
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = item.subtitle.ifBlank { item.externalRefId },
                    style = MaterialTheme.typography.bodySmall.copy(fontFeatureSettings = "tnum"),
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f).padding(end = 8.dp)
                )
                Surface(shape = RoundedCornerShape(6.dp), color = statusBg) {
                    Text(
                        text = statusLabel,
                        style = MaterialTheme.typography.labelSmall,
                        fontWeight = FontWeight.Medium,
                        color = statusFg,
                        maxLines = 1,
                        modifier = Modifier.padding(horizontal = 7.dp, vertical = 3.dp)
                    )
                }
            }
        }
    }
}

@Composable
private fun AnalyticsHistoryDetailSheet(
    item: AnalyticsHistoryItemDto,
    onCopyTrx: (String) -> Unit
) {
    val eventMs = remember(item.eventAt) { parseIsoEpochMs(item.eventAt) }
    val verifiedMs = remember(item.verifiedAt) { parseIsoEpochMs(item.verifiedAt) }
    val (statusLabel, statusFg, statusBg) = intentStatusBadgeColors(item.status)

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 20.dp)
            .padding(bottom = 32.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.Top
        ) {
            Column(modifier = Modifier.weight(1f).padding(end = 10.dp)) {
                Text(
                    text = item.title.ifBlank { item.externalRefId },
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.onSurface
                )
                Text(
                    text = eventMs?.let { formatFullTimestamp(it) } ?: item.eventAt,
                    style = MaterialTheme.typography.labelMedium.copy(fontFeatureSettings = "tnum"),
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
            Text(
                text = formatCleanBdt(item.amount),
                style = MaterialTheme.typography.headlineMedium.copy(fontFeatureSettings = "tnum"),
                fontWeight = FontWeight.SemiBold,
                color = OrbitSemanticColors.statusGreen
            )
        }

        Surface(shape = RoundedCornerShape(8.dp), color = statusBg) {
            Text(
                text = statusLabel,
                style = MaterialTheme.typography.labelMedium,
                fontWeight = FontWeight.SemiBold,
                color = statusFg,
                modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
            )
        }

        HorizontalDivider(thickness = 1.dp, color = MaterialTheme.colorScheme.outline)

        DetailRow(stringResource(R.string.analytics_detail_reference), item.externalRefId)
        item.projectName?.takeIf { it.isNotBlank() }?.let { DetailRow("Project", it) }
        item.provider?.takeIf { it.isNotBlank() }?.let { DetailRow("Provider", providerDisplayName(it)) }
        item.trxId?.takeIf { it.isNotBlank() }?.let { DetailRow("TrxID", it, mono = true) }
        item.senderNumber?.takeIf { it.isNotBlank() }?.let { DetailRow(stringResource(R.string.analytics_detail_sender), it, mono = true) }
        item.receiverNumber?.takeIf { it.isNotBlank() }?.let { DetailRow(stringResource(R.string.analytics_detail_receiver), it, mono = true) }
        item.resolutionSource?.takeIf { it.isNotBlank() }?.let { DetailRow(stringResource(R.string.analytics_detail_resolution), it) }
        verifiedMs?.let { DetailRow(stringResource(R.string.analytics_detail_verified_at), formatFullTimestamp(it)) }

        item.rawSms?.takeIf { it.isNotBlank() }?.let { sms ->
            Text(
                text = stringResource(R.string.analytics_detail_raw_sms),
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            Surface(
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, MaterialTheme.colorScheme.outline, RoundedCornerShape(10.dp)),
                color = MaterialTheme.colorScheme.surfaceVariant,
                shape = RoundedCornerShape(10.dp)
            ) {
                SelectionContainer {
                    Text(
                        text = sms,
                        style = MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace),
                        color = MaterialTheme.colorScheme.onSurface,
                        modifier = Modifier.padding(12.dp)
                    )
                }
            }
        }

        item.trxId?.takeIf { it.isNotBlank() }?.let { trx ->
            Button(
                onClick = { onCopyTrx(trx) },
                shape = RoundedCornerShape(12.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = MaterialTheme.colorScheme.primary,
                    contentColor = MaterialTheme.colorScheme.onPrimary
                ),
                modifier = Modifier.fillMaxWidth().height(46.dp)
            ) {
                Icon(Icons.Default.ContentCopy, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(modifier = Modifier.width(8.dp))
                Text(stringResource(R.string.analytics_detail_copy_trx))
            }
        }
    }
}

@Composable
private fun DetailRow(label: String, value: String, mono: Boolean = false) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.Top
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(end = 12.dp)
        )
        Text(
            text = value,
            style = if (mono) {
                MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace, fontFeatureSettings = "tnum")
            } else {
                MaterialTheme.typography.bodySmall.copy(fontFeatureSettings = "tnum")
            },
            fontWeight = FontWeight.Medium,
            color = MaterialTheme.colorScheme.onSurface,
            textAlign = TextAlign.End
        )
    }
}

@Composable
private fun LoadingSurfaceCard() {
    val shape = RoundedCornerShape(16.dp)
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(180.dp)
            .clip(shape)
            .background(MaterialTheme.colorScheme.surface)
            .border(1.dp, MaterialTheme.colorScheme.outline, shape),
        contentAlignment = Alignment.Center
    ) {
        CircularProgressIndicator(
            modifier = Modifier.size(26.dp),
            strokeWidth = 2.5.dp,
            color = MaterialTheme.colorScheme.onSurface
        )
    }
}

@Composable
private fun ErrorRetryCard(message: String, onRetry: () -> Unit) {
    val shape = RoundedCornerShape(16.dp)
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .border(1.dp, MaterialTheme.colorScheme.outline, shape),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        elevation = CardDefaults.cardElevation(defaultElevation = 0.dp),
        shape = shape
    ) {
        Column(
            modifier = Modifier.padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Text(
                text = stringResource(R.string.analytics_error_title),
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.onSurface
            )
            Text(
                text = message,
                style = MaterialTheme.typography.bodySmall,
                color = StatusAmber,
                textAlign = TextAlign.Center
            )
            OutlinedButton(onClick = onRetry, shape = RoundedCornerShape(10.dp)) {
                Text(stringResource(R.string.analytics_retry))
            }
        }
    }
}

@Composable
private fun QuietEmptyCard(message: String) {
    val shape = RoundedCornerShape(16.dp)
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(MaterialTheme.colorScheme.surface)
            .border(1.dp, MaterialTheme.colorScheme.outline, shape)
            .padding(24.dp),
        contentAlignment = Alignment.Center
    ) {
        Text(
            text = message,
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center
        )
    }
}

@Composable
private fun periodDisplayLabel(period: String, monthKey: String?): String {
    return when (period) {
        "this_month" -> stringResource(R.string.analytics_period_this_month)
        "last_month" -> stringResource(R.string.analytics_period_last_month)
        "last_30d" -> stringResource(R.string.analytics_period_30d)
        "last_90d" -> stringResource(R.string.analytics_period_90d)
        "all_time" -> stringResource(R.string.analytics_period_all_time)
        "month" -> monthKey?.let { formatMonthLabel(it) } ?: stringResource(R.string.analytics_period_this_month)
        else -> monthKey ?: period
    }
}

private fun formatDecimal(value: Double): String {
    val nf = NumberFormat.getNumberInstance(Locale.US)
    nf.minimumFractionDigits = 0
    nf.maximumFractionDigits = 1
    return nf.format(value)
}

private fun formatMonthLabel(yearMonth: String): String {
    return runCatching {
        val inFmt = SimpleDateFormat("yyyy-MM", Locale.US).apply { timeZone = TimeZone.getTimeZone("Asia/Dhaka") }
        val outFmt = SimpleDateFormat("MMM yyyy", Locale.getDefault()).apply { timeZone = TimeZone.getTimeZone("Asia/Dhaka") }
        val d = inFmt.parse(yearMonth) ?: return yearMonth
        outFmt.format(d)
    }.getOrDefault(yearMonth)
}

private fun formatMonthShort(yearMonth: String): String {
    return runCatching {
        val inFmt = SimpleDateFormat("yyyy-MM", Locale.US).apply { timeZone = TimeZone.getTimeZone("Asia/Dhaka") }
        val outFmt = SimpleDateFormat("MMM", Locale.US).apply { timeZone = TimeZone.getTimeZone("Asia/Dhaka") }
        val d = inFmt.parse(yearMonth) ?: return yearMonth.takeLast(2)
        outFmt.format(d)
    }.getOrDefault(yearMonth.takeLast(2))
}

private fun formatDateLabel(dateKey: String): String {
    return runCatching {
        val inFmt = SimpleDateFormat("yyyy-MM-dd", Locale.US).apply { timeZone = TimeZone.getTimeZone("Asia/Dhaka") }
        val outFmt = SimpleDateFormat("dd MMM yyyy", Locale.getDefault()).apply { timeZone = TimeZone.getTimeZone("Asia/Dhaka") }
        val d = inFmt.parse(dateKey) ?: return dateKey
        outFmt.format(d)
    }.getOrDefault(dateKey)
}

private fun formatHour12(hour24: Int): String {
    val h = ((hour24 % 24) + 24) % 24
    val suffix = if (h < 12) "AM" else "PM"
    val h12 = when {
        h == 0 -> 12
        h > 12 -> h - 12
        else -> h
    }
    return "$h12:00 $suffix"
}

private fun weekdayName(day: Int): String = when (day) {
    0 -> "Sunday"
    1 -> "Monday"
    2 -> "Tuesday"
    3 -> "Wednesday"
    4 -> "Thursday"
    5 -> "Friday"
    6 -> "Saturday"
    else -> "—"
}

private fun weekdayShortName(day: Int): String = when (day) {
    0 -> "Sun"
    1 -> "Mon"
    2 -> "Tue"
    3 -> "Wed"
    4 -> "Thu"
    5 -> "Fri"
    6 -> "Sat"
    else -> "—"
}
