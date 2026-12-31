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
use super::state::{ensure_window_label, AppState};

// ----------------------------------------------------------------------------
// 1. exec_parse_totp_uri
// - Parses and validates an `otpauth://totp/...` URI or raw Base32 secret string.
//
// Args:
//   - state: Shared application state requiring an active unlocked session.
//   - input: Zeroized otpauth URI or Base32 secret string.
//
// Return:
//   - Result<ParsedTotpUri, CommandError>: Normalized TOTP parameters and metadata.
// ----------------------------------------------------------------------------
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

/// Tauri IPC wrapper parsing a TOTP URI or Base32 secret.
#[tauri::command]
pub async fn parse_totp_uri(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    input: String,
) -> Result<ParsedTotpUri, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_parse_totp_uri(&state, Zeroizing::new(input)).await
}

// ----------------------------------------------------------------------------
// 2. exec_generate_totp_code
// - Generates a live RFC 6238 TOTP code and remaining window seconds.
//
// Args:
//   - state: Shared application state requiring an active unlocked session.
//   - input: Zeroized otpauth URI or Base32 secret string.
//
// Return:
//   - Result<TotpCodeResult, CommandError>: Live OTP code and remaining period seconds.
// ----------------------------------------------------------------------------
pub async fn exec_generate_totp_code(
    state: &AppState,
    input: Zeroizing<String>,
) -> Result<TotpCodeResult, CommandError> {
    let _key = state.get_active_session_key()?;
    let cfg = crypto::parse_totp_input(&input)?;
    Ok(crypto::generate_totp_now(&cfg)?)
}

/// Tauri IPC wrapper generating a live TOTP code.
#[tauri::command]
pub async fn generate_totp_code(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    input: String,
) -> Result<TotpCodeResult, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_generate_totp_code(&state, Zeroizing::new(input)).await
}

// ----------------------------------------------------------------------------
// 3. exec_list_totp_codes
// - Lists all standalone and card-linked TOTP authenticator items with live codes.
//
// Args:
//   - state: Shared application state holding the SQLite connection and session.
//
// Return:
//   - Result<Vec<TotpItemSummary>, CommandError>: Live TOTP summaries for the authenticator hub.
// ----------------------------------------------------------------------------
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

/// Tauri IPC wrapper listing all vault TOTP items with live codes.
#[tauri::command]
pub async fn list_totp_codes(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Vec<TotpItemSummary>, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_list_totp_codes(&state).await
}

// ----------------------------------------------------------------------------
// 4. exec_link_totp_to_entry
// - Atomically merges a standalone TOTP entry into an existing vault card.
//
// Args:
//   - state: Shared application state holding the SQLite connection and session.
//   - standalone_id: UUID of the standalone TOTP entry to merge.
//   - target_entry_id: UUID of the destination vault card.
//
// Return:
//   - Result<(), CommandError>: Ok once the TOTP field is linked and the standalone removed.
// ----------------------------------------------------------------------------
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

/// Tauri IPC wrapper linking a standalone TOTP entry to an existing vault card.
#[tauri::command]
pub async fn link_totp_to_entry(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    standalone_id: String,
    target_entry_id: String,
) -> Result<(), CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_link_totp_to_entry(&state, standalone_id, target_entry_id).await
}

/// Result payload returned from the native Android QR code scanner.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct QrScanResponse {
    pub status: String,
    pub content: Option<String>,
    pub error_message: Option<String>,
}

