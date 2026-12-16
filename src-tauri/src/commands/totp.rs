// ============================================================================
// File: totp.rs
// Description: Session-guarded Tauri IPC commands for parsing otpauth://totp
//              URIs and generating live RFC 6238 TOTP authenticator codes.
// ============================================================================

use std::sync::Arc;
use serde::{Deserialize, Serialize};
use tauri::State;
use zeroize::Zeroizing;

use crate::crypto::{self, ParsedTotpUri, TotpCodeResult};
use crate::db::{self, TotpItemSummary};
use super::error::CommandError;
use super::state::AppState;

/// Parses and validates an `otpauth://totp/...` URI or raw Base32 secret string.
pub async fn exec_parse_totp_uri(
    state: &AppState,
    input: Zeroizing<String>,
) -> Result<ParsedTotpUri, CommandError> {
    let _key = state.get_active_session_key()?;
    let cfg = crypto::parse_totp_input(&input)?;
    Ok(ParsedTotpUri {
        secret: cfg.secret_base32.clone(),
        issuer: cfg.issuer.clone(),
        account: cfg.account.clone(),
        algorithm: cfg.algorithm,
        digits: cfg.digits,
        period: cfg.period,
    })
}

#[tauri::command]
pub async fn parse_totp_uri(
    state: State<'_, AppState>,
    input: String,
) -> Result<ParsedTotpUri, CommandError> {
    exec_parse_totp_uri(&state, Zeroizing::new(input)).await
}

/// Generates a live RFC 6238 code and remaining window seconds for an unlocked vault.
pub async fn exec_generate_totp_code(
    state: &AppState,
    input: Zeroizing<String>,
) -> Result<TotpCodeResult, CommandError> {
    let _key = state.get_active_session_key()?;
    let cfg = crypto::parse_totp_input(&input)?;
    Ok(crypto::generate_totp_now(&cfg)?)
}

#[tauri::command]
pub async fn generate_totp_code(
    state: State<'_, AppState>,
    input: String,
) -> Result<TotpCodeResult, CommandError> {
    exec_generate_totp_code(&state, Zeroizing::new(input)).await
}

/// Lists all TOTP authenticator items (standalone and card-linked) with live OTP codes.
pub async fn exec_list_totp_codes(state: &AppState) -> Result<Vec<TotpItemSummary>, CommandError> {
    let key = state.get_active_session_key()?;
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || {
        let conn = db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
        Ok::<_, CommandError>(db::list_totp_summaries(&conn, &key)?)
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))?
}

#[tauri::command]
pub async fn list_totp_codes(state: State<'_, AppState>) -> Result<Vec<TotpItemSummary>, CommandError> {
    exec_list_totp_codes(&state).await
}

/// Atomically moves a standalone 2FA entry into an existing vault card.
pub async fn exec_link_totp_to_entry(
    state: &AppState,
    standalone_id: String,
    target_entry_id: String,
) -> Result<(), CommandError> {
    let key = state.get_active_session_key()?;
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || {
        let conn = db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
        Ok::<_, CommandError>(db::link_totp_to_entry(
            &conn,
            &key,
            &standalone_id,
            &target_entry_id,
        )?)
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))?
}

