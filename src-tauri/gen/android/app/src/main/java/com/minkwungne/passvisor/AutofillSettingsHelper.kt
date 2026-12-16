package com.minkwungne.passvisor

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.BitmapDrawable
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.util.Base64
import android.view.autofill.AutofillManager
import androidx.annotation.Keep
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream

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

  @JvmStatic
  fun listInstalledApps(context: Context): String {
    return try {
      val pm = context.packageManager ?: return "[]"
      val mainIntent = Intent(Intent.ACTION_MAIN, null).apply {
        addCategory(Intent.CATEGORY_LAUNCHER)
      }
      @Suppress("DEPRECATION")
      val resolveInfos = pm.queryIntentActivities(mainIntent, 0)
      val seen = HashSet<String>()
      data class AppRow(val pkg: String, val label: String, val iconUrl: String?)
      val apps = ArrayList<AppRow>()

      for (info in resolveInfos) {
        val pkg = info.activityInfo?.packageName?.trim()?.lowercase() ?: continue
        if (pkg.isEmpty() || pkg == context.packageName.lowercase() || !seen.add(pkg)) {
          continue
        }
        val label = try {
          info.loadLabel(pm)?.toString()?.trim()?.takeIf { it.isNotEmpty() } ?: pkg
        } catch (_: Throwable) {
          pkg
        }
        val iconUrl = renderLauncherIconDataUrl(pm, info)
        apps.add(AppRow(pkg, label, iconUrl))
      }

      apps.sortWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.label })

      val arr = JSONArray()
      for (app in apps) {
        val obj = JSONObject()
        obj.put("package_name", app.pkg)
        obj.put("label", app.label)
        if (app.iconUrl != null) {
          obj.put("icon_data_url", app.iconUrl)
        } else {
          obj.put("icon_data_url", JSONObject.NULL)
        }
        arr.put(obj)
      }
      arr.toString()
    } catch (_: Throwable) {
      "[]"
    }
  }

  private fun renderLauncherIconDataUrl(
    pm: android.content.pm.PackageManager,
    info: android.content.pm.ResolveInfo
  ): String? {
    return try {
      val drawable = info.loadIcon(pm) ?: return null
      val sizePx = 48
      val bitmap = if (drawable is BitmapDrawable && drawable.bitmap != null &&
        drawable.bitmap.width <= sizePx && drawable.bitmap.height <= sizePx
      ) {
        drawable.bitmap
      } else {
        val bmp = Bitmap.createBitmap(sizePx, sizePx, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        drawable.setBounds(0, 0, sizePx, sizePx)
        drawable.draw(canvas)
        bmp
      }
      val out = ByteArrayOutputStream()
      bitmap.compress(Bitmap.CompressFormat.PNG, 90, out)
      val b64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
      "data:image/png;base64,$b64"
    } catch (_: Throwable) {
      null
    }
  }
}
