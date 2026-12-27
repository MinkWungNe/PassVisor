// ============================================================================
// File: jni_bridge.rs
// Description: Android JNI endpoints for PassVisorAutofillService and helpers
//              querying/opening Android system Autofill settings via AutofillSettingsHelper.
// ============================================================================

use jni::objects::{JByteArray, JClass, JObject, JString, JValue};
use jni::sys::{jboolean, jstring};
use jni::JNIEnv;
use serde::Serialize;
use zeroize::{Zeroize, Zeroizing};

use super::{
    assert_passkey_with_password, assert_passkey_with_raw_key, create_passkey_with_password,
    create_passkey_with_raw_key, get_android_biometric_slot_info, query_autofill_with_password,
    query_autofill_with_raw_key, save_autofill_credential_with_password,
    save_autofill_credential_with_raw_key, AutofillCredential, AutofillError,
};

const SETTINGS_HELPER_CLASS: &str = "com.minkwungne.passvisor.AutofillSettingsHelper";

#[derive(Serialize)]
struct SlotInfoJson {
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    key_alias: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    wrapped_key_hex: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    code: Option<&'static str>,
}

#[derive(Serialize)]
struct AutofillQueryResponse {
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    items: Option<Vec<AutofillCredential>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    code: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<String>,
}

#[derive(Serialize)]
struct AutofillSaveResponse {
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    entry_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    updated: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    code: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<String>,
}

fn opt_jstring(env: &mut JNIEnv<'_>, s: JString<'_>) -> Option<String> {
    if s.is_null() {
        return None;
    }
    env.get_string(&s).ok().map(Into::into).filter(|v: &String| !v.is_empty())
}

fn new_zeroized_jstring(env: &mut JNIEnv<'_>, mut json: Zeroizing<String>) -> jstring {
    let jstr = env
        .new_string(json.as_str())
        .map(|s| s.into_raw())
        .unwrap_or(std::ptr::null_mut());
    json.zeroize();
    jstr
}

fn map_error_response(err: AutofillError) -> Zeroizing<String> {
    let code = match err {
        AutofillError::VaultUninitialized => "UNINITIALIZED",
        AutofillError::InvalidPassword => "INVALID_PASSWORD",
        AutofillError::InvalidKey => "INVALID_KEY",
        AutofillError::Database(_) => "ERROR",
    };
    let resp = AutofillQueryResponse {
        ok: false,
        items: None,
        code: Some(code),
        message: Some(err.to_string()),
    };
    Zeroizing::new(serde_json::to_string(&resp).unwrap_or_else(|_| {
        r#"{"ok":false,"code":"ERROR","message":"Serialization failed"}"#.to_string()
    }))
}

