package com.minkwungne.passvisor

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.TypedValue
import android.view.Gravity
import android.view.HapticFeedbackConstants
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
import java.util.concurrent.atomic.AtomicLong

class QrScannerActivity : AppCompatActivity() {
  companion object {
    const val EXTRA_TITLE = "com.minkwungne.passvisor.EXTRA_QR_TITLE"
    const val EXTRA_HINT = "com.minkwungne.passvisor.EXTRA_QR_HINT"
    const val EXTRA_SUCCESS_TEXT = "com.minkwungne.passvisor.EXTRA_QR_SUCCESS_TEXT"
    const val EXTRA_INVALID_TEXT = "com.minkwungne.passvisor.EXTRA_QR_INVALID_TEXT"
    const val EXTRA_QR_CONTENT = "com.minkwungne.passvisor.EXTRA_QR_CONTENT"
    const val EXTRA_ERROR_MESSAGE = "com.minkwungne.passvisor.EXTRA_QR_ERROR"
    const val RESULT_DENIED = Activity.RESULT_FIRST_USER + 1
    const val RESULT_ERROR = Activity.RESULT_FIRST_USER + 2

    private const val SCAN_WARMUP_MS = 500L
    private const val SUCCESS_DISPLAY_MS = 650L
    private const val INVALID_COOLDOWN_MS = 1800L
  }

  private enum class ScanVisualState {
    SCANNING,
    SUCCESS,
    INVALID
  }

