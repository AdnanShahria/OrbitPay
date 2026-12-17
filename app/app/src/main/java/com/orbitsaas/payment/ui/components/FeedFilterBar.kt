package com.orbitsaas.payment.ui.components

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowDownward
import androidx.compose.material.icons.filled.ArrowUpward
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material.icons.filled.FilterListOff
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DatePickerDefaults
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.DateRangePicker
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDateRangePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.orbitsaas.payment.R
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.TimeZone

enum class DateFilterPreset {
    ALL,
    TODAY,
    LAST_7_DAYS,
    CUSTOM
}

enum class FeedSortOrder {
    NEWEST,
    OLDEST
}

@Immutable
data class FeedFilterState(
    val preset: DateFilterPreset = DateFilterPreset.ALL,
    val sortOrder: FeedSortOrder = FeedSortOrder.NEWEST,
    val customStartMs: Long? = null,
    val customEndMs: Long? = null
) {
    val isActive: Boolean
        get() = preset != DateFilterPreset.ALL || sortOrder != FeedSortOrder.NEWEST
}

@Composable
fun rememberFeedFilterState(): Pair<FeedFilterState, (FeedFilterState) -> Unit> {
    var presetName by rememberSaveable { mutableStateOf(DateFilterPreset.ALL.name) }
    var sortName by rememberSaveable { mutableStateOf(FeedSortOrder.NEWEST.name) }
    var customStart by rememberSaveable { mutableStateOf<Long?>(null) }
    var customEnd by rememberSaveable { mutableStateOf<Long?>(null) }

    val state = FeedFilterState(
        preset = DateFilterPreset.entries.firstOrNull { it.name == presetName } ?: DateFilterPreset.ALL,
        sortOrder = FeedSortOrder.entries.firstOrNull { it.name == sortName } ?: FeedSortOrder.NEWEST,
        customStartMs = customStart,
        customEndMs = customEnd
    )

    val update: (FeedFilterState) -> Unit = { next ->
        presetName = next.preset.name
        sortName = next.sortOrder.name
        customStart = next.customStartMs
        customEnd = next.customEndMs
    }

    return state to update
}

/**
 * Filters and sorts feed items using local calendar day bounds for presets and custom date ranges.
 */
fun <T> filterAndSortFeedItems(
    items: List<T>,
    filter: FeedFilterState,
    timestampSelector: (T) -> Long?
): List<T> {
    if (items.isEmpty()) return emptyList()

    val (rangeStartMs, rangeEndMs) = resolveFilterBounds(filter)
    val filtered = if (rangeStartMs == null && rangeEndMs == null) {
        items
    } else {
        items.filter { item ->
            val ts = timestampSelector(item) ?: return@filter false
            val afterStart = rangeStartMs == null || ts >= rangeStartMs
            val beforeEnd = rangeEndMs == null || ts <= rangeEndMs
            afterStart && beforeEnd
        }
    }

    return when (filter.sortOrder) {
        FeedSortOrder.NEWEST -> filtered.sortedByDescending { timestampSelector(it) ?: Long.MIN_VALUE }
        FeedSortOrder.OLDEST -> filtered.sortedBy { timestampSelector(it) ?: Long.MAX_VALUE }
    }
}

private fun resolveFilterBounds(filter: FeedFilterState): Pair<Long?, Long?> {
    return when (filter.preset) {
        DateFilterPreset.ALL -> null to null
        DateFilterPreset.TODAY -> {
            val cal = Calendar.getInstance()
            val start = localDayStart(cal)
            val end = localDayEnd(cal)
            start to end
        }
        DateFilterPreset.LAST_7_DAYS -> {
            val calEnd = Calendar.getInstance()
            val end = localDayEnd(calEnd)
            val calStart = Calendar.getInstance().apply {
                add(Calendar.DAY_OF_YEAR, -6)
            }
            val start = localDayStart(calStart)
            start to end
        }
        DateFilterPreset.CUSTOM -> {
            val s = filter.customStartMs
            val e = filter.customEndMs ?: s?.let { localDayEndForEpoch(it) }
            s to e
        }
    }
}

private fun localDayStart(source: Calendar): Long {
    val c = source.clone() as Calendar
    c.set(Calendar.HOUR_OF_DAY, 0)
    c.set(Calendar.MINUTE, 0)
    c.set(Calendar.SECOND, 0)
    c.set(Calendar.MILLISECOND, 0)
    return c.timeInMillis
}

