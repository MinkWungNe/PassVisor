package com.minkwungne.passvisor

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.view.autofill.AutofillManager
import androidx.annotation.Keep

@Keep
object AutofillSettingsHelper {
  @JvmStatic
  fun isAutofillServiceEnabled(context: Context): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
      return false
    }
    return try {
      val manager = context.getSystemService(AutofillManager::class.java) ?: return false
      manager.isAutofillSupported && manager.hasEnabledAutofillServices()
    } catch (_: Throwable) {
      false
    }
  }

  @JvmStatic
  fun openAutofillSettings(context: Context): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
      return false
    }
    return try {
      val intent = Intent(Settings.ACTION_REQUEST_SET_AUTOFILL_SERVICE).apply {
        data = Uri.parse("package:${context.packageName}")
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      context.startActivity(intent)
      true
    } catch (_: Throwable) {
      try {
        val fallback = Intent(Settings.ACTION_SETTINGS).apply {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(fallback)
        true
      } catch (_: Throwable) {
        false
      }
    }
  }
}
