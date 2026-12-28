package com.minkwungne.passvisor

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.ReaderException
import com.google.zxing.common.GlobalHistogramBinarizer
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import java.util.EnumMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

class QrScannerActivity : AppCompatActivity() {
  companion object {
    const val EXTRA_TITLE = "com.minkwungne.passvisor.EXTRA_QR_TITLE"
    const val EXTRA_HINT = "com.minkwungne.passvisor.EXTRA_QR_HINT"
    const val EXTRA_QR_CONTENT = "com.minkwungne.passvisor.EXTRA_QR_CONTENT"
    const val EXTRA_ERROR_MESSAGE = "com.minkwungne.passvisor.EXTRA_QR_ERROR"
    const val RESULT_DENIED = Activity.RESULT_FIRST_USER + 1
    const val RESULT_ERROR = Activity.RESULT_FIRST_USER + 2
  }

  private lateinit var previewView: PreviewView
  private lateinit var torchButton: ImageButton
  private lateinit var topBar: LinearLayout
  private lateinit var hintText: TextView

  private var cameraProvider: ProcessCameraProvider? = null
  private var activeCamera: Camera? = null
  private var torchEnabled = false
  private val deliveredResult = AtomicBoolean(false)
  private val cameraExecutor: ExecutorService = Executors.newSingleThreadExecutor()

  private val qrReader = QRCodeReader()
  private val decodeHints = EnumMap<DecodeHintType, Any>(DecodeHintType::class.java).apply {
    put(DecodeHintType.POSSIBLE_FORMATS, listOf(BarcodeFormat.QR_CODE))
    put(DecodeHintType.TRY_HARDER, true)
  }

