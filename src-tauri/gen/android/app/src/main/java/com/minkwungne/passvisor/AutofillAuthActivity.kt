package com.minkwungne.passvisor

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.PersistableBundle
import android.service.autofill.Dataset
import android.util.Base64
import android.view.View
import android.view.WindowManager
import android.view.autofill.AutofillId
import android.view.autofill.AutofillManager
import android.view.autofill.AutofillValue
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.RemoteViews
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.annotation.RequiresApi
import androidx.appcompat.app.AppCompatActivity
import androidx.biometric.BiometricManager
import androidx.credentials.CreatePublicKeyCredentialRequest
import androidx.credentials.CreatePublicKeyCredentialResponse
import androidx.credentials.GetCredentialResponse
import androidx.credentials.GetPublicKeyCredentialOption
import androidx.credentials.PublicKeyCredential
import androidx.credentials.exceptions.CreateCredentialCancellationException
import androidx.credentials.exceptions.CreateCredentialUnknownException
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialUnknownException
import androidx.credentials.provider.CallingAppInfo
import androidx.credentials.provider.PendingIntentHandler
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest
import java.util.concurrent.Executors

@RequiresApi(Build.VERSION_CODES.O)
class AutofillAuthActivity : AppCompatActivity() {
  companion object {
    const val EXTRA_MODE = "com.minkwungne.passvisor.EXTRA_MODE"
    const val MODE_FILL = "fill"
    const val MODE_SAVE = "save"
    const val MODE_PASSKEY_CREATE = "passkey_create"
    const val MODE_PASSKEY_GET = "passkey_get"
    const val EXTRA_USERNAME_ID = "com.minkwungne.passvisor.EXTRA_USERNAME_ID"
    const val EXTRA_PASSWORD_ID = "com.minkwungne.passvisor.EXTRA_PASSWORD_ID"
    const val EXTRA_SAVE_USERNAME = "com.minkwungne.passvisor.EXTRA_SAVE_USERNAME"
    const val EXTRA_SAVE_PASSWORD = "com.minkwungne.passvisor.EXTRA_SAVE_PASSWORD"
    const val EXTRA_WEB_DOMAIN = "com.minkwungne.passvisor.EXTRA_WEB_DOMAIN"
    const val EXTRA_WEB_SCHEME = "com.minkwungne.passvisor.EXTRA_WEB_SCHEME"
    const val EXTRA_PACKAGE_NAME = "com.minkwungne.passvisor.EXTRA_PACKAGE_NAME"
  }

  private data class CredentialCandidate(
    val title: String,
    val username: String,
    val password: String,
    val totpCode: String?,
    val matchReason: String
  )

  private val worker = Executors.newSingleThreadExecutor()
  private var mode: String = MODE_FILL
  private var usernameId: AutofillId? = null
  private var passwordId: AutofillId? = null
  private var saveUsername: String = ""
  private var savePassword: String = ""
  private var webDomain: String? = null
  private var webScheme: String? = null
  private var packageNameTarget: String? = null
  private var passkeyRpId: String = ""
  private var passkeyRpName: String = ""
  private var passkeyUserHandle: String = ""
  private var passkeyUserName: String = ""
  private var passkeyUserDisplayName: String = ""
  private var passkeyChallenge: String = ""
  private var passkeyOrigin: String = ""
  private var passkeyAllowIdsJson: String = "[]"
  private lateinit var dbPath: String

  private var unlockedRawKey: ByteArray? = null
  private var biometricPromptTriggered = false

  private lateinit var targetSubtitleView: TextView
  private lateinit var errorView: TextView
  private lateinit var loadingBar: ProgressBar
  private lateinit var authContainer: LinearLayout
  private lateinit var passwordInput: EditText
  private lateinit var unlockPasswordBtn: Button
  private lateinit var biometricBtn: Button
  private lateinit var resultsContainer: LinearLayout
  private lateinit var searchInput: EditText
  private lateinit var searchBtn: Button
  private lateinit var emptyResultsView: TextView
  private lateinit var candidatesList: LinearLayout

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
    setContentView(R.layout.activity_autofill_auth)