// ----------------------------------------------------------------------------
// 5. call_android_qr_scanner
// - Invokes the native Android QrScannerManager over JNI and decodes the scan result.
//
// Args:
//   - title: Optional scanner screen title string.
//   - hint: Optional instructional hint displayed in the scanner UI.
//
// Return:
//   - QrScanResponse: Status, scanned QR content (if any), and optional error message.
// ----------------------------------------------------------------------------
#[cfg(target_os = "android")]
fn call_android_qr_scanner(
    title: Option<String>,
    hint: Option<String>,
    success_text: Option<String>,
    invalid_text: Option<String>,
) -> QrScanResponse {
    use jni::objects::{JObject, JValue};

    let run = crate::android_jni::with_android_class(
        "com.minkwungne.passvisor.QrScannerManager",
        |env, _, manager_cls| {
            let j_title: JObject<'_> = match title.as_deref().filter(|s| !s.trim().is_empty()) {
                Some(s) => env.new_string(s).map_err(|e| e.to_string())?.into(),
                None => JObject::null(),
            };
            let j_hint: JObject<'_> = match hint.as_deref().filter(|s| !s.trim().is_empty()) {
                Some(s) => env.new_string(s).map_err(|e| e.to_string())?.into(),
                None => JObject::null(),
            };
            let j_success: JObject<'_> =
                match success_text.as_deref().filter(|s| !s.trim().is_empty()) {
                    Some(s) => env.new_string(s).map_err(|e| e.to_string())?.into(),
                    None => JObject::null(),
                };
            let j_invalid: JObject<'_> =
                match invalid_text.as_deref().filter(|s| !s.trim().is_empty()) {
                    Some(s) => env.new_string(s).map_err(|e| e.to_string())?.into(),
                    None => JObject::null(),
                };

            let res_obj = env
                .call_static_method(
                    manager_cls,
                    "scanQrCode",
                    "(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)Lcom/minkwungne/passvisor/QrScanResult;",
                    &[
                        JValue::Object(&j_title),
                        JValue::Object(&j_hint),
                        JValue::Object(&j_success),
                        JValue::Object(&j_invalid),
                    ],
                )
                .and_then(|v| v.l())
                .map_err(|e| e.to_string())?;

            let status = crate::android_jni::call_opt_string_getter(env, &res_obj, "getStatus")?
                .unwrap_or_default();
            let content = crate::android_jni::call_opt_string_getter(env, &res_obj, "getContent")?;
            let error_message =
                crate::android_jni::call_opt_string_getter(env, &res_obj, "getErrorMessage")?;

            Ok(QrScanResponse {
                status,
                content,
                error_message,
            })
        },
    );

    run.unwrap_or_else(|err| QrScanResponse {
        status: "ERROR".to_string(),
        content: None,
        error_message: Some(err),
    })
}

// ----------------------------------------------------------------------------
// 6. scan_android_qr_code
// - Launches the native QR scanner on Android or returns UNAVAILABLE on desktop.
//
// Args:
//   - title: Optional scanner overlay title.
//   - hint: Optional scanner helper text.
//   - success_text: Optional localized confirmation text on valid 2FA QR scan.
//   - invalid_text: Optional localized warning text on non-2FA QR scan.
//
// Return:
//   - Result<QrScanResponse, CommandError>: QR scan status and decoded payload.
// ----------------------------------------------------------------------------
pub async fn exec_scan_android_qr_code(
    state: &AppState,
    title: Option<String>,
    hint: Option<String>,
    success_text: Option<String>,
    invalid_text: Option<String>,
) -> Result<QrScanResponse, CommandError> {
    let _key = state.get_active_session_key()?;
    #[cfg(target_os = "android")]
    {
        tauri::async_runtime::spawn_blocking(move || {
            call_android_qr_scanner(title, hint, success_text, invalid_text)
        })
        .await
        .map_err(|e| CommandError::InternalError(e.to_string()))
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (title, hint, success_text, invalid_text);
        Ok(QrScanResponse {
            status: "UNAVAILABLE".to_string(),
            content: None,
            error_message: None,
        })
    }
}

/// Tauri IPC command invoking the native Android QR code scanner.
#[tauri::command]
pub async fn scan_android_qr_code(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    title: Option<String>,
    hint: Option<String>,
    success_text: Option<String>,
    invalid_text: Option<String>,
) -> Result<QrScanResponse, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_scan_android_qr_code(&state, title, hint, success_text, invalid_text).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    #[test]
    fn test_scan_android_qr_code_requires_unlocked_vault() {
        let conn = Connection::open_in_memory().unwrap();
        let state = AppState::new(conn);
        tauri::async_runtime::block_on(async {
            assert!(matches!(
                exec_scan_android_qr_code(&state, None, None, None, None).await,
                Err(CommandError::VaultLocked)
            ));
        });
    }
}