#[tauri::command]
pub async fn link_totp_to_entry(
    state: State<'_, AppState>,
    standalone_id: String,
    target_entry_id: String,
) -> Result<(), CommandError> {
    exec_link_totp_to_entry(&state, standalone_id, target_entry_id).await
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct QrScanResponse {
    pub status: String,
    pub content: Option<String>,
    pub error_message: Option<String>,
}

#[cfg(target_os = "android")]
fn call_android_qr_scanner(title: Option<String>, hint: Option<String>) -> QrScanResponse {
    use jni::objects::{JClass, JObject, JString, JValue};
    use jni::JavaVM;

    let run = || -> Result<QrScanResponse, String> {
        let android_ctx = ndk_context::android_context();
        let vm_ptr = android_ctx.vm();
        let ctx_ptr = android_ctx.context();
        if vm_ptr.is_null() || ctx_ptr.is_null() {
            return Err("Android runtime context unavailable".to_string());
        }

        let vm = unsafe { JavaVM::from_raw(vm_ptr.cast()) }.map_err(|e| e.to_string())?;
        let mut env = vm.attach_current_thread().map_err(|e| e.to_string())?;

        let context_obj = unsafe { JObject::from_raw(ctx_ptr.cast()) };
        let local_context = env.new_local_ref(&context_obj).map_err(|e| e.to_string())?;
        std::mem::forget(context_obj);

        let class_loader = env
            .call_method(&local_context, "getClassLoader", "()Ljava/lang/ClassLoader;", &[])
            .and_then(|v| v.l())
            .map_err(|e| e.to_string())?;
        let class_name = env
            .new_string("com.minkwungne.passvisor.QrScannerManager")
            .map_err(|e| e.to_string())?;
        let cls_obj = env
            .call_method(
                &class_loader,
                "loadClass",
                "(Ljava/lang/String;)Ljava/lang/Class;",
                &[JValue::Object(&class_name)],
            )
            .and_then(|v| v.l())
            .map_err(|e| e.to_string())?;
        let manager_cls = JClass::from(cls_obj);

        let j_title: JObject<'_> = match title.as_deref().filter(|s| !s.trim().is_empty()) {
            Some(s) => env.new_string(s).map_err(|e| e.to_string())?.into(),
            None => JObject::null(),
        };
        let j_hint: JObject<'_> = match hint.as_deref().filter(|s| !s.trim().is_empty()) {
            Some(s) => env.new_string(s).map_err(|e| e.to_string())?.into(),
            None => JObject::null(),
        };

        let res_obj = env
            .call_static_method(
                &manager_cls,
                "scanQrCode",
                "(Ljava/lang/String;Ljava/lang/String;)Lcom/minkwungne/passvisor/QrScanResult;",
                &[JValue::Object(&j_title), JValue::Object(&j_hint)],
            )
            .and_then(|v| v.l())
            .map_err(|e| e.to_string())?;

        let status_obj = env
            .call_method(&res_obj, "getStatus", "()Ljava/lang/String;", &[])
            .and_then(|v| v.l())
            .map_err(|e| e.to_string())?;
        let status: String = env
            .get_string(&JString::from(status_obj))
            .map_err(|e| e.to_string())?
            .into();

        let content_obj = env
            .call_method(&res_obj, "getContent", "()Ljava/lang/String;", &[])
            .and_then(|v| v.l())
            .map_err(|e| e.to_string())?;
        let content: Option<String> = if content_obj.is_null() {
            None
        } else {
            Some(
                env.get_string(&JString::from(content_obj))
                    .map_err(|e| e.to_string())?
                    .into(),
            )
        };

        let err_obj = env
            .call_method(&res_obj, "getErrorMessage", "()Ljava/lang/String;", &[])
            .and_then(|v| v.l())
            .map_err(|e| e.to_string())?;
        let error_message: Option<String> = if err_obj.is_null() {
            None
        } else {
            Some(
                env.get_string(&JString::from(err_obj))
                    .map_err(|e| e.to_string())?
                    .into(),
            )
        };

        Ok(QrScanResponse {
            status,
            content,
            error_message,
        })
    };

    run().unwrap_or_else(|err| QrScanResponse {
        status: "ERROR".to_string(),
        content: None,
        error_message: Some(err),
    })
}

#[tauri::command]
pub async fn scan_android_qr_code(
    title: Option<String>,
    hint: Option<String>,
) -> Result<QrScanResponse, CommandError> {
    #[cfg(target_os = "android")]
    {
        tauri::async_runtime::spawn_blocking(move || call_android_qr_scanner(title, hint))
            .await
            .map_err(|e| CommandError::InternalError(e.to_string()))
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (title, hint);
        Ok(QrScanResponse {
            status: "UNAVAILABLE".to_string(),
            content: None,
            error_message: None,
        })
    }
}