    mode = intent.getStringExtra(EXTRA_MODE) ?: MODE_FILL
    usernameId = readAutofillIdExtra(EXTRA_USERNAME_ID)
    passwordId = readAutofillIdExtra(EXTRA_PASSWORD_ID)
    saveUsername = intent.getStringExtra(EXTRA_SAVE_USERNAME) ?: ""
    savePassword = intent.getStringExtra(EXTRA_SAVE_PASSWORD) ?: ""
    webDomain = intent.getStringExtra(EXTRA_WEB_DOMAIN)
    webScheme = intent.getStringExtra(EXTRA_WEB_SCHEME)
    packageNameTarget = intent.getStringExtra(EXTRA_PACKAGE_NAME)
    dbPath = AutofillNativeBridge.resolveVaultDbPath(applicationContext)

    if (mode == MODE_PASSKEY_CREATE || mode == MODE_PASSKEY_GET) {
      parsePasskeyCredentialIntent()
    }

    targetSubtitleView = findViewById(R.id.autofill_target_subtitle)
    errorView = findViewById(R.id.autofill_error_text)
    loadingBar = findViewById(R.id.autofill_loading)
    authContainer = findViewById(R.id.autofill_auth_container)
    passwordInput = findViewById(R.id.autofill_master_password)
    unlockPasswordBtn = findViewById(R.id.autofill_unlock_password_btn)
    biometricBtn = findViewById(R.id.autofill_biometric_btn)
    resultsContainer = findViewById(R.id.autofill_results_container)
    searchInput = findViewById(R.id.autofill_search_input)
    searchBtn = findViewById(R.id.autofill_search_btn)
    emptyResultsView = findViewById(R.id.autofill_empty_results)
    candidatesList = findViewById(R.id.autofill_candidates_list)

    targetSubtitleView.text = passkeyRpId.takeIf { it.isNotBlank() }
      ?: webDomain
      ?: packageNameTarget
      ?: getString(R.string.app_name)
    if (mode == MODE_PASSKEY_CREATE && passkeyRpId.isNotBlank()) {
      val summary = listOfNotNull(passkeyRpId, passkeyUserName.takeIf { it.isNotBlank() })
        .joinToString(" · ")
      targetSubtitleView.text = "Passkey · $summary"
    } else if (mode == MODE_PASSKEY_GET && passkeyRpId.isNotBlank()) {
      targetSubtitleView.text = "Passkey · $passkeyRpId"
    }
    if (mode == MODE_SAVE) {
      unlockPasswordBtn.text = getString(R.string.autofill_save_btn)
      val saveSummary = listOfNotNull(
        webDomain ?: packageNameTarget,
        saveUsername.takeIf { it.isNotBlank() }
      ).joinToString(" · ")
      if (saveSummary.isNotBlank()) {
        targetSubtitleView.text = "${getString(R.string.autofill_save_header)} · $saveSummary"
      }
    }

