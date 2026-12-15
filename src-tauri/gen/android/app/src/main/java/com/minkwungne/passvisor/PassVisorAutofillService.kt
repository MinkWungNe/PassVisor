package com.minkwungne.passvisor

import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import android.os.CancellationSignal
import android.service.autofill.AutofillService
import android.service.autofill.FillCallback
import android.service.autofill.FillRequest
import android.service.autofill.FillResponse
import android.service.autofill.SaveCallback
import android.service.autofill.SaveRequest
import android.view.autofill.AutofillId
import android.widget.RemoteViews
import androidx.annotation.RequiresApi

@RequiresApi(Build.VERSION_CODES.O)
class PassVisorAutofillService : AutofillService() {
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

    val presentation = RemoteViews(packageName, R.layout.autofill_item).apply {
      setTextViewText(R.id.autofill_item_title, getString(R.string.autofill_unlock_prompt_title))
      val subtitleTarget = parsed.webDomain ?: parsed.packageName ?: getString(R.string.app_name)
      setTextViewText(R.id.autofill_item_subtitle, subtitleTarget)
    }

    val response = FillResponse.Builder()
      .setAuthentication(targets.toTypedArray(), pendingIntent.intentSender, presentation)
      .build()

    callback.onSuccess(response)
  }

  override fun onSaveRequest(request: SaveRequest, callback: SaveCallback) {
    callback.onSuccess()
  }
}
