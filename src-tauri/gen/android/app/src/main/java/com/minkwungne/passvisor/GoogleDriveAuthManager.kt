package com.minkwungne.passvisor

import android.accounts.Account
import android.accounts.AccountManager
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.util.Base64
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.IntentSenderRequest
import androidx.annotation.Keep
import androidx.core.content.ContextCompat
import androidx.credentials.ClearCredentialStateRequest
import androidx.credentials.CredentialManager
import androidx.credentials.CredentialManagerCallback
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetCredentialResponse
import androidx.credentials.exceptions.ClearCredentialException
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.ClearTokenRequest
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.api.ApiException
import com.google.android.gms.common.api.Scope
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import org.json.JSONObject
import java.lang.ref.WeakReference
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

@Keep
data class GoogleAuthResult(
  val status: String,
  val accessToken: String?,
  val errorMessage: String?
)

@Keep
object GoogleDriveAuthManager {
  private const val DRIVE_APPDATA_SCOPE = "https://www.googleapis.com/auth/drive.appdata"

  private var activityRef: WeakReference<MainActivity>? = null
  private var launcherRef: WeakReference<ActivityResultLauncher<IntentSenderRequest>>? = null
  private var accountPickerLauncherRef: WeakReference<ActivityResultLauncher<Intent>>? = null

  private val pendingLock = Any()
  private var pendingLatch: CountDownLatch? = null
  private var pendingResult: GoogleAuthResult? = null
  private var pendingAccountCallback: ((Account) -> Unit)? = null

  @JvmStatic
  fun attachActivity(
    activity: MainActivity,
    launcher: ActivityResultLauncher<IntentSenderRequest>,
    accountPickerLauncher: ActivityResultLauncher<Intent>
  ) {
    activityRef = WeakReference(activity)
    launcherRef = WeakReference(launcher)
    accountPickerLauncherRef = WeakReference(accountPickerLauncher)
  }

  @JvmStatic
  fun detachActivity(activity: MainActivity) {
    if (activityRef?.get() === activity) {
      activityRef = null
      launcherRef = null
      accountPickerLauncherRef = null
    }
  }

  @JvmStatic
  fun onAccountPickerResult(resultCode: Int, data: Intent?) {
    val callback: ((Account) -> Unit)?
    synchronized(pendingLock) {
      callback = pendingAccountCallback
      pendingAccountCallback = null
    }

    if (resultCode == Activity.RESULT_OK && data != null) {
      val name = data.getStringExtra(AccountManager.KEY_ACCOUNT_NAME)?.trim()
      val type = data.getStringExtra(AccountManager.KEY_ACCOUNT_TYPE)
        ?.trim()
        ?.takeIf { it.isNotEmpty() }
        ?: "com.google"
      if (!name.isNullOrBlank() && callback != null) {
        callback(Account(name, type))
        return
      }
      synchronized(pendingLock) {
        pendingResult = GoogleAuthResult("ERROR", null, "Selected Google account was unavailable.")
        pendingLatch?.countDown()
      }
      return
    }

    val result = if (resultCode == Activity.RESULT_CANCELED) {
      GoogleAuthResult("CANCELLED", null, null)
    } else {
      GoogleAuthResult("ERROR", null, "Google account selection failed.")
    }
    synchronized(pendingLock) {
      pendingResult = result
      pendingLatch?.countDown()
    }
  }

  @JvmStatic
  fun onActivityResult(resultCode: Int, data: Intent?) {
    val activity = activityRef?.get()
    val result = if (resultCode == Activity.RESULT_OK && activity != null && data != null) {
      try {
        val authRes = Identity.getAuthorizationClient(activity)
          .getAuthorizationResultFromIntent(data)
        val token = authRes.accessToken
        if (!token.isNullOrBlank()) {
          GoogleAuthResult("OK", token, null)
        } else {
          GoogleAuthResult("ERROR", null, "Google Play Services returned an empty access token.")
        }
      } catch (e: ApiException) {
        if (e.statusCode == 16 || e.statusCode == 12501) {
          GoogleAuthResult("CANCELLED", null, null)
        } else {
          GoogleAuthResult("ERROR", null, e.message ?: "Google authorization failed (${e.statusCode}).")
        }
      } catch (e: Throwable) {
        GoogleAuthResult("ERROR", null, e.message ?: "Google authorization failed.")
      }
    } else if (resultCode == Activity.RESULT_CANCELED) {
      GoogleAuthResult("CANCELLED", null, null)
    } else {
      GoogleAuthResult("ERROR", null, "Authorization could not complete.")
    }

    synchronized(pendingLock) {
      pendingAccountCallback = null
      pendingResult = result
      pendingLatch?.countDown()
    }
  }