private fun localDayEnd(source: Calendar): Long {
    val c = source.clone() as Calendar
    c.set(Calendar.HOUR_OF_DAY, 23)
    c.set(Calendar.MINUTE, 59)
    c.set(Calendar.SECOND, 59)
    c.set(Calendar.MILLISECOND, 999)
    return c.timeInMillis
}

private fun localDayEndForEpoch(epochMs: Long): Long {
    val c = Calendar.getInstance().apply { timeInMillis = epochMs }
    return localDayEnd(c)
}

private fun utcDateMillisToLocalBounds(utcMillis: Long, endOfDay: Boolean): Long {
    val utcCal = Calendar.getInstance(TimeZone.getTimeZone("UTC")).apply {
        timeInMillis = utcMillis
    }
    val localCal = Calendar.getInstance().apply {
        set(Calendar.YEAR, utcCal.get(Calendar.YEAR))
        set(Calendar.MONTH, utcCal.get(Calendar.MONTH))
        set(Calendar.DAY_OF_MONTH, utcCal.get(Calendar.DAY_OF_MONTH))
    }
    return if (endOfDay) localDayEnd(localCal) else localDayStart(localCal)
}

private fun localEpochToUtcDateMillis(localMillis: Long): Long {
    val localCal = Calendar.getInstance().apply { timeInMillis = localMillis }
    val utcCal = Calendar.getInstance(TimeZone.getTimeZone("UTC")).apply {
        clear()
        set(Calendar.YEAR, localCal.get(Calendar.YEAR))
        set(Calendar.MONTH, localCal.get(Calendar.MONTH))
        set(Calendar.DAY_OF_MONTH, localCal.get(Calendar.DAY_OF_MONTH))
    }
    return utcCal.timeInMillis
}

private fun formatDateRangeChipLabel(startMs: Long?, endMs: Long?): String {
    if (startMs == null) return ""
    val fmt = SimpleDateFormat("d MMM", Locale.getDefault())
    val startStr = fmt.format(Date(startMs))
    val endStr = endMs?.let { fmt.format(Date(it)) }
    return if (endStr.isNullOrBlank() || endStr == startStr) {
        startStr
    } else {
        "$startStr – $endStr"
    }
}

