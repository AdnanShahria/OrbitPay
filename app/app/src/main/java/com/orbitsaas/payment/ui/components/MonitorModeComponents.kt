package com.orbitsaas.payment.ui.components

import android.provider.Settings
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.filled.AdminPanelSettings
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Error
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material.icons.filled.SwapHoriz
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.orbitsaas.payment.R
import com.orbitsaas.payment.data.remote.MonitorMerchantSummaryDto
import com.orbitsaas.payment.ui.theme.OrbitSemanticColors
import com.orbitsaas.payment.ui.theme.StatusAmberBg
import com.orbitsaas.payment.ui.theme.StatusGrayBg
import com.orbitsaas.payment.ui.theme.StatusGreenBg
import com.orbitsaas.payment.ui.theme.StatusRedBg
import java.text.NumberFormat
import java.util.Locale
import kotlin.math.abs

object OrbitMotion {
    val SnapSpring = spring<Dp>(
        dampingRatio = Spring.DampingRatioNoBouncy,
        stiffness = Spring.StiffnessMediumLow
    )

    val CrossfadeSpec = tween<Float>(durationMillis = 180)
}

@Composable
fun rememberReducedMotion(): Boolean {
    val context = LocalContext.current
    return remember(context) {
        runCatching {
            val scale = Settings.Global.getFloat(
                context.contentResolver,
                Settings.Global.ANIMATOR_DURATION_SCALE,
                1f
            )
            scale == 0f
        }.getOrDefault(false)
    }
}

@Composable
fun monitorAccessModeLabel(accessMode: String): String {
    return if (accessMode.equals("SUPPORT", ignoreCase = true)) {
        stringResource(R.string.monitor_mode_support)
    } else {
        stringResource(R.string.monitor_mode_read_only)
    }
}

@Composable
fun formatMonitorRoleLabel(role: String): String {
    return when (role.trim().uppercase(Locale.US)) {
        "SUPER_ADMIN" -> stringResource(R.string.monitor_role_super_admin)
        "ADMIN" -> stringResource(R.string.monitor_role_admin)
        "VIEWER", "READ_ONLY" -> stringResource(R.string.monitor_role_viewer)
        else -> stringResource(R.string.monitor_role_support_monitor)
    }
}

private fun formatCompactBdtNumber(amount: Double): String {
    val absAmount = abs(amount)
    val hasFraction = abs(absAmount - absAmount.toLong().toDouble()) >= 0.005
    val formatter = NumberFormat.getNumberInstance(Locale.US).apply {
        minimumFractionDigits = if (hasFraction) 2 else 0
        maximumFractionDigits = if (hasFraction) 2 else 0
    }
    return formatter.format(absAmount)
}

/**
 * BoardUI `segmented-control` translated to native Compose M3.
 * Track: 10.dp rounded, 4.dp padding; Thumb: 6.dp rounded, animated spring slide; minHeight 48.dp.
 */
@Composable
fun MonitorSegmentedToggle(
    options: List<String>,
    selectedIndex: Int,
    onSelect: (Int) -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true
) {
    if (options.isEmpty()) return
    val reducedMotion = rememberReducedMotion()
    val safeIndex = selectedIndex.coerceIn(0, options.lastIndex)
    val trackShape = RoundedCornerShape(10.dp)
    val thumbShape = RoundedCornerShape(6.dp)

    Surface(
        modifier = modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .border(1.dp, MaterialTheme.colorScheme.outline, trackShape),
        color = MaterialTheme.colorScheme.surfaceVariant,
        shape = trackShape,
        tonalElevation = 0.dp
    ) {
        BoxWithConstraints(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .padding(4.dp)
        ) {
            val segmentWidth = maxWidth / options.size
            val thumbOffset by animateDpAsState(
                targetValue = segmentWidth * safeIndex,
                animationSpec = if (reducedMotion) snap() else OrbitMotion.SnapSpring,
                label = "segmented_thumb_offset"
            )

            Box(
                modifier = Modifier
                    .offset(x = thumbOffset)
                    .width(segmentWidth)
                    .height(40.dp)
                    .clip(thumbShape)
                    .background(MaterialTheme.colorScheme.surface)
                    .border(
                        width = 1.dp,
                        color = MaterialTheme.colorScheme.outline.copy(alpha = 0.7f),
                        shape = thumbShape
                    )
            )

            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically
            ) {
                options.forEachIndexed { index, label ->
                    val isSelected = index == safeIndex
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .heightIn(min = 40.dp)
                            .clip(thumbShape)
                            .semantics {
                                selected = isSelected
                            }
                            .clickable(
                                enabled = enabled && !isSelected,
                                role = Role.Tab,
                                indication = null,
                                interactionSource = remember { MutableInteractionSource() }
                            ) {
                                onSelect(index)
                            }
                            .padding(horizontal = 8.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            text = label,
                            style = MaterialTheme.typography.bodyMedium.copy(
                                fontSize = 13.sp,
                                lineHeight = 18.sp
                            ),
                            fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Medium,
                            color = if (isSelected) {
                                MaterialTheme.colorScheme.onSurface
                            } else {
                                MaterialTheme.colorScheme.onSurfaceVariant
                            },
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            textAlign = TextAlign.Center
                        )
                    }
                }
            }
        }
    }
}

