package com.minkwungne.passvisor

import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.os.PersistableBundle
import android.view.View
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.Keep
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import kotlin.math.ceil

class MainActivity : TauriActivity() {
  @Volatile
  private var lastTopInsetCssPx: Int = 0
  @Volatile
  private var lastIsLightBars: Boolean = false
  private var webViewRef: WebView? = null

  private val googleAuthLauncher = registerForActivityResult(
    ActivityResultContracts.StartIntentSenderForResult()
  ) { result ->
    GoogleDriveAuthManager.onActivityResult(result.resultCode, result.data)
  }

  private val googleAccountPickerLauncher = registerForActivityResult(
    ActivityResultContracts.StartActivityForResult()
  ) { result ->
    GoogleDriveAuthManager.onAccountPickerResult(result.resultCode, result.data)
  }

  private val qrScanLauncher = registerForActivityResult(
    ActivityResultContracts.StartActivityForResult()
  ) { result ->
    QrScannerManager.onActivityResult(result.resultCode, result.data)
  }

  private val playUpdateLauncher = registerForActivityResult(
    ActivityResultContracts.StartIntentSenderForResult()
  ) { result ->
    PlayUpdateManager.onActivityResult(result.resultCode)
  }

  @Keep
  inner class InsetsBridge {
    @JavascriptInterface
    fun getTopInset(): Int = lastTopInsetCssPx

    @JavascriptInterface
    fun setLightSystemBars(isLight: Boolean) {
      runOnUiThread {
        applySystemBarTheme(isLight)
      }
    }
  }

  @Keep
  inner class ClipboardBridge {
    @JavascriptInterface
    fun writeText(text: String, isSensitive: Boolean): Boolean {
      return try {
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
          ?: return false
        val clip = ClipData.newPlainText("PassVisor", text)
        if (isSensitive && Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
          val sensitiveKey = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ClipDescription.EXTRA_IS_SENSITIVE
          } else {
            "android.content.extra.IS_SENSITIVE"
          }
          clip.description.extras = PersistableBundle().apply {
            putBoolean(sensitiveKey, true)
          }
        }
        cm.setPrimaryClip(clip)
        true
      } catch (_: Throwable) {
        false
      }
    }

