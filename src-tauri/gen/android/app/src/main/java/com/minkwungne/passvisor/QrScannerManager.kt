package com.minkwungne.passvisor

import android.app.Activity
import android.content.Intent
import androidx.activity.result.ActivityResultLauncher
import androidx.annotation.Keep
import java.lang.ref.WeakReference
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

@Keep
data class QrScanResult(
  val status: String,
  val content: String?,
  val errorMessage: String?
)

@Keep
object QrScannerManager {
  private var activityRef: WeakReference<MainActivity>? = null
  private var launcherRef: WeakReference<ActivityResultLauncher<Intent>>? = null

  private val pendingLock = Any()
  private var pendingLatch: CountDownLatch? = null
  private var pendingResult: QrScanResult? = null

  @JvmStatic
  fun attachActivity(
    activity: MainActivity,
    launcher: ActivityResultLauncher<Intent>
  ) {
    activityRef = WeakReference(activity)
    launcherRef = WeakReference(launcher)
  }

  @JvmStatic
  fun detachActivity(activity: MainActivity) {
    if (activityRef?.get() === activity) {
      activityRef = null
      launcherRef = null
    }
  }

  @JvmStatic
  fun onActivityResult(resultCode: Int, data: Intent?) {
    val result = when (resultCode) {
      Activity.RESULT_OK -> {
        val text = data?.getStringExtra(QrScannerActivity.EXTRA_QR_CONTENT)?.trim()
        if (!text.isNullOrEmpty()) {
          QrScanResult("OK", text, null)
        } else {
          QrScanResult("CANCELLED", null, null)
        }
      }
      QrScannerActivity.RESULT_DENIED -> QrScanResult(
        "DENIED",
        null,
        data?.getStringExtra(QrScannerActivity.EXTRA_ERROR_MESSAGE)
          ?: "Camera permission denied."
      )
      QrScannerActivity.RESULT_ERROR -> QrScanResult(
        "ERROR",
        null,
        data?.getStringExtra(QrScannerActivity.EXTRA_ERROR_MESSAGE)
          ?: "Unable to start camera scanner."
      )
      else -> QrScanResult("CANCELLED", null, null)
    }

    synchronized(pendingLock) {
      pendingResult = result
      pendingLatch?.countDown()
    }
  }

  @JvmStatic
  fun scanQrCode(
    title: String?,
    hint: String?,
    successText: String?,
    invalidText: String?
  ): QrScanResult {
    val activity = activityRef?.get()
    val launcher = launcherRef?.get()
    if (activity == null || launcher == null || activity.isFinishing || activity.isDestroyed) {
      return QrScanResult("ERROR", null, "Android UI launcher is unavailable.")
    }

    val latch = CountDownLatch(1)
    synchronized(pendingLock) {
      if (pendingLatch != null) {
        return QrScanResult("CANCELLED", null, null)
      }
      pendingResult = null
      pendingLatch = latch
    }

    val finishWith: (QrScanResult) -> Unit = { res ->
      synchronized(pendingLock) {
        if (pendingLatch === latch) {
          pendingResult = res
          latch.countDown()
        }
      }
    }

    activity.runOnUiThread {
      try {
        val intent = Intent(activity, QrScannerActivity::class.java).apply {
          if (!title.isNullOrBlank()) {
            putExtra(QrScannerActivity.EXTRA_TITLE, title)
          }
          if (!hint.isNullOrBlank()) {
            putExtra(QrScannerActivity.EXTRA_HINT, hint)
          }
          if (!successText.isNullOrBlank()) {
            putExtra(QrScannerActivity.EXTRA_SUCCESS_TEXT, successText)
          }
          if (!invalidText.isNullOrBlank()) {
            putExtra(QrScannerActivity.EXTRA_INVALID_TEXT, invalidText)
          }
        }
        launcher.launch(intent)
      } catch (t: Throwable) {
        finishWith(QrScanResult("ERROR", null, t.message ?: "Failed to open QR scanner."))
      }
    }

    val completed = latch.await(180L, TimeUnit.SECONDS)
    synchronized(pendingLock) {
      if (pendingLatch === latch) {
        pendingLatch = null
      }
      if (!completed) {
        return QrScanResult("CANCELLED", null, null)
      }
      return pendingResult ?: QrScanResult("CANCELLED", null, null)
    }
  }
}