/**
 * Slim global Monitor Mode banner docked above NavHost.
 */
@Composable
fun MonitorStatusStrip(
    storeName: String,
    accessMode: String,
    onSwitchClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    val isSupport = accessMode.equals("SUPPORT", ignoreCase = true)
    val accentFg = if (isSupport) OrbitSemanticColors.statusAmber else OrbitSemanticColors.statusGreen
    val stripBg = if (isSupport) StatusAmberBg else MaterialTheme.colorScheme.surfaceVariant
    val modeLabel = monitorAccessModeLabel(accessMode)
    val stripText = if (storeName.isNotBlank()) {
        stringResource(R.string.monitor_strip_viewing, storeName, modeLabel)
    } else {
        stringResource(R.string.monitor_strip_select_merchant, modeLabel)
    }

    Column(modifier = modifier.fillMaxWidth()) {
        Surface(
            modifier = Modifier.fillMaxWidth(),
            color = stripBg,
            tonalElevation = 0.dp
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 48.dp)
                    .padding(start = 16.dp, end = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Row(
                    modifier = Modifier
                        .weight(1f)
                        .padding(end = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Box(
                        modifier = Modifier
                            .size(8.dp)
                            .clip(CircleShape)
                            .background(accentFg)
                    )
                    Text(
                        text = stripText,
                        style = MaterialTheme.typography.labelMedium.copy(
                            fontSize = 11.sp,
                            fontFeatureSettings = "tnum"
                        ),
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onSurface,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }

                TextButton(
                    onClick = onSwitchClick,
                    modifier = Modifier.heightIn(min = 48.dp),
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp)
                ) {
                    Text(
                        text = stringResource(R.string.monitor_strip_switch),
                        style = MaterialTheme.typography.labelMedium.copy(fontSize = 12.sp),
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                }
            }
        }
        HorizontalDivider(thickness = 1.dp, color = MaterialTheme.colorScheme.outline)
    }
}

/**
 * Clickable pill showing active merchant, online/offline indicator + text, amber tnum stuck badge, and chevron.
 */
@Composable
fun ActiveMerchantPill(
    storeName: String,
    stuckCount: Int,
    isOnline: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    compact: Boolean = false
) {
    val reducedMotion = rememberReducedMotion()
    val interactionSource = remember { MutableInteractionSource() }
    val pressed by interactionSource.collectIsPressedAsState()
    val pressScale by animateFloatAsState(
        targetValue = if (pressed && !reducedMotion) 0.98f else 1f,
        animationSpec = if (reducedMotion) snap() else tween(durationMillis = 120),
        label = "merchant_pill_scale"
    )

    val dotColor = if (isOnline) OrbitSemanticColors.statusGreen else OrbitSemanticColors.statusGray
    val statusText = stringResource(
        if (isOnline) R.string.monitor_status_online else R.string.monitor_status_offline
    )
    val displayName = storeName.ifBlank { stringResource(R.string.monitor_pill_select_merchant) }
    val shape = RoundedCornerShape(10.dp)
    val switchCd = stringResource(R.string.monitor_cd_switch_merchant)
    val fullCd = "$displayName, $statusText" + if (stuckCount > 0) ", $stuckCount stuck" else ""

    Surface(
        modifier = modifier
            .graphicsLayer {
                scaleX = pressScale
                scaleY = pressScale
            }
            .heightIn(min = 48.dp)
            .clip(shape)
            .border(1.dp, MaterialTheme.colorScheme.outline, shape)
            .semantics { contentDescription = "$switchCd: $fullCd" }
            .clickable(
                interactionSource = interactionSource,
                indication = null,
                onClick = onClick
            ),
        color = MaterialTheme.colorScheme.surface,
        shape = shape,
        tonalElevation = 0.dp
    ) {
        Row(
            modifier = Modifier.padding(horizontal = if (compact) 10.dp else 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Box(
                modifier = Modifier
                    .size(8.dp)
                    .clip(CircleShape)
                    .background(dotColor)
            )
            Column(
                modifier = Modifier.weight(1f, fill = !compact),
                verticalArrangement = Arrangement.spacedBy(1.dp)
            ) {
                Text(
                    text = displayName,
                    style = MaterialTheme.typography.labelLarge.copy(
                        fontSize = if (compact) 12.sp else 13.sp
                    ),
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                if (!compact) {
                    Text(
                        text = statusText,
                        style = MaterialTheme.typography.labelMedium.copy(fontSize = 11.sp),
                        color = dotColor,
                        maxLines = 1
                    )
                }
            }

            if (stuckCount > 0) {
                Surface(
                    shape = RoundedCornerShape(6.dp),
                    color = StatusAmberBg
                ) {
                    Text(
                        text = stringResource(R.string.monitor_pill_stuck_badge, stuckCount),
                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                        style = MaterialTheme.typography.labelMedium.copy(
                            fontSize = 11.sp,
                            fontFeatureSettings = "tnum"
                        ),
                        fontWeight = FontWeight.SemiBold,
                        color = OrbitSemanticColors.statusAmber,
                        maxLines = 1
                    )
                }
            }

            Icon(
                imageVector = Icons.Default.ExpandMore,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.size(18.dp)
            )
        }
    }
}

/**
 * Monitor Profile card placed at the top of SettingsScreen while isMonitorMode == true.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun MonitorProfileCard(
    adminEmail: String,
    adminRole: String,
    activeMerchantName: String,
    activeMerchantSlug: String,
    accessMode: String,
    canUseSupportMode: Boolean,
    onAccessModeChange: (String) -> Unit,
    onSwitchMerchantClick: () -> Unit,
    onExitClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    val cardShape = RoundedCornerShape(16.dp)
    val controlShape = RoundedCornerShape(12.dp)
    val isSupport = accessMode.equals("SUPPORT", ignoreCase = true)
    val roleLabel = formatMonitorRoleLabel(adminRole)

    Card(
        modifier = modifier
            .fillMaxWidth()
            .border(1.dp, MaterialTheme.colorScheme.outline, cardShape),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        elevation = CardDefaults.cardElevation(defaultElevation = 0.dp),
        shape = cardShape
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Box(
                    modifier = Modifier
                        .size(44.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(MaterialTheme.colorScheme.surfaceVariant)
                        .border(1.dp, MaterialTheme.colorScheme.outline, RoundedCornerShape(12.dp)),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = Icons.Default.AdminPanelSettings,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.onSurface,
                        modifier = Modifier.size(22.dp)
                    )
                }

                Column(
                    modifier = Modifier.weight(1f),
                    verticalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Text(
                        text = adminEmail.ifBlank { roleLabel },
                        style = MaterialTheme.typography.bodyLarge,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onSurface,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Surface(
                            shape = RoundedCornerShape(6.dp),
                            color = MaterialTheme.colorScheme.surfaceVariant,
                            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
                        ) {
                            Text(
                                text = roleLabel,
                                modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                                style = MaterialTheme.typography.labelMedium.copy(fontSize = 11.sp),
                                fontWeight = FontWeight.SemiBold,
                                color = MaterialTheme.colorScheme.onSurface
                            )
                        }
                        Surface(
                            shape = RoundedCornerShape(6.dp),
                            color = StatusGreenBg
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(4.dp)
                            ) {
                                Icon(
                                    imageVector = Icons.Default.Shield,
                                    contentDescription = null,
                                    tint = OrbitSemanticColors.statusGreen,
                                    modifier = Modifier.size(12.dp)
                                )
                                Text(
                                    text = stringResource(R.string.monitor_sms_sync_off),
                                    style = MaterialTheme.typography.labelMedium.copy(fontSize = 11.sp),
                                    fontWeight = FontWeight.SemiBold,
                                    color = OrbitSemanticColors.statusGreen
                                )
                            }
                        }
                    }
                }
            }

            HorizontalDivider(thickness = 1.dp, color = MaterialTheme.colorScheme.outline)

            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(
                    text = stringResource(R.string.monitor_profile_viewing),
                    style = MaterialTheme.typography.labelMedium.copy(fontSize = 11.sp),
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                Text(
                    text = activeMerchantName.ifBlank { stringResource(R.string.monitor_pill_select_merchant) },
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                if (activeMerchantSlug.isNotBlank()) {
                    Text(
                        text = activeMerchantSlug,
                        style = MaterialTheme.typography.labelMedium.copy(
                            fontSize = 11.sp,
                            fontFamily = FontFamily.Monospace
                        ),
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }

            if (canUseSupportMode) {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    MonitorSegmentedToggle(
                        options = listOf(
                            stringResource(R.string.monitor_mode_read_only),
                            stringResource(R.string.monitor_mode_support)
                        ),
                        selectedIndex = if (isSupport) 1 else 0,
                        onSelect = { idx ->
                            val nextMode = if (idx == 1) "SUPPORT" else "READ_ONLY"
                            onAccessModeChange(nextMode)
                        }
                    )
                    if (isSupport) {
                        Text(
                            text = stringResource(R.string.monitor_mode_support_audit_note),
                            style = MaterialTheme.typography.labelMedium.copy(fontSize = 11.sp),
                            color = OrbitSemanticColors.statusAmber
                        )
                    }
                }
            }

            OutlinedButton(
                onClick = onSwitchMerchantClick,
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 48.dp),
                shape = controlShape,
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                colors = ButtonDefaults.outlinedButtonColors(
                    contentColor = MaterialTheme.colorScheme.onSurface
                )
            ) {
                Icon(
                    imageVector = Icons.Default.SwapHoriz,
                    contentDescription = null,
                    modifier = Modifier.size(18.dp)
                )
                Spacer(modifier = Modifier.size(8.dp))
                Text(
                    text = stringResource(R.string.monitor_profile_switch_merchant),
                    style = MaterialTheme.typography.labelLarge,
                    fontWeight = FontWeight.SemiBold
                )
            }

            OutlinedButton(
                onClick = onExitClick,
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 48.dp),
                shape = controlShape,
                border = BorderStroke(1.dp, OrbitSemanticColors.statusRed.copy(alpha = 0.5f)),
                colors = ButtonDefaults.outlinedButtonColors(
                    contentColor = OrbitSemanticColors.statusRed
                )
            ) {
                Icon(
                    imageVector = Icons.AutoMirrored.Filled.Logout,
                    contentDescription = null,
                    modifier = Modifier.size(18.dp)
                )
                Spacer(modifier = Modifier.size(8.dp))
                Text(
                    text = stringResource(R.string.monitor_profile_exit_button),
                    style = MaterialTheme.typography.labelLarge,
                    fontWeight = FontWeight.SemiBold
                )
            }
        }
    }
}

/**
 * Shared searchable Merchant Switcher ModalBottomSheet.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MerchantSwitcherSheet(
    merchants: List<MonitorMerchantSummaryDto>,
    activeMerchantId: String,
    isLoading: Boolean,
    isSwitching: Boolean,
    errorMessage: String?,
    onDismiss: () -> Unit,
    onSelectMerchant: (MonitorMerchantSummaryDto) -> Unit,
    onRefresh: () -> Unit
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    var searchQuery by rememberSaveable { mutableStateOf("") }

    val filtered = remember(merchants, searchQuery) {
        val q = searchQuery.trim().lowercase(Locale.US)
        if (q.isEmpty()) {
            merchants
        } else {
            merchants.filter { m ->
                m.storeName.lowercase(Locale.US).contains(q) ||
                    m.slug.lowercase(Locale.US).contains(q) ||
                    m.id.lowercase(Locale.US).contains(q)
            }
        }
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = MaterialTheme.colorScheme.surface
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .imePadding()
                .padding(horizontal = 16.dp)
                .padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Text(
                        text = stringResource(R.string.monitor_switcher_title),
                        style = MaterialTheme.typography.titleLarge,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                    Surface(
                        shape = RoundedCornerShape(6.dp),
                        color = MaterialTheme.colorScheme.surfaceVariant
                    ) {
                        Text(
                            text = merchants.size.toString(),
                            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                            style = MaterialTheme.typography.labelMedium.copy(
                                fontSize = 11.sp,
                                fontFeatureSettings = "tnum"
                            ),
                            fontWeight = FontWeight.SemiBold,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    IconButton(
                        onClick = onRefresh,
                        enabled = !isLoading && !isSwitching,
                        modifier = Modifier.size(48.dp)
                    ) {
                        if (isLoading) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(18.dp),
                                strokeWidth = 2.dp,
                                color = MaterialTheme.colorScheme.primary
                            )
                        } else {
                            Icon(
                                imageVector = Icons.Default.Refresh,
                                contentDescription = stringResource(R.string.monitor_cd_refresh_merchants),
                                tint = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                    IconButton(
                        onClick = onDismiss,
                        modifier = Modifier.size(48.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.Close,
                            contentDescription = stringResource(R.string.monitor_cd_close_switcher),
                            tint = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            }

            if (!errorMessage.isNullOrBlank()) {
                Surface(
                    modifier = Modifier
                        .fillMaxWidth()
                        .border(
                            1.dp,
                            OrbitSemanticColors.statusRed.copy(alpha = 0.4f),
                            RoundedCornerShape(10.dp)
                        ),
                    color = StatusRedBg,
                    shape = RoundedCornerShape(10.dp)
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.Error,
                            contentDescription = null,
                            tint = OrbitSemanticColors.statusRed,
                            modifier = Modifier.size(18.dp)
                        )
                        Text(
                            text = errorMessage,
                            style = MaterialTheme.typography.labelMedium.copy(fontSize = 12.sp),
                            color = OrbitSemanticColors.statusRed
                        )
                    }
                }
            }

            if (isSwitching) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(16.dp),
                        strokeWidth = 2.dp,
                        color = MaterialTheme.colorScheme.primary
                    )
                    Text(
                        text = stringResource(R.string.monitor_switcher_switching),
                        style = MaterialTheme.typography.labelMedium.copy(fontSize = 12.sp),
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }

            OutlinedTextField(
                value = searchQuery,
                onValueChange = { searchQuery = it },
                placeholder = {
                    Text(
                        text = stringResource(R.string.monitor_switcher_search_placeholder),
                        style = MaterialTheme.typography.bodyMedium
                    )
                },
                leadingIcon = {
                    Icon(
                        imageVector = Icons.Default.Search,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                },
                trailingIcon = {
                    if (searchQuery.isNotEmpty()) {
                        IconButton(
                            onClick = { searchQuery = "" },
                            modifier = Modifier.size(48.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Default.Close,
                                contentDescription = stringResource(R.string.monitor_cd_clear_search),
                                tint = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                },
                singleLine = true,
                shape = RoundedCornerShape(12.dp),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = MaterialTheme.colorScheme.primary,
                    unfocusedBorderColor = MaterialTheme.colorScheme.outline,
                    focusedContainerColor = MaterialTheme.colorScheme.surfaceVariant,
                    unfocusedContainerColor = MaterialTheme.colorScheme.surfaceVariant
                ),
                modifier = Modifier.fillMaxWidth()
            )

            when {
                isLoading && merchants.isEmpty() -> {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        repeat(4) {
                            MerchantSwitcherSkeletonRow()
                        }
                    }
                }

                filtered.isEmpty() -> {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(vertical = 28.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Text(
                            text = if (searchQuery.isNotBlank()) {
                                stringResource(R.string.monitor_switcher_empty_title)
                            } else {
                                stringResource(R.string.monitor_switcher_empty_all)
                            },
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            textAlign = TextAlign.Center
                        )
                        if (searchQuery.isNotBlank()) {
                            OutlinedButton(
                                onClick = { searchQuery = "" },
                                modifier = Modifier.heightIn(min = 48.dp),
                                shape = RoundedCornerShape(10.dp),
                                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
                            ) {
                                Text(
                                    text = stringResource(R.string.monitor_switcher_clear_search),
                                    style = MaterialTheme.typography.labelLarge
                                )
                            }
                        }
                    }
                }

                else -> {
                    LazyColumn(
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(max = 420.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        items(filtered, key = { it.id }) { merchant ->
                            val isActive = merchant.id == activeMerchantId
                            MerchantSwitcherRow(
                                merchant = merchant,
                                isActive = isActive,
                                enabled = !isSwitching,
                                onClick = { onSelectMerchant(merchant) }
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun MerchantSwitcherRow(
    merchant: MonitorMerchantSummaryDto,
    isActive: Boolean,
    enabled: Boolean,
    onClick: () -> Unit
) {
    val rowShape = RoundedCornerShape(12.dp)
    val statusColor = if (merchant.isOnline) OrbitSemanticColors.statusGreen else OrbitSemanticColors.statusGray
    val statusLabel = stringResource(
        if (merchant.isOnline) R.string.monitor_status_online else R.string.monitor_status_offline
    )
    val accessLabel = monitorAccessModeLabel(merchant.accessModeAllowed)

    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 64.dp)
            .clip(rowShape)
            .border(
                width = if (isActive) 1.5.dp else 1.dp,
                color = if (isActive) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outline,
                shape = rowShape
            )
            .clickable(enabled = enabled, onClick = onClick),
        color = if (isActive) MaterialTheme.colorScheme.surfaceVariant else MaterialTheme.colorScheme.surface,
        shape = rowShape,
        tonalElevation = 0.dp
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(3.dp)
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Text(
                        text = merchant.storeName,
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onSurface,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false)
                    )
                    if (isActive) {
                        Icon(
                            imageVector = Icons.Default.Check,
                            contentDescription = stringResource(R.string.monitor_switcher_current),
                            tint = MaterialTheme.colorScheme.primary,
                            modifier = Modifier.size(16.dp)
                        )
                    }
                }

                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        Box(
                            modifier = Modifier
                                .size(7.dp)
                                .clip(CircleShape)
                                .background(statusColor)
                        )
                        Text(
                            text = statusLabel,
                            style = MaterialTheme.typography.labelMedium.copy(fontSize = 11.sp),
                            color = statusColor
                        )
                    }
                    if (merchant.slug.isNotBlank()) {
                        Text(
                            text = merchant.slug,
                            style = MaterialTheme.typography.labelMedium.copy(
                                fontSize = 11.sp,
                                fontFamily = FontFamily.Monospace
                            ),
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
            }

            Column(
                horizontalAlignment = Alignment.End,
                verticalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                if (merchant.stuckCount > 0) {
                    Surface(
                        shape = RoundedCornerShape(6.dp),
                        color = StatusAmberBg
                    ) {
                        Text(
                            text = stringResource(R.string.monitor_pill_stuck_badge, merchant.stuckCount),
                            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                            style = MaterialTheme.typography.labelMedium.copy(
                                fontSize = 11.sp,
                                fontFeatureSettings = "tnum"
                            ),
                            fontWeight = FontWeight.SemiBold,
                            color = OrbitSemanticColors.statusAmber
                        )
                    }
                }
                Surface(
                    shape = RoundedCornerShape(6.dp),
                    color = StatusGrayBg
                ) {
                    Text(
                        text = accessLabel,
                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                        style = MaterialTheme.typography.labelMedium.copy(fontSize = 11.sp),
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        }
    }
}

@Composable
private fun MerchantSwitcherSkeletonRow() {
    val reducedMotion = rememberReducedMotion()
    val alpha = if (reducedMotion) {
        0.55f
    } else {
        val transition = rememberInfiniteTransition(label = "switcher_skeleton")
        transition.animateFloat(
            initialValue = 0.35f,
            targetValue = 0.75f,
            animationSpec = infiniteRepeatable(
                animation = tween(durationMillis = 800),
                repeatMode = RepeatMode.Reverse
            ),
            label = "skeleton_alpha"
        ).value
    }

    val shape = RoundedCornerShape(12.dp)
    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .height(64.dp)
            .border(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.6f), shape),
        color = MaterialTheme.colorScheme.surface,
        shape = shape,
        tonalElevation = 0.dp
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Box(
                    modifier = Modifier
                        .width(150.dp)
                        .height(14.dp)
                        .clip(RoundedCornerShape(4.dp))
                        .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = alpha))
                )
                Box(
                    modifier = Modifier
                        .width(96.dp)
                        .height(11.dp)
                        .clip(RoundedCornerShape(4.dp))
                        .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = alpha))
                )
            }
            Box(
                modifier = Modifier
                    .width(56.dp)
                    .height(20.dp)
                    .clip(RoundedCornerShape(6.dp))
                    .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = alpha))
            )
        }
    }
}

/**
 * Support Resolution sheet requiring an explicit audit reason before Approve/Reject.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SupportResolveSheet(
    intentId: String,
    expectedAmount: Double?,
    receivedAmount: Double?,
    deltaBdt: Double?,
    onDismiss: () -> Unit,
    onConfirmApprove: (reason: String) -> Unit,
    onConfirmReject: (reason: String) -> Unit
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    var reason by remember(intentId) { mutableStateOf("") }
    var showError by remember(intentId) { mutableStateOf(false) }

    val computedDelta = deltaBdt ?: if (expectedAmount != null && receivedAmount != null) {
        receivedAmount - expectedAmount
    } else {
        null
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = MaterialTheme.colorScheme.surface
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .imePadding()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp)
                .padding(bottom = 28.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            Text(
                text = stringResource(R.string.monitor_support_resolve_title),
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.onSurface
            )

            Surface(
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, MaterialTheme.colorScheme.outline, RoundedCornerShape(12.dp)),
                color = MaterialTheme.colorScheme.surfaceVariant,
                shape = RoundedCornerShape(12.dp)
            ) {
                Column(
                    modifier = Modifier.padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    if (expectedAmount != null) {
                        ResolveSummaryRow(
                            label = stringResource(R.string.monitor_support_resolve_expected),
                            value = "৳${formatCompactBdtNumber(expectedAmount)}",
                            valueColor = MaterialTheme.colorScheme.onSurface
                        )
                    }
                    if (receivedAmount != null) {
                        ResolveSummaryRow(
                            label = stringResource(R.string.monitor_support_resolve_received),
                            value = "৳${formatCompactBdtNumber(receivedAmount)}",
                            valueColor = MaterialTheme.colorScheme.onSurface
                        )
                    }
                    if (computedDelta != null && abs(computedDelta) >= 0.01) {
                        val isShort = computedDelta < 0
                        ResolveSummaryRow(
                            label = stringResource(
                                if (isShort) R.string.monitor_support_resolve_shortfall
                                else R.string.monitor_support_resolve_extra
                            ),
                            value = "${if (isShort) "-" else "+"}৳${formatCompactBdtNumber(computedDelta)}",
                            valueColor = OrbitSemanticColors.statusAmber
                        )
                    }
                }
            }

            OutlinedTextField(
                value = reason,
                onValueChange = {
                    reason = it
                    if (showError && it.isNotBlank()) showError = false
                },
                label = { Text(stringResource(R.string.monitor_support_resolve_reason_label)) },
                placeholder = { Text(stringResource(R.string.monitor_support_resolve_reason_placeholder)) },
                isError = showError,
                supportingText = if (showError) {
                    {
                        Text(
                            text = stringResource(R.string.monitor_support_resolve_reason_error),
                            color = OrbitSemanticColors.statusRed,
                            style = MaterialTheme.typography.labelMedium.copy(fontSize = 11.sp)
                        )
                    }
                } else {
                    null
                },
                minLines = 2,
                maxLines = 4,
                shape = RoundedCornerShape(12.dp),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = MaterialTheme.colorScheme.primary,
                    unfocusedBorderColor = MaterialTheme.colorScheme.outline,
                    focusedContainerColor = MaterialTheme.colorScheme.surfaceVariant,
                    unfocusedContainerColor = MaterialTheme.colorScheme.surfaceVariant
                ),
                modifier = Modifier.fillMaxWidth()
            )

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                OutlinedButton(
                    onClick = {
                        val trimmed = reason.trim()
                        if (trimmed.isBlank()) {
                            showError = true
                        } else {
                            onConfirmReject(trimmed)
                        }
                    },
                    modifier = Modifier
                        .weight(1f)
                        .heightIn(min = 48.dp),
                    shape = RoundedCornerShape(12.dp),
                    border = BorderStroke(1.dp, OrbitSemanticColors.statusRed.copy(alpha = 0.5f)),
                    colors = ButtonDefaults.outlinedButtonColors(
                        contentColor = OrbitSemanticColors.statusRed
                    )
                ) {
                    Text(
                        text = stringResource(R.string.monitor_support_resolve_reject),
                        style = MaterialTheme.typography.labelLarge,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }

                Button(
                    onClick = {
                        val trimmed = reason.trim()
                        if (trimmed.isBlank()) {
                            showError = true
                        } else {
                            onConfirmApprove(trimmed)
                        }
                    },
                    modifier = Modifier
                        .weight(1f)
                        .heightIn(min = 48.dp),
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = MaterialTheme.colorScheme.primary,
                        contentColor = MaterialTheme.colorScheme.onPrimary
                    )
                ) {
                    Text(
                        text = stringResource(R.string.monitor_support_resolve_approve),
                        style = MaterialTheme.typography.labelLarge,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }
        }
    }
}

@Composable
private fun ResolveSummaryRow(
    label: String,
    value: String,
    valueColor: Color
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Text(
            text = value,
            style = MaterialTheme.typography.bodyMedium.copy(fontFeatureSettings = "tnum"),
            fontWeight = FontWeight.SemiBold,
            color = valueColor
        )
    }
}

/**
 * Plain-language Bangla/English shortfall or escalation badge (zero raw SCREAMING_SNAKE_CASE).
 */
@Composable
fun UnderpaidDeltaBadge(
    escalationReason: String?,
    expectedAmount: Double?,
    receivedAmount: Double?,
    modifier: Modifier = Modifier
) {
    val labelText = resolveHumanEscalationText(
        escalationReason = escalationReason,
        expectedAmount = expectedAmount,
        receivedAmount = receivedAmount
    ) ?: return

    Surface(
        modifier = modifier,
        shape = RoundedCornerShape(6.dp),
        color = StatusAmberBg,
        border = BorderStroke(1.dp, OrbitSemanticColors.statusAmber.copy(alpha = 0.3f))
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp)
        ) {
            Icon(
                imageVector = Icons.Default.Warning,
                contentDescription = null,
                tint = OrbitSemanticColors.statusAmber,
                modifier = Modifier.size(13.dp)
            )
            Text(
                text = labelText,
                style = MaterialTheme.typography.labelMedium.copy(
                    fontSize = 11.sp,
                    fontFeatureSettings = "tnum"
                ),
                fontWeight = FontWeight.SemiBold,
                color = OrbitSemanticColors.statusAmber,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
}

@Composable
private fun resolveHumanEscalationText(
    escalationReason: String?,
    expectedAmount: Double?,
    receivedAmount: Double?
): String? {
    val hasAmounts = expectedAmount != null && receivedAmount != null && expectedAmount > 0.0 && receivedAmount > 0.0
    if (hasAmounts) {
        val diff = receivedAmount!! - expectedAmount!!
        if (abs(diff) >= 0.01) {
            val deltaText = formatCompactBdtNumber(diff)
            val expText = formatCompactBdtNumber(expectedAmount)
            val recText = formatCompactBdtNumber(receivedAmount)
            return if (diff < 0) {
                stringResource(R.string.monitor_delta_short_both, deltaText, expText, recText)
            } else {
                stringResource(R.string.monitor_delta_extra_both, deltaText, expText, recText)
            }
        }
    }

    val normalized = escalationReason?.trim()?.uppercase(Locale.US).orEmpty()
    if (normalized.isBlank()) return null

    return when {
        "UNDERPAID" in normalized || "SHORT" in normalized -> stringResource(R.string.monitor_reason_underpaid)
        "OVERPAID" in normalized -> stringResource(R.string.monitor_reason_overpaid)
        "AMOUNT" in normalized || "MISMATCH" in normalized && "SENDER" !in normalized ->
            stringResource(R.string.monitor_reason_amount_mismatch)
        "STALE" in normalized || "TIMEOUT" in normalized || "EXPIRED" in normalized ->
            stringResource(R.string.monitor_reason_stale_sms)
        "DUPLICATE" in normalized -> stringResource(R.string.monitor_reason_duplicate_trx)
        "SENDER" in normalized -> stringResource(R.string.monitor_reason_sender_mismatch)
        "FALLBACK" in normalized || "BASE_AMOUNT" in normalized ->
            stringResource(R.string.monitor_reason_fallback_off)
        "OFFLINE" in normalized -> stringResource(R.string.monitor_reason_device_offline)
        "TRUST" in normalized -> stringResource(R.string.monitor_reason_trust_flag)
        else -> stringResource(R.string.monitor_reason_manual_review)
    }
}

/**
 * Quiet inline banner shown when actions are locked in READ_ONLY Monitor Mode.
 */
@Composable
fun ReadOnlyMonitorNotice(modifier: Modifier = Modifier) {
    Surface(
        modifier = modifier
            .fillMaxWidth()
            .border(1.dp, MaterialTheme.colorScheme.outline, RoundedCornerShape(10.dp)),
        color = MaterialTheme.colorScheme.surfaceVariant,
        shape = RoundedCornerShape(10.dp)
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Icon(
                imageVector = Icons.Default.Lock,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.size(16.dp)
            )
            Text(
                text = stringResource(R.string.monitor_mode_read_only_note),
                style = MaterialTheme.typography.labelMedium.copy(fontSize = 11.sp),
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
    }
}