    findViewById<Button>(R.id.autofill_cancel_btn).setOnClickListener {
      finishWithCancel()
    }

    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        finishWithCancel()
      }
    })

    unlockPasswordBtn.setOnClickListener { submitMasterPassword() }
    biometricBtn.setOnClickListener { tryBiometricUnlock() }
    searchBtn.setOnClickListener { runManualSearch() }

    checkBiometricAvailabilityAndPrompt()
  }

  override fun onDestroy() {
    wipeKeyMemory()
    worker.shutdownNow()
    super.onDestroy()
  }

  private fun wipeKeyMemory() {
    unlockedRawKey?.fill(0)
    unlockedRawKey = null
    savePassword = ""
  }

  @Suppress("DEPRECATION")
  private fun readAutofillIdExtra(key: String): AutofillId? {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      intent.getParcelableExtra(key, AutofillId::class.java)
    } else {
      intent.getParcelableExtra(key)
    }
  }

  private fun checkBiometricAvailabilityAndPrompt() {
    val bioAvailable =
      BiometricVaultManager.checkAvailability(applicationContext) == BiometricManager.BIOMETRIC_SUCCESS
    if (!bioAvailable) {
      biometricBtn.visibility = View.GONE
      return
    }

    worker.execute {
      val slotJson = AutofillNativeBridge.getBiometricSlotInfo(dbPath)
      val slotObj = try {
        JSONObject(slotJson)
      } catch (_: Throwable) {
        null
      }
      val hasSlot = slotObj?.optBoolean("ok", false) == true
      runOnUiThread {
        biometricBtn.visibility = if (hasSlot) View.VISIBLE else View.GONE
        if (hasSlot && !biometricPromptTriggered) {
          biometricPromptTriggered = true
          tryBiometricUnlock()
        }
      }
    }
  }

  private fun tryBiometricUnlock() {
    setBusy(true)
    showError(null)
    worker.execute {
      try {
        val slotJson = AutofillNativeBridge.getBiometricSlotInfo(dbPath)
        val slotObj = JSONObject(slotJson)
        if (!slotObj.optBoolean("ok", false)) {
          runOnUiThread {
            setBusy(false)
            biometricBtn.visibility = View.GONE
          }
          return@execute
        }

        val keyAlias = slotObj.getString("key_alias")
        val wrappedHex = slotObj.getString("wrapped_key_hex")
        val wrappedBytes = decodeHex(wrappedHex)

        val res = BiometricVaultManager.unwrapMasterKeyForActivity(
          this,
          keyAlias,
          wrappedBytes,
          getString(R.string.autofill_bio_title),
          webDomain ?: packageNameTarget ?: getString(R.string.autofill_bio_subtitle),
          getString(R.string.autofill_use_password)
        )

        if (res.status != "OK" || res.data == null) {
          runOnUiThread {
            setBusy(false)
            if (res.status == "INVALIDATED") {
              biometricBtn.visibility = View.GONE
              showError(getString(R.string.autofill_err_bio_invalidated))
            }
          }
          return@execute
        }

        val rawKey = res.data.copyOf()
        res.data.fill(0)

        if (mode == MODE_PASSKEY_CREATE) {
          val clientDataJson = buildPasskeyClientDataJson("webauthn.create")
          val pkJson = AutofillNativeBridge.createPasskeyWithRawKey(
            dbPath,
            rawKey.copyOf(),
            passkeyRpId,
            passkeyRpName,
            passkeyUserHandle,
            passkeyUserName,
            passkeyUserDisplayName,
            passkeyOrigin.takeIf { it.isNotBlank() }
          )
          rawKey.fill(0)
          runOnUiThread {
            setBusy(false)
            handlePasskeyCreateResponse(pkJson, clientDataJson)
          }
          return@execute
        }

        if (mode == MODE_PASSKEY_GET) {
          val clientDataJson = buildPasskeyClientDataJson("webauthn.get")
          val pkJson = AutofillNativeBridge.assertPasskeyWithRawKey(
            dbPath,
            rawKey.copyOf(),
            passkeyRpId,
            clientDataJson,
            passkeyAllowIdsJson
          )
          rawKey.fill(0)
          runOnUiThread {
            setBusy(false)
            handlePasskeyGetResponse(pkJson, clientDataJson)
          }
          return@execute
        }

        if (mode == MODE_SAVE) {
          val saveJson = AutofillNativeBridge.saveCredentialWithRawKey(
            dbPath,
            rawKey.copyOf(),
            webDomain ?: packageNameTarget ?: "Login",
            saveUsername,
            savePassword,
            webDomain,
            webScheme,
            packageNameTarget
          )
          rawKey.fill(0)
          runOnUiThread {
            setBusy(false)
            handleSaveResponse(saveJson)
          }
          return@execute
        }

        val queryJson = AutofillNativeBridge.queryMatchesWithRawKey(
          dbPath,
          rawKey.copyOf(),
          webDomain,
          webScheme,
          packageNameTarget,
          null
        )

        runOnUiThread {
          setBusy(false)
          unlockedRawKey = rawKey
          handleQueryResponse(queryJson)
        }
      } catch (_: Throwable) {
        runOnUiThread {
          setBusy(false)
          showError(getString(R.string.autofill_err_generic))
        }
      }
    }
  }

  private fun submitMasterPassword() {
    val pwd = passwordInput.text?.toString() ?: ""
    passwordInput.text?.clear()
    if (pwd.isEmpty()) {
      showError(getString(R.string.autofill_err_empty_pwd))
      return
    }

    setBusy(true)
    showError(null)
    worker.execute {
      if (mode == MODE_PASSKEY_CREATE) {
        val clientDataJson = buildPasskeyClientDataJson("webauthn.create")
        val pkJson = AutofillNativeBridge.createPasskeyWithPassword(
          dbPath,
          pwd,
          passkeyRpId,
          passkeyRpName,
          passkeyUserHandle,
          passkeyUserName,
          passkeyUserDisplayName,
          passkeyOrigin.takeIf { it.isNotBlank() }
        )
        runOnUiThread {
          setBusy(false)
          handlePasskeyCreateResponse(pkJson, clientDataJson)
        }
        return@execute
      }

      if (mode == MODE_PASSKEY_GET) {
        val clientDataJson = buildPasskeyClientDataJson("webauthn.get")
        val pkJson = AutofillNativeBridge.assertPasskeyWithPassword(
          dbPath,
          pwd,
          passkeyRpId,
          clientDataJson,
          passkeyAllowIdsJson
        )
        runOnUiThread {
          setBusy(false)
          handlePasskeyGetResponse(pkJson, clientDataJson)
        }
        return@execute
      }

      if (mode == MODE_SAVE) {
        val saveJson = AutofillNativeBridge.saveCredentialWithPassword(
          dbPath,
          pwd,
          webDomain ?: packageNameTarget ?: "Login",
          saveUsername,
          savePassword,
          webDomain,
          webScheme,
          packageNameTarget
        )
        runOnUiThread {
          setBusy(false)
          handleSaveResponse(saveJson)
        }
        return@execute
      }

      val queryJson = AutofillNativeBridge.queryMatchesWithPassword(
        dbPath,
        pwd,
        webDomain,
        webScheme,
        packageNameTarget,
        null
      )
      runOnUiThread {
        setBusy(false)
        handleQueryResponse(queryJson)
      }
    }
  }

  private fun handleSaveResponse(rawJson: String) {
    val obj = try {
      JSONObject(rawJson)
    } catch (_: Throwable) {
      showError(getString(R.string.autofill_err_save))
      return
    }
    if (!obj.optBoolean("ok", false)) {
      val msg = when (obj.optString("code")) {
        "INVALID_PASSWORD" -> getString(R.string.autofill_err_wrong_pwd)
        else -> getString(R.string.autofill_err_save)
      }
      showError(msg)
      return
    }
    val updated = obj.optBoolean("updated", false)
    Toast.makeText(
      applicationContext,
      getString(if (updated) R.string.autofill_updated_toast else R.string.autofill_saved_toast),
      Toast.LENGTH_SHORT
    ).show()
    setResult(Activity.RESULT_OK)
    finish()
  }

  private fun runManualSearch() {
    val key = unlockedRawKey
    val query = searchInput.text?.toString()?.trim() ?: ""
    if (key == null) {
      return
    }
    setBusy(true)
    worker.execute {
      val queryJson = AutofillNativeBridge.queryMatchesWithRawKey(
        dbPath,
        key.copyOf(),
        webDomain,
        webScheme,
        packageNameTarget,
        query
      )
      runOnUiThread {
        setBusy(false)
        handleQueryResponse(queryJson)
      }
    }
  }

  private fun handleQueryResponse(rawJson: String) {
    val obj = try {
      JSONObject(rawJson)
    } catch (_: Throwable) {
      showError(getString(R.string.autofill_err_generic))
      return
    }

    if (!obj.optBoolean("ok", false)) {
      val code = obj.optString("code", "ERROR")
      when (code) {
        "INVALID_PASSWORD" -> showError(getString(R.string.autofill_err_wrong_pwd))
        "INVALID_KEY" -> {
          wipeKeyMemory()
          biometricBtn.visibility = View.GONE
          showError(getString(R.string.autofill_err_bio_invalidated))
        }
        else -> showError(getString(R.string.autofill_err_generic))
      }
      return
    }

    authContainer.visibility = View.GONE
    resultsContainer.visibility = View.VISIBLE
    if (unlockedRawKey != null) {
      searchInput.visibility = View.VISIBLE
      searchBtn.visibility = View.VISIBLE
    } else {
      searchInput.visibility = View.GONE
      searchBtn.visibility = View.GONE
    }

    val arr = obj.optJSONArray("items") ?: JSONArray()
    val items = ArrayList<CredentialCandidate>(arr.length())
    for (i in 0 until arr.length()) {
      val item = arr.getJSONObject(i)
      items.add(
        CredentialCandidate(
          title = item.optString("title", ""),
          username = item.optString("username", ""),
          password = item.optString("password", ""),
          totpCode = if (item.isNull("totp_code")) null else item.optString("totp_code"),
          matchReason = item.optString("match_reason", "domain")
        )
      )
    }
    renderCandidates(items)
  }

  private fun renderCandidates(items: List<CredentialCandidate>) {
    candidatesList.removeAllViews()
    if (items.isEmpty()) {
      emptyResultsView.visibility = View.VISIBLE
      return
    }
    emptyResultsView.visibility = View.GONE

    for (item in items) {
      val rowView = layoutInflater.inflate(R.layout.autofill_item, candidatesList, false)
      rowView.findViewById<TextView>(R.id.autofill_item_title).text = item.title
      val subtitle = if (!item.totpCode.isNullOrEmpty()) {
        "${item.username} • 2FA"
      } else {
        item.username.ifBlank { getString(R.string.app_name) }
      }
      rowView.findViewById<TextView>(R.id.autofill_item_subtitle).text = subtitle
      rowView.setOnClickListener { returnSelectedDataset(item) }
      candidatesList.addView(rowView)
    }
  }

  private fun returnSelectedDataset(item: CredentialCandidate) {
    val presentation = RemoteViews(packageName, R.layout.autofill_item).apply {
      setTextViewText(R.id.autofill_item_title, item.title)
      setTextViewText(R.id.autofill_item_subtitle, item.username)
    }

    val builder = Dataset.Builder()
    var hasField = false
    usernameId?.let { id ->
      if (item.username.isNotEmpty()) {
        builder.setValue(id, AutofillValue.forText(item.username), presentation)
        hasField = true
      }
    }
    passwordId?.let { id ->
      if (item.password.isNotEmpty()) {
        builder.setValue(id, AutofillValue.forText(item.password), presentation)
        hasField = true
      }
    }

    if (!hasField) {
      setResult(Activity.RESULT_CANCELED)
      finish()
      return
    }

    if (!item.totpCode.isNullOrEmpty()) {
      copyTotpToClipboard(item.totpCode)
    }

    wipeKeyMemory()
    val reply = Intent().apply {
      putExtra(AutofillManager.EXTRA_AUTHENTICATION_RESULT, builder.build())
    }
    setResult(Activity.RESULT_OK, reply)
    finish()
  }

  private fun copyTotpToClipboard(code: String) {
    try {
      val clipboard = getSystemService(ClipboardManager::class.java) ?: return
      val clip = ClipData.newPlainText("PassVisor 2FA", code).apply {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
          description.extras = PersistableBundle().apply {
            putBoolean("android.content.extra.IS_SENSITIVE", true)
          }
        }
      }
      clipboard.setPrimaryClip(clip)
      Toast.makeText(this, getString(R.string.autofill_totp_copied), Toast.LENGTH_SHORT).show()
    } catch (_: Throwable) {
      // Clipboard access is best-effort during Autofill return
    }
  }

  private fun setBusy(busy: Boolean) {
    loadingBar.visibility = if (busy) View.VISIBLE else View.GONE
    unlockPasswordBtn.isEnabled = !busy
    biometricBtn.isEnabled = !busy
    searchBtn.isEnabled = !busy
  }

  private fun showError(msg: String?) {
    if (msg.isNullOrBlank()) {
      errorView.visibility = View.GONE
      errorView.text = ""
    } else {
      errorView.visibility = View.VISIBLE
      errorView.text = msg
    }
  }

  private fun parsePasskeyCredentialIntent() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return
    if (mode == MODE_PASSKEY_CREATE) {
      val req = PendingIntentHandler.retrieveProviderCreateCredentialRequest(intent) ?: return
      val pkReq = req.callingRequest as? CreatePublicKeyCredentialRequest ?: return
      val json = try {
        JSONObject(pkReq.requestJson)
      } catch (_: Throwable) {
        return
      }
      val rp = json.optJSONObject("rp")
      val user = json.optJSONObject("user")
      passkeyRpId = rp?.optString("id", "") ?: ""
      passkeyRpName = rp?.optString("name", passkeyRpId) ?: passkeyRpId
      passkeyUserHandle = user?.optString("id", "") ?: ""
      passkeyUserName = user?.optString("name", "") ?: ""
      passkeyUserDisplayName = user?.optString("displayName", passkeyUserName) ?: passkeyUserName
      passkeyChallenge = json.optString("challenge", "")
      passkeyOrigin = resolvePasskeyOrigin(req.callingAppInfo, pkReq.origin, passkeyRpId)
    } else if (mode == MODE_PASSKEY_GET) {
      val req = PendingIntentHandler.retrieveProviderGetCredentialRequest(intent) ?: return
      val opt = req.credentialOptions.filterIsInstance<GetPublicKeyCredentialOption>().firstOrNull()
        ?: return
      val json = try {
        JSONObject(opt.requestJson)
      } catch (_: Throwable) {
        return
      }
      passkeyRpId = json.optString("rpId", "")
      passkeyChallenge = json.optString("challenge", "")
      passkeyOrigin = resolvePasskeyOrigin(req.callingAppInfo, null, passkeyRpId)
      val allowArr = json.optJSONArray("allowCredentials")
      val ids = JSONArray()
      if (allowArr != null) {
        for (i in 0 until allowArr.length()) {
          val id = allowArr.optJSONObject(i)?.optString("id", "") ?: ""
          if (id.isNotBlank()) ids.put(id)
        }
      }
      passkeyAllowIdsJson = ids.toString()
    }
  }

  private fun resolvePasskeyOrigin(
    callingAppInfo: CallingAppInfo,
    explicitOrigin: String?,
    rpId: String
  ): String {
    if (!explicitOrigin.isNullOrBlank()) {
      return explicitOrigin
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && !callingAppInfo.isOriginPopulated()) {
      try {
        val signingInfo = callingAppInfo.signingInfo
        val certBytes = if (signingInfo.hasMultipleSigners()) {
          signingInfo.apkContentsSigners?.firstOrNull()?.toByteArray()
        } else {
          signingInfo.signingCertificateHistory?.firstOrNull()?.toByteArray()
            ?: signingInfo.apkContentsSigners?.firstOrNull()?.toByteArray()
        }
        if (certBytes != null) {
          val digest = MessageDigest.getInstance("SHA-256").digest(certBytes)
          val b64 = Base64.encodeToString(
            digest,
            Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING
          )
          return "android:apk-key-hash:$b64"
        }
      } catch (_: Throwable) {
        // Fall through to RP ID origin fallback
      }
    }
    return "https://$rpId"
  }

  private fun buildPasskeyClientDataJson(type: String): String {
    return JSONObject().apply {
      put("type", type)
      put("challenge", passkeyChallenge)
      put("origin", passkeyOrigin.ifBlank { "https://$passkeyRpId" })
      put("crossOrigin", false)
    }.toString()
  }

  private fun handlePasskeyCreateResponse(rawJson: String, clientDataJson: String) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      finishWithCancel()
      return
    }
    val obj = try {
      JSONObject(rawJson)
    } catch (_: Throwable) {
      showError(getString(R.string.autofill_err_generic))
      return
    }
    if (!obj.optBoolean("ok", false)) {
      val msg = when (obj.optString("code")) {
        "INVALID_PASSWORD" -> getString(R.string.autofill_err_wrong_pwd)
        else -> getString(R.string.autofill_err_generic)
      }
      showError(msg)
      return
    }
    val data = obj.optJSONObject("data") ?: run {
      val reply = Intent()
      PendingIntentHandler.setCreateCredentialException(
        reply,
        CreateCredentialUnknownException("Missing passkey payload")
      )
      setResult(Activity.RESULT_OK, reply)
      finish()
      return
    }

    val clientDataB64 = Base64.encodeToString(
      clientDataJson.toByteArray(Charsets.UTF_8),
      Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING
    )
    val credId = data.optString("credential_id", "")
    val regJson = JSONObject().apply {
      put("id", credId)
      put("rawId", credId)
      put("type", "public-key")
      put("authenticatorAttachment", "platform")
      put("clientExtensionResults", JSONObject())
      put("response", JSONObject().apply {
        put("clientDataJSON", clientDataB64)
        put("attestationObject", data.optString("attestation_object", ""))
        put("authenticatorData", data.optString("authenticator_data", ""))
        put("publicKey", data.optString("public_key_spki", ""))
        put("publicKeyAlgorithm", data.optInt("algorithm", -7))
        put("transports", JSONArray(listOf("internal", "hybrid")))
      })
    }.toString()

    val reply = Intent()
    PendingIntentHandler.setCreateCredentialResponse(
      reply,
      CreatePublicKeyCredentialResponse(regJson)
    )
    setResult(Activity.RESULT_OK, reply)
    finish()
  }

  private fun handlePasskeyGetResponse(rawJson: String, clientDataJson: String) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      finishWithCancel()
      return
    }
    val obj = try {
      JSONObject(rawJson)
    } catch (_: Throwable) {
      showError(getString(R.string.autofill_err_generic))
      return
    }
    if (!obj.optBoolean("ok", false)) {
      val msg = when (obj.optString("code")) {
        "INVALID_PASSWORD" -> getString(R.string.autofill_err_wrong_pwd)
        else -> getString(R.string.autofill_err_generic)
      }
      showError(msg)
      return
    }
    val data = obj.optJSONObject("data") ?: run {
      val reply = Intent()
      PendingIntentHandler.setGetCredentialException(
        reply,
        GetCredentialUnknownException("No matching passkey found")
      )
      setResult(Activity.RESULT_OK, reply)
      finish()
      return
    }

    val clientDataB64 = Base64.encodeToString(
      clientDataJson.toByteArray(Charsets.UTF_8),
      Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING
    )
    val credId = data.optString("credential_id", "")
    val authJson = JSONObject().apply {
      put("id", credId)
      put("rawId", credId)
      put("type", "public-key")
      put("authenticatorAttachment", "platform")
      put("clientExtensionResults", JSONObject())
      put("response", JSONObject().apply {
        put("clientDataJSON", clientDataB64)
        put("authenticatorData", data.optString("authenticator_data", ""))
        put("signature", data.optString("signature", ""))
        put("userHandle", data.optString("user_handle", ""))
      })
    }.toString()

    val reply = Intent()
    PendingIntentHandler.setGetCredentialResponse(
      reply,
      GetCredentialResponse(PublicKeyCredential(authJson))
    )
    setResult(Activity.RESULT_OK, reply)
    finish()
  }

  private fun finishWithCancel() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      if (mode == MODE_PASSKEY_CREATE) {
        val reply = Intent()
        PendingIntentHandler.setCreateCredentialException(
          reply,
          CreateCredentialCancellationException("User cancelled")
        )
        setResult(Activity.RESULT_OK, reply)
        finish()
        return
      }
      if (mode == MODE_PASSKEY_GET) {
        val reply = Intent()
        PendingIntentHandler.setGetCredentialException(
          reply,
          GetCredentialCancellationException("User cancelled")
        )
        setResult(Activity.RESULT_OK, reply)
        finish()
        return
      }
    }
    setResult(Activity.RESULT_CANCELED)
    finish()
  }

  private fun decodeHex(hex: String): ByteArray {
    val clean = hex.trim()
    val out = ByteArray(clean.length / 2)
    var i = 0
    while (i < out.size) {
      val idx = i * 2
      out[i] = clean.substring(idx, idx + 2).toInt(16).toByte()
      i++
    }
    return out
  }
}