/**
 * Spring-animated filter & sort strip inspired by BoardUI surfaces and Transitions.dev pill physics.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FeedDateSortFilterBar(
    filterState: FeedFilterState,
    totalCount: Int,
    filteredCount: Int,
    onFilterChange: (FeedFilterState) -> Unit,
    modifier: Modifier = Modifier
) {
    var showDatePicker by remember { mutableStateOf(false) }

    val customRangeLabel = remember(filterState.customStartMs, filterState.customEndMs) {
        formatDateRangeChipLabel(filterState.customStartMs, filterState.customEndMs)
    }

    Column(
        modifier = modifier
            .fillMaxWidth()
            .animateContentSize(
                animationSpec = spring(
                    dampingRatio = Spring.DampingRatioNoBouncy,
                    stiffness = Spring.StiffnessMediumLow
                )
            ),
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Surface(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(14.dp),
            color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f),
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.78f))
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 6.dp, vertical = 5.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(
                    modifier = Modifier
                        .weight(1f)
                        .horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    FilterPresetPill(
                        label = stringResource(R.string.feed_filter_all),
                        selected = filterState.preset == DateFilterPreset.ALL,
                        onClick = {
                            onFilterChange(
                                filterState.copy(
                                    preset = DateFilterPreset.ALL,
                                    customStartMs = null,
                                    customEndMs = null
                                )
                            )
                        }
                    )
                    FilterPresetPill(
                        label = stringResource(R.string.feed_filter_today),
                        selected = filterState.preset == DateFilterPreset.TODAY,
                        onClick = {
                            val nextPreset = if (filterState.preset == DateFilterPreset.TODAY) {
                                DateFilterPreset.ALL
                            } else {
                                DateFilterPreset.TODAY
                            }
                            onFilterChange(filterState.copy(preset = nextPreset))
                        }
                    )
                    FilterPresetPill(
                        label = stringResource(R.string.feed_filter_last_7_days),
                        selected = filterState.preset == DateFilterPreset.LAST_7_DAYS,
                        onClick = {
                            val nextPreset = if (filterState.preset == DateFilterPreset.LAST_7_DAYS) {
                                DateFilterPreset.ALL
                            } else {
                                DateFilterPreset.LAST_7_DAYS
                            }
                            onFilterChange(filterState.copy(preset = nextPreset))
                        }
                    )
                    FilterPresetPill(
                        label = if (filterState.preset == DateFilterPreset.CUSTOM && customRangeLabel.isNotBlank()) {
                            customRangeLabel
                        } else {
                            stringResource(R.string.feed_filter_custom)
                        },
                        selected = filterState.preset == DateFilterPreset.CUSTOM,
                        leadingIcon = Icons.Default.DateRange,
                        trailingClearVisible = filterState.preset == DateFilterPreset.CUSTOM,
                        onTrailingClear = {
                            onFilterChange(
                                filterState.copy(
                                    preset = DateFilterPreset.ALL,
                                    customStartMs = null,
                                    customEndMs = null
                                )
                            )
                        },
                        onClick = { showDatePicker = true }
                    )
                }

                Spacer(modifier = Modifier.width(6.dp))
                Box(
                    modifier = Modifier
                        .width(1.dp)
                        .height(22.dp)
                        .background(MaterialTheme.colorScheme.outline.copy(alpha = 0.7f))
                )
                Spacer(modifier = Modifier.width(6.dp))

                SortOrderPill(
                    sortOrder = filterState.sortOrder,
                    onToggle = {
                        val nextOrder = if (filterState.sortOrder == FeedSortOrder.NEWEST) {
                            FeedSortOrder.OLDEST
                        } else {
                            FeedSortOrder.NEWEST
                        }
                        onFilterChange(filterState.copy(sortOrder = nextOrder))
                    }
                )
            }
        }

        AnimatedVisibility(
            visible = filterState.isActive && totalCount > 0,
            enter = fadeIn() + expandVertically(),
            exit = fadeOut() + shrinkVertically()
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 4.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = stringResource(R.string.feed_filter_summary_showing, filteredCount, totalCount),
                    style = MaterialTheme.typography.labelSmall.copy(fontFeatureSettings = "tnum"),
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    text = stringResource(R.string.feed_filter_reset),
                    style = MaterialTheme.typography.labelSmall,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.primary,
                    modifier = Modifier
                        .clip(RoundedCornerShape(6.dp))
                        .clickable { onFilterChange(FeedFilterState()) }
                        .padding(horizontal = 6.dp, vertical = 2.dp)
                )
            }
        }
    }

    if (showDatePicker) {
        val initialStartUtc = filterState.customStartMs?.let { localEpochToUtcDateMillis(it) }
        val initialEndUtc = filterState.customEndMs?.let { localEpochToUtcDateMillis(it) }
        val pickerState = rememberDateRangePickerState(
            initialSelectedStartDateMillis = initialStartUtc,
            initialSelectedEndDateMillis = initialEndUtc
        )

        DatePickerDialog(
            onDismissRequest = { showDatePicker = false },
            confirmButton = {
                Button(
                    onClick = {
                        val startUtc = pickerState.selectedStartDateMillis
                        if (startUtc != null) {
                            val endUtc = pickerState.selectedEndDateMillis ?: startUtc
                            onFilterChange(
                                filterState.copy(
                                    preset = DateFilterPreset.CUSTOM,
                                    customStartMs = utcDateMillisToLocalBounds(startUtc, endOfDay = false),
                                    customEndMs = utcDateMillisToLocalBounds(endUtc, endOfDay = true)
                                )
                            )
                        }
                        showDatePicker = false
                    },
                    enabled = pickerState.selectedStartDateMillis != null,
                    shape = RoundedCornerShape(10.dp)
                ) {
                    Text(stringResource(R.string.feed_filter_date_picker_apply))
                }
            },
            dismissButton = {
                TextButton(onClick = { showDatePicker = false }) {
                    Text(stringResource(R.string.common_cancel))
                }
            },
            colors = DatePickerDefaults.colors(
                containerColor = MaterialTheme.colorScheme.surface
            )
        ) {
            DateRangePicker(
                state = pickerState,
                title = {
                    Text(
                        text = stringResource(R.string.feed_filter_date_picker_title),
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.padding(start = 24.dp, end = 16.dp, top = 16.dp)
                    )
                },
                showModeToggle = false,
                modifier = Modifier.heightIn(max = 460.dp)
            )
        }
    }
}

@Composable
private fun FilterPresetPill(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
    leadingIcon: ImageVector? = null,
    trailingClearVisible: Boolean = false,
    onTrailingClear: () -> Unit = {}
) {
    val bgColor by animateColorAsState(
        targetValue = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surface,
        animationSpec = spring(stiffness = Spring.StiffnessMediumLow),
        label = "filter_pill_bg"
    )
    val fgColor by animateColorAsState(
        targetValue = if (selected) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurfaceVariant,
        animationSpec = spring(stiffness = Spring.StiffnessMediumLow),
        label = "filter_pill_fg"
    )
    val borderColor by animateColorAsState(
        targetValue = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outline.copy(alpha = 0.7f),
        animationSpec = spring(stiffness = Spring.StiffnessMediumLow),
        label = "filter_pill_border"
    )

    Surface(
        modifier = Modifier
            .heightIn(min = 32.dp)
            .clip(RoundedCornerShape(10.dp))
            .clickable(onClick = onClick),
        shape = RoundedCornerShape(10.dp),
        color = bgColor,
        border = BorderStroke(1.dp, borderColor)
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp)
        ) {
            if (leadingIcon != null) {
                Icon(
                    imageVector = leadingIcon,
                    contentDescription = null,
                    tint = fgColor,
                    modifier = Modifier.size(13.dp)
                )
            }
            Text(
                text = label,
                style = MaterialTheme.typography.labelMedium.copy(fontFeatureSettings = "tnum"),
                fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                color = fgColor,
                maxLines = 1,
                softWrap = false
            )
            if (trailingClearVisible) {
                Box(
                    modifier = Modifier
                        .size(16.dp)
                        .clip(CircleShape)
                        .background(MaterialTheme.colorScheme.onPrimary.copy(alpha = 0.22f))
                        .clickable(onClick = onTrailingClear),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = Icons.Default.Close,
                        contentDescription = stringResource(R.string.feed_filter_reset),
                        tint = fgColor,
                        modifier = Modifier.size(10.dp)
                    )
                }
            }
        }
    }
}

@Composable
private fun SortOrderPill(
    sortOrder: FeedSortOrder,
    onToggle: () -> Unit
) {
    val isOldest = sortOrder == FeedSortOrder.OLDEST
    val bgColor by animateColorAsState(
        targetValue = if (isOldest) {
            MaterialTheme.colorScheme.primary.copy(alpha = 0.14f)
        } else {
            MaterialTheme.colorScheme.surface
        },
        animationSpec = spring(stiffness = Spring.StiffnessMediumLow),
        label = "sort_pill_bg"
    )
    val fgColor by animateColorAsState(
        targetValue = if (isOldest) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface,
        animationSpec = spring(stiffness = Spring.StiffnessMediumLow),
        label = "sort_pill_fg"
    )
    val borderColor by animateColorAsState(
        targetValue = if (isOldest) {
            MaterialTheme.colorScheme.primary.copy(alpha = 0.45f)
        } else {
            MaterialTheme.colorScheme.outline.copy(alpha = 0.7f)
        },
        animationSpec = spring(stiffness = Spring.StiffnessMediumLow),
        label = "sort_pill_border"
    )

    Surface(
        modifier = Modifier
            .heightIn(min = 32.dp)
            .clip(RoundedCornerShape(10.dp))
            .clickable(onClick = onToggle),
        shape = RoundedCornerShape(10.dp),
        color = bgColor,
        border = BorderStroke(1.dp, borderColor)
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 9.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            Icon(
                imageVector = if (isOldest) Icons.Default.ArrowUpward else Icons.Default.ArrowDownward,
                contentDescription = null,
                tint = fgColor,
                modifier = Modifier.size(13.dp)
            )
            Text(
                text = stringResource(if (isOldest) R.string.feed_sort_oldest else R.string.feed_sort_newest),
                style = MaterialTheme.typography.labelMedium,
                fontWeight = FontWeight.SemiBold,
                color = fgColor,
                maxLines = 1,
                softWrap = false
            )
        }
    }
}

@Composable
fun FilteredEmptyFeedCard(
    totalCount: Int,
    onResetFilter: () -> Unit,
    modifier: Modifier = Modifier
) {
    val cardShape = RoundedCornerShape(16.dp)
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = cardShape,
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 20.dp, vertical = 24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Icon(
                imageVector = Icons.Default.FilterListOff,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.size(28.dp)
            )
            Text(
                text = stringResource(R.string.feed_filter_empty_title),
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.onSurface
            )
            Text(
                text = stringResource(R.string.feed_filter_empty_desc, totalCount),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            Spacer(modifier = Modifier.height(4.dp))
            OutlinedButton(
                onClick = onResetFilter,
                shape = RoundedCornerShape(10.dp),
                colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.primary)
            ) {
                Text(stringResource(R.string.feed_filter_reset))
            }
        }
    }
}
