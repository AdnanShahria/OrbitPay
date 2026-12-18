package com.orbitsaas.payment.ui.locale

import android.content.Context
import android.content.ContextWrapper
import android.content.res.Configuration
import android.content.res.Resources
import android.telephony.TelephonyManager
import androidx.annotation.StringRes
import com.orbitsaas.payment.widget.PendingPaymentsWidgetProvider
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.util.Locale
import java.util.TimeZone

/**
 * Manages reactive in-app locale switching without forcing Activity recreation
 * (eliminating black-screen flashes and route/state reloads when toggling বাংলা / EN)
 * and persists the user's selected language tag ("en" or "bn") in SharedPreferences.
 */
object LocaleHelper {
    const val LANG_SYSTEM = "system"
    const val LANG_ENGLISH = "en"
    const val LANG_BANGLA = "bn"

    private const val PREFS_NAME = "orbit_payment_preferences"
    private const val KEY_APP_LANGUAGE = "app_language"
    private const val KEY_EXPLICIT_LANGUAGE = "app_language_explicit"

    private val _languageFlow = MutableStateFlow(LANG_BANGLA)
    val languageFlow: StateFlow<String> = _languageFlow.asStateFlow()

    fun applyAutoCountryLocaleIfUnset(context: Context) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val hasExplicitChoice = prefs.getBoolean(KEY_EXPLICIT_LANGUAGE, false)
        val saved = prefs.getString(KEY_APP_LANGUAGE, null)?.trim()?.lowercase(Locale.US)

        val targetTag = if (hasExplicitChoice && (saved == LANG_BANGLA || saved == LANG_ENGLISH)) {
            saved
        } else {
            LANG_BANGLA
        }

        prefs.edit().putString(KEY_APP_LANGUAGE, targetTag).apply()
        Locale.setDefault(Locale(targetTag))
        _languageFlow.value = targetTag
    }

    fun detectPreferredCountryLanguage(context: Context): String {
        val deviceLang = Locale.getDefault().language.lowercase(Locale.US)
        val deviceCountry = Locale.getDefault().country.uppercase(Locale.US)
        val timeZoneId = TimeZone.getDefault().id

        val telephony = runCatching {
            context.getSystemService(Context.TELEPHONY_SERVICE) as? TelephonyManager
        }.getOrNull()

        val simCountry = telephony?.simCountryIso?.trim()?.uppercase(Locale.US).orEmpty()
        val netCountry = telephony?.networkCountryIso?.trim()?.uppercase(Locale.US).orEmpty()

        val isBangladesh = deviceLang == "bn" ||
            deviceCountry == "BD" ||
            simCountry == "BD" ||
            netCountry == "BD" ||
            timeZoneId.equals("Asia/Dhaka", ignoreCase = true)

        return if (isBangladesh) LANG_BANGLA else LANG_BANGLA
    }

    fun setLanguage(context: Context, tag: String) {
        val normalized = normalizeLanguageTag(tag)

        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_APP_LANGUAGE, normalized)
            .putBoolean(KEY_EXPLICIT_LANGUAGE, true)
            .apply()

        Locale.setDefault(Locale(normalized))
        _languageFlow.value = normalized

        runCatching {
            PendingPaymentsWidgetProvider.updateAllWidgets(context.applicationContext)
        }
    }

    fun currentLanguage(context: Context): String {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val hasExplicitChoice = prefs.getBoolean(KEY_EXPLICIT_LANGUAGE, false)
        val saved = prefs.getString(KEY_APP_LANGUAGE, LANG_BANGLA)
            ?.trim()
            ?.lowercase(Locale.US)
        val resolved = if (hasExplicitChoice && saved == LANG_ENGLISH) LANG_ENGLISH else LANG_BANGLA
        if (_languageFlow.value != resolved) {
            _languageFlow.value = resolved
        }
        return resolved
    }

    fun isBanglaActive(context: Context): Boolean = currentLanguage(context) == LANG_BANGLA

    fun wrapContext(base: Context, tagOverride: String? = null): Context {
        val targetTag = normalizeLanguageTag(tagOverride ?: currentLanguage(base))
        val locale = Locale(targetTag)
        Locale.setDefault(locale)
        val config = Configuration(base.resources.configuration).apply {
            setLocale(locale)
            setLayoutDirection(locale)
        }
        return base.createConfigurationContext(config)
    }

    fun wrapActivityContext(activityBase: Context, tagOverride: String? = null): Context {
        val localizedResources = wrapContext(activityBase, tagOverride).resources
        return object : ContextWrapper(activityBase) {
            override fun getResources(): Resources = localizedResources

            override fun createConfigurationContext(overrideConfiguration: Configuration): Context {
                return activityBase.createConfigurationContext(overrideConfiguration)
            }
        }
    }

    fun string(context: Context, @StringRes resId: Int, vararg formatArgs: Any): String {
        val localized = wrapContext(context)
        return if (formatArgs.isEmpty()) {
            localized.getString(resId)
        } else {
            localized.getString(resId, *formatArgs)
        }
    }

    private fun normalizeLanguageTag(tag: String?): String {
        return when (tag?.trim()?.lowercase(Locale.US)) {
            LANG_ENGLISH -> LANG_ENGLISH
            else -> LANG_BANGLA
        }
    }
}