  private val permissionLauncher = registerForActivityResult(
    ActivityResultContracts.RequestPermission()
  ) { granted ->
    if (granted) {
      startCamera()
    } else {
      finishWithDenied("Camera permission was denied.")
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    if (resources.configuration.smallestScreenWidthDp < 600) {
      requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
    }
    window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)

    val controller = WindowInsetsControllerCompat(window, window.decorView)
    controller.isAppearanceLightStatusBars = false
    controller.isAppearanceLightNavigationBars = false

    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        setResult(Activity.RESULT_CANCELED)
        finish()
      }
    })

    buildUi()

    if (!packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) {
      finishWithError("No camera hardware available on this device.")
      return
    }

    if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) ==
      PackageManager.PERMISSION_GRANTED
    ) {
      startCamera()
    } else if (ActivityCompat.shouldShowRequestPermissionRationale(
        this,
        Manifest.permission.CAMERA
      )
    ) {
      AlertDialog.Builder(this)
        .setTitle(R.string.qr_camera_rationale_title)
        .setMessage(R.string.qr_camera_rationale_message)
        .setPositiveButton(R.string.qr_camera_rationale_continue) { _, _ ->
          permissionLauncher.launch(Manifest.permission.CAMERA)
        }
        .setNegativeButton(android.R.string.cancel) { _, _ ->
          finishWithDenied("Camera permission was denied.")
        }
        .setOnCancelListener {
          finishWithDenied("Camera permission was denied.")
        }
        .show()
    } else {
      permissionLauncher.launch(Manifest.permission.CAMERA)
    }
  }

  private fun dp(value: Int): Int {
    return TypedValue.applyDimension(
      TypedValue.COMPLEX_UNIT_DIP,
      value.toFloat(),
      resources.displayMetrics
    ).toInt()
  }

  private fun buildUi() {
    val root = FrameLayout(this).apply {
      setBackgroundColor(Color.parseColor("#09090B"))
      layoutParams = ViewGroup.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.MATCH_PARENT
      )
    }

    previewView = PreviewView(this).apply {
      implementationMode = PreviewView.ImplementationMode.COMPATIBLE
      scaleType = PreviewView.ScaleType.FILL_CENTER
      layoutParams = FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.MATCH_PARENT
      )
    }
    root.addView(previewView)

    // Viewfinder frame centered on screen
    val frameSize = dp(248)
    val viewfinder = View(this).apply {
      layoutParams = FrameLayout.LayoutParams(frameSize, frameSize, Gravity.CENTER)
      background = GradientDrawable().apply {
        setColor(Color.TRANSPARENT)
        setStroke(dp(2), Color.argb(220, 255, 255, 255))
        cornerRadius = dp(24).toFloat()
      }
    }
    root.addView(viewfinder)

    // Top control bar (Close button, Title, Torch toggle)
    topBar = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setBackgroundColor(Color.argb(140, 9, 9, 11))
      setPadding(dp(12), dp(12), dp(12), dp(12))
      layoutParams = FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
        Gravity.TOP
      )
    }

    val closeButton = ImageButton(this).apply {
      setImageResource(android.R.drawable.ic_menu_close_clear_cancel)
      setColorFilter(Color.WHITE)
      background = GradientDrawable().apply {
        setColor(Color.argb(110, 39, 39, 42))
        shape = GradientDrawable.OVAL
      }
      scaleType = ImageView.ScaleType.CENTER_INSIDE
      contentDescription = getString(android.R.string.cancel)
      layoutParams = LinearLayout.LayoutParams(dp(44), dp(44))
      setOnClickListener {
        setResult(Activity.RESULT_CANCELED)
        finish()
      }
    }
    topBar.addView(closeButton)

    val titleView = TextView(this).apply {
      text = intent.getStringExtra(EXTRA_TITLE) ?: "Scan 2FA QR Code"
      setTextColor(Color.WHITE)
      textSize = 16f
      gravity = Gravity.CENTER
      layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
        marginStart = dp(8)
        marginEnd = dp(8)
      }
    }
    topBar.addView(titleView)

    torchButton = ImageButton(this).apply {
      setImageResource(android.R.drawable.ic_menu_view)
      setColorFilter(Color.WHITE)
      background = GradientDrawable().apply {
        setColor(Color.argb(110, 39, 39, 42))
        shape = GradientDrawable.OVAL
      }
      scaleType = ImageView.ScaleType.CENTER_INSIDE
      visibility = View.INVISIBLE
      layoutParams = LinearLayout.LayoutParams(dp(44), dp(44))
      setOnClickListener {
        val cam = activeCamera ?: return@setOnClickListener
        if (cam.cameraInfo.hasFlashUnit()) {
          torchEnabled = !torchEnabled
          cam.cameraControl.enableTorch(torchEnabled)
          setColorFilter(if (torchEnabled) Color.parseColor("#FACC15") else Color.WHITE)
        }
      }
    }
    topBar.addView(torchButton)
    root.addView(topBar)

    // Bottom hint pill
    val defaultBottomPad = dp(32)
    hintText = TextView(this).apply {
      text = intent.getStringExtra(EXTRA_HINT) ?: "Point camera at a 2FA QR code"
      setTextColor(Color.parseColor("#E4E4E7"))
      textSize = 13f
      gravity = Gravity.CENTER
      setPadding(dp(24), dp(14), dp(24), defaultBottomPad)
      setBackgroundColor(Color.argb(140, 9, 9, 11))
      layoutParams = FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
        Gravity.BOTTOM
      )
    }
    root.addView(hintText)

    ViewCompat.setOnApplyWindowInsetsListener(root) { _, insets ->
      val sysBars = insets.getInsets(
        WindowInsetsCompat.Type.statusBars() or
          WindowInsetsCompat.Type.navigationBars() or
          WindowInsetsCompat.Type.displayCutout()
      )
      topBar.setPadding(dp(12), dp(12) + sysBars.top, dp(12), dp(12))
      hintText.setPadding(dp(24), dp(14), dp(24), defaultBottomPad + sysBars.bottom)
      insets
    }

    setContentView(root)
  }

  private fun startCamera() {
    val providerFuture = ProcessCameraProvider.getInstance(this)
    providerFuture.addListener(
      {
        if (isFinishing || isDestroyed) return@addListener
        try {
          val provider = providerFuture.get()
          cameraProvider = provider

          val preview = Preview.Builder().build().also {
            it.setSurfaceProvider(previewView.surfaceProvider)
          }

          val analysis = ImageAnalysis.Builder()
            .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
            .build()
          analysis.setAnalyzer(cameraExecutor) { imageProxy ->
            analyzeImageSafely(imageProxy)
          }

          val selector = when {
            provider.hasCamera(CameraSelector.DEFAULT_BACK_CAMERA) ->
              CameraSelector.DEFAULT_BACK_CAMERA
            provider.hasCamera(CameraSelector.DEFAULT_FRONT_CAMERA) ->
              CameraSelector.DEFAULT_FRONT_CAMERA
            else -> {
              finishWithError("No usable camera lens found.")
              return@addListener
            }
          }

          provider.unbindAll()
          val camera = provider.bindToLifecycle(this, selector, preview, analysis)
          activeCamera = camera
          if (camera.cameraInfo.hasFlashUnit()) {
            torchButton.visibility = View.VISIBLE
          }
        } catch (t: Throwable) {
          finishWithError(t.message ?: "Failed to bind CameraX preview.")
        }
      },
      ContextCompat.getMainExecutor(this)
    )
  }

  private fun analyzeImageSafely(imageProxy: ImageProxy) {
    try {
      if (deliveredResult.get() || imageProxy.planes.isEmpty()) {
        return
      }
      val width = imageProxy.width
      val height = imageProxy.height
      if (width <= 0 || height <= 0) {
        return
      }

      val yPlane = imageProxy.planes[0]
      val buffer = yPlane.buffer
      buffer.rewind()
      val rowStride = yPlane.rowStride
      val pixelStride = yPlane.pixelStride
      val yBytes = ByteArray(width * height)
      val rowBuffer = ByteArray(rowStride)

      var dst = 0
      for (row in 0 until height) {
        val remaining = buffer.remaining()
        if (remaining <= 0) break
        val toRead = minOf(rowStride, remaining)
        buffer.get(rowBuffer, 0, toRead)
        if (pixelStride == 1) {
          System.arraycopy(rowBuffer, 0, yBytes, dst, minOf(width, toRead))
          dst += width
        } else {
          for (col in 0 until width) {
            val idx = col * pixelStride
            yBytes[dst++] = if (idx < toRead) rowBuffer[idx] else 0
          }
        }
      }

      val source = PlanarYUVLuminanceSource(yBytes, width, height, 0, 0, width, height, false)
      val text = decodeQrFromLuminance(source)
      if (!text.isNullOrBlank() && deliveredResult.compareAndSet(false, true)) {
        runOnUiThread {
          val out = Intent().putExtra(EXTRA_QR_CONTENT, text)
          setResult(Activity.RESULT_OK, out)
          finish()
        }
      }
    } catch (_: Throwable) {
      // Never propagate analyzer errors onto background/UI threads
    } finally {
      // CameraX contract: close only ImageProxy; never call imageProxy.image?.close().
      try {
        imageProxy.close()
      } catch (_: Throwable) {
      }
    }
  }

  private fun decodeQrFromLuminance(source: PlanarYUVLuminanceSource): String? {
    try {
      qrReader.reset()
      val res = qrReader.decode(BinaryBitmap(HybridBinarizer(source)), decodeHints)
      if (!res.text.isNullOrBlank()) return res.text
    } catch (_: ReaderException) {
    }
    try {
      qrReader.reset()
      val res = qrReader.decode(BinaryBitmap(GlobalHistogramBinarizer(source)), decodeHints)
      if (!res.text.isNullOrBlank()) return res.text
    } catch (_: ReaderException) {
    }
    return null
  }

  private fun finishWithDenied(message: String) {
    if (deliveredResult.compareAndSet(false, true)) {
      setResult(RESULT_DENIED, Intent().putExtra(EXTRA_ERROR_MESSAGE, message))
      finish()
    }
  }

  private fun finishWithError(message: String) {
    if (deliveredResult.compareAndSet(false, true)) {
      setResult(RESULT_ERROR, Intent().putExtra(EXTRA_ERROR_MESSAGE, message))
      finish()
    }
  }

  override fun onDestroy() {
    try {
      cameraProvider?.unbindAll()
    } catch (_: Throwable) {
    }
    activeCamera = null
    cameraProvider = null
    cameraExecutor.shutdownNow()
    super.onDestroy()
  }
}
