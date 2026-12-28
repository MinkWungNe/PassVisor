package com.minkwungne.passvisor

import android.app.Activity
import android.webkit.WebView
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.IntentSenderRequest
import com.google.android.play.core.appupdate.AppUpdateManager
import com.google.android.play.core.appupdate.AppUpdateManagerFactory
import com.google.android.play.core.appupdate.AppUpdateOptions
import com.google.android.play.core.install.InstallStateUpdatedListener
import com.google.android.play.core.install.model.AppUpdateType
import com.google.android.play.core.install.model.InstallStatus
import com.google.android.play.core.install.model.UpdateAvailability
import java.lang.ref.WeakReference

/**
 * Manages official Google Play In-App Updates (Flexible flow) for PassVisor Android.
 *
 * - Fully compliant with Google Play Store policies (zero sideloading or external APK downloads).
 * - Gracefully reports `unsupported` / `up_to_date` when installed outside Google Play (e.g. direct APK).
 * - Notifies the WebView via `window.__passvisorAndroidUpdateEvent(status, extra)` so the UI can
 *   prompt the user to restart and complete installation once downloaded.
 */
object PlayUpdateManager {
  @Volatile
  private var appUpdateManager: AppUpdateManager? = null
  @Volatile
  private var activityRef: WeakReference<Activity>? = null
  @Volatile
  private var webViewRef: WeakReference<WebView>? = null
  @Volatile
  private var launcherRef: WeakReference<ActivityResultLauncher<IntentSenderRequest>>? = null
  @Volatile
  private var listenerRegistered: Boolean = false

  private val installListener = InstallStateUpdatedListener { state ->
    when (state.installStatus()) {
      InstallStatus.DOWNLOADING -> {
        val total = state.totalBytesToDownload()
        val downloaded = state.bytesDownloaded()
        val pct = if (total > 0L) ((downloaded * 100L) / total).toInt().coerceIn(0, 100) else 0
        emitToWebView("downloading", pct.toString())
      }
      InstallStatus.DOWNLOADED -> {
        emitToWebView("downloaded", "")
      }
      InstallStatus.FAILED -> {
        emitToWebView("error", "INSTALL_FAILED")
      }
      InstallStatus.CANCELED -> {
        emitToWebView("cancelled", "")
      }
      else -> {}
    }
  }

  fun attach(
    activity: Activity,
    launcher: ActivityResultLauncher<IntentSenderRequest>,
    webView: WebView?
  ) {
    activityRef = WeakReference(activity)
    launcherRef = WeakReference(launcher)
    if (webView != null) {
      webViewRef = WeakReference(webView)
    }
    val manager = appUpdateManager ?: AppUpdateManagerFactory.create(activity.applicationContext)
      .also { appUpdateManager = it }
    if (!listenerRegistered) {
      manager.registerListener(installListener)
      listenerRegistered = true
    }
  }

  fun attachWebView(webView: WebView) {
    webViewRef = WeakReference(webView)
  }

  fun detach(activity: Activity) {
    if (activityRef?.get() === activity) {
      activityRef = null
      launcherRef = null
      webViewRef = null
    }
    if (listenerRegistered) {
      appUpdateManager?.unregisterListener(installListener)
      listenerRegistered = false
    }
  }

  fun onResumeCheckDownloaded() {
    val manager = appUpdateManager ?: return
    manager.appUpdateInfo.addOnSuccessListener { info ->
      if (info.installStatus() == InstallStatus.DOWNLOADED) {
        emitToWebView("downloaded", "")
      }
    }
  }

  fun checkForUpdate(interactive: Boolean) {
    val manager = appUpdateManager
    val launcher = launcherRef?.get()
    if (manager == null || launcher == null) {
      if (interactive) emitToWebView("unsupported", "")
      return
    }

    manager.appUpdateInfo
      .addOnSuccessListener { info ->
        if (info.installStatus() == InstallStatus.DOWNLOADED) {
          emitToWebView("downloaded", "")
          return@addOnSuccessListener
        }

        val isAvailable = info.updateAvailability() == UpdateAvailability.UPDATE_AVAILABLE
        val supportsFlexible = info.isUpdateTypeAllowed(AppUpdateType.FLEXIBLE)

        if (isAvailable && supportsFlexible) {
          emitToWebView("available", info.availableVersionCode().toString())
          try {
            manager.startUpdateFlowForResult(
              info,
              launcher,
              AppUpdateOptions.newBuilder(AppUpdateType.FLEXIBLE).build()
            )
          } catch (_: Throwable) {
            if (interactive) emitToWebView("error", "FLOW_FAILED")
          }
        } else if (interactive) {
          emitToWebView("up_to_date", "")
        }
      }
      .addOnFailureListener {
        // Expected when app is sideloaded outside Google Play Store
        if (interactive) emitToWebView("unsupported", "")
      }
  }

  fun completeUpdate() {
    appUpdateManager?.completeUpdate()
  }

  fun onActivityResult(resultCode: Int) {
    if (resultCode == Activity.RESULT_CANCELED) {
      emitToWebView("cancelled", "")
    }
  }

  private fun emitToWebView(status: String, detail: String) {
    val wv = webViewRef?.get() ?: return
    val safeStatus = status.replace("'", "")
    val safeDetail = detail.replace("'", "")
    wv.post {
      wv.evaluateJavascript(
        "if (typeof window.__passvisorAndroidUpdateEvent === 'function') { window.__passvisorAndroidUpdateEvent('$safeStatus', '$safeDetail'); }",
        null
      )
    }
  }
}
