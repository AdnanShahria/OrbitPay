package com.orbitsaas.payment.data.remote

import kotlinx.serialization.Serializable

@Serializable
data class AdminLoginRequest(
    val email: String,
    val password: String,
    val deviceType: String = "ANDROID",
    val deviceName: String? = null
)

@Serializable
data class AdminUserDto(
    val id: String = "",
    val email: String = "",
    val fullName: String = "",
    val role: String = "SUPPORT_MONITOR",
    val isActive: Boolean = true
)

@Serializable
data class AdminSessionDto(
    val id: String = "",
    val role: String = "",
    val deviceType: String? = null,
    val expiresAt: String? = null
)

@Serializable
data class AdminLoginData(
    val accessToken: String = "",
    val session: AdminSessionDto? = null,
    val admin: AdminUserDto? = null,
    val canUseSupportMode: Boolean = false
)

@Serializable
data class MonitorMerchantSummaryDto(
    val id: String,
    val storeName: String,
    val slug: String = "",
    val accountMode: String = "STANDALONE",
    val verificationMode: String = "AUTO",
    val isActive: Boolean = true,
    val isOnline: Boolean = false,
    val lastSeenAt: String? = null,
    val walletsCount: Int = 0,
    val manualReviewCount: Int = 0,
    val waitingCount: Int = 0,
    val stuckCount: Int = 0,
    val accessModeAllowed: String = "READ_ONLY"
)

@Serializable
data class ImpersonateRequest(
    val accessMode: String = "READ_ONLY",
    val deviceType: String = "ANDROID",
    val ttlSeconds: Int = 900
)

@Serializable
data class ImpersonateData(
    val impersonationToken: String = "",
    val impersonationSessionId: String = "",
    val expiresAt: String = "",
    val absoluteExpiresAt: String = "",
    val expiresIn: Int = 900,
    val accessMode: String = "READ_ONLY",
    val adminSessionId: String = "",
    val impersonatedByAdminId: String = "",
    val merchant: MonitorMerchantSummaryDto
)

@Serializable
data class ExitImpersonationRequest(
    val impersonationSessionId: String? = null,
    val merchantId: String? = null
)

@Serializable
data class EscalationSummaryDto(
    val code: String? = null,
    val expectedAmountBdt: Double = 0.0,
    val uniqueAmountBdt: Double = 0.0,
    val receivedAmountBdt: Double? = null,
    val amountDeltaBdt: Double? = null,
    val receivedAmountSource: String = "NONE",
    val titleEn: String = "",
    val explanationEn: String = "",
    val explanationBn: String = "",
    val recommendedAction: String = "MANUAL_CHECK"
)

@Serializable
data class RealtimeTicketData(
    val ticket: String = "",
    val expiresIn: Int = 30
)
