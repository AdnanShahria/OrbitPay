package com.orbitsaas.payment.data.remote

import kotlinx.serialization.Serializable

@Serializable
data class AnalyticsPeriodInfoDto(
    val period: String = "this_month",
    val monthKey: String? = null,
    val startIso: String? = null,
    val endIso: String? = null,
    val calendarDays: Int = 1,
    val activeDays: Int = 0,
    val timezone: String = "Asia/Dhaka"
)

@Serializable
data class AnalyticsKpisDto(
    val verifiedVolume: Double = 0.0,
    val verifiedCount: Int = 0,
    val prevPeriodVolume: Double = 0.0,
    val prevPeriodCount: Int = 0,
    val volumeChangePct: Double? = null,
    val countChangePct: Double? = null,
    val currentMonthKey: String = "",
    val lastMonthKey: String = "",
    val lastMonthVerifiedVolume: Double = 0.0,
    val lastMonthVerifiedCount: Int = 0,
    val allTimeVerifiedVolume: Double = 0.0,
    val allTimeVerifiedCount: Int = 0,
    val dailyAvgVolume: Double = 0.0,
    val activeDayAvgVolume: Double = 0.0,
    val dailyAvgPayments: Double = 0.0,
    val dailyAvgOrders: Double = 0.0,
    val avgTicketSize: Double = 0.0,
    val totalOrdersCount: Int = 0,
    val paidOrdersCount: Int = 0,
    val unclaimedCount: Int = 0,
    val unclaimedVolume: Double = 0.0,
    val pendingReviewCount: Int = 0,
    val rejectedCount: Int = 0,
    val autoVerifiedCount: Int = 0,
    val manualVerifiedCount: Int = 0,
    val autoVerifyRatePct: Double = 0.0
)

@Serializable
data class AnalyticsBestDayDto(
    val date: String = "",
    val volume: Double = 0.0,
    val count: Int = 0
)

@Serializable
data class AnalyticsPeakHourDto(
    val hour24: Int = 0,
    val count: Int = 0,
    val volume: Double = 0.0
)

@Serializable
data class AnalyticsPeakWindowDto(
    val startHour24: Int = 0,
    val endHour24: Int = 0,
    val count: Int = 0,
    val volume: Double = 0.0
)

@Serializable
data class AnalyticsBusiestWeekdayDto(
    val weekday: Int = 0,
    val count: Int = 0,
    val volume: Double = 0.0
)

@Serializable
data class AnalyticsTopProviderDto(
    val provider: String = "",
    val volume: Double = 0.0,
    val count: Int = 0,
    val sharePct: Double = 0.0
)

@Serializable
data class AnalyticsTopProjectDto(
    val projectId: String? = null,
    val projectName: String = "",
    val volume: Double = 0.0,
    val count: Int = 0,
    val sharePct: Double = 0.0
)

@Serializable
data class AnalyticsStoryDto(
    val bestDay: AnalyticsBestDayDto? = null,
    val peakHour: AnalyticsPeakHourDto? = null,
    val peakWindow: AnalyticsPeakWindowDto? = null,
    val busiestWeekday: AnalyticsBusiestWeekdayDto? = null,
    val topProvider: AnalyticsTopProviderDto? = null,
    val topProject: AnalyticsTopProjectDto? = null
)

@Serializable
data class AnalyticsMonthlyPointDto(
    val month: String = "",
    val verifiedVolume: Double = 0.0,
    val verifiedCount: Int = 0,
    val ordersCount: Int = 0,
    val unclaimedCount: Int = 0,
    val dailyAvgVolume: Double = 0.0,
    val avgTicketSize: Double = 0.0
)

@Serializable
data class AnalyticsDailyPointDto(
    val date: String = "",
    val verifiedVolume: Double = 0.0,
    val verifiedCount: Int = 0,
    val ordersCount: Int = 0,
    val unclaimedCount: Int = 0
)

@Serializable
data class AnalyticsHourlyPointDto(
    val hour: Int = 0,
    val paymentsCount: Int = 0,
    val ordersCount: Int = 0,
    val totalActivityCount: Int = 0,
    val verifiedVolume: Double = 0.0
)

@Serializable
data class AnalyticsWeekdayPointDto(
    val weekday: Int = 0,
    val count: Int = 0,
    val ordersCount: Int = 0,
    val verifiedVolume: Double = 0.0
)

@Serializable
data class AnalyticsProviderShareDto(
    val provider: String = "",
    val verifiedVolume: Double = 0.0,
    val verifiedCount: Int = 0,
    val unclaimedCount: Int = 0,
    val sharePct: Double = 0.0
)

@Serializable
data class AnalyticsProjectShareDto(
    val projectId: String? = null,
    val projectName: String = "",
    val verifiedVolume: Double = 0.0,
    val verifiedCount: Int = 0,
    val sharePct: Double = 0.0
)

@Serializable
data class AnalyticsOverviewDto(
    val periodInfo: AnalyticsPeriodInfoDto = AnalyticsPeriodInfoDto(),
    val kpis: AnalyticsKpisDto = AnalyticsKpisDto(),
    val story: AnalyticsStoryDto = AnalyticsStoryDto(),
    val monthlyHistory: List<AnalyticsMonthlyPointDto> = emptyList(),
    val dailyHistory: List<AnalyticsDailyPointDto> = emptyList(),
    val hourlyDistribution: List<AnalyticsHourlyPointDto> = emptyList(),
    val weekdayDistribution: List<AnalyticsWeekdayPointDto> = emptyList(),
    val providerBreakdown: List<AnalyticsProviderShareDto> = emptyList(),
    val projectBreakdown: List<AnalyticsProjectShareDto> = emptyList()
)

@Serializable
data class AnalyticsHistoryItemDto(
    val id: String = "",
    val source: String = "payments",
    val externalRefId: String = "",
    val title: String = "",
    val subtitle: String = "",
    val projectId: String? = null,
    val projectName: String? = null,
    val vertical: String? = null,
    val provider: String? = null,
    val status: String = "",
    val amount: Double = 0.0,
    val baseAmount: Double = 0.0,
    val trxId: String? = null,
    val senderNumber: String? = null,
    val receiverNumber: String? = null,
    val customerName: String? = null,
    val customerPhone: String? = null,
    val customerEmail: String? = null,
    val matchType: String? = null,
    val resolutionSource: String? = null,
    val rawSms: String? = null,
    val smsSender: String? = null,
    val trustFlag: String? = null,
    val eventAt: String = "",
    val createdAt: String = "",
    val verifiedAt: String? = null
)

@Serializable
data class AnalyticsHistorySummaryDto(
    val verifiedVolume: Double = 0.0,
    val verifiedCount: Int = 0
)

@Serializable
data class AnalyticsHistoryPageDto(
    val source: String = "payments",
    val items: List<AnalyticsHistoryItemDto> = emptyList(),
    val total: Int = 0,
    val summary: AnalyticsHistorySummaryDto = AnalyticsHistorySummaryDto(),
    val limit: Int = 30,
    val offset: Int = 0
)