  private inner class ViewfinderOverlayView(
    context: Context,
    private val frameSizePx: Int,
    private val cornerRadiusPx: Float
  ) : View(context) {
    private val scrimPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = Color.argb(170, 0, 0, 0)
      style = Paint.Style.FILL
    }
    private val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = Color.argb(120, 255, 255, 255)
      style = Paint.Style.STROKE
      strokeWidth = dp(1).toFloat()
    }
    private val cornerPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = Color.WHITE
      style = Paint.Style.STROKE
      strokeWidth = dp(4).toFloat()
      strokeCap = Paint.Cap.ROUND
    }
    private val holeRect = RectF()
    private val holePath = Path()
    private var state: ScanVisualState = ScanVisualState.SCANNING

    fun setVisualState(next: ScanVisualState) {
      if (state == next) return
      state = next
      val accent = when (next) {
        ScanVisualState.SCANNING -> Color.WHITE
        ScanVisualState.SUCCESS -> Color.parseColor("#22C55E")
        ScanVisualState.INVALID -> Color.parseColor("#EF4444")
      }
      cornerPaint.color = accent
      borderPaint.color = when (next) {
        ScanVisualState.SCANNING -> Color.argb(115, 255, 255, 255)
        ScanVisualState.SUCCESS -> Color.argb(220, 34, 197, 94)
        ScanVisualState.INVALID -> Color.argb(220, 239, 68, 68)
      }
      invalidate()
    }

    override fun onDraw(canvas: Canvas) {
      super.onDraw(canvas)
      val cx = width / 2f
      val cy = height / 2f
      val half = frameSizePx / 2f
      holeRect.set(cx - half, cy - half, cx + half, cy + half)
      holePath.reset()
      holePath.addRoundRect(holeRect, cornerRadiusPx, cornerRadiusPx, Path.Direction.CW)

      // Dark outer scrim outside the centered viewfinder square
      val saveCount = canvas.save()
      canvas.clipOutPath(holePath)
      canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), scrimPaint)
      canvas.restoreToCount(saveCount)

      // Subtle inner outline
      canvas.drawRoundRect(holeRect, cornerRadiusPx, cornerRadiusPx, borderPaint)

      // Bold corner brackets
      val r = cornerRadiusPx
      val arm = dp(22).toFloat()
      val l = holeRect.left
      val t = holeRect.top
      val ri = holeRect.right
      val b = holeRect.bottom

      // Top-left
      canvas.drawLine(l + r, t, l + r + arm, t, cornerPaint)
      canvas.drawLine(l, t + r, l, t + r + arm, cornerPaint)
      canvas.drawArc(l, t, l + 2 * r, t + 2 * r, 180f, 90f, false, cornerPaint)

      // Top-right
      canvas.drawLine(ri - r - arm, t, ri - r, t, cornerPaint)
      canvas.drawLine(ri, t + r, ri, t + r + arm, cornerPaint)
      canvas.drawArc(ri - 2 * r, t, ri, t + 2 * r, 270f, 90f, false, cornerPaint)

      // Bottom-left
      canvas.drawLine(l + r, b, l + r + arm, b, cornerPaint)
      canvas.drawLine(l, b - r - arm, l, b - r, cornerPaint)
      canvas.drawArc(l, b - 2 * r, l + 2 * r, b, 90f, 90f, false, cornerPaint)

      // Bottom-right
      canvas.drawLine(ri - r - arm, b, ri - r, b, cornerPaint)
      canvas.drawLine(ri, b - r - arm, ri, b - r, cornerPaint)
      canvas.drawArc(ri - 2 * r, b - 2 * r, ri, b, 0f, 90f, false, cornerPaint)
    }
  }

  private lateinit var previewView: PreviewView
  private lateinit var overlayView: ViewfinderOverlayView
  private lateinit var statusPill: TextView
  private lateinit var torchButton: ImageButton
  private lateinit var topBar: LinearLayout
  private lateinit var hintText: TextView

  private var cameraProvider: ProcessCameraProvider? = null
  private var activeCamera: Camera? = null
  private var torchEnabled = false
  private val deliveredResult = AtomicBoolean(false)
  private val cameraReadyAtMs = AtomicLong(0L)
  private val invalidCooldownUntilMs = AtomicLong(0L)
  private val mainHandler = Handler(Looper.getMainLooper())
  private val resetInvalidRunnable = Runnable {
    if (!deliveredResult.get() && !isFinishing && !isDestroyed) {
      overlayView.setVisualState(ScanVisualState.SCANNING)
      statusPill.visibility = View.GONE
    }
  }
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

    val darkBg = Color.parseColor("#09090B")
    window.decorView.setBackgroundColor(darkBg)
    if (Build.VERSION.SDK_INT < 35) {
      @Suppress("DEPRECATION")
      window.navigationBarColor = darkBg
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      window.isNavigationBarContrastEnforced = false
    }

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

    // Dimmed outer scrim + centered viewfinder cutout with corner brackets
    val frameSize = dp(248)
    overlayView = ViewfinderOverlayView(this, frameSize, dp(24).toFloat()).apply {
      layoutParams = FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.MATCH_PARENT
      )
    }
    root.addView(overlayView)

    // Status feedback pill positioned just below the centered viewfinder square
    statusPill = TextView(this).apply {
      setTextColor(Color.WHITE)
      textSize = 13f
      gravity = Gravity.CENTER
      setPadding(dp(18), dp(10), dp(18), dp(10))
      visibility = View.GONE
      layoutParams = FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.WRAP_CONTENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
        Gravity.CENTER
      ).apply {
        topMargin = frameSize / 2 + dp(34)
        marginStart = dp(24)
        marginEnd = dp(24)
      }
    }
    root.addView(statusPill)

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
      text = intent.getStringExtra(EXTRA_HINT) ?: "Align the 2FA QR code inside the frame"
      setTextColor(Color.parseColor("#E4E4E7"))
      textSize = 13f
      gravity = Gravity.CENTER
      setPadding(dp(24), dp(14), dp(24), defaultBottomPad)
      setBackgroundColor(Color.argb(150, 9, 9, 11))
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

  private fun showStatusBanner(isSuccess: Boolean, message: String) {
    statusPill.text = if (isSuccess) "✓  $message" else message
    statusPill.background = GradientDrawable().apply {
      setColor(
        if (isSuccess) Color.argb(235, 22, 163, 74)
        else Color.argb(235, 220, 38, 38)
      )
      cornerRadius = dp(999).toFloat()
    }
    statusPill.visibility = View.VISIBLE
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
          cameraReadyAtMs.set(SystemClock.elapsedRealtime())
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

  private fun isValidTotpUri(raw: String): Boolean {
    val trimmed = raw.trim()
    if (!trimmed.lowercase().startsWith("otpauth://totp/")) return false
    val uri = try {
      Uri.parse(trimmed)
    } catch (_: Throwable) {
      return false
    }
    val rawSecret = uri.getQueryParameter("secret") ?: return false
    val cleaned = rawSecret
      .filterNot { it == ' ' || it == '-' || it == '\t' || it == '\r' || it == '\n' }
      .trimEnd('=')
      .uppercase()
    if (cleaned.length < 13) return false
    for (ch in cleaned) {
      val valid = (ch in 'A'..'Z') || (ch in '2'..'7')
      if (!valid) return false
    }
    return true
  }

  private fun analyzeImageSafely(imageProxy: ImageProxy) {
    try {
      if (deliveredResult.get() || imageProxy.planes.isEmpty()) {
        return
      }
      val now = SystemClock.elapsedRealtime()
      val readyAt = cameraReadyAtMs.get()
      if (readyAt == 0L || now - readyAt < SCAN_WARMUP_MS) {
        return
      }
      if (now < invalidCooldownUntilMs.get()) {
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

      // Only scan the centered square corresponding to the visible viewfinder box
      val minDim = minOf(width, height)
      val cropSize = (minDim * 0.66f).toInt().coerceAtLeast(160).coerceAtMost(minDim)
      val cropLeft = (width - cropSize) / 2
      val cropTop = (height - cropSize) / 2

      val source = PlanarYUVLuminanceSource(
        yBytes,
        width,
        height,
        cropLeft,
        cropTop,
        cropSize,
        cropSize,
        false
      )
      val text = decodeQrFromLuminance(source) ?: return

      if (isValidTotpUri(text)) {
        if (deliveredResult.compareAndSet(false, true)) {
          val successMsg =
            intent.getStringExtra(EXTRA_SUCCESS_TEXT) ?: "2FA QR code recognized"
          runOnUiThread {
            mainHandler.removeCallbacks(resetInvalidRunnable)
            overlayView.setVisualState(ScanVisualState.SUCCESS)
            showStatusBanner(true, successMsg)
            val haptic = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
              HapticFeedbackConstants.CONFIRM
            } else {
              HapticFeedbackConstants.VIRTUAL_KEY
            }
            overlayView.performHapticFeedback(haptic)
            mainHandler.postDelayed({
              if (!isFinishing && !isDestroyed) {
                val out = Intent().putExtra(EXTRA_QR_CONTENT, text)
                setResult(Activity.RESULT_OK, out)
                finish()
              }
            }, SUCCESS_DISPLAY_MS)
          }
        }
      } else {
        invalidCooldownUntilMs.set(now + INVALID_COOLDOWN_MS)
        val invalidMsg = intent.getStringExtra(EXTRA_INVALID_TEXT)
          ?: "This QR code is not a valid 2FA authenticator code. Please try again."
        runOnUiThread {
          if (deliveredResult.get() || isFinishing || isDestroyed) return@runOnUiThread
          mainHandler.removeCallbacks(resetInvalidRunnable)
          overlayView.setVisualState(ScanVisualState.INVALID)
          showStatusBanner(false, invalidMsg)
          val haptic = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            HapticFeedbackConstants.REJECT
          } else {
            HapticFeedbackConstants.LONG_PRESS
          }
          overlayView.performHapticFeedback(haptic)
          mainHandler.postDelayed(resetInvalidRunnable, INVALID_COOLDOWN_MS)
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
    mainHandler.removeCallbacksAndMessages(null)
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
