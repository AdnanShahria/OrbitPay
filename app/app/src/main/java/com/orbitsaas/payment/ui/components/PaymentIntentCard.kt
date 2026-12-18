package com.orbitsaas.payment.ui.components

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.OpenInNew
import androidx.compose.material.icons.automirrored.filled.ReceiptLong
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.WifiOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.orbitsaas.payment.R
import com.orbitsaas.payment.data.remote.DynamicPaymentActionDto
import com.orbitsaas.payment.data.remote.PaymentIntentDto
import com.orbitsaas.payment.ui.theme.OrbitSemanticColors
import com.orbitsaas.payment.ui.theme.StatusAmber
import com.orbitsaas.payment.ui.theme.StatusAmberBg
import com.orbitsaas.payment.ui.theme.StatusGray
import com.orbitsaas.payment.ui.theme.StatusGrayBg
import com.orbitsaas.payment.ui.theme.StatusGreen
import com.orbitsaas.payment.ui.theme.StatusGreenBg
import com.orbitsaas.payment.ui.theme.StatusRed
import com.orbitsaas.payment.ui.theme.StatusRedBg
import java.util.Locale

fun resolveSafeHttpUrl(rawUrl: String?, serverBaseUrl: String? = null): String? {
    val trimmed = rawUrl?.trim().orEmpty()
    if (trimmed.isBlank()) return null

    val candidate = when {
        trimmed.startsWith("https://", ignoreCase = true) ||
            trimmed.startsWith("http://", ignoreCase = true) -> trimmed
        trimmed.startsWith("/") && !serverBaseUrl.isNullOrBlank() ->
            serverBaseUrl.trim().removeSuffix("/") + trimmed
        else -> return null
    }

    val uri = runCatching { Uri.parse(candidate) }.getOrNull() ?: return null
    val scheme = uri.scheme?.lowercase(Locale.US)
    if (scheme != "https" && scheme != "http") return null
    if (uri.host.isNullOrBlank()) return null
    return candidate
}

fun openSafeExternalUrl(context: Context, rawUrl: String?, serverBaseUrl: String? = null): Boolean {
    val safeUrl = resolveSafeHttpUrl(rawUrl, serverBaseUrl) ?: return false
    return runCatching {
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(safeUrl)).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
        true
    }.getOrDefault(false)
}