    @JavascriptInterface
    fun clearIfMatches(expected: String): Boolean {
      return try {
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
          ?: return false
        val current = cm.primaryClip?.takeIf { it.itemCount > 0 }
          ?.getItemAt(0)?.coerceToText(this@MainActivity)?.toString()
          ?: return false
        if (current != expected) return false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
          cm.clearPrimaryClip()
        } else {
          cm.setPrimaryClip(ClipData.newPlainText("", ""))
        }
        true
      } catch (_: Throwable) {
        false
      }
    }
  }

  @Keep
  inner class UpdaterBridge {
    @JavascriptInterface
    fun checkForUpdate(interactive: Boolean) {
      runOnUiThread {
        PlayUpdateManager.checkForUpdate(interactive)
      }
    }

    @JavascriptInterface
    fun completeUpdate() {
      runOnUiThread {
        PlayUpdateManager.completeUpdate()
      }
    }
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
    webView.settings.apply {
      allowFileAccess = false
      allowContentAccess = false
      @Suppress("DEPRECATION")
      allowFileAccessFromFileURLs = false
      @Suppress("DEPRECATION")
      allowUniversalAccessFromFileURLs = false
      setGeolocationEnabled(false)
      javaScriptCanOpenWindowsAutomatically = false
      setSupportMultipleWindows(false)
      @Suppress("DEPRECATION")
      saveFormData = false
    }
    webViewRef = webView
    webView.addJavascriptInterface(InsetsBridge(), "AndroidInsets")
    webView.addJavascriptInterface(ClipboardBridge(), "AndroidClipboard")
    webView.addJavascriptInterface(UpdaterBridge(), "AndroidUpdater")
    PlayUpdateManager.attachWebView(webView)
    pushTopInsetToWebView(lastTopInsetCssPx)
  }

  private fun applySystemBarTheme(isLight: Boolean) {
    lastIsLightBars = isLight
    val bgColor = if (isLight) Color.parseColor("#F4F4F5") else Color.parseColor("#09090B")
    val dividerColor = if (isLight) Color.parseColor("#E4E4E7") else Color.parseColor("#27272A")

    window.decorView.setBackgroundColor(bgColor)
    findViewById<View>(android.R.id.content)?.setBackgroundColor(bgColor)

    if (Build.VERSION.SDK_INT < 35) {
      @Suppress("DEPRECATION")
      window.navigationBarColor = bgColor
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        @Suppress("DEPRECATION")
        window.navigationBarDividerColor = dividerColor
      }
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      window.isNavigationBarContrastEnforced = false
    }

    val controller = WindowInsetsControllerCompat(window, window.decorView)
    controller.show(WindowInsetsCompat.Type.statusBars())
    controller.isAppearanceLightStatusBars = isLight
    controller.isAppearanceLightNavigationBars = isLight
  }

  private fun pushTopInsetToWebView(topCssPx: Int) {
    webViewRef?.post {
      webViewRef?.evaluateJavascript(
        "document.documentElement.style.setProperty('--safe-top', '${topCssPx}px');",
        null
      )
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    BiometricVaultManager.attachActivity(this)
    GoogleDriveAuthManager.attachActivity(this, googleAuthLauncher, googleAccountPickerLauncher)
    QrScannerManager.attachActivity(this, qrScanLauncher)
    PlayUpdateManager.attach(this, playUpdateLauncher, webViewRef)
    if (resources.configuration.smallestScreenWidthDp < 600) {
      requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
    }
    window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      window.attributes.layoutInDisplayCutoutMode =
        WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
    }

    val isNight =
      (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
        Configuration.UI_MODE_NIGHT_YES
    applySystemBarTheme(!isNight)

    val contentView = findViewById<View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(contentView) { view, insets ->
      val topBars = insets.getInsets(
        WindowInsetsCompat.Type.statusBars() or
          WindowInsetsCompat.Type.displayCutout()
      )
      val bottomBars = insets.getInsets(
        WindowInsetsCompat.Type.navigationBars() or
          WindowInsetsCompat.Type.displayCutout() or
          WindowInsetsCompat.Type.ime()
      )
      val topCssPx = ceil(topBars.top / resources.displayMetrics.density).toInt()
      lastTopInsetCssPx = topCssPx

      // Leave top padding at 0 so WebView draws seamlessly behind status bar & notch
      view.setPadding(bottomBars.left, 0, bottomBars.right, bottomBars.bottom)
      applySystemBarTheme(lastIsLightBars)
      pushTopInsetToWebView(topCssPx)
      insets
    }
    ViewCompat.requestApplyInsets(contentView)

    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        val wv = webViewRef
        if (wv == null) {
          isEnabled = false
          onBackPressedDispatcher.onBackPressed()
          isEnabled = true
          return
        }
        wv.evaluateJavascript(
          "(typeof window.__passvisorHandleBack === 'function' && window.__passvisorHandleBack()) ? 'handled' : 'exit'"
        ) { result ->
          if (result?.contains("handled") != true) {
            isEnabled = false
            onBackPressedDispatcher.onBackPressed()
            isEnabled = true
          }
        }
      }
    })
  }

  override fun onResume() {
    super.onResume()
    applySystemBarTheme(lastIsLightBars)
    BiometricVaultManager.attachActivity(this)
    GoogleDriveAuthManager.attachActivity(this, googleAuthLauncher, googleAccountPickerLauncher)
    QrScannerManager.attachActivity(this, qrScanLauncher)
    PlayUpdateManager.attach(this, playUpdateLauncher, webViewRef)
    PlayUpdateManager.onResumeCheckDownloaded()
  }

  override fun onDestroy() {
    BiometricVaultManager.detachActivity(this)
    GoogleDriveAuthManager.detachActivity(this)
    QrScannerManager.detachActivity(this)
    PlayUpdateManager.detach(this)
    super.onDestroy()
  }
}