  @JvmStatic
  fun clearCachedToken(context: Context, token: String?) {
    val clean = token?.trim()?.takeIf { it.isNotEmpty() }
    if (clean != null) {
      val clearLatch = CountDownLatch(1)
      try {
        val req = ClearTokenRequest.builder().setToken(clean).build()
        Identity.getAuthorizationClient(context)
          .clearToken(req)
          .addOnCompleteListener { clearLatch.countDown() }
        clearLatch.await(3L, TimeUnit.SECONDS)
      } catch (_: Throwable) {
        // Best-effort local cache cleanup; ignore errors while offline
      }
    }

    val credLatch = CountDownLatch(1)
    try {
      CredentialManager.create(context).clearCredentialStateAsync(
        ClearCredentialStateRequest(),
        null,
        ContextCompat.getMainExecutor(context),
        object : CredentialManagerCallback<Void?, ClearCredentialException> {
          override fun onResult(result: Void?) {
            credLatch.countDown()
          }

          override fun onError(e: ClearCredentialException) {
            credLatch.countDown()
          }
        }
      )
      credLatch.await(2L, TimeUnit.SECONDS)
    } catch (_: Throwable) {
      // Best-effort Credential Manager local state clear
    }
  }

  private fun extractEmailFromGoogleCredential(cred: GoogleIdTokenCredential): String? {
    val idVal = cred.id.trim()
    if (idVal.contains("@")) {
      return idVal
    }
    return try {
      val parts = cred.idToken.split(".")
      if (parts.size < 2) return null
      val decoded = Base64.decode(parts[1], Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
      val json = JSONObject(String(decoded, Charsets.UTF_8))
      json.optString("email", "").trim().takeIf { it.contains("@") }
    } catch (_: Throwable) {
      null
    }
  }

  private fun launchLegacyAccountPicker(
    act: MainActivity,
    latch: CountDownLatch,
    startAuthorize: (Account?) -> Unit,
    finishWith: (GoogleAuthResult) -> Unit
  ) {
    val pickerLauncher = accountPickerLauncherRef?.get()
    if (pickerLauncher == null) {
      finishWith(GoogleAuthResult("ERROR", null, "Android Account Picker launcher is unavailable."))
      return
    }
    synchronized(pendingLock) {
      if (pendingLatch === latch) {
        pendingAccountCallback = { pickedAccount ->
          startAuthorize(pickedAccount)
        }
      }
    }
    act.runOnUiThread {
      try {
        val intent = AccountManager.newChooseAccountIntent(
          null,
          null,
          arrayOf("com.google"),
          null,
          null,
          null,
          null
        )
        pickerLauncher.launch(intent)
      } catch (e: Throwable) {
        finishWith(GoogleAuthResult("ERROR", null, e.message ?: "Unable to open Google account chooser."))
      }
    }
  }

  @JvmStatic
  fun authorize(
    context: Context,
    interactive: Boolean,
    clearOldToken: String?,
    accountEmail: String?,
    webClientId: String?
  ): GoogleAuthResult {
    val latch = CountDownLatch(1)
    synchronized(pendingLock) {
      pendingResult = null
      pendingAccountCallback = null
      pendingLatch = latch
    }

    val finishWith: (GoogleAuthResult) -> Unit = { res ->
      synchronized(pendingLock) {
        if (pendingLatch === latch) {
          pendingAccountCallback = null
          pendingResult = res
          latch.countDown()
        }
      }
    }

    val client = Identity.getAuthorizationClient(context)
    val startAuthorize: (Account?) -> Unit = { targetAccount ->
      val builder = AuthorizationRequest.builder()
        .setRequestedScopes(listOf(Scope(DRIVE_APPDATA_SCOPE)))
      if (targetAccount != null) {
        builder.setAccount(targetAccount)
      }

      client.authorize(builder.build())
        .addOnSuccessListener { authRes ->
          if (authRes.hasResolution()) {
            if (!interactive) {
              finishWith(GoogleAuthResult("EXPIRED", null, "Google Drive session requires re-authorization."))
              return@addOnSuccessListener
            }
            val act = activityRef?.get()
            val launcher = launcherRef?.get()
            val pendingIntent = authRes.pendingIntent
            if (act == null || launcher == null || pendingIntent == null) {
              finishWith(GoogleAuthResult("ERROR", null, "Android UI launcher is unavailable."))
              return@addOnSuccessListener
            }
            act.runOnUiThread {
              try {
                val req = IntentSenderRequest.Builder(pendingIntent.intentSender).build()
                launcher.launch(req)
              } catch (e: Throwable) {
                finishWith(GoogleAuthResult("ERROR", null, e.message ?: "Failed to show Google Account Picker."))
              }
            }
          } else {
            val token = authRes.accessToken
            if (!token.isNullOrBlank()) {
              finishWith(GoogleAuthResult("OK", token, null))
            } else {
              finishWith(GoogleAuthResult("ERROR", null, "Google Play Services returned an empty access token."))
            }
          }
        }
        .addOnFailureListener { e ->
          val msg = if (e is ApiException) {
            "Google Play Services error (${e.statusCode}): ${e.message ?: "Authorization failed"}"
          } else {
            e.message ?: "Google Drive authorization failed."
          }
          finishWith(GoogleAuthResult("ERROR", null, msg))
        }
    }

    val cleanEmail = accountEmail?.trim()?.takeIf { it.isNotEmpty() }
    val cleanWebClientId = webClientId?.trim()?.takeIf { it.isNotEmpty() }
    val launchFlow = {
      if (interactive && cleanEmail == null) {
        val act = activityRef?.get()
        if (act == null) {
          finishWith(GoogleAuthResult("ERROR", null, "Android Activity is unavailable."))
        } else if (cleanWebClientId != null) {
          try {
            val googleOption = GetSignInWithGoogleOption.Builder(cleanWebClientId).build()
            val request = GetCredentialRequest.Builder()
              .addCredentialOption(googleOption)
              .build()
            val credentialManager = CredentialManager.create(act)
            val callback = object : CredentialManagerCallback<GetCredentialResponse, GetCredentialException> {
              override fun onResult(result: GetCredentialResponse) {
                val cred = result.credential
                if (
                  cred is CustomCredential &&
                  cred.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL
                ) {
                  try {
                    val googleCred = GoogleIdTokenCredential.createFrom(cred.data)
                    val email = extractEmailFromGoogleCredential(googleCred)
                    if (!email.isNullOrBlank()) {
                      startAuthorize(Account(email, "com.google"))
                      return
                    }
                  } catch (_: Throwable) {
                    // Fall through to legacy chooser if ID token parsing fails
                  }
                }
                launchLegacyAccountPicker(act, latch, startAuthorize, finishWith)
              }

              override fun onError(e: GetCredentialException) {
                if (e is GetCredentialCancellationException) {
                  finishWith(GoogleAuthResult("CANCELLED", null, null))
                } else {
                  launchLegacyAccountPicker(act, latch, startAuthorize, finishWith)
                }
              }
            }
            act.runOnUiThread {
              credentialManager.getCredentialAsync(
                act,
                request,
                null,
                ContextCompat.getMainExecutor(act),
                callback
              )
            }
          } catch (_: Throwable) {
            launchLegacyAccountPicker(act, latch, startAuthorize, finishWith)
          }
        } else {
          launchLegacyAccountPicker(act, latch, startAuthorize, finishWith)
        }
      } else {
        startAuthorize(cleanEmail?.let { Account(it, "com.google") })
      }
    }

    val tokenToClear = clearOldToken?.trim()?.takeIf { it.isNotEmpty() }
    if (tokenToClear != null) {
      val clearReq = ClearTokenRequest.builder().setToken(tokenToClear).build()
      client.clearToken(clearReq).addOnCompleteListener {
        launchFlow()
      }
    } else {
      launchFlow()
    }

    val timeoutSecs = if (interactive) 120L else 25L
    val completed = latch.await(timeoutSecs, TimeUnit.SECONDS)
    synchronized(pendingLock) {
      if (pendingLatch === latch) {
        pendingAccountCallback = null
        pendingLatch = null
      }
      if (!completed) {
        return if (interactive) {
          GoogleAuthResult("CANCELLED", null, null)
        } else {
          GoogleAuthResult("ERROR", null, "Timed out waiting for Google Play Services.")
        }
      }
      return pendingResult ?: GoogleAuthResult("ERROR", null, "Authorization returned no result.")
    }
  }
}