fn with_settings_helper<F, T>(f: F) -> Result<T, String>
where
    F: FnOnce(&mut JNIEnv<'_>, &JObject<'_>, &JClass<'_>) -> Result<T, String>,
{
    crate::android_jni::with_android_class(SETTINGS_HELPER_CLASS, f)
}

// ----------------------------------------------------------------------------
// 1. is_android_autofill_enabled
// - Queries Android `AutofillSettingsHelper` to check whether PassVisor is
//   selected as the active system Autofill service.
//
// Args:
//   - None
//
// Return:
//   - bool: `true` if PassVisor is enabled as the system Autofill service.
// ----------------------------------------------------------------------------
pub fn is_android_autofill_enabled() -> bool {
    with_settings_helper(|env, ctx, cls| {
        env.call_static_method(
            cls,
            "isAutofillServiceEnabled",
            "(Landroid/content/Context;)Z",
            &[JValue::Object(ctx)],
        )
        .and_then(|v| v.z())
        .map_err(|e| e.to_string())
    })
    .unwrap_or(false)
}

// ----------------------------------------------------------------------------
// 2. open_android_autofill_settings
// - Launches the Android system Autofill service selection settings screen.
//
// Args:
//   - None
//
// Return:
//   - Result<bool, String>: `Ok(true)` if the settings Intent launched, or JNI error.
// ----------------------------------------------------------------------------
pub fn open_android_autofill_settings() -> Result<bool, String> {
    with_settings_helper(|env, ctx, cls| {
        env.call_static_method(
            cls,
            "openAutofillSettings",
            "(Landroid/content/Context;)Z",
            &[JValue::Object(ctx)],
        )
        .and_then(|v| v.z())
        .map_err(|e| e.to_string())
    })
}

// ----------------------------------------------------------------------------
// 3. list_installed_android_apps
// - Retrieves installed launchable Android apps via `AutofillSettingsHelper`
//   for linking vault entries to package names.
//
// Args:
//   - None
//
// Return:
//   - Result<Vec<InstalledAndroidApp>, String>: Parsed app list or error.
// ----------------------------------------------------------------------------
pub fn list_installed_android_apps() -> Result<Vec<crate::commands::autofill::InstalledAndroidApp>, String> {
    with_settings_helper(|env, ctx, cls| {
        let json_obj = env
            .call_static_method(
                cls,
                "listInstalledApps",
                "(Landroid/content/Context;)Ljava/lang/String;",
                &[JValue::Object(ctx)],
            )
            .and_then(|v| v.l())
            .map_err(|e| e.to_string())?;
        let json_str = opt_jstring(env, JString::from(json_obj)).unwrap_or_else(|| "[]".to_string());
        serde_json::from_str(&json_str).map_err(|e| e.to_string())
    })
}

fn to_hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

// ----------------------------------------------------------------------------
// 4. Java_com_minkwungne_passvisor_AutofillNativeBridge_getBiometricSlotInfo
// - JNI endpoint returning the Android biometric key alias and hex-encoded
//   wrapped master key from `vault.db` as a JSON string.
//
// Args:
//   - env: Active JNI environment.
//   - _class: Java bridge class reference.
//   - j_db_path: Path to the SQLite vault database.
//
// Return:
//   - jstring: JSON response containing `key_alias` and `wrapped_key_hex`, or error code.
// ----------------------------------------------------------------------------
#[no_mangle]
pub extern "system" fn Java_com_minkwungne_passvisor_AutofillNativeBridge_getBiometricSlotInfo<
    'local,
>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    j_db_path: JString<'local>,
) -> jstring {
    let Some(db_path) = opt_jstring(&mut env, j_db_path) else {
        return new_zeroized_jstring(
            &mut env,
            Zeroizing::new(r#"{"ok":false,"code":"ERROR"}"#.to_string()),
        );
    };

    let json = match get_android_biometric_slot_info(&db_path) {
        Ok(Some((key_alias, wrapped))) => {
            let payload = SlotInfoJson {
                ok: true,
                key_alias: Some(key_alias),
                wrapped_key_hex: Some(to_hex(&wrapped)),
                code: None,
            };
            Zeroizing::new(serde_json::to_string(&payload).unwrap_or_default())
        }
        Ok(None) => Zeroizing::new(r#"{"ok":false,"code":"NO_SLOT"}"#.to_string()),
        Err(AutofillError::VaultUninitialized) => {
            Zeroizing::new(r#"{"ok":false,"code":"UNINITIALIZED"}"#.to_string())
        }
        Err(_) => Zeroizing::new(r#"{"ok":false,"code":"ERROR"}"#.to_string()),
    };

    new_zeroized_jstring(&mut env, json)
}

// ----------------------------------------------------------------------------
// 5. Java_com_minkwungne_passvisor_AutofillNativeBridge_isVaultInitialized
// - JNI endpoint checking whether the SQLite vault at `j_db_path` has been initialized.
//
// Args:
//   - env: Active JNI environment.
//   - _class: Java bridge class reference.
//   - j_db_path: Path to the SQLite vault database.
//
// Return:
//   - jboolean: `1` if initialized, `0` otherwise.
// ----------------------------------------------------------------------------
#[no_mangle]
pub extern "system" fn Java_com_minkwungne_passvisor_AutofillNativeBridge_isVaultInitialized<
    'local,
>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    j_db_path: JString<'local>,
) -> jboolean {
    let Some(db_path) = opt_jstring(&mut env, j_db_path) else {
        return 0;
    };
    let Ok(conn) = rusqlite::Connection::open(&db_path) else {
        return 0;
    };
    let _ = conn.busy_timeout(std::time::Duration::from_secs(5));
    match crate::db::is_vault_initialized(&conn) {
        Ok(true) => 1,
        _ => 0,
    }
}

// ----------------------------------------------------------------------------
// 6. Java_com_minkwungne_passvisor_AutofillNativeBridge_queryMatchesWithRawKey
// - JNI endpoint querying matching autofill credentials using a raw 32-byte
//   master key (immediately wiping the Java byte array after copying).
//
// Args:
//   - env: Active JNI environment.
//   - _class: Java bridge class reference.
//   - j_db_path: Path to the SQLite vault database.
//   - j_master_key: 32-byte unwrapped master key buffer.
//   - j_web_domain: Optional target website domain.
//   - j_web_scheme: Optional target URL scheme.
//   - j_package_name: Optional Android app package name.
//   - j_manual_query: Optional manual search string.
//
// Return:
//   - jstring: JSON `AutofillQueryResponse` with matching items or error code.
// ----------------------------------------------------------------------------
#[no_mangle]
pub extern "system" fn Java_com_minkwungne_passvisor_AutofillNativeBridge_queryMatchesWithRawKey<
    'local,
>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    j_db_path: JString<'local>,
    j_master_key: JByteArray<'local>,
    j_web_domain: JString<'local>,
    j_web_scheme: JString<'local>,
    j_package_name: JString<'local>,
    j_manual_query: JString<'local>,
) -> jstring {
    let Some(db_path) = opt_jstring(&mut env, j_db_path) else {
        return new_zeroized_jstring(
            &mut env,
            Zeroizing::new(r#"{"ok":false,"code":"ERROR","message":"Invalid database path"}"#.to_string()),
        );
    };

    let raw_bytes = match env.convert_byte_array(&j_master_key) {
        Ok(b) => Zeroizing::new(b),
        Err(e) => {
            return new_zeroized_jstring(
                &mut env,
                map_error_response(AutofillError::Database(e.to_string())),
            );
        }
    };
    // Immediately overwrite Java-side byte[] buffer with zeros
    if !raw_bytes.is_empty() {
        let zeros = vec![0i8; raw_bytes.len()];
        let _ = env.set_byte_array_region(&j_master_key, 0, &zeros);
    }

    if raw_bytes.len() != 32 {
        return new_zeroized_jstring(&mut env, map_error_response(AutofillError::InvalidKey));
    }

    let mut key = Zeroizing::new([0u8; 32]);
    key.copy_from_slice(&raw_bytes);

    let web_domain = opt_jstring(&mut env, j_web_domain);
    let web_scheme = opt_jstring(&mut env, j_web_scheme);
    let package_name = opt_jstring(&mut env, j_package_name);
    let manual_query = opt_jstring(&mut env, j_manual_query);

    let json = match query_autofill_with_raw_key(
        &db_path,
        &key,
        web_domain.as_deref(),
        web_scheme.as_deref(),
        package_name.as_deref(),
        manual_query.as_deref(),
    ) {
        Ok(items) => {
            let resp = AutofillQueryResponse {
                ok: true,
                items: Some(items),
                code: None,
                message: None,
            };
            Zeroizing::new(serde_json::to_string(&resp).unwrap_or_default())
        }
        Err(e) => map_error_response(e),
    };

    new_zeroized_jstring(&mut env, json)
}

// ----------------------------------------------------------------------------
// 7. Java_com_minkwungne_passvisor_AutofillNativeBridge_queryMatchesWithPassword
// - JNI endpoint deriving the master key from a master password and querying
//   matching autofill credentials from `vault.db`.
//
// Args:
//   - env: Active JNI environment.
//   - _class: Java bridge class reference.
//   - j_db_path: Path to the SQLite vault database.
//   - j_password: User-supplied master password.
//   - j_web_domain: Optional target website domain.
//   - j_web_scheme: Optional target URL scheme.
//   - j_package_name: Optional Android app package name.
//   - j_manual_query: Optional manual search string.
//
// Return:
//   - jstring: JSON `AutofillQueryResponse` with matching items or error code.
// ----------------------------------------------------------------------------
#[no_mangle]
pub extern "system" fn Java_com_minkwungne_passvisor_AutofillNativeBridge_queryMatchesWithPassword<
    'local,
>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    j_db_path: JString<'local>,
    j_password: JString<'local>,
    j_web_domain: JString<'local>,
    j_web_scheme: JString<'local>,
    j_package_name: JString<'local>,
    j_manual_query: JString<'local>,
) -> jstring {
    let Some(db_path) = opt_jstring(&mut env, j_db_path) else {
        return new_zeroized_jstring(
            &mut env,
            Zeroizing::new(r#"{"ok":false,"code":"ERROR","message":"Invalid database path"}"#.to_string()),
        );
    };
    let Some(password_raw) = opt_jstring(&mut env, j_password) else {
        return new_zeroized_jstring(&mut env, map_error_response(AutofillError::InvalidPassword));
    };
    let password = Zeroizing::new(password_raw);

    let web_domain = opt_jstring(&mut env, j_web_domain);
    let web_scheme = opt_jstring(&mut env, j_web_scheme);
    let package_name = opt_jstring(&mut env, j_package_name);
    let manual_query = opt_jstring(&mut env, j_manual_query);

    let json = match query_autofill_with_password(
        &db_path,
        password,
        web_domain.as_deref(),
        web_scheme.as_deref(),
        package_name.as_deref(),
        manual_query.as_deref(),
    ) {
        Ok(items) => {
            let resp = AutofillQueryResponse {
                ok: true,
                items: Some(items),
                code: None,
                message: None,
            };
            Zeroizing::new(serde_json::to_string(&resp).unwrap_or_default())
        }
        Err(e) => map_error_response(e),
    };

    new_zeroized_jstring(&mut env, json)
}

// ----------------------------------------------------------------------------
// 8. Java_com_minkwungne_passvisor_AutofillNativeBridge_saveCredentialWithRawKey
// - JNI endpoint saving or updating an autofill credential using a raw 32-byte
//   master key (wiping the Java byte array immediately after copying).
//
// Args:
//   - env: Active JNI environment.
//   - _class: Java bridge class reference.
//   - j_db_path: Path to the SQLite vault database.
//   - j_master_key: 32-byte unwrapped master key buffer.
//   - j_title: Entry title.
//   - j_username: Account username.
//   - j_password: Account password.
//   - j_web_domain: Optional target website domain.
//   - j_web_scheme: Optional target URL scheme.
//   - j_package_name: Optional Android app package name.
//
// Return:
//   - jstring: JSON `AutofillSaveResponse` with saved `entry_id` or error code.
// ----------------------------------------------------------------------------
#[no_mangle]
pub extern "system" fn Java_com_minkwungne_passvisor_AutofillNativeBridge_saveCredentialWithRawKey<
    'local,
>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    j_db_path: JString<'local>,
    j_master_key: JByteArray<'local>,
    j_title: JString<'local>,
    j_username: JString<'local>,
    j_password: JString<'local>,
    j_web_domain: JString<'local>,
    j_web_scheme: JString<'local>,
    j_package_name: JString<'local>,
) -> jstring {
    let Some(db_path) = opt_jstring(&mut env, j_db_path) else {
        return new_zeroized_jstring(
            &mut env,
            Zeroizing::new(r#"{"ok":false,"code":"ERROR","message":"Invalid database path"}"#.to_string()),
        );
    };

    let raw_bytes = match env.convert_byte_array(&j_master_key) {
        Ok(b) => Zeroizing::new(b),
        Err(e) => {
            return new_zeroized_jstring(
                &mut env,
                map_error_response(AutofillError::Database(e.to_string())),
            );
        }
    };
    if !raw_bytes.is_empty() {
        let zeros = vec![0i8; raw_bytes.len()];
        let _ = env.set_byte_array_region(&j_master_key, 0, &zeros);
    }
    if raw_bytes.len() != 32 {
        return new_zeroized_jstring(&mut env, map_error_response(AutofillError::InvalidKey));
    }

    let mut key = Zeroizing::new([0u8; 32]);
    key.copy_from_slice(&raw_bytes);

    let title = opt_jstring(&mut env, j_title).unwrap_or_default();
    let username = opt_jstring(&mut env, j_username).unwrap_or_default();
    let password = Zeroizing::new(opt_jstring(&mut env, j_password).unwrap_or_default());
    let web_domain = opt_jstring(&mut env, j_web_domain);
    let web_scheme = opt_jstring(&mut env, j_web_scheme);
    let package_name = opt_jstring(&mut env, j_package_name);

    let json = match save_autofill_credential_with_raw_key(
        &db_path,
        &key,
        &title,
        &username,
        password,
        web_domain.as_deref(),
        web_scheme.as_deref(),
        package_name.as_deref(),
    ) {
        Ok(outcome) => {
            let resp = AutofillSaveResponse {
                ok: true,
                entry_id: Some(outcome.entry_id),
                updated: Some(outcome.updated),
                code: None,
                message: None,
            };
            Zeroizing::new(serde_json::to_string(&resp).unwrap_or_default())
        }
        Err(e) => map_error_response(e),
    };

    new_zeroized_jstring(&mut env, json)
}

// ----------------------------------------------------------------------------
// 9. Java_com_minkwungne_passvisor_AutofillNativeBridge_saveCredentialWithPassword
// - JNI endpoint saving or updating an autofill credential after unlocking the
//   vault with the user's master password.
//
// Args:
//   - env: Active JNI environment.
//   - _class: Java bridge class reference.
//   - j_db_path: Path to the SQLite vault database.
//   - j_master_password: User-supplied master password.
//   - j_title: Entry title.
//   - j_username: Account username.
//   - j_password: Account password.
//   - j_web_domain: Optional target website domain.
//   - j_web_scheme: Optional target URL scheme.
//   - j_package_name: Optional Android app package name.
//
// Return:
//   - jstring: JSON `AutofillSaveResponse` with saved `entry_id` or error code.
// ----------------------------------------------------------------------------
#[no_mangle]
pub extern "system" fn Java_com_minkwungne_passvisor_AutofillNativeBridge_saveCredentialWithPassword<
    'local,
>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    j_db_path: JString<'local>,
    j_master_password: JString<'local>,
    j_title: JString<'local>,
    j_username: JString<'local>,
    j_password: JString<'local>,
    j_web_domain: JString<'local>,
    j_web_scheme: JString<'local>,
    j_package_name: JString<'local>,
) -> jstring {
    let Some(db_path) = opt_jstring(&mut env, j_db_path) else {
        return new_zeroized_jstring(
            &mut env,
            Zeroizing::new(r#"{"ok":false,"code":"ERROR","message":"Invalid database path"}"#.to_string()),
        );
    };
    let Some(master_pwd_raw) = opt_jstring(&mut env, j_master_password) else {
        return new_zeroized_jstring(&mut env, map_error_response(AutofillError::InvalidPassword));
    };
    let master_pwd = Zeroizing::new(master_pwd_raw);

    let title = opt_jstring(&mut env, j_title).unwrap_or_default();
    let username = opt_jstring(&mut env, j_username).unwrap_or_default();
    let password = Zeroizing::new(opt_jstring(&mut env, j_password).unwrap_or_default());
    let web_domain = opt_jstring(&mut env, j_web_domain);
    let web_scheme = opt_jstring(&mut env, j_web_scheme);
    let package_name = opt_jstring(&mut env, j_package_name);

    let json = match save_autofill_credential_with_password(
        &db_path,
        master_pwd,
        &title,
        &username,
        password,
        web_domain.as_deref(),
        web_scheme.as_deref(),
        package_name.as_deref(),
    ) {
        Ok(outcome) => {
            let resp = AutofillSaveResponse {
                ok: true,
                entry_id: Some(outcome.entry_id),
                updated: Some(outcome.updated),
                code: None,
                message: None,
            };
            Zeroizing::new(serde_json::to_string(&resp).unwrap_or_default())
        }
        Err(e) => map_error_response(e),
    };

    new_zeroized_jstring(&mut env, json)
}

#[derive(Serialize)]
struct PasskeyCreateJniResponse {
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    data: Option<crate::crypto::passkey::PasskeyCreateResponse>,
    #[serde(skip_serializing_if = "Option::is_none")]
    code: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<String>,
}

#[derive(Serialize)]
struct PasskeyAssertJniResponse {
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    data: Option<crate::crypto::passkey::PasskeyAssertionResponse>,
    #[serde(skip_serializing_if = "Option::is_none")]
    code: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<String>,
}

fn parse_allow_ids(raw: Option<String>) -> Vec<String> {
    raw.and_then(|s| serde_json::from_str::<Vec<String>>(&s).ok())
        .unwrap_or_default()
}

// ----------------------------------------------------------------------------
// 10. Java_com_minkwungne_passvisor_AutofillNativeBridge_createPasskeyWithRawKey
// - JNI endpoint generating and persisting a new ES256 passkey in `vault.db`
//   using a raw 32-byte master key.
//
// Args:
//   - env: Active JNI environment.
//   - _class: Java bridge class reference.
//   - j_db_path: Path to the SQLite vault database.
//   - j_master_key: 32-byte unwrapped master key buffer.
//   - j_rp_id: Relying Party identifier.
//   - j_rp_name: Relying Party display name.
//   - j_user_handle: Base64URL-encoded user handle.
//   - j_user_name: Account username.
//   - j_user_display_name: Account display name.
//   - j_origin_url: Optional origin URL associated with the passkey.
//
// Return:
//   - jstring: JSON `PasskeyCreateJniResponse` with attestation data or error code.
// ----------------------------------------------------------------------------
#[no_mangle]
pub extern "system" fn Java_com_minkwungne_passvisor_AutofillNativeBridge_createPasskeyWithRawKey<
    'local,
>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    j_db_path: JString<'local>,
    j_master_key: JByteArray<'local>,
    j_rp_id: JString<'local>,
    j_rp_name: JString<'local>,
    j_user_handle: JString<'local>,
    j_user_name: JString<'local>,
    j_user_display_name: JString<'local>,
    j_origin_url: JString<'local>,
) -> jstring {
    let Some(db_path) = opt_jstring(&mut env, j_db_path) else {
        return new_zeroized_jstring(
            &mut env,
            Zeroizing::new(r#"{"ok":false,"code":"ERROR","message":"Invalid database path"}"#.to_string()),
        );
    };
    let raw_bytes = match env.convert_byte_array(&j_master_key) {
        Ok(b) => Zeroizing::new(b),
        Err(e) => {
            return new_zeroized_jstring(
                &mut env,
                map_error_response(AutofillError::Database(e.to_string())),
            );
        }
    };
    if !raw_bytes.is_empty() {
        let zeros = vec![0i8; raw_bytes.len()];
        let _ = env.set_byte_array_region(&j_master_key, 0, &zeros);
    }
    if raw_bytes.len() != 32 {
        return new_zeroized_jstring(&mut env, map_error_response(AutofillError::InvalidKey));
    }
    let mut key = Zeroizing::new([0u8; 32]);
    key.copy_from_slice(&raw_bytes);

    let rp_id = opt_jstring(&mut env, j_rp_id).unwrap_or_default();
    let rp_name = opt_jstring(&mut env, j_rp_name).unwrap_or_default();
    let user_handle = opt_jstring(&mut env, j_user_handle).unwrap_or_default();
    let user_name = opt_jstring(&mut env, j_user_name).unwrap_or_default();
    let user_display_name = opt_jstring(&mut env, j_user_display_name).unwrap_or_default();
    let origin_url = opt_jstring(&mut env, j_origin_url);

    let json = match create_passkey_with_raw_key(
        &db_path,
        &key,
        &rp_id,
        &rp_name,
        &user_handle,
        &user_name,
        &user_display_name,
        origin_url.as_deref(),
    ) {
        Ok(data) => Zeroizing::new(
            serde_json::to_string(&PasskeyCreateJniResponse {
                ok: true,
                data: Some(data),
                code: None,
                message: None,
            })
            .unwrap_or_default(),
        ),
        Err(e) => map_error_response(e),
    };
    new_zeroized_jstring(&mut env, json)
}

// ----------------------------------------------------------------------------
// 11. Java_com_minkwungne_passvisor_AutofillNativeBridge_createPasskeyWithPassword
// - JNI endpoint generating and persisting a new ES256 passkey in `vault.db`
//   using the user's master password.
//
// Args:
//   - env: Active JNI environment.
//   - _class: Java bridge class reference.
//   - j_db_path: Path to the SQLite vault database.
//   - j_master_password: User-supplied master password.
//   - j_rp_id: Relying Party identifier.
//   - j_rp_name: Relying Party display name.
//   - j_user_handle: Base64URL-encoded user handle.
//   - j_user_name: Account username.
//   - j_user_display_name: Account display name.
//   - j_origin_url: Optional origin URL associated with the passkey.
//
// Return:
//   - jstring: JSON `PasskeyCreateJniResponse` with attestation data or error code.
// ----------------------------------------------------------------------------
#[no_mangle]
pub extern "system" fn Java_com_minkwungne_passvisor_AutofillNativeBridge_createPasskeyWithPassword<
    'local,
>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    j_db_path: JString<'local>,
    j_master_password: JString<'local>,
    j_rp_id: JString<'local>,
    j_rp_name: JString<'local>,
    j_user_handle: JString<'local>,
    j_user_name: JString<'local>,
    j_user_display_name: JString<'local>,
    j_origin_url: JString<'local>,
) -> jstring {
    let Some(db_path) = opt_jstring(&mut env, j_db_path) else {
        return new_zeroized_jstring(
            &mut env,
            Zeroizing::new(r#"{"ok":false,"code":"ERROR","message":"Invalid database path"}"#.to_string()),
        );
    };
    let Some(master_pwd_raw) = opt_jstring(&mut env, j_master_password) else {
        return new_zeroized_jstring(&mut env, map_error_response(AutofillError::InvalidPassword));
    };
    let master_pwd = Zeroizing::new(master_pwd_raw);

    let rp_id = opt_jstring(&mut env, j_rp_id).unwrap_or_default();
    let rp_name = opt_jstring(&mut env, j_rp_name).unwrap_or_default();
    let user_handle = opt_jstring(&mut env, j_user_handle).unwrap_or_default();
    let user_name = opt_jstring(&mut env, j_user_name).unwrap_or_default();
    let user_display_name = opt_jstring(&mut env, j_user_display_name).unwrap_or_default();
    let origin_url = opt_jstring(&mut env, j_origin_url);

    let json = match create_passkey_with_password(
        &db_path,
        master_pwd,
        &rp_id,
        &rp_name,
        &user_handle,
        &user_name,
        &user_display_name,
        origin_url.as_deref(),
    ) {
        Ok(data) => Zeroizing::new(
            serde_json::to_string(&PasskeyCreateJniResponse {
                ok: true,
                data: Some(data),
                code: None,
                message: None,
            })
            .unwrap_or_default(),
        ),
        Err(e) => map_error_response(e),
    };
    new_zeroized_jstring(&mut env, json)
}

// ----------------------------------------------------------------------------
// 12. Java_com_minkwungne_passvisor_AutofillNativeBridge_assertPasskeyWithRawKey
// - JNI endpoint signing a WebAuthn passkey assertion using a raw 32-byte
//   master key (wiping the Java byte array immediately after copying).
//
// Args:
//   - env: Active JNI environment.
//   - _class: Java bridge class reference.
//   - j_db_path: Path to the SQLite vault database.
//   - j_master_key: 32-byte unwrapped master key buffer.
//   - j_rp_id: Relying Party identifier.
//   - j_client_data_json: Serialized WebAuthn `clientDataJSON` payload.
//   - j_allow_ids_json: Optional JSON array of allowed credential IDs.
//
// Return:
//   - jstring: JSON `PasskeyAssertJniResponse` with signed assertion or error code.
// ----------------------------------------------------------------------------
#[no_mangle]
pub extern "system" fn Java_com_minkwungne_passvisor_AutofillNativeBridge_assertPasskeyWithRawKey<
    'local,
>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    j_db_path: JString<'local>,
    j_master_key: JByteArray<'local>,
    j_rp_id: JString<'local>,
    j_client_data_json: JString<'local>,
    j_allow_ids_json: JString<'local>,
) -> jstring {
    let Some(db_path) = opt_jstring(&mut env, j_db_path) else {
        return new_zeroized_jstring(
            &mut env,
            Zeroizing::new(r#"{"ok":false,"code":"ERROR","message":"Invalid database path"}"#.to_string()),
        );
    };
    let raw_bytes = match env.convert_byte_array(&j_master_key) {
        Ok(b) => Zeroizing::new(b),
        Err(e) => {
            return new_zeroized_jstring(
                &mut env,
                map_error_response(AutofillError::Database(e.to_string())),
            );
        }
    };
    if !raw_bytes.is_empty() {
        let zeros = vec![0i8; raw_bytes.len()];
        let _ = env.set_byte_array_region(&j_master_key, 0, &zeros);
    }
    if raw_bytes.len() != 32 {
        return new_zeroized_jstring(&mut env, map_error_response(AutofillError::InvalidKey));
    }
    let mut key = Zeroizing::new([0u8; 32]);
    key.copy_from_slice(&raw_bytes);

    let rp_id = opt_jstring(&mut env, j_rp_id).unwrap_or_default();
    let client_data_json = opt_jstring(&mut env, j_client_data_json).unwrap_or_default();
    let allow_ids = parse_allow_ids(opt_jstring(&mut env, j_allow_ids_json));

    let json = match assert_passkey_with_raw_key(
        &db_path,
        &key,
        &rp_id,
        &client_data_json,
        &allow_ids,
    ) {
        Ok(data) => Zeroizing::new(
            serde_json::to_string(&PasskeyAssertJniResponse {
                ok: true,
                data: Some(data),
                code: None,
                message: None,
            })
            .unwrap_or_default(),
        ),
        Err(e) => map_error_response(e),
    };
    new_zeroized_jstring(&mut env, json)
}

// ----------------------------------------------------------------------------
// 13. Java_com_minkwungne_passvisor_AutofillNativeBridge_assertPasskeyWithPassword
// - JNI endpoint signing a WebAuthn passkey assertion after unlocking the vault
//   with the user's master password.
//
// Args:
//   - env: Active JNI environment.
//   - _class: Java bridge class reference.
//   - j_db_path: Path to the SQLite vault database.
//   - j_master_password: User-supplied master password.
//   - j_rp_id: Relying Party identifier.
//   - j_client_data_json: Serialized WebAuthn `clientDataJSON` payload.
//   - j_allow_ids_json: Optional JSON array of allowed credential IDs.
//
// Return:
//   - jstring: JSON `PasskeyAssertJniResponse` with signed assertion or error code.
// ----------------------------------------------------------------------------
#[no_mangle]
pub extern "system" fn Java_com_minkwungne_passvisor_AutofillNativeBridge_assertPasskeyWithPassword<
    'local,
>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    j_db_path: JString<'local>,
    j_master_password: JString<'local>,
    j_rp_id: JString<'local>,
    j_client_data_json: JString<'local>,
    j_allow_ids_json: JString<'local>,
) -> jstring {
    let Some(db_path) = opt_jstring(&mut env, j_db_path) else {
        return new_zeroized_jstring(
            &mut env,
            Zeroizing::new(r#"{"ok":false,"code":"ERROR","message":"Invalid database path"}"#.to_string()),
        );
    };
    let Some(master_pwd_raw) = opt_jstring(&mut env, j_master_password) else {
        return new_zeroized_jstring(&mut env, map_error_response(AutofillError::InvalidPassword));
    };
    let master_pwd = Zeroizing::new(master_pwd_raw);

    let rp_id = opt_jstring(&mut env, j_rp_id).unwrap_or_default();
    let client_data_json = opt_jstring(&mut env, j_client_data_json).unwrap_or_default();
    let allow_ids = parse_allow_ids(opt_jstring(&mut env, j_allow_ids_json));

    let json = match assert_passkey_with_password(
        &db_path,
        master_pwd,
        &rp_id,
        &client_data_json,
        &allow_ids,
    ) {
        Ok(data) => Zeroizing::new(
            serde_json::to_string(&PasskeyAssertJniResponse {
                ok: true,
                data: Some(data),
                code: None,
                message: None,
            })
            .unwrap_or_default(),
        ),
        Err(e) => map_error_response(e),
    };
    new_zeroized_jstring(&mut env, json)
}