@Composable
fun intentStatusBadgeColors(status: String): Triple<String, Color, Color> {
    val normalized = status.uppercase(Locale.US)
    return when (normalized) {
        "VERIFIED" -> Triple(
            stringResource(R.string.intent_status_verified),
            OrbitSemanticColors.statusGreen,
            StatusGreenBg
        )
        "MANUAL_REVIEW_REQUIRED" -> Triple(
            stringResource(R.string.intent_status_manual_review),
            OrbitSemanticColors.statusAmber,
            StatusAmberBg
        )
        "WAITING_FOR_SMS" -> Triple(
            stringResource(R.string.intent_status_waiting_sms),
            OrbitSemanticColors.statusAmber,
            StatusAmberBg
        )
        "OPEN" -> Triple(
            stringResource(R.string.intent_status_open),
            OrbitSemanticColors.statusGray,
            StatusGrayBg
        )
        "REJECTED" -> Triple(
            stringResource(R.string.intent_status_rejected),
            OrbitSemanticColors.statusRed,
            StatusRedBg
        )
        "EXPIRED" -> Triple(
            stringResource(R.string.intent_status_expired),
            OrbitSemanticColors.statusGray,
            StatusGrayBg
        )
        "REFUNDED" -> Triple(
            stringResource(R.string.intent_status_refunded),
            OrbitSemanticColors.statusGray,
            StatusGrayBg
        )
        else -> Triple(
            normalized.replace("_", " "),
            OrbitSemanticColors.statusGray,
            StatusGrayBg
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun PaymentIntentCard(
    intent: PaymentIntentDto,
    serverBaseUrl: String,
    fallbackAppName: String,
    serialNumber: Int? = null,
    collapsible: Boolean = false,
    initiallyExpanded: Boolean = !collapsible,
    isHighlighted: Boolean = false,
    isActionInProgress: Boolean = false,
    onApproveClick: () -> Unit,
    onRejectClick: () -> Unit,
    onDynamicActionClick: (DynamicPaymentActionDto) -> Unit
) {
    val context = LocalContext.current
    val clipboard = LocalClipboardManager.current
    val cardShape = RoundedCornerShape(if (collapsible) 16.dp else 20.dp)
    val borderColor = if (isHighlighted) {
        MaterialTheme.colorScheme.primary
    } else {
        MaterialTheme.colorScheme.outline
    }
    val borderWidth = if (isHighlighted) 2.dp else 1.dp

    var expanded by rememberSaveable(intent.id, collapsible) {
        mutableStateOf(if (collapsible) (initiallyExpanded || isHighlighted) else true)
    }
    val chevronRotation by animateFloatAsState(
        targetValue = if (expanded) 180f else 0f,
        label = "PaymentCardChevron"
    )

    val displayAppName = resolvePaymentProjectLabel(intent, fallbackAppName)
    val (mediumLabel, mediumIcon) = resolvePaymentMediumLabel(intent)
    val displayTitle = formatBusinessIntentTitle(context, intent)

    val (statusLabel, statusFg, statusBg) = intentStatusBadgeColors(intent.status)
    val normalizedStatus = intent.status.uppercase(Locale.US)
    val isActionable = normalizedStatus in setOf("OPEN", "WAITING_FOR_SMS", "MANUAL_REVIEW_REQUIRED")
    val canMarkVerifiedCorrection = normalizedStatus == "REJECTED"
    val canMarkUnverified = normalizedStatus == "VERIFIED"
    val safeAdminUrl = resolveSafeHttpUrl(intent.display.adminDeepLink, serverBaseUrl)
    val safeReceiptUrl = resolveSafeHttpUrl(intent.receiptUrl, serverBaseUrl)
    val primaryAmount = intent.paidAmount ?: intent.uniqueAmount
    val formattedPrimaryAmount = formatBdtAmount(primaryAmount)

    val subtitleText = intent.display.subtitle?.trim().orEmpty()
    val filteredHighlights = remember(intent.display.highlights, subtitleText, primaryAmount, formattedPrimaryAmount) {
        val normalizedSubtitle = subtitleText.lowercase(Locale.US)
        val compactSubtitle = normalizedSubtitle.replace(",", "").replace(" ", "")
        val compactAmount = formattedPrimaryAmount.lowercase(Locale.US).replace(",", "").replace(" ", "")
        val amountRegex = Regex("[^0-9.]")

        intent.display.highlights.filter { hl ->
            val labelLower = hl.label.trim().lowercase(Locale.US)
            val valueTrimmed = hl.value.trim()
            if (valueTrimmed.isBlank()) return@filter false

            val valueLower = valueTrimmed.lowercase(Locale.US)
            val compactValue = valueLower.replace(",", "").replace(" ", "")

            val isCustomerLabel = labelLower == "customer" || labelLower.contains("customer")
            val isAmountLabel = labelLower == "payable" ||
                labelLower == "amount" ||
                labelLower.contains("payable") ||
                labelLower.contains("amount")

            val duplicatesCustomer = isCustomerLabel && normalizedSubtitle.isNotEmpty() && (
                normalizedSubtitle.contains(valueLower) ||
                    compactSubtitle.contains(compactValue) ||
                    normalizedSubtitle.startsWith(valueLower.substringBefore("·").trim())
                )

            val parsedAmount = valueLower.replace(",", "").replace(amountRegex, "").toDoubleOrNull()
            val matchesPrimaryAmount = parsedAmount != null &&
                kotlin.math.abs(parsedAmount - primaryAmount) < 0.01
            val duplicatesAmount = isAmountLabel && (
                compactValue == compactAmount ||
                    matchesPrimaryAmount ||
                    (compactSubtitle.isNotEmpty() && compactSubtitle.contains(compactValue))
                )

            !duplicatesCustomer && !duplicatesAmount
        }
    }

    Card(
        modifier = Modifier
            .fillMaxWidth()
            .border(borderWidth, borderColor, cardShape),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        elevation = CardDefaults.cardElevation(defaultElevation = if (collapsible) 1.dp else 2.dp),
        shape = cardShape
    ) {
        Column(
            modifier = Modifier.fillMaxWidth()
        ) {
            if (collapsible) {
                // Compact Shaped Collapsible Header: Serial # + Title + Amount + Chevron
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(cardShape)
                        .clickable { expanded = !expanded }
                        .padding(horizontal = 12.dp, vertical = 12.dp),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    if (serialNumber != null) {
                        Surface(
                            shape = RoundedCornerShape(8.dp),
                            color = MaterialTheme.colorScheme.surfaceVariant,
                            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
                        ) {
                            Text(
                                text = serialNumber.toString(),
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                                style = MaterialTheme.typography.labelMedium.copy(fontFeatureSettings = "tnum"),
                                fontWeight = FontWeight.Bold,
                                color = MaterialTheme.colorScheme.onSurface
                            )
                        }
                    }

                    Text(
                        text = displayTitle,
                        modifier = Modifier.weight(1f),
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onSurface,
                        maxLines = if (expanded) 3 else 2,
                        overflow = TextOverflow.Ellipsis
                    )

                    Text(
                        text = formattedPrimaryAmount,
                        style = MaterialTheme.typography.titleSmall.copy(fontFeatureSettings = "tnum"),
                        fontWeight = FontWeight.Bold,
                        color = if (normalizedStatus == "VERIFIED") OrbitSemanticColors.statusGreen else MaterialTheme.colorScheme.onSurface,
                        maxLines = 1
                    )

                    Surface(
                        shape = RoundedCornerShape(8.dp),
                        color = MaterialTheme.colorScheme.surfaceVariant,
                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                        modifier = Modifier.size(30.dp)
                    ) {
                        Box(contentAlignment = Alignment.Center) {
                            Icon(
                                imageVector = Icons.Default.ExpandMore,
                                contentDescription = if (expanded) "Collapse" else "Expand",
                                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier
                                    .size(18.dp)
                                    .rotate(chevronRotation)
                            )
                        }
                    }
                }
            } else {
                // Top Context Strip: Project + Medium + Status (uncollapsed inspector mode)
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.55f))
                        .padding(horizontal = 16.dp, vertical = 10.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    FlowRow(
                        modifier = Modifier.weight(1f),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        if (serialNumber != null) {
                            Surface(
                                shape = RoundedCornerShape(8.dp),
                                color = MaterialTheme.colorScheme.surface,
                                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
                            ) {
                                Text(
                                    text = "#$serialNumber",
                                    modifier = Modifier.padding(horizontal = 7.dp, vertical = 3.dp),
                                    style = MaterialTheme.typography.labelMedium.copy(fontFeatureSettings = "tnum"),
                                    fontWeight = FontWeight.Bold,
                                    color = MaterialTheme.colorScheme.onSurface
                                )
                            }
                        }
                        ProjectTagChip(projectName = displayAppName)
                        MediumTagChip(label = mediumLabel, icon = mediumIcon)
                    }

                    Spacer(modifier = Modifier.size(8.dp))

                    StatusPill(
                        label = statusLabel,
                        foreground = statusFg,
                        background = statusBg
                    )
                }

                HorizontalDivider(thickness = 1.dp, color = MaterialTheme.colorScheme.outline.copy(alpha = 0.7f))
            }

            AnimatedVisibility(visible = !collapsible || expanded) {
                Column(
                    modifier = Modifier.fillMaxWidth()
                ) {
                    if (collapsible) {
                        HorizontalDivider(thickness = 1.dp, color = MaterialTheme.colorScheme.outline.copy(alpha = 0.7f))
                    }

                    Column(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 12.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        if (collapsible) {
                            // Project + Medium + Status inside expanded body
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                FlowRow(
                                    modifier = Modifier.weight(1f),
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    verticalArrangement = Arrangement.spacedBy(6.dp)
                                ) {
                                    ProjectTagChip(projectName = displayAppName)
                                    MediumTagChip(label = mediumLabel, icon = mediumIcon)
                                }

                                Spacer(modifier = Modifier.size(8.dp))

                                StatusPill(
                                    label = statusLabel,
                                    foreground = statusFg,
                                    background = statusBg
                                )
                            }

                            if (subtitleText.isNotEmpty() || (intent.externalRefId.isNotBlank() && !intent.externalRefId.startsWith("lnk_", ignoreCase = true))) {
                                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                    if (subtitleText.isNotEmpty()) {
                                        Text(
                                            text = subtitleText,
                                            style = MaterialTheme.typography.bodyMedium,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                                            maxLines = 2,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                    }
                                    if (intent.externalRefId.isNotBlank() && !intent.externalRefId.startsWith("lnk_", ignoreCase = true)) {
                                        Text(
                                            text = "#${intent.externalRefId}",
                                            style = MaterialTheme.typography.labelSmall.copy(fontFeatureSettings = "tnum"),
                                            fontFamily = FontFamily.Monospace,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                    }
                                }
                            }
                        } else {
                            // Title, Subtitle + Hero Amount (non-collapsible inspector mode)
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.Top
                            ) {
                                Column(
                                    modifier = Modifier.weight(1f),
                                    verticalArrangement = Arrangement.spacedBy(4.dp)
                                ) {
                                    Text(
                                        text = displayTitle,
                                        style = MaterialTheme.typography.titleMedium,
                                        fontWeight = FontWeight.Bold,
                                        color = MaterialTheme.colorScheme.onSurface,
                                        maxLines = 2,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                    if (subtitleText.isNotEmpty()) {
                                        Text(
                                            text = subtitleText,
                                            style = MaterialTheme.typography.bodyMedium,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                                            maxLines = 2,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                    }
                                    if (intent.externalRefId.isNotBlank() && !intent.externalRefId.startsWith("lnk_", ignoreCase = true)) {
                                        Text(
                                            text = "#${intent.externalRefId}",
                                            style = MaterialTheme.typography.labelSmall.copy(fontFeatureSettings = "tnum"),
                                            fontFamily = FontFamily.Monospace,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                    }
                                }

                                Spacer(modifier = Modifier.size(12.dp))

                                Column(horizontalAlignment = Alignment.End) {
                                    Text(
                                        text = formattedPrimaryAmount,
                                        style = MaterialTheme.typography.headlineSmall.copy(fontFeatureSettings = "tnum"),
                                        fontWeight = FontWeight.Bold,
                                        color = if (normalizedStatus == "VERIFIED") OrbitSemanticColors.statusGreen else MaterialTheme.colorScheme.onSurface
                                    )
                                }
                            }
                        }

                // MFS Provider + TrxID + Sender inside tonal strip
                val hasMfsDetails = !intent.provider.isNullOrBlank() ||
                    !intent.trxId.isNullOrBlank() ||
                    !intent.senderNumber.isNullOrBlank()
                if (hasMfsDetails) {
                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(12.dp),
                        color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.65f),
                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.75f))
                    ) {
                        FlowRow(
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            intent.provider?.takeIf { it.isNotBlank() }?.let { prov ->
                                ProviderBadgeChip(
                                    provider = prov,
                                    modifier = Modifier.align(Alignment.CenterVertically)
                                )
                            }
                            intent.trxId?.takeIf { it.isNotBlank() }?.let { trx ->
                                Surface(
                                    modifier = Modifier
                                        .align(Alignment.CenterVertically)
                                        .clip(RoundedCornerShape(8.dp))
                                        .clickable { clipboard.setText(AnnotatedString(trx)) },
                                    shape = RoundedCornerShape(8.dp),
                                    color = MaterialTheme.colorScheme.surface,
                                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
                                ) {
                                    Row(
                                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(5.dp)
                                    ) {
                                        Text(
                                            text = "TrxID: $trx",
                                            style = MaterialTheme.typography.labelMedium.copy(fontFeatureSettings = "tnum"),
                                            fontFamily = FontFamily.Monospace,
                                            fontWeight = FontWeight.SemiBold,
                                            color = MaterialTheme.colorScheme.onSurface
                                        )
                                        Icon(
                                            imageVector = Icons.Default.ContentCopy,
                                            contentDescription = null,
                                            tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                            modifier = Modifier.size(12.dp)
                                        )
                                    }
                                }
                            }
                            intent.senderNumber?.takeIf { it.isNotBlank() }?.let { sender ->
                                Text(
                                    text = sender,
                                    modifier = Modifier.align(Alignment.CenterVertically),
                                    style = MaterialTheme.typography.bodyMedium.copy(fontFeatureSettings = "tnum"),
                                    fontFamily = FontFamily.Monospace,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                        }
                    }
                }

            // Escalation Reason, Trust Flag, Device Offline, Receipt Badges
            val hasAlertBadges = !intent.escalationReason.isNullOrBlank() ||
                !intent.trustFlag.isNullOrBlank() ||
                intent.deviceOnlineAtSubmit == false ||
                safeReceiptUrl != null

            if (hasAlertBadges) {
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    intent.escalationReason?.takeIf { it.isNotBlank() }?.let { reason ->
                        StatusPill(
                            label = reason.replace("_", " "),
                            foreground = OrbitSemanticColors.statusAmber,
                            background = StatusAmberBg
                        )
                    }
                    intent.trustFlag?.takeIf { it.isNotBlank() }?.let { flag ->
                        TrustWarningBadge(trustFlag = flag, compact = true)
                    }
                    if (intent.deviceOnlineAtSubmit == false) {
                        Surface(
                            shape = RoundedCornerShape(8.dp),
                            color = StatusAmberBg,
                            border = BorderStroke(1.dp, StatusAmber.copy(alpha = 0.35f))
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(4.dp)
                            ) {
                                Icon(
                                    imageVector = Icons.Default.WifiOff,
                                    contentDescription = null,
                                    tint = OrbitSemanticColors.statusAmber,
                                    modifier = Modifier.size(13.dp)
                                )
                                Text(
                                    text = stringResource(R.string.intent_device_offline_submit),
                                    style = MaterialTheme.typography.labelMedium,
                                    fontWeight = FontWeight.SemiBold,
                                    color = OrbitSemanticColors.statusAmber
                                )
                            }
                        }
                    }
                    if (safeReceiptUrl != null) {
                        Surface(
                            shape = RoundedCornerShape(8.dp),
                            color = StatusGreenBg,
                            border = BorderStroke(1.dp, StatusGreen.copy(alpha = 0.35f))
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(4.dp)
                            ) {
                                Icon(
                                    imageVector = Icons.AutoMirrored.Filled.ReceiptLong,
                                    contentDescription = null,
                                    tint = OrbitSemanticColors.statusGreen,
                                    modifier = Modifier.size(13.dp)
                                )
                                Text(
                                    text = stringResource(R.string.intent_receipt_attached),
                                    style = MaterialTheme.typography.labelMedium,
                                    fontWeight = FontWeight.SemiBold,
                                    color = OrbitSemanticColors.statusGreen
                                )
                            }
                        }
                    }
                }
            }

            // Dynamic Highlights from Server (deduplicated against subtitle and amount)
            if (filteredHighlights.isNotEmpty()) {
                Surface(
                    modifier = Modifier
                        .fillMaxWidth()
                        .border(1.dp, MaterialTheme.colorScheme.outline, RoundedCornerShape(12.dp)),
                    color = MaterialTheme.colorScheme.surfaceVariant,
                    shape = RoundedCornerShape(12.dp)
                ) {
                    Column(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        filteredHighlights.forEach { hl ->
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.Top
                            ) {
                                Text(
                                    text = hl.label,
                                    style = MaterialTheme.typography.labelMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    modifier = Modifier.weight(0.9f)
                                )
                                Text(
                                    text = hl.value,
                                    style = MaterialTheme.typography.labelMedium.copy(fontFeatureSettings = "tnum"),
                                    fontWeight = FontWeight.SemiBold,
                                    color = MaterialTheme.colorScheme.onSurface,
                                    modifier = Modifier.weight(1.1f),
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        }
                    }
                }
            }

            // Order Placed & Verification Timestamps
            val createdMs = remember(intent.createdAt) { parseIsoEpochMs(intent.createdAt) }
            val verifiedMs = remember(intent.verifiedAt, intent.resolvedAt, intent.updatedAt, normalizedStatus) {
                when (normalizedStatus) {
                    "VERIFIED" -> parseIsoEpochMs(intent.verifiedAt ?: intent.resolvedAt ?: intent.updatedAt)
                    "REJECTED" -> parseIsoEpochMs(intent.resolvedAt ?: intent.updatedAt)
                    else -> null
                }
            }
            if (createdMs != null || verifiedMs != null) {
                Surface(
                    modifier = Modifier
                        .fillMaxWidth()
                        .border(1.dp, MaterialTheme.colorScheme.outline, RoundedCornerShape(12.dp)),
                    color = MaterialTheme.colorScheme.surfaceVariant,
                    shape = RoundedCornerShape(12.dp)
                ) {
                    Column(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        createdMs?.let { ms ->
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.Top
                            ) {
                                Text(
                                    text = stringResource(R.string.intent_time_order_placed),
                                    style = MaterialTheme.typography.labelMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    modifier = Modifier.weight(0.85f)
                                )
                                Text(
                                    text = formatFullTimestamp(ms),
                                    style = MaterialTheme.typography.labelMedium.copy(fontFeatureSettings = "tnum"),
                                    fontWeight = FontWeight.SemiBold,
                                    color = MaterialTheme.colorScheme.onSurface,
                                    modifier = Modifier.weight(1.15f),
                                    textAlign = androidx.compose.ui.text.style.TextAlign.End
                                )
                            }
                        }
                        verifiedMs?.let { ms ->
                            val timeLabel = if (normalizedStatus == "VERIFIED") {
                                stringResource(R.string.intent_time_verified_at)
                            } else {
                                stringResource(R.string.intent_time_rejected_at)
                            }
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.Top
                            ) {
                                Text(
                                    text = timeLabel,
                                    style = MaterialTheme.typography.labelMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    modifier = Modifier.weight(0.85f)
                                )
                                Text(
                                    text = formatFullTimestamp(ms),
                                    style = MaterialTheme.typography.labelMedium.copy(fontFeatureSettings = "tnum"),
                                    fontWeight = FontWeight.SemiBold,
                                    color = if (normalizedStatus == "VERIFIED") {
                                        OrbitSemanticColors.statusGreen
                                    } else {
                                        OrbitSemanticColors.statusRed
                                    },
                                    modifier = Modifier.weight(1.15f),
                                    textAlign = androidx.compose.ui.text.style.TextAlign.End
                                )
                            }
                        }
                    }
                }
            }

            // Admin Correction Audit Banner (when an admin reversed a previous decision)
            intent.lastCorrection?.let { correction ->
                Surface(
                    modifier = Modifier
                        .fillMaxWidth()
                        .border(1.dp, StatusAmber.copy(alpha = 0.45f), RoundedCornerShape(12.dp)),
                    color = StatusAmberBg,
                    shape = RoundedCornerShape(12.dp)
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 9.dp),
                        verticalAlignment = Alignment.Top,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.History,
                            contentDescription = null,
                            tint = OrbitSemanticColors.statusAmber,
                            modifier = Modifier.size(16.dp).padding(top = 1.dp)
                        )
                        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text(
                                text = stringResource(
                                    R.string.intent_correction_badge,
                                    correction.fromStatus,
                                    correction.toStatus
                                ),
                                style = MaterialTheme.typography.labelMedium,
                                fontWeight = FontWeight.SemiBold,
                                color = OrbitSemanticColors.statusAmber
                            )
                            correction.reason?.takeIf { it.isNotBlank() }?.let { reason ->
                                Text(
                                    text = reason,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurface
                                )
                            }
                        }
                    }
                }
            }

            // Compact Single-Row Action Buttons
            val hasAnyButton = isActionable || canMarkVerifiedCorrection || canMarkUnverified || intent.actions.isNotEmpty() || safeAdminUrl != null || safeReceiptUrl != null
            if (hasAnyButton) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    if (isActionable) {
                        CompactActionPillButton(
                            label = stringResource(R.string.intent_approve),
                            icon = Icons.Default.Check,
                            filled = true,
                            containerColor = MaterialTheme.colorScheme.primary,
                            contentColor = MaterialTheme.colorScheme.onPrimary,
                            borderColor = MaterialTheme.colorScheme.primary,
                            enabled = !isActionInProgress,
                            isLoading = isActionInProgress,
                            onClick = onApproveClick
                        )

                        CompactActionPillButton(
                            label = stringResource(R.string.intent_reject),
                            icon = Icons.Default.Close,
                            filled = false,
                            containerColor = Color.Transparent,
                            contentColor = OrbitSemanticColors.statusRed,
                            borderColor = StatusRed.copy(alpha = 0.45f),
                            enabled = !isActionInProgress,
                            onClick = onRejectClick
                        )
                    }

                    if (canMarkVerifiedCorrection) {
                        CompactActionPillButton(
                            label = stringResource(R.string.intent_mark_verified_correction),
                            icon = Icons.Default.Check,
                            filled = false,
                            containerColor = Color.Transparent,
                            contentColor = OrbitSemanticColors.statusGreen,
                            borderColor = StatusGreen.copy(alpha = 0.45f),
                            enabled = !isActionInProgress,
                            onClick = onApproveClick
                        )
                    }

                    if (canMarkUnverified) {
                        CompactActionPillButton(
                            label = stringResource(R.string.intent_mark_unverified),
                            icon = Icons.Default.Close,
                            filled = false,
                            containerColor = Color.Transparent,
                            contentColor = OrbitSemanticColors.statusRed,
                            borderColor = StatusRed.copy(alpha = 0.45f),
                            enabled = !isActionInProgress,
                            onClick = onRejectClick
                        )
                    }

                    intent.actions.forEach { action ->
                        val styleLower = action.style.lowercase(Locale.US)
                        when (styleLower) {
                            "primary" -> CompactActionPillButton(
                                label = action.label,
                                filled = true,
                                containerColor = MaterialTheme.colorScheme.primary,
                                contentColor = MaterialTheme.colorScheme.onPrimary,
                                borderColor = MaterialTheme.colorScheme.primary,
                                enabled = !isActionInProgress,
                                onClick = { onDynamicActionClick(action) }
                            )
                            "danger" -> CompactActionPillButton(
                                label = action.label,
                                filled = false,
                                containerColor = Color.Transparent,
                                contentColor = OrbitSemanticColors.statusRed,
                                borderColor = StatusRed.copy(alpha = 0.45f),
                                enabled = !isActionInProgress,
                                onClick = { onDynamicActionClick(action) }
                            )
                            else -> CompactActionPillButton(
                                label = action.label,
                                filled = false,
                                containerColor = Color.Transparent,
                                contentColor = MaterialTheme.colorScheme.onSurface,
                                borderColor = MaterialTheme.colorScheme.outline,
                                enabled = !isActionInProgress,
                                onClick = { onDynamicActionClick(action) }
                            )
                        }
                    }

                    if (safeReceiptUrl != null) {
                        CompactActionPillButton(
                            label = stringResource(R.string.intent_view_receipt),
                            icon = Icons.AutoMirrored.Filled.ReceiptLong,
                            filled = false,
                            containerColor = Color.Transparent,
                            contentColor = MaterialTheme.colorScheme.onSurface,
                            borderColor = MaterialTheme.colorScheme.outline,
                            onClick = { openSafeExternalUrl(context, safeReceiptUrl, serverBaseUrl) }
                        )
                    }

                    if (safeAdminUrl != null) {
                        CompactActionPillButton(
                            label = stringResource(R.string.intent_open_admin),
                            icon = Icons.AutoMirrored.Filled.OpenInNew,
                            filled = false,
                            containerColor = Color.Transparent,
                            contentColor = MaterialTheme.colorScheme.onSurface,
                            borderColor = MaterialTheme.colorScheme.outline,
                            onClick = { openSafeExternalUrl(context, safeAdminUrl, serverBaseUrl) }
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

@Composable
private fun CompactActionPillButton(
    label: String,
    icon: ImageVector? = null,
    filled: Boolean,
    containerColor: Color,
    contentColor: Color,
    borderColor: Color,
    enabled: Boolean = true,
    isLoading: Boolean = false,
    onClick: () -> Unit
) {
    val pillShape = RoundedCornerShape(8.dp)
    val effectiveAlpha = if (enabled) 1f else 0.5f
    Surface(
        modifier = Modifier
            .height(32.dp)
            .clip(pillShape)
            .clickable(enabled = enabled, onClick = onClick),
        shape = pillShape,
        color = if (filled) containerColor.copy(alpha = effectiveAlpha) else containerColor,
        border = if (filled) null else BorderStroke(1.dp, borderColor.copy(alpha = effectiveAlpha))
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            if (isLoading) {
                CircularProgressIndicator(
                    modifier = Modifier.size(12.dp),
                    strokeWidth = 1.5.dp,
                    color = contentColor
                )
            } else if (icon != null) {
                Icon(
                    imageVector = icon,
                    contentDescription = null,
                    tint = contentColor.copy(alpha = effectiveAlpha),
                    modifier = Modifier.size(12.dp)
                )
            }
            Text(
                text = label,
                style = MaterialTheme.typography.labelSmall.copy(
                    fontSize = 11.sp,
                    lineHeight = 14.sp,
                    fontWeight = FontWeight.SemiBold
                ),
                color = contentColor.copy(alpha = effectiveAlpha),
                maxLines = 1,
                softWrap = false
            )
        }
    }
}

@Composable
fun RejectIntentDialog(
    intent: PaymentIntentDto,
    isSubmitting: Boolean,
    onDismiss: () -> Unit,
    onConfirmReject: (reason: String?) -> Unit
) {
    val context = LocalContext.current
    val isUnverify = intent.status.equals("VERIFIED", ignoreCase = true)
    var reason by remember(intent.id, isUnverify) { mutableStateOf("") }
    val amountText = formatBdtAmount(intent.paidAmount ?: intent.uniqueAmount)
    val friendlyName = remember(intent) { formatBusinessIntentTitle(context, intent) }

    AlertDialog(
        onDismissRequest = { if (!isSubmitting) onDismiss() },
        containerColor = MaterialTheme.colorScheme.surface,
        title = {
            Text(
                text = stringResource(
                    if (isUnverify) R.string.intent_unverify_dialog_title
                    else R.string.intent_reject_dialog_title
                ),
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.Bold
            )
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(
                    text = stringResource(
                        if (isUnverify) R.string.intent_unverify_dialog_body
                        else R.string.intent_reject_dialog_body,
                        friendlyName,
                        amountText
                    ),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurface
                )
                OutlinedTextField(
                    value = reason,
                    onValueChange = { reason = it },
                    label = { Text(stringResource(R.string.intent_reject_reason_label)) },
                    placeholder = {
                        Text(
                            stringResource(
                                if (isUnverify) R.string.intent_unverify_reason_placeholder
                                else R.string.intent_reject_reason_placeholder
                            )
                        )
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
            }
        },
        confirmButton = {
            Button(
                onClick = { onConfirmReject(reason.trim().ifBlank { null }) },
                enabled = !isSubmitting,
                modifier = Modifier.heightIn(min = 48.dp),
                shape = RoundedCornerShape(12.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = StatusRed,
                    contentColor = Color.White
                )
            ) {
                Text(
                    text = stringResource(
                        if (isUnverify) R.string.intent_mark_unverified
                        else R.string.intent_reject
                    ),
                    style = MaterialTheme.typography.labelLarge
                )
            }
        },
        dismissButton = {
            TextButton(
                onClick = onDismiss,
                enabled = !isSubmitting,
                modifier = Modifier.heightIn(min = 48.dp)
            ) {
                Text(
                    text = stringResource(R.string.common_cancel),
                    style = MaterialTheme.typography.labelLarge
                )
            }
        }
    )
}

@Composable
fun ApproveIntentDialog(
    intent: PaymentIntentDto,
    isSubmitting: Boolean,
    onDismiss: () -> Unit,
    onConfirmApprove: (reason: String?) -> Unit
) {
    val context = LocalContext.current
    val isCorrection = intent.status.equals("REJECTED", ignoreCase = true)
    var note by remember(intent.id, isCorrection) { mutableStateOf("") }
    val amountText = formatBdtAmount(intent.paidAmount ?: intent.uniqueAmount)
    val friendlyName = remember(intent) { formatBusinessIntentTitle(context, intent) }

    AlertDialog(
        onDismissRequest = { if (!isSubmitting) onDismiss() },
        containerColor = MaterialTheme.colorScheme.surface,
        title = {
            Text(
                text = stringResource(
                    if (isCorrection) R.string.intent_approve_correction_title
                    else R.string.intent_approve_dialog_title
                ),
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.Bold
            )
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(
                    text = stringResource(
                        if (isCorrection) R.string.intent_approve_correction_body
                        else R.string.intent_approve_dialog_body,
                        friendlyName,
                        amountText
                    ),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurface
                )
                if (isCorrection) {
                    OutlinedTextField(
                        value = note,
                        onValueChange = { note = it },
                        label = { Text(stringResource(R.string.intent_correction_note_label)) },
                        placeholder = { Text(stringResource(R.string.intent_correction_note_placeholder)) },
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
                }
            }
        },
        confirmButton = {
            Button(
                onClick = { onConfirmApprove(if (isCorrection) note.trim().ifBlank { null } else null) },
                enabled = !isSubmitting,
                modifier = Modifier.heightIn(min = 48.dp),
                shape = RoundedCornerShape(12.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = MaterialTheme.colorScheme.primary,
                    contentColor = MaterialTheme.colorScheme.onPrimary
                )
            ) {
                Text(
                    text = stringResource(
                        if (isCorrection) R.string.intent_mark_verified_correction
                        else R.string.intent_approve
                    ),
                    style = MaterialTheme.typography.labelLarge
                )
            }
        },
        dismissButton = {
            TextButton(
                onClick = onDismiss,
                enabled = !isSubmitting,
                modifier = Modifier.heightIn(min = 48.dp)
            ) {
                Text(
                    text = stringResource(R.string.common_cancel),
                    style = MaterialTheme.typography.labelLarge
                )
            }
        }
    )
}
