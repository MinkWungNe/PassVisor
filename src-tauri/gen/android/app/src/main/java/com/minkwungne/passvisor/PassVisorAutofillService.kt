package com.minkwungne.passvisor

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import android.os.CancellationSignal
import android.service.autofill.AutofillService
import android.service.autofill.FillCallback
import android.service.autofill.FillRequest
import android.service.autofill.FillResponse
import android.service.autofill.InlinePresentation
import android.service.autofill.SaveCallback
import android.service.autofill.SaveInfo
import android.service.autofill.SaveRequest
import android.view.autofill.AutofillId
import android.widget.RemoteViews
import androidx.annotation.RequiresApi
import androidx.autofill.inline.v1.InlineSuggestionUi

@RequiresApi(Build.VERSION_CODES.O)
class PassVisorAutofillService : AutofillService() {
  @SuppressLint("RestrictedApi")
  override fun onFillRequest(
    request: FillRequest,
    cancellationSignal: CancellationSignal,
    callback: FillCallback
  ) {
    if (cancellationSignal.isCanceled) {
      callback.onSuccess(null)
      return
    }

    val latestContext = request.fillContexts.lastOrNull()
    val structure = latestContext?.structure
    if (structure == null) {
      callback.onSuccess(null)
      return
    }

    val parsed = AutofillStructureParser.parse(structure)
    if (parsed.packageName == packageName) {
      callback.onSuccess(null)
      return
    }

    val targets = ArrayList<AutofillId>(2)
    parsed.usernameId?.let { targets.add(it) }
    parsed.passwordId?.let { targets.add(it) }
    if (targets.isEmpty()) {
      callback.onSuccess(null)
      return
    }

    val dbPath = AutofillNativeBridge.resolveVaultDbPath(applicationContext)
    if (!AutofillNativeBridge.isVaultInitialized(dbPath)) {
      callback.onSuccess(null)
      return
    }

    val authIntent = Intent(this, AutofillAuthActivity::class.java).apply {
      putExtra(AutofillAuthActivity.EXTRA_MODE, AutofillAuthActivity.MODE_FILL)
      putExtra(AutofillAuthActivity.EXTRA_USERNAME_ID, parsed.usernameId)
      putExtra(AutofillAuthActivity.EXTRA_PASSWORD_ID, parsed.passwordId)
      putExtra(AutofillAuthActivity.EXTRA_WEB_DOMAIN, parsed.webDomain)
      putExtra(AutofillAuthActivity.EXTRA_WEB_SCHEME, parsed.webScheme)
      putExtra(AutofillAuthActivity.EXTRA_PACKAGE_NAME, parsed.packageName)
    }

    val pendingIntent = PendingIntent.getActivity(
      this,
      request.id,
      authIntent,
      PendingIntent.FLAG_CANCEL_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

    val subtitleTarget = parsed.webDomain ?: parsed.packageName ?: getString(R.string.app_name)
    val presentation = RemoteViews(packageName, R.layout.autofill_item).apply {
      setTextViewText(R.id.autofill_item_title, getString(R.string.autofill_unlock_prompt_title))
      setTextViewText(R.id.autofill_item_subtitle, subtitleTarget)
    }

    val responseBuilder = FillResponse.Builder()
    val inlineSpec = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      request.inlineSuggestionsRequest?.inlinePresentationSpecs?.firstOrNull()
    } else {
      null
    }

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && inlineSpec != null) {
      val inlineSlice = InlineSuggestionUi.newContentBuilder(pendingIntent)
        .setTitle(getString(R.string.autofill_unlock_prompt_title))
        .setSubtitle(subtitleTarget)
        .build()
        .slice
      val inlinePresentation = InlinePresentation(inlineSlice, inlineSpec, false)
      responseBuilder.setAuthentication(
        targets.toTypedArray(),
        pendingIntent.intentSender,
        presentation,
        inlinePresentation
      )
    } else {
      responseBuilder.setAuthentication(
        targets.toTypedArray(),
        pendingIntent.intentSender,
        presentation
      )
    }

    // Attach SaveInfo when a password field is present so Android prompts to save new logins
    parsed.passwordId?.let { pwdId ->
      val saveType = if (parsed.usernameId != null) {
        SaveInfo.SAVE_DATA_TYPE_USERNAME or SaveInfo.SAVE_DATA_TYPE_PASSWORD
      } else {
        SaveInfo.SAVE_DATA_TYPE_PASSWORD
      }
      val saveBuilder = SaveInfo.Builder(saveType, arrayOf(pwdId))
      parsed.usernameId?.let { userId ->
        saveBuilder.setOptionalIds(arrayOf(userId))
      }
      responseBuilder.setSaveInfo(saveBuilder.build())
    }

    callback.onSuccess(responseBuilder.build())
  }

  override fun onSaveRequest(request: SaveRequest, callback: SaveCallback) {
    val structure = request.fillContexts.lastOrNull()?.structure
    if (structure == null) {
      callback.onSuccess()
      return
    }

    val parsed = AutofillStructureParser.parse(structure)
    if (parsed.packageName == packageName || parsed.passwordValue.isNullOrEmpty()) {
      callback.onSuccess()
      return
    }

    val dbPath = AutofillNativeBridge.resolveVaultDbPath(applicationContext)
    if (!AutofillNativeBridge.isVaultInitialized(dbPath)) {
      callback.onSuccess()
      return
    }

    val saveIntent = Intent(this, AutofillAuthActivity::class.java).apply {
      putExtra(AutofillAuthActivity.EXTRA_MODE, AutofillAuthActivity.MODE_SAVE)
      putExtra(AutofillAuthActivity.EXTRA_SAVE_USERNAME, parsed.usernameValue ?: "")
      putExtra(AutofillAuthActivity.EXTRA_SAVE_PASSWORD, parsed.passwordValue)
      putExtra(AutofillAuthActivity.EXTRA_WEB_DOMAIN, parsed.webDomain)
      putExtra(AutofillAuthActivity.EXTRA_WEB_SCHEME, parsed.webScheme)
      putExtra(AutofillAuthActivity.EXTRA_PACKAGE_NAME, parsed.packageName)
    }

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      val pendingIntent = PendingIntent.getActivity(
        this,
        (System.currentTimeMillis() and 0x7fffffff).toInt(),
        saveIntent,
        PendingIntent.FLAG_CANCEL_CURRENT or PendingIntent.FLAG_IMMUTABLE
      )
      callback.onSuccess(pendingIntent.intentSender)
    } else {
      saveIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      startActivity(saveIntent)
      callback.onSuccess()
    }
  }
}
