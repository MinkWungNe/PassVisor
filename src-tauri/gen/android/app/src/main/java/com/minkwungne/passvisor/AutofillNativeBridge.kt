package com.minkwungne.passvisor

import android.content.Context
import android.os.Build
import androidx.annotation.Keep
import java.io.File

@Keep
object AutofillNativeBridge {
  init {
    System.loadLibrary("passvisor_lib")
  }

  /**
   * Resolves Tauri v2's `app_data_dir()/vault.db` path (`PathPlugin.getDataDir`),
   * matching `context.dataDir` on Android N+.
   */
  @JvmStatic
  fun resolveVaultDbPath(context: Context): String {
    val baseDir = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      context.dataDir
    } else {
      File(context.applicationInfo.dataDir)
    }
    val primary = File(baseDir, "vault.db")
    if (primary.exists()) {
      return primary.absolutePath
    }
    val filesFallback = File(context.filesDir, "vault.db")
    if (filesFallback.exists()) {
      return filesFallback.absolutePath
    }
    return primary.absolutePath
  }

  @JvmStatic
  external fun isVaultInitialized(dbPath: String): Boolean

  @JvmStatic
  external fun getBiometricSlotInfo(dbPath: String): String

  @JvmStatic
  external fun queryMatchesWithRawKey(
    dbPath: String,
    masterKey: ByteArray,
    webDomain: String?,
    webScheme: String?,
    packageName: String?,
    manualQuery: String?
  ): String

  @JvmStatic
  external fun queryMatchesWithPassword(
    dbPath: String,
    password: String,
    webDomain: String?,
    webScheme: String?,
    packageName: String?,
    manualQuery: String?
  ): String

  @JvmStatic
  external fun saveCredentialWithRawKey(
    dbPath: String,
    masterKey: ByteArray,
    title: String,
    username: String,
    password: String,
    webDomain: String?,
    webScheme: String?,
    packageName: String?
  ): String

  @JvmStatic
  external fun saveCredentialWithPassword(
    dbPath: String,
    masterPassword: String,
    title: String,
    username: String,
    password: String,
    webDomain: String?,
    webScheme: String?,
    packageName: String?
  ): String

  @JvmStatic
  external fun createPasskeyWithRawKey(
    dbPath: String,
    masterKey: ByteArray,
    rpId: String,
    rpName: String,
    userHandle: String,
    userName: String,
    userDisplayName: String,
    originUrl: String?
  ): String

  @JvmStatic
  external fun createPasskeyWithPassword(
    dbPath: String,
    masterPassword: String,
    rpId: String,
    rpName: String,
    userHandle: String,
    userName: String,
    userDisplayName: String,
    originUrl: String?
  ): String

  @JvmStatic
  external fun assertPasskeyWithRawKey(
    dbPath: String,
    masterKey: ByteArray,
    rpId: String,
    clientDataJson: String,
    allowIdsJson: String?
  ): String

  @JvmStatic
  external fun assertPasskeyWithPassword(
    dbPath: String,
    masterPassword: String,
    rpId: String,
    clientDataJson: String,
    allowIdsJson: String?
  ): String
}
