// ============================================================================
// File: totp.rs
// Description: Session-guarded Tauri IPC commands for parsing otpauth://totp
//              URIs and generating live RFC 6238 TOTP authenticator codes.
// ============================================================================

use tauri::State;
use zeroize::Zeroizing;

use crate::crypto::{self, ParsedTotpUri, TotpCodeResult};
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
