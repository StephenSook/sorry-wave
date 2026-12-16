package com.stephensookra.sorrywave

import android.content.Context
import android.content.Intent
import androidx.core.content.edit

// Each delivery is distinct, even when the same shortcut is tapped twice.
internal class ShortcutRoute(val slug: String, val typing: Boolean)

private val Context.cornerPreferences get() = getSharedPreferences("corners", Context.MODE_PRIVATE)

internal fun Context.saveLastCorner(slug: String) {
    cornerPreferences.edit { putString("last", slug) }
}

internal fun Context.shortcutRoute(intent: Intent): ShortcutRoute? {
    val typing = when (intent.getStringExtra("action")) {
        "tell" -> true
        "corner" -> false
        else -> return null
    }
    val last = cornerPreferences.getString("last", null)
    val known = last?.takeIf { assets.list("corners")?.contains("$it.json") == true }
    return ShortcutRoute(known ?: "ga-chastain-frey", typing)
}
