package com.orbitsaas.payment

import com.orbitsaas.payment.data.remote.ReleaseChangelogEntryDto
import com.orbitsaas.payment.update.AppUpdateManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Unit tests verifying direct-to-latest OTA upgrade resolution when a client on
 * an older build (e.g. v1.0.1) skips multiple intermediate releases (up to v1.0.29).
 */
class DirectLatestUpgradePlanTest {

    @Test
    fun olderCachedCandidateIsSupersededDirectlyByLatestVersion() {
        assertTrue(
            AppUpdateManager.isDirectUpgradeSuperseding(
                currentCandidateVersionCode = 2,
                serverVersionCode = 29,
                installedVersionCode = 1
            )
        )
    }

    @Test
    fun initialCheckSupersedesNullCandidateWhenServerIsNewer() {
        assertTrue(
            AppUpdateManager.isDirectUpgradeSuperseding(
                currentCandidateVersionCode = null,
                serverVersionCode = 29,
                installedVersionCode = 1
            )
        )
    }

    @Test
    fun sameOrOlderServerVersionDoesNotSupersede() {
        assertFalse(
            AppUpdateManager.isDirectUpgradeSuperseding(
                currentCandidateVersionCode = 29,
                serverVersionCode = 29,
                installedVersionCode = 1
            )
        )
        assertFalse(
            AppUpdateManager.isDirectUpgradeSuperseding(
                currentCandidateVersionCode = null,
                serverVersionCode = 29,
                installedVersionCode = 29
            )
        )
    }

    @Test
    fun cumulativeChangelogIncludesSkippedVersionsInDescendingOrder() {
        val entries = listOf(
            ReleaseChangelogEntryDto(
                id = "rel_2",
                versionCode = 2,
                versionName = "1.0.2",
                releaseNotes = "Minor UI polish"
            ),
            ReleaseChangelogEntryDto(
                id = "rel_29",
                versionCode = 29,
                versionName = "1.0.29",
                releaseNotes = "Direct OTA jump & Bangla language switcher fix"
            ),
            ReleaseChangelogEntryDto(
                id = "rel_16",
                versionCode = 16,
                versionName = "1.0.16",
                releaseNotes = "Quiet mode & persistent order alerts"
            )
        )

        val formatted = AppUpdateManager.buildCumulativeChangelogText(
            latestNotes = "Fallback",
            serverCumulativeNotes = "",
            entries = entries
        )

        assertEquals(
            "v1.0.29: Direct OTA jump & Bangla language switcher fix\n" +
                "v1.0.16: Quiet mode & persistent order alerts\n" +
                "v1.0.2: Minor UI polish",
            formatted
        )
    }

    @Test
    fun cumulativeChangelogPrefersServerProvidedCumulativeText() {
        val formatted = AppUpdateManager.buildCumulativeChangelogText(
            latestNotes = "Latest only",
            serverCumulativeNotes = "v1.0.29: Top fix\nv1.0.2: Earlier fix",
            entries = emptyList()
        )
        assertEquals("v1.0.29: Top fix\nv1.0.2: Earlier fix", formatted)
    }
}
