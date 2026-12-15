package com.minkwungne.passvisor

import android.content.Context
import android.os.Build
import android.os.Looper
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import androidx.annotation.Keep
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import java.lang.ref.WeakReference
import java.security.KeyStore
import java.util.concurrent.CountDownLatch
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

@Keep
class BiometricResult(
  val status: String,
  val data: ByteArray?,
  val errorMessage: String?
)

@Keep
object BiometricVaultManager {
  private const val ANDROID_KEYSTORE = "AndroidKeyStore"
  private const val AES_GCM_TRANSFORMATION = "AES/GCM/NoPadding"
  private const val GCM_IV_LEN_BYTES = 12
  private const val GCM_TAG_BITS = 128

  @Volatile
  private var activityRef: WeakReference<FragmentActivity>? = null

  @JvmStatic
  fun attachActivity(activity: FragmentActivity) {
    activityRef = WeakReference(activity)
  }

  @JvmStatic
  fun detachActivity(activity: FragmentActivity) {
    val current = activityRef?.get()
    if (current === activity) {
      activityRef = null
    }
  }

  @JvmStatic
  fun checkAvailability(context: Context): Int {
    return try {
      val manager = BiometricManager.from(context)
      manager.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG)
    } catch (_: Throwable) {
      BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE
    }
  }

  @JvmStatic
  fun wrapMasterKey(
    keyAlias: String,
    masterKey: ByteArray,
    title: String,
    subtitle: String,
    negativeText: String
  ): BiometricResult {
    try {
      if (masterKey.size != 32) {
        return BiometricResult("ERROR", null, "Invalid master key length")
      }
      val activity = activeFragmentActivity()
        ?: return BiometricResult("UNAVAILABLE", null, "No active foreground activity")

      val secretKey = generateBiometricSecretKey(keyAlias)
      val cipher = Cipher.getInstance(AES_GCM_TRANSFORMATION)
      cipher.init(Cipher.ENCRYPT_MODE, secretKey)

      val authedCipher = authenticateCipher(activity, cipher, title, subtitle, negativeText)
        ?: return BiometricResult("ERROR", null, "Authentication did not return cipher")

      val iv = authedCipher.iv
      if (iv == null || iv.size != GCM_IV_LEN_BYTES) {
        return BiometricResult("ERROR", null, "Unexpected AES-GCM IV length")
      }
      val ciphertext = authedCipher.doFinal(masterKey)
      val combined = ByteArray(GCM_IV_LEN_BYTES + ciphertext.size)
      System.arraycopy(iv, 0, combined, 0, GCM_IV_LEN_BYTES)
      System.arraycopy(ciphertext, 0, combined, GCM_IV_LEN_BYTES, ciphertext.size)
      return BiometricResult("OK", combined, null)
    } catch (e: BiometricPromptFlowException) {
      return BiometricResult(e.status, null, e.message)
    } catch (e: Throwable) {
      return BiometricResult("ERROR", null, e.message ?: "Failed to wrap master key")
    } finally {
      masterKey.fill(0)
    }
  }

  @JvmStatic
  fun unwrapMasterKey(
    keyAlias: String,
    wrappedPayload: ByteArray,
    title: String,
    subtitle: String,
    negativeText: String
  ): BiometricResult {
    val activity = activeFragmentActivity()
      ?: return BiometricResult("UNAVAILABLE", null, "No active foreground activity")
    return unwrapMasterKeyForActivity(
      activity,
      keyAlias,
      wrappedPayload,
      title,
      subtitle,
      negativeText
    )
  }

  @JvmStatic
  fun unwrapMasterKeyForActivity(
    activity: FragmentActivity,
    keyAlias: String,
    wrappedPayload: ByteArray,
    title: String,
    subtitle: String,
    negativeText: String
  ): BiometricResult {
    try {
      if (activity.isFinishing || activity.isDestroyed) {
        return BiometricResult("UNAVAILABLE", null, "No active foreground activity")
      }
      if (wrappedPayload.size <= GCM_IV_LEN_BYTES) {
        deleteKey(keyAlias)
        return BiometricResult("INVALIDATED", null, "Corrupted wrapped key payload")
      }

      val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
      val secretKey = keyStore.getKey(keyAlias, null) as? SecretKey
      if (secretKey == null) {
        deleteKey(keyAlias)
        return BiometricResult("INVALIDATED", null, "Biometric key missing from AndroidKeyStore")
      }

      val iv = wrappedPayload.copyOfRange(0, GCM_IV_LEN_BYTES)
      val ciphertext = wrappedPayload.copyOfRange(GCM_IV_LEN_BYTES, wrappedPayload.size)

      val cipher = Cipher.getInstance(AES_GCM_TRANSFORMATION)
      try {
        cipher.init(Cipher.DECRYPT_MODE, secretKey, GCMParameterSpec(GCM_TAG_BITS, iv))
      } catch (_: KeyPermanentlyInvalidatedException) {
        deleteKey(keyAlias)
        return BiometricResult(
          "INVALIDATED",
          null,
          "Biometric enrollment changed; re-authentication required"
        )
      }

      val authedCipher = authenticateCipher(activity, cipher, title, subtitle, negativeText)
        ?: return BiometricResult("ERROR", null, "Authentication did not return cipher")

      val plaintext = authedCipher.doFinal(ciphertext)
      return BiometricResult("OK", plaintext, null)
    } catch (e: BiometricPromptFlowException) {
      return BiometricResult(e.status, null, e.message)
    } catch (e: KeyPermanentlyInvalidatedException) {
      deleteKey(keyAlias)
      return BiometricResult("INVALIDATED", null, e.message ?: "Biometric key invalidated")
    } catch (e: Throwable) {
      return BiometricResult("ERROR", null, e.message ?: "Failed to unwrap master key")
    }
  }

  @JvmStatic
  fun deleteKey(keyAlias: String): Boolean {
    return try {
      val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
      if (keyStore.containsAlias(keyAlias)) {
        keyStore.deleteEntry(keyAlias)
      }
      true
    } catch (_: Throwable) {
      false
    }
  }

  private fun activeFragmentActivity(): FragmentActivity? {
    val activity = activityRef?.get() ?: return null
    if (activity.isFinishing || activity.isDestroyed) {
      return null
    }
    return activity
  }

  private fun generateBiometricSecretKey(keyAlias: String): SecretKey {
    val keyGenerator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
    val builder = KeyGenParameterSpec.Builder(
      keyAlias,
      KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
    )
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .setKeySize(256)
      .setUserAuthenticationRequired(true)
      .setInvalidatedByBiometricEnrollment(true)

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      builder.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
    } else {
      @Suppress("DEPRECATION")
      builder.setUserAuthenticationValidityDurationSeconds(-1)
    }

    keyGenerator.init(builder.build())
    return keyGenerator.generateKey()
  }

  private class BiometricPromptFlowException(
    val status: String,
    message: String
  ) : Exception(message)

  private fun authenticateCipher(
    activity: FragmentActivity,
    cipher: Cipher,
    title: String,
    subtitle: String,
    negativeText: String
  ): Cipher? {
    if (Looper.myLooper() == Looper.getMainLooper()) {
      throw BiometricPromptFlowException("ERROR", "Cannot block on Android main thread")
    }

    val latch = CountDownLatch(1)
    var outCipher: Cipher? = null
    var flowError: BiometricPromptFlowException? = null

    activity.runOnUiThread {
      try {
        if (activity.isFinishing || activity.isDestroyed) {
          flowError = BiometricPromptFlowException("UNAVAILABLE", "Activity closed before prompt")
          latch.countDown()
          return@runOnUiThread
        }

        val executor = ContextCompat.getMainExecutor(activity)
        val prompt = BiometricPrompt(
          activity,
          executor,
          object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
              outCipher = result.cryptoObject?.cipher
              if (outCipher == null) {
                flowError = BiometricPromptFlowException(
                  "ERROR",
                  "BiometricPrompt succeeded without CryptoObject"
                )
              }
              latch.countDown()
            }

            override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
              val status = when (errorCode) {
                BiometricPrompt.ERROR_USER_CANCELED,
                BiometricPrompt.ERROR_NEGATIVE_BUTTON,
                BiometricPrompt.ERROR_CANCELED -> "CANCELLED"
                BiometricPrompt.ERROR_HW_NOT_PRESENT,
                BiometricPrompt.ERROR_HW_UNAVAILABLE,
                BiometricPrompt.ERROR_NO_BIOMETRICS -> "UNAVAILABLE"
                else -> "ERROR"
              }
              flowError = BiometricPromptFlowException(status, errString.toString())
              latch.countDown()
            }
          }
        )

        val promptInfo = BiometricPrompt.PromptInfo.Builder()
          .setTitle(title.ifBlank { "PassVisor" })
          .apply {
            if (subtitle.isNotBlank()) {
              setSubtitle(subtitle)
            }
          }
          .setNegativeButtonText(negativeText.ifBlank { "Cancel" })
          .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
          .build()

        prompt.authenticate(promptInfo, BiometricPrompt.CryptoObject(cipher))
      } catch (t: Throwable) {
        flowError = BiometricPromptFlowException(
          "ERROR",
          t.message ?: "Failed to launch BiometricPrompt"
        )
        latch.countDown()
      }
    }

    latch.await()
    flowError?.let { throw it }
    return outCipher
  }
}
