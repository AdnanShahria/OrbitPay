package com.orbitsaas.payment.ui.orders

import androidx.compose.animation.AnimatedVisibility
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
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Inventory2
import androidx.compose.material.icons.filled.LocalShipping
import androidx.compose.material.icons.filled.Payments
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Link
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.ShoppingBag
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.orbitsaas.payment.R
import com.orbitsaas.payment.data.remote.MerchantOrderDto
import com.orbitsaas.payment.ui.EmptyOrdersStateCard
import com.orbitsaas.payment.ui.OrdersLoadingCard
import com.orbitsaas.payment.ui.components.CollapsibleChevronBadge
import com.orbitsaas.payment.ui.components.CompactActionPillButton
import com.orbitsaas.payment.ui.components.FeedDateSortFilterBar
import com.orbitsaas.payment.ui.components.FeedFilterState
import com.orbitsaas.payment.ui.components.FilteredEmptyFeedCard
import com.orbitsaas.payment.ui.components.MediumTagChip
import com.orbitsaas.payment.ui.components.OrbitSnackbarHost
import com.orbitsaas.payment.ui.components.ProjectTagChip
import com.orbitsaas.payment.ui.components.SegmentedPillTabs
import com.orbitsaas.payment.ui.components.SerialNumberBadge
import com.orbitsaas.payment.ui.components.StatusPill
import com.orbitsaas.payment.ui.components.TriggerTimeBadge
import com.orbitsaas.payment.ui.components.filterAndSortFeedItems
import com.orbitsaas.payment.ui.components.formatBdtAmount
import com.orbitsaas.payment.ui.components.formatBusinessOrderHeadline
import com.orbitsaas.payment.ui.components.formatBusinessOrderSubRef
import com.orbitsaas.payment.ui.components.formatShortTimestamp
import com.orbitsaas.payment.ui.components.isDeliveryOrder
import com.orbitsaas.payment.ui.components.isPaymentLinkOrder
import com.orbitsaas.payment.ui.components.parseIsoEpochMs
import com.orbitsaas.payment.ui.components.rememberFeedFilterState
import com.orbitsaas.payment.ui.theme.OrbitSemanticColors
import com.orbitsaas.payment.ui.theme.StatusAmberBg
import com.orbitsaas.payment.ui.theme.StatusGreenBg
import com.orbitsaas.payment.ui.theme.StatusRed
import com.orbitsaas.payment.ui.theme.StatusRedBg
import com.orbitsaas.payment.ui.viewmodel.DashboardUiState
import java.util.Locale

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun OrdersScreen(
    state: DashboardUiState,
    onRefreshOrders: () -> Unit,
    onOrderAction: (externalOrderId: String, action: String) -> Unit,
    onClearFeedback: () -> Unit,
    onSearchClick: () -> Unit = {}
) {
    val snackbarHostState = remember { SnackbarHostState() }
    var filterTab by rememberSaveable { mutableIntStateOf(0) } // 0 = All, 1 = Needs Action, 2 = COD
    val (feedFilter, setFeedFilter) = rememberFeedFilterState()

    LaunchedEffect(state.feedbackMessage) {
        state.feedbackMessage?.let { msg ->
            snackbarHostState.showSnackbar(msg)
            onClearFeedback()
        }
    }

    val filteredOrders = remember(state.orders, filterTab) {
        when (filterTab) {
            1 -> state.orders.filter {
                it.orderStatus.uppercase(Locale.US) in setOf(
                    "NEW", "PENDING", "AWAITING_CONFIRMATION", "CONFIRMED", "READY_TO_SHIP"
                )
            }
            2 -> state.orders.filter { it.paymentMethod.equals("COD", ignoreCase = true) }
            else -> state.orders
        }
    }
    val dateFilteredOrders = remember(filteredOrders, feedFilter) {
        filterAndSortFeedItems(filteredOrders, feedFilter) { parseIsoEpochMs(it.createdAt) }
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(
                            text = stringResource(R.string.orders_screen_title),
                            style = MaterialTheme.typography.titleLarge,
                            fontWeight = FontWeight.Bold,
                            color = MaterialTheme.colorScheme.onBackground
                        )
                        Text(
                            text = stringResource(R.string.orders_screen_subtitle),
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                },
                actions = {
                    IconButton(
                        onClick = onSearchClick,
                        modifier = Modifier.size(48.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.Search,
                            contentDescription = stringResource(R.string.search_action_cd),
                            tint = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    IconButton(
                        onClick = onRefreshOrders,
                        enabled = !state.isOrdersLoading,
                        modifier = Modifier.size(48.dp)
                    ) {
                        if (state.isOrdersLoading) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(20.dp),
                                strokeWidth = 2.dp
                            )
                        } else {
                            Icon(
                                imageVector = Icons.Default.Refresh,
                                contentDescription = stringResource(R.string.action_refresh_orders),
                                tint = MaterialTheme.colorScheme.onSurfaceVariant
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
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
                .padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            SegmentedPillTabs(
                options = listOf(
                    stringResource(R.string.orders_filter_all, state.orders.size),
                    stringResource(R.string.orders_filter_active),
                    stringResource(R.string.orders_filter_cod)
                ),
                selectedIndex = filterTab,
                onSelect = { filterTab = it }
            )

            FeedDateSortFilterBar(
                filterState = feedFilter,
                totalCount = filteredOrders.size,
                filteredCount = dateFilteredOrders.size,
                onFilterChange = setFeedFilter
            )

            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(top = 4.dp, bottom = 24.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                if (state.isOrdersLoading && state.orders.isEmpty()) {
                    item { OrdersLoadingCard() }
                } else if (filteredOrders.isEmpty()) {
                    item { EmptyOrdersStateCard(onRefresh = onRefreshOrders) }
                } else if (dateFilteredOrders.isEmpty()) {
                    item {
                        FilteredEmptyFeedCard(
                            totalCount = filteredOrders.size,
                            onResetFilter = { setFeedFilter(FeedFilterState()) }
                        )
                    }
                } else {
                    itemsIndexed(dateFilteredOrders, key = { _, it -> it.externalOrderId }) { index, order ->
                        MerchantOrderCard(
                            order = order,
                            serialNumber = index + 1,
                            isActionInProgress = state.actionInProgressOrderId == order.externalOrderId,
                            onAction = { action -> onOrderAction(order.externalOrderId, action) }
                        )
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun MerchantOrderCard(
    order: MerchantOrderDto,
    serialNumber: Int,
    isActionInProgress: Boolean,
    onAction: (String) -> Unit
) {
    val context = LocalContext.current
    val cardShape = RoundedCornerShape(16.dp)
    var expanded by rememberSaveable(order.externalOrderId) { mutableStateOf(false) }

    val normalizedOrder = order.orderStatus.uppercase(Locale.US)
    val normalizedPay = order.paymentStatus.uppercase(Locale.US)
    val normalizedMethod = order.paymentMethod.uppercase(Locale.US)
    val headline = remember(order) { formatBusinessOrderHeadline(context, order) }
    val subRef = remember(order) { formatBusinessOrderSubRef(context, order) }
    val showDeliveryActions = remember(order) { isDeliveryOrder(order) }
    val placedTimeText = remember(order.createdAt) {
        parseIsoEpochMs(order.createdAt)?.let { formatShortTimestamp(it) }
    }

    val methodLabel = when (normalizedMethod) {
        "COD" -> stringResource(R.string.payment_method_cod)
        "ORBIT_MFS" -> stringResource(R.string.payment_method_orbit_mfs)
        "CARD" -> stringResource(R.string.payment_method_card)
        else -> normalizedMethod.replace("_", " ")
    }

    val localizedOrderStatus = when (normalizedOrder) {
        "PENDING", "NEW", "AWAITING_CONFIRMATION" -> stringResource(R.string.order_status_pending)
        "CONFIRMED" -> stringResource(R.string.order_status_confirmed)
        "READY_TO_SHIP" -> stringResource(R.string.order_status_ready_to_ship)
        "SHIPPED" -> stringResource(R.string.order_status_shipped)
        "DELIVERED" -> stringResource(R.string.order_status_delivered)
        "COMPLETED" -> stringResource(R.string.order_status_completed)
        "CANCELLED" -> stringResource(R.string.order_status_cancelled)
        "REJECTED" -> stringResource(R.string.order_status_rejected)
        else -> normalizedOrder.replace("_", " ")
    }

    val (orderFg, orderBg) = when (normalizedOrder) {
        "CONFIRMED", "DELIVERED", "COMPLETED" -> OrbitSemanticColors.statusGreen to StatusGreenBg
        "CANCELLED", "REJECTED" -> OrbitSemanticColors.statusRed to StatusRedBg
        "READY_TO_SHIP", "SHIPPED" -> MaterialTheme.colorScheme.onSurface to MaterialTheme.colorScheme.surfaceVariant
        else -> OrbitSemanticColors.statusAmber to StatusAmberBg
    }

    val localizedPayStatus = when (normalizedPay) {
        "PAID" -> stringResource(R.string.pay_status_paid)
        "VERIFIED" -> stringResource(R.string.pay_status_verified)
        "FAILED" -> stringResource(R.string.pay_status_failed)
        else -> stringResource(R.string.pay_status_pending)
    }

    val (payFg, payBg) = when (normalizedPay) {
        "PAID", "VERIFIED" -> OrbitSemanticColors.statusGreen to StatusGreenBg
        "FAILED" -> OrbitSemanticColors.statusRed to StatusRedBg
        else -> OrbitSemanticColors.statusAmber to StatusAmberBg
    }

    Card(
        modifier = Modifier
            .fillMaxWidth()
            .border(1.dp, MaterialTheme.colorScheme.outline, cardShape),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        elevation = CardDefaults.cardElevation(defaultElevation = 1.dp),
        shape = cardShape
    ) {
        Column(modifier = Modifier.fillMaxWidth()) {
            // Compact Collapsible Header: Serial # + Headline + Amount + Chevron
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(cardShape)
                    .clickable { expanded = !expanded }
                    .padding(horizontal = 12.dp, vertical = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                SerialNumberBadge(number = serialNumber)

                Column(
                    modifier = Modifier.weight(1f),
                    verticalArrangement = Arrangement.spacedBy(2.dp)
                ) {
                    Text(
                        text = headline,
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onSurface,
                        maxLines = if (expanded) 3 else 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Box(
                            modifier = Modifier
                                .size(6.dp)
                                .clip(CircleShape)
                                .background(orderFg)
                        )
                        Text(
                            text = listOfNotNull(localizedOrderStatus, localizedPayStatus).joinToString(" · "),
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }

                Text(
                    text = formatBdtAmount(order.baseAmount),
                    style = MaterialTheme.typography.titleSmall.copy(fontFeatureSettings = "tnum"),
                    fontWeight = FontWeight.Bold,
                    color = if (normalizedPay == "PAID" || normalizedPay == "VERIFIED") OrbitSemanticColors.statusGreen else MaterialTheme.colorScheme.onSurface,
                    maxLines = 1
                )

                CollapsibleChevronBadge(expanded = expanded)
            }

            AnimatedVisibility(visible = expanded) {
                Column(modifier = Modifier.fillMaxWidth()) {
                    val isLink = isPaymentLinkOrder(order)
                    val triggerEpochMs = remember(order.createdAt) { parseIsoEpochMs(order.createdAt) }
                    HorizontalDivider(thickness = 1.dp, color = MaterialTheme.colorScheme.outline.copy(alpha = 0.7f))

                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.55f))
                            .padding(horizontal = 12.dp, vertical = 8.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Row(
                            modifier = Modifier
                                .weight(1f)
                                .padding(end = 6.dp),
                            horizontalArrangement = Arrangement.spacedBy(5.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            order.projectName?.takeIf { it.isNotBlank() }?.let { proj ->
                                ProjectTagChip(
                                    projectName = proj,
                                    modifier = Modifier.widthIn(max = 112.dp)
                                )
                            }
                            MediumTagChip(
                                label = stringResource(if (isLink) R.string.medium_payment_link else R.string.medium_storefront_checkout),
                                icon = if (isLink) Icons.Default.Link else Icons.Default.ShoppingBag,
                                modifier = Modifier.weight(1f, fill = false)
                            )
                        }
                        TriggerTimeBadge(epochMs = triggerEpochMs)
                    }

                    Column(
                        modifier = Modifier.padding(12.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        val metaSubLine = listOfNotNull(subRef, placedTimeText).joinToString(" · ")
                        if (metaSubLine.isNotBlank()) {
                            Text(
                                text = metaSubLine,
                                style = MaterialTheme.typography.labelMedium.copy(fontFeatureSettings = "tnum"),
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }

                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            StatusPill(
                                label = methodLabel,
                                foreground = MaterialTheme.colorScheme.onSurface,
                                background = MaterialTheme.colorScheme.surfaceVariant
                            )
                            StatusPill(label = localizedOrderStatus, foreground = orderFg, background = orderBg)
                            StatusPill(label = localizedPayStatus, foreground = payFg, background = payBg)
                        }

                        val customerSummary = listOfNotNull(
                            order.customerName?.takeIf { it.isNotBlank() && !it.trim().equals(headline, ignoreCase = true) },
                            order.customerPhone?.takeIf { it.isNotBlank() && !it.trim().equals(headline, ignoreCase = true) }
                        ).joinToString(" · ")
                        if (customerSummary.isNotBlank()) {
                            Text(
                                text = customerSummary,
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurface
                            )
                        }
                        order.itemsSummary?.takeIf { it.isNotBlank() }?.let { items ->
                            Text(
                                text = items,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 3,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                        order.shippingAddress?.takeIf { it.isNotBlank() }?.let { addr ->
                            Text(
                                text = addr,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 3,
                                overflow = TextOverflow.Ellipsis
                            )
                        }

                        val isTerminal = normalizedOrder in setOf("CANCELLED", "DELIVERED", "COMPLETED")
                        if (!isTerminal) {
                            HorizontalDivider(color = MaterialTheme.colorScheme.outline.copy(alpha = 0.6f))
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .horizontalScroll(rememberScrollState()),
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                val isPending = normalizedOrder in setOf(
                                    "PENDING", "NEW", "PLACED", "UNCONFIRMED", "AWAITING_CONFIRMATION"
                                )
                                if (isPending) {
                                    CompactActionPillButton(
                                        label = stringResource(R.string.order_action_confirm),
                                        icon = Icons.Default.Check,
                                        filled = true,
                                        containerColor = MaterialTheme.colorScheme.primary,
                                        contentColor = MaterialTheme.colorScheme.onPrimary,
                                        borderColor = MaterialTheme.colorScheme.primary,
                                        enabled = !isActionInProgress,
                                        isLoading = isActionInProgress,
                                        onClick = { onAction("CONFIRM") }
                                    )
                                }
                                if (showDeliveryActions && normalizedOrder !in setOf("READY_TO_SHIP", "SHIPPED")) {
                                    CompactActionPillButton(
                                        label = stringResource(R.string.order_action_ready_to_ship),
                                        icon = Icons.Default.Inventory2,
                                        filled = false,
                                        contentColor = MaterialTheme.colorScheme.onSurface,
                                        borderColor = MaterialTheme.colorScheme.outline,
                                        enabled = !isActionInProgress,
                                        onClick = { onAction("READY_TO_SHIP") }
                                    )
                                }
                                if (showDeliveryActions && normalizedOrder != "SHIPPED") {
                                    CompactActionPillButton(
                                        label = stringResource(R.string.order_action_mark_shipped),
                                        icon = Icons.Default.LocalShipping,
                                        filled = false,
                                        contentColor = MaterialTheme.colorScheme.onSurface,
                                        borderColor = MaterialTheme.colorScheme.outline,
                                        enabled = !isActionInProgress,
                                        onClick = { onAction("SHIP") }
                                    )
                                }
                                if (normalizedPay != "PAID") {
                                    CompactActionPillButton(
                                        label = stringResource(R.string.order_action_mark_paid),
                                        icon = Icons.Default.Payments,
                                        filled = true,
                                        containerColor = MaterialTheme.colorScheme.primary,
                                        contentColor = MaterialTheme.colorScheme.onPrimary,
                                        borderColor = MaterialTheme.colorScheme.primary,
                                        enabled = !isActionInProgress,
                                        isLoading = isActionInProgress,
                                        onClick = { onAction("MARK_PAID") }
                                    )
                                }
                                if (normalizedOrder != "SHIPPED") {
                                    CompactActionPillButton(
                                        label = stringResource(R.string.order_action_cancel),
                                        icon = Icons.Default.Close,
                                        filled = false,
                                        contentColor = OrbitSemanticColors.statusRed,
                                        borderColor = StatusRed.copy(alpha = 0.45f),
                                        enabled = !isActionInProgress,
                                        onClick = { onAction("CANCEL") }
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
