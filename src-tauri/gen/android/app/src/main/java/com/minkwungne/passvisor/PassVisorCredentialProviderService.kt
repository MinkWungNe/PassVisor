package com.minkwungne.passvisor

import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import android.os.CancellationSignal
import android.os.OutcomeReceiver
import androidx.annotation.RequiresApi
import androidx.credentials.exceptions.ClearCredentialException
import androidx.credentials.exceptions.CreateCredentialException
import androidx.credentials.exceptions.CreateCredentialUnknownException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.GetCredentialUnknownException
import androidx.credentials.provider.BeginCreateCredentialRequest
import androidx.credentials.provider.BeginCreateCredentialResponse
import androidx.credentials.provider.BeginCreatePublicKeyCredentialRequest
import androidx.credentials.provider.BeginGetCredentialRequest
import androidx.credentials.provider.BeginGetCredentialResponse
import androidx.credentials.provider.BeginGetPublicKeyCredentialOption
import androidx.credentials.provider.CreateEntry
import androidx.credentials.provider.CredentialProviderService
import androidx.credentials.provider.ProviderClearCredentialStateRequest
import androidx.credentials.provider.PublicKeyCredentialEntry

/**
 * Android 14+ (API 34+) Credential Manager Provider exposing PassVisor's
 * Zero-Knowledge E2E encrypted Passkeys (WebAuthn / FIDO2) to apps and browsers.
 */
@RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
class PassVisorCredentialProviderService : CredentialProviderService() {

    override fun onBeginCreateCredentialRequest(
        request: BeginCreateCredentialRequest,
        cancellationSignal: CancellationSignal,
        callback: OutcomeReceiver<BeginCreateCredentialResponse, CreateCredentialException>
    ) {
        if (request !is BeginCreatePublicKeyCredentialRequest) {
            callback.onError(CreateCredentialUnknownException("Unsupported credential type"))
            return
        }

        val intent = Intent(this, AutofillAuthActivity::class.java).apply {
            action = "com.minkwungne.passvisor.CREDENTIAL_CREATE_PASSKEY"
            putExtra(AutofillAuthActivity.EXTRA_MODE, AutofillAuthActivity.MODE_PASSKEY_CREATE)
            putExtra("calling_package", request.callingAppInfo?.packageName ?: "")
        }
        val pendingIntent = PendingIntent.getActivity(
            this,
            request.hashCode(),
            intent,
            PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )

        val entry = CreateEntry(
            accountName = getString(R.string.app_name),
            pendingIntent = pendingIntent,
            description = "Save encrypted Passkey in PassVisor"
        )
        callback.onResult(
            BeginCreateCredentialResponse.Builder()
                .setCreateEntries(listOf(entry))
                .build()
        )
    }

    override fun onBeginGetCredentialRequest(
        request: BeginGetCredentialRequest,
        cancellationSignal: CancellationSignal,
        callback: OutcomeReceiver<BeginGetCredentialResponse, GetCredentialException>
    ) {
        val pkOption = request.beginGetCredentialOptions
            .filterIsInstance<BeginGetPublicKeyCredentialOption>()
            .firstOrNull()

        if (pkOption == null) {
            callback.onError(GetCredentialUnknownException("No Passkey option requested"))
            return
        }

        val intent = Intent(this, AutofillAuthActivity::class.java).apply {
            action = "com.minkwungne.passvisor.CREDENTIAL_GET_PASSKEY"
            putExtra(AutofillAuthActivity.EXTRA_MODE, AutofillAuthActivity.MODE_PASSKEY_GET)
            putExtra("calling_package", request.callingAppInfo?.packageName ?: "")
        }
        val pendingIntent = PendingIntent.getActivity(
            this,
            request.hashCode(),
            intent,
            PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )

        val entry = PublicKeyCredentialEntry.Builder(
            context = this,
            username = getString(R.string.app_name),
            pendingIntent = pendingIntent,
            beginGetPublicKeyCredentialOption = pkOption
        ).build()

        callback.onResult(
            BeginGetCredentialResponse.Builder()
                .setCredentialEntries(listOf(entry))
                .build()
        )
    }

    override fun onClearCredentialStateRequest(
        request: ProviderClearCredentialStateRequest,
        cancellationSignal: CancellationSignal,
        callback: OutcomeReceiver<Void?, ClearCredentialException>
    ) {
        callback.onResult(null)
    }
}
