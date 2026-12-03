package com.orbitsaas.payment.util

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings

/**
 * Launches OEM-specific Auto-start / Background Power settings (Xiaomi, OPPO, Realme,
 * Vivo, OnePlus, Samsung, Tecno/Infinix, Huawei) with safe fallback to App Info.
 */
object OemBackgroundHelper {

    private val OEM_AUTOSTART_INTENTS = listOf(
        // Xiaomi / Redmi / POCO (MIUI / HyperOS)
        ComponentName(
            "com.miui.securitycenter",
            "com.miui.permcenter.autostart.AutoStartManagementActivity"
        ),
        // OPPO / Realme (ColorOS / Realme UI)
        ComponentName(
            "com.coloros.safecenter",
            "com.coloros.safecenter.permission.startup.StartupAppListActivity"
        ),
        ComponentName(
            "com.coloros.safecenter",
            "com.coloros.safecenter.startupapp.StartupAppListActivity"
        ),
        ComponentName(
            "com.oppo.safe",
            "com.oppo.safe.permission.startup.StartupAppListActivity"
        ),
        // Vivo / iQOO (FuntouchOS / OriginOS)
        ComponentName(
            "com.iqoo.secure",
            "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity"
        ),
        ComponentName(
            "com.vivo.permissionmanager",
            "com.vivo.permissionmanager.activity.BgStartUpManagerActivity"
        ),
        // OnePlus (OxygenOS)
        ComponentName(
            "com.oneplus.security",
            "com.oneplus.security.chainlaunch.view.ChainLaunchAppListActivity"
        ),
        // Tecno / Infinix / Itel (HiOS / XOS)
        ComponentName(
            "com.transsion.phonemaster",
            "com.transsion.phonemaster.autostart.AutoStartActivity"
        ),
        // Huawei / Honor
        ComponentName(
            "com.huawei.systemmanager",
            "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"
        ),
        // Asus
        ComponentName(
            "com.asus.mobilemanager",
            "com.asus.mobilemanager.entry.FunctionActivity"
        ),
        // Samsung Device Care Battery
        ComponentName(
            "com.samsung.android.lool",
            "com.samsung.android.sm.battery.ui.BatteryActivity"
        )
    )

    fun openAutoStartOrBackgroundSettings(context: Context): Boolean {
        val pm = context.packageManager
        for (component in OEM_AUTOSTART_INTENTS) {
            val intent = Intent().apply {
                this.component = component
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            val resolvable = pm.queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY)
            if (resolvable.isNotEmpty()) {
                val launched = runCatching { context.startActivity(intent) }.isSuccess
                if (launched) return true
            }
        }

        val appInfoIntent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
            data = Uri.parse("package:${context.packageName}")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        return runCatching { context.startActivity(appInfoIntent) }.isSuccess
    }
}
