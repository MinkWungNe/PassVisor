// ============================================================================
// File: mod.rs
// Description: Desktop Browser Extension Native Messaging bridge protocol
//              (Chromium & Firefox MV3) using 4-byte LE stdin/stdout framing
//              with OS-specific local IPC transport adapters (Windows Named
//              Pipe / Unix Domain Socket).
// ============================================================================

#[cfg(target_os = "windows")]
mod windows;

#[cfg(all(unix, not(target_os = "android")))]
mod unix;

use std::fmt;
use std::io::{self, Read, Write};
use std::path::Path;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

use crate::autofill::{find_autofill_matches, parse_url_host_and_scheme, search_autofill_entries};
use crate::commands::AppState;
use crate::crypto::passkey::{
    create_passkey_credential, sign_passkey_assertion, validate_rp_id_for_origin,
    PasskeyAssertionResponse, PasskeyCreateResponse,
};
use crate::crypto::totp;
use crate::db;
use crate::models::{CustomField, FieldType, VaultEntry};
use crate::util::{unix_now_secs, uuid_v4};

pub const NATIVE_HOST_NAME: &str = "com.minkwungne.passvisor";
pub const FIREFOX_EXTENSION_ID: &str = "passvisor@minkwungne.com";
pub const MAX_NATIVE_MESSAGE_BYTES: usize = 1024 * 1024; // 1 MiB Chrome limit
pub const NATIVE_HOST_ARG: &str = "--native-host";
pub const MANIFEST_FILENAME: &str = "com.minkwungne.passvisor.json";
pub const FIREFOX_MANIFEST_FILENAME: &str = "com.minkwungne.passvisor.firefox.json";

/// Incoming request from the Chromium / Firefox MV3 browser extension.
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum NativeRequest {
    Ping,
    GetMatches {
        url: String,
    },
    SearchEntries {
        query: String,
    },
    GetCredentials {
        entry_id: String,
        url: String,
        #[serde(default)]
        allow_manual: bool,
    },
    CreateLogin {
        title: String,
        username: String,
        password: String,
        url: String,
    },
    UpdateLogin {
        entry_id: String,
        #[serde(default)]
        username: Option<String>,
        #[serde(default)]
        password: Option<String>,
        #[serde(default)]
        url: Option<String>,
    },
    PasskeyCreate {
        origin: String,
        rp_id: String,
        #[serde(default)]
        rp_name: String,
        user_handle: String,
        #[serde(default)]
        user_name: String,
        #[serde(default)]
        user_display_name: String,
        #[serde(default)]
        exclude_credentials: Vec<String>,
    },
    PasskeyGet {
        origin: String,
        rp_id: String,
        client_data_json: String,
        #[serde(default)]
        allow_credentials: Vec<String>,
    },
    UnlockRequest,
}

/// Safe listing item returned to the extension popup (excludes password & TOTP secret).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ExtensionMatchItem {
    pub id: String,
    pub title: String,
    pub username: String,
    pub has_totp: bool,
    pub match_reason: String,
}

/// Outgoing response envelope returned over local IPC / Native Messaging stdout.
#[derive(Clone, Default, Serialize, Deserialize)]
pub struct NativeResponse {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unlocked: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub matches: Option<Vec<ExtensionMatchItem>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub entry_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub username: Option<Zeroizing<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub password: Option<Zeroizing<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub totp_code: Option<Zeroizing<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub passkey_create: Option<PasskeyCreateResponse>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub passkey_assertion: Option<PasskeyAssertionResponse>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

impl fmt::Debug for NativeResponse {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("NativeResponse")
            .field("ok", &self.ok)
            .field("unlocked", &self.unlocked)
            .field("matches_len", &self.matches.as_ref().map(|m| m.len()))
            .field("entry_id", &self.entry_id)
            .field("title", &self.title)
            .field("username", &self.username.as_ref().map(|_| "[REDACTED]"))
            .field("password", &self.password.as_ref().map(|_| "[REDACTED]"))
            .field("totp_code", &self.totp_code.as_ref().map(|_| "[REDACTED]"))
            .field("has_passkey_create", &self.passkey_create.is_some())
            .field("has_passkey_assertion", &self.passkey_assertion.is_some())
            .field("error", &self.error)
            .finish()
    }
}

impl NativeResponse {
    pub fn err(msg: impl Into<String>) -> Self {
        Self {
            ok: false,
            error: Some(msg.into()),
            ..Self::default()
        }
    }

    pub fn locked() -> Self {
        Self {
            ok: true,
            unlocked: Some(false),
            ..Self::default()
        }
    }

    fn status(unlocked: bool) -> Self {
        Self {
            ok: true,
            unlocked: Some(unlocked),
            ..Self::default()
        }
    }
}

// ----------------------------------------------------------------------------
// 1. user_ipc_hash
// - Computes a deterministic 16-hex-char per-user SHA-256 hash so local IPC
//   pipe and socket names contain no raw username PII.
//
// Args:
//   - None
//
// Return:
//   - String: 16-character lowercase hex identifier scoped to the current user.
// ----------------------------------------------------------------------------
pub(crate) fn user_ipc_hash() -> String {
    let user = std::env::var("USERNAME")
        .or_else(|_| std::env::var("USER"))
        .unwrap_or_else(|_| "default".to_string());
    let mut hasher = Sha256::new();
    hasher.update(b"passvisor-nm-pipe|v1|");
    hasher.update(user.as_bytes());
    let digest = hasher.finalize();
    digest.iter().take(8).map(|b| format!("{:02x}", b)).collect()
}

// ----------------------------------------------------------------------------
// 2. is_native_host_supported
// - Reports whether the current target OS has a compiled Native Messaging
//   transport adapter (Windows, macOS, or Linux desktop).
//
// Args:
//   - None
//
// Return:
//   - bool: `true` if Native Messaging is supported on this platform.
// ----------------------------------------------------------------------------
pub fn is_native_host_supported() -> bool {
    cfg!(any(
        target_os = "windows",
        all(unix, not(target_os = "android"))
    ))
}

// ----------------------------------------------------------------------------
// 3. read_frame
// - Reads a single 4-byte little-endian length-prefixed JSON frame from `reader`,
//   enforcing the 1 MiB Chrome Native Messaging size limit.
//
// Args:
//   - reader: Mutable byte stream (stdin or IPC socket/pipe).
//
// Return:
//   - io::Result<Option<Vec<u8>>>: Frame payload, `Ok(None)` on clean EOF, or I/O error.
// ----------------------------------------------------------------------------
pub fn read_frame<R: Read>(reader: &mut R) -> io::Result<Option<Vec<u8>>> {
    let mut len_buf = [0u8; 4];
    match reader.read_exact(&mut len_buf) {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => return Ok(None),
        Err(e) => return Err(e),
    }
    let msg_len = u32::from_le_bytes(len_buf) as usize;
    if msg_len == 0 || msg_len > MAX_NATIVE_MESSAGE_BYTES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Native message length out of allowed range",
        ));
    }
    let mut body = vec![0u8; msg_len];
    reader.read_exact(&mut body)?;
    Ok(Some(body))
}

// ----------------------------------------------------------------------------
// 4. write_frame
// - Writes a single 4-byte little-endian length-prefixed JSON frame to `writer`
//   and flushes the stream.
//
// Args:
//   - writer: Mutable byte stream (stdout or IPC socket/pipe).
//   - payload: UTF-8 JSON bytes to transmit (must not exceed 1 MiB).
//
// Return:
//   - io::Result<()>: `Ok(())` on success or I/O/size error.
// ----------------------------------------------------------------------------
pub fn write_frame<W: Write>(writer: &mut W, payload: &[u8]) -> io::Result<()> {
    if payload.len() > MAX_NATIVE_MESSAGE_BYTES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Native message response exceeds 1 MiB limit",
        ));
    }
    let len_bytes = (payload.len() as u32).to_le_bytes();
    writer.write_all(&len_bytes)?;
    writer.write_all(payload)?;
    writer.flush()
}

fn match_url_entries(
    state: &AppState,
    url: &str,
) -> Result<Vec<crate::autofill::AutofillCredential>, Box<NativeResponse>> {
    let master_key = state
        .get_active_session_key()
        .map_err(|_| Box::new(NativeResponse::locked()))?;
    let parsed =
        parse_url_host_and_scheme(url).ok_or_else(|| Box::new(NativeResponse::err("INVALID_URL")))?;
    let conn = state
        .db
        .lock()
        .map_err(|_| Box::new(NativeResponse::err("INTERNAL_ERROR")))?;
    find_autofill_matches(
        &conn,
        &master_key,
        Some(&parsed.host),
        parsed.scheme.as_deref(),
        None,
    )
    .map_err(|_| Box::new(NativeResponse::err("QUERY_FAILED")))
}

const MAX_SEARCH_RESULTS: usize = 25;

fn to_match_items(creds: Vec<crate::autofill::AutofillCredential>) -> Vec<ExtensionMatchItem> {
    creds
        .into_iter()
        .take(MAX_SEARCH_RESULTS)
        .map(|c| ExtensionMatchItem {
            id: c.entry_id.clone(),
            title: c.title.clone(),
            username: c.username.clone(),
            has_totp: c.totp_code.is_some(),
            match_reason: c.match_reason.clone(),
        })
        .collect()
}

fn cred_response(c: &crate::autofill::AutofillCredential) -> NativeResponse {
    NativeResponse {
        ok: true,
        unlocked: Some(true),
        entry_id: Some(c.entry_id.clone()),
        title: Some(c.title.clone()),
        username: Some(Zeroizing::new(c.username.clone())),
        password: Some(Zeroizing::new(c.password.clone())),
        totp_code: c.totp_code.clone().map(Zeroizing::new),
        ..NativeResponse::default()
    }
}

// ----------------------------------------------------------------------------
// 5. handle_native_request_json
// - Dispatches a deserialized `NativeRequest` against `AppState`, handling
//   status pings, URL matching, search, credential CRUD, and WebAuthn passkeys.
//
// Args:
//   - state: Shared Tauri `AppState` containing DB and active session key.
//   - raw_json: Raw JSON request payload received from the browser extension.
//   - on_unlock_request: Callback invoked to surface the main app window on unlock requests.
//
// Return:
//   - NativeResponse: Structured JSON response envelope for the extension.
// ----------------------------------------------------------------------------
pub fn handle_native_request_json(
    state: &AppState,
    raw_json: &[u8],
    on_unlock_request: &(dyn Fn() + Sync),
) -> NativeResponse {
    let request: NativeRequest = match serde_json::from_slice(raw_json) {
        Ok(req) => req,
        Err(_) => return NativeResponse::err("INVALID_REQUEST"),
    };

    match request {
        NativeRequest::Ping => {
            NativeResponse::status(state.check_unlocked_and_cleanup().unwrap_or(false))
        }
        NativeRequest::UnlockRequest => {
            on_unlock_request();
            NativeResponse::status(state.check_unlocked_and_cleanup().unwrap_or(false))
        }
        NativeRequest::GetMatches { url } => {
            let creds = match match_url_entries(state, &url) {
                Ok(list) => list,
                Err(resp) => return *resp,
            };
            NativeResponse {
                ok: true,
                unlocked: Some(true),
                matches: Some(to_match_items(creds)),
                ..NativeResponse::default()
            }
        }
        NativeRequest::SearchEntries { query } => {
            let master_key = match state.get_active_session_key() {
                Ok(k) => k,
                Err(_) => return NativeResponse::locked(),
            };
            let conn = match state.db.lock() {
                Ok(c) => c,
                Err(_) => return NativeResponse::err("INTERNAL_ERROR"),
            };
            let creds = match search_autofill_entries(&conn, &master_key, &query) {
                Ok(list) => list,
                Err(_) => return NativeResponse::err("QUERY_FAILED"),
            };
            NativeResponse {
                ok: true,
                unlocked: Some(true),
                matches: Some(to_match_items(creds)),
                ..NativeResponse::default()
            }
        }
        NativeRequest::GetCredentials {
            entry_id,
            url,
            allow_manual,
        } => {
            if !allow_manual {
                let creds = match match_url_entries(state, &url) {
                    Ok(list) => list,
                    Err(resp) => return *resp,
                };
                return match creds.iter().find(|c| c.entry_id == entry_id) {
                    Some(c) => cred_response(c),
                    None => NativeResponse::err("ENTRY_NOT_MATCHED"),
                };
            }

            let master_key = match state.get_active_session_key() {
                Ok(k) => k,
                Err(_) => return NativeResponse::locked(),
            };
            let conn = match state.db.lock() {
                Ok(c) => c,
                Err(_) => return NativeResponse::err("INTERNAL_ERROR"),
            };
            let entry = match db::get_entry_by_id(&conn, &master_key, &entry_id) {
                Ok(Some(e)) => e,
                Ok(None) => return NativeResponse::err("ENTRY_NOT_FOUND"),
                Err(_) => return NativeResponse::err("QUERY_FAILED"),
            };
            let username = entry
                .fields
                .iter()
                .find(|f| f.field_type == FieldType::Text && !f.value.trim().is_empty())
                .map(|f| f.value.clone())
                .unwrap_or_default();
            let password = entry
                .fields
                .iter()
                .find(|f| f.field_type == FieldType::Concealed && !f.value.is_empty())
                .map(|f| f.value.clone())
                .unwrap_or_default();
            let totp_code = entry
                .fields
                .iter()
                .find(|f| f.field_type == FieldType::Totp && !f.value.trim().is_empty())
                .and_then(|f| {
                    totp::parse_totp_input(&f.value)
                        .and_then(|cfg| totp::generate_totp_now(&cfg))
                        .ok()
                        .map(|r| r.code)
                });

            NativeResponse {
                ok: true,
                unlocked: Some(true),
                entry_id: Some(entry.id.clone()),
                title: Some(entry.title.clone()),
                username: Some(Zeroizing::new(username)),
                password: Some(Zeroizing::new(password)),
                totp_code: totp_code.map(Zeroizing::new),
                ..NativeResponse::default()
            }
        }
        NativeRequest::CreateLogin {
            title,
            username,
            password,
            url,
        } => {
            let master_key = match state.get_active_session_key() {
                Ok(k) => k,
                Err(_) => return NativeResponse::locked(),
            };
            let clean_title = title.trim();
            let clean_user = username.trim();
            let clean_url = url.trim();
            if clean_title.is_empty() {
                return NativeResponse::err("TITLE_REQUIRED");
            }
            if clean_title.chars().count() > 256
                || clean_title.chars().any(|c| c.is_control())
                || clean_user.len() > 4096
                || clean_user.contains('\0')
                || password.len() > 65_536
                || password.contains('\0')
                || clean_url.len() > 2048
                || clean_url.chars().any(|c| c.is_control())
            {
                return NativeResponse::err("INVALID_INPUT");
            }
            if clean_user.is_empty() && password.is_empty() && clean_url.is_empty() {
                return NativeResponse::err("EMPTY_ENTRY");
            }

            let mut fields = Vec::new();
            if !clean_user.is_empty() {
                fields.push(CustomField {
                    id: uuid_v4(),
                    label: "Username".to_string(),
                    field_type: FieldType::Text,
                    value: clean_user.to_string(),
                });
            }
            if !password.is_empty() {
                fields.push(CustomField {
                    id: uuid_v4(),
                    label: "Password".to_string(),
                    field_type: FieldType::Concealed,
                    value: password,
                });
            }
            if !clean_url.is_empty() {
                fields.push(CustomField {
                    id: uuid_v4(),
                    label: "Website".to_string(),
                    field_type: FieldType::Url,
                    value: clean_url.to_string(),
                });
            }

            let now = unix_now_secs();
            let id = uuid_v4();
            let entry = VaultEntry {
                id: id.clone(),
                title: clean_title.to_string(),
                category: "login".to_string(),
                is_favorite: false,
                fields,
                notes: None,
                password_history: Vec::new(),
                password_updated_at: None,
                android_packages: Vec::new(),
                categories: Vec::new(),
                template: None,
                icon: None,
                created_at: now,
                updated_at: now,
            };

            let conn = match state.db.lock() {
                Ok(c) => c,
                Err(_) => return NativeResponse::err("INTERNAL_ERROR"),
            };
            if db::create_entry(&conn, &master_key, &entry).is_err() {
                return NativeResponse::err("SAVE_FAILED");
            }

            NativeResponse {
                ok: true,
                unlocked: Some(true),
                entry_id: Some(id),
                title: Some(clean_title.to_string()),
                ..NativeResponse::default()
            }
        }
        NativeRequest::UpdateLogin {
            entry_id,
            username,
            password,
            url,
        } => {
            let master_key = match state.get_active_session_key() {
                Ok(k) => k,
                Err(_) => return NativeResponse::locked(),
            };
            let conn = match state.db.lock() {
                Ok(c) => c,
                Err(_) => return NativeResponse::err("INTERNAL_ERROR"),
            };
            let mut entry = match db::get_entry_by_id(&conn, &master_key, &entry_id) {
                Ok(Some(e)) => e,
                Ok(None) => return NativeResponse::err("ENTRY_NOT_FOUND"),
                Err(_) => return NativeResponse::err("QUERY_FAILED"),
            };

            if let Some(raw_user) = username {
                let clean_user = raw_user.trim().to_string();
                if clean_user.len() > 4096 || clean_user.contains('\0') {
                    return NativeResponse::err("INVALID_INPUT");
                }
                if !clean_user.is_empty() {
                    if let Some(f) = entry
                        .fields
                        .iter_mut()
                        .find(|f| f.field_type == FieldType::Text)
                    {
                        f.value = clean_user;
                    } else {
                        entry.fields.insert(
                            0,
                            CustomField {
                                id: uuid_v4(),
                                label: "Username".to_string(),
                                field_type: FieldType::Text,
                                value: clean_user,
                            },
                        );
                    }
                }
            }

            if let Some(new_pwd) = password {
                if new_pwd.len() > 65_536 || new_pwd.contains('\0') {
                    return NativeResponse::err("INVALID_INPUT");
                }
                if !new_pwd.is_empty() {
                    if let Some(f) = entry
                        .fields
                        .iter_mut()
                        .find(|f| f.field_type == FieldType::Concealed)
                    {
                        f.value = new_pwd;
                    } else {
                        entry.fields.push(CustomField {
                            id: uuid_v4(),
                            label: "Password".to_string(),
                            field_type: FieldType::Concealed,
                            value: new_pwd,
                        });
                    }
                }
            }

            if let Some(raw_url) = url {
                let clean_url = raw_url.trim().to_string();
                if clean_url.len() > 2048 || clean_url.chars().any(|c| c.is_control()) {
                    return NativeResponse::err("INVALID_INPUT");
                }
                if !clean_url.is_empty()
                    && !entry.fields.iter().any(|f| f.field_type == FieldType::Url)
                {
                    entry.fields.push(CustomField {
                        id: uuid_v4(),
                        label: "Website".to_string(),
                        field_type: FieldType::Url,
                        value: clean_url,
                    });
                }
            }

            if db::update_entry(&conn, &master_key, &entry).is_err() {
                return NativeResponse::err("SAVE_FAILED");
            }

            NativeResponse {
                ok: true,
                unlocked: Some(true),
                entry_id: Some(entry.id.clone()),
                title: Some(entry.title.clone()),
                ..NativeResponse::default()
            }
        }
        NativeRequest::PasskeyCreate {
            origin,
            rp_id,
            rp_name,
            user_handle,
            user_name,
            user_display_name,
            exclude_credentials,
        } => {
            let master_key = match state.get_active_session_key() {
                Ok(k) => k,
                Err(_) => return NativeResponse::locked(),
            };
            let valid_rp = match validate_rp_id_for_origin(&rp_id, &origin) {
                Ok(rp) => rp,
                Err(_) => return NativeResponse::err("INVALID_RP_ORIGIN"),
            };
            let conn = match state.db.lock() {
                Ok(c) => c,
                Err(_) => return NativeResponse::err("INTERNAL_ERROR"),
            };
            if !exclude_credentials.is_empty() {
                if let Ok(existing) =
                    db::find_passkeys_for_rp(&conn, &master_key, &valid_rp, &exclude_credentials)
                {
                    if !existing.is_empty() {
                        return NativeResponse::err("PASSKEY_ALREADY_EXISTS");
                    }
                }
            }
            let (cred, resp) = match create_passkey_credential(
                &valid_rp,
                &rp_name,
                &user_handle,
                &user_name,
                &user_display_name,
            ) {
                Ok(pair) => pair,
                Err(_) => return NativeResponse::err("PASSKEY_CREATE_FAILED"),
            };
            let entry_id = match db::save_passkey_to_vault(&conn, &master_key, cred, Some(&origin)) {
                Ok(id) => id,
                Err(_) => return NativeResponse::err("SAVE_FAILED"),
            };
            NativeResponse {
                ok: true,
                unlocked: Some(true),
                entry_id: Some(entry_id),
                passkey_create: Some(resp),
                ..NativeResponse::default()
            }
        }
        NativeRequest::PasskeyGet {
            origin,
            rp_id,
            client_data_json,
            allow_credentials,
        } => {
            let master_key = match state.get_active_session_key() {
                Ok(k) => k,
                Err(_) => return NativeResponse::locked(),
            };
            let valid_rp = match validate_rp_id_for_origin(&rp_id, &origin) {
                Ok(rp) => rp,
                Err(_) => return NativeResponse::err("INVALID_RP_ORIGIN"),
            };
            let conn = match state.db.lock() {
                Ok(c) => c,
                Err(_) => return NativeResponse::err("INTERNAL_ERROR"),
            };
            let matches = match db::find_passkeys_for_rp(
                &conn,
                &master_key,
                &valid_rp,
                &allow_credentials,
            ) {
                Ok(list) => list,
                Err(_) => return NativeResponse::err("QUERY_FAILED"),
            };
            let Some((entry_id, _title, cred)) = matches.into_iter().next() else {
                return NativeResponse::err("PASSKEY_NOT_FOUND");
            };
            let assertion = match sign_passkey_assertion(&cred, client_data_json.as_bytes()) {
                Ok(a) => a,
                Err(_) => return NativeResponse::err("PASSKEY_SIGN_FAILED"),
            };
            let _ = db::touch_passkey_last_used(&conn, &master_key, &entry_id, &cred.credential_id);
            NativeResponse {
                ok: true,
                unlocked: Some(true),
                entry_id: Some(entry_id),
                passkey_assertion: Some(assertion),
                ..NativeResponse::default()
            }
        }
    }
}

// ----------------------------------------------------------------------------
// 6. validate_extension_id
// - Validates and normalizes a Chromium Extension ID (32 lowercase letters `a-p`).
//
// Args:
//   - raw: User-provided Chromium extension ID string.
//
// Return:
//   - Result<String, String>: Normalized lowercase ID or validation error.
// ----------------------------------------------------------------------------
pub fn validate_extension_id(raw: &str) -> Result<String, String> {
    let id = raw.trim().to_ascii_lowercase();
    if id.len() != 32 || !id.bytes().all(|b| matches!(b, b'a'..=b'p')) {
        return Err("Extension ID must be 32 characters (a-p).".to_string());
    }
    Ok(id)
}

// ----------------------------------------------------------------------------
// 7. build_native_host_manifest
// - Builds the Native Messaging Host JSON manifest for Chromium-based browsers.
//
// Args:
//   - exe_path: Absolute path to the Native Messaging launcher script/executable.
//   - extension_id: Validated 32-character Chromium extension ID.
//
// Return:
//   - String: Pretty-printed JSON manifest content.
// ----------------------------------------------------------------------------
pub fn build_native_host_manifest(exe_path: &str, extension_id: &str) -> String {
    let manifest = serde_json::json!({
        "name": NATIVE_HOST_NAME,
        "description": "PassVisor Zero-Knowledge Native Messaging Host",
        "path": exe_path,
        "type": "stdio",
        "allowed_origins": [
            format!("chrome-extension://{}/", extension_id)
        ]
    });
    serde_json::to_string_pretty(&manifest).unwrap_or_default()
}

// ----------------------------------------------------------------------------
// 8. build_firefox_native_host_manifest
// - Builds the Native Messaging Host JSON manifest for Firefox MV3 extensions.
//
// Args:
//   - exe_path: Absolute path to the Native Messaging launcher script/executable.
//
// Return:
//   - String: Pretty-printed JSON manifest content with `allowed_extensions`.
// ----------------------------------------------------------------------------
pub fn build_firefox_native_host_manifest(exe_path: &str) -> String {
    let manifest = serde_json::json!({
        "name": NATIVE_HOST_NAME,
        "description": "PassVisor Zero-Knowledge Native Messaging Host",
        "path": exe_path,
        "type": "stdio",
        "allowed_extensions": [
            FIREFOX_EXTENSION_ID
        ]
    });
    serde_json::to_string_pretty(&manifest).unwrap_or_default()
}

// ----------------------------------------------------------------------------
// 9. run_native_host_proxy
// - Entry point for `--native-host` proxy mode: forwards length-prefixed stdin/
//   stdout frames to the running PassVisor desktop app over local IPC.
//
// Args:
//   - None
//
// Return:
//   - (): Runs until stdin closes or a write error occurs.
// ----------------------------------------------------------------------------
pub fn run_native_host_proxy() {
    #[cfg(target_os = "windows")]
    {
        windows::run_native_host_proxy();
    }
    #[cfg(all(unix, not(target_os = "android")))]
    {
        unix::run_native_host_proxy();
    }
    #[cfg(not(any(target_os = "windows", all(unix, not(target_os = "android")))))]
    {
        let stdin = io::stdin();
        let stdout = io::stdout();
        let mut reader = stdin.lock();
        let mut writer = stdout.lock();
        while let Ok(Some(_)) = read_frame(&mut reader) {
            let resp = serde_json::to_vec(&NativeResponse::err("UNSUPPORTED_PLATFORM"))
                .unwrap_or_default();
            if write_frame(&mut writer, &resp).is_err() {
                break;
            }
        }
    }
}

// ----------------------------------------------------------------------------
// 10. spawn_named_pipe_server
// - Spawns the background local IPC listener (Windows Named Pipe or Unix Domain
//   Socket) serving requests from the `--native-host` proxy.
//
// Args:
//   - app_handle: Tauri `AppHandle` for accessing `AppState` and emitting events.
//
// Return:
//   - (): Detaches the background listener thread.
// ----------------------------------------------------------------------------
pub fn spawn_named_pipe_server(app_handle: tauri::AppHandle) {
    #[cfg(target_os = "windows")]
    {
        windows::spawn_native_host_server(app_handle);
    }
    #[cfg(all(unix, not(target_os = "android")))]
    {
        unix::spawn_native_host_server(app_handle);
    }
    #[cfg(not(any(target_os = "windows", all(unix, not(target_os = "android")))))]
    {
        let _ = app_handle;
    }
}

// ----------------------------------------------------------------------------
// 11. register_native_host
// - Writes the launcher script and browser Native Messaging manifests/registry
//   entries for supported desktop browsers.
//
// Args:
//   - data_dir: PassVisor data directory for storing launcher and manifests.
//   - exe_path: Path to the PassVisor executable.
//   - extension_id: Validated Chromium extension ID.
//
// Return:
//   - Result<String, String>: Primary installed manifest path or registration error.
// ----------------------------------------------------------------------------
pub fn register_native_host(
    data_dir: &Path,
    exe_path: &Path,
    extension_id: &str,
) -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        windows::register_native_host(data_dir, exe_path, extension_id)
    }
    #[cfg(all(unix, not(target_os = "android")))]
    {
        unix::register_native_host(data_dir, exe_path, extension_id)
    }
    #[cfg(not(any(target_os = "windows", all(unix, not(target_os = "android")))))]
    {
        let _ = (data_dir, exe_path, extension_id);
        Err("Browser Native Messaging registration is not supported on this platform.".to_string())
    }
}

// ----------------------------------------------------------------------------
// 12. unregister_native_host
// - Removes browser Native Messaging registrations, manifests, and launcher files.
//
// Args:
//   - data_dir: PassVisor data directory containing generated host files.
//
// Return:
//   - Result<(), String>: `Ok(())` after cleanup.
// ----------------------------------------------------------------------------
pub fn unregister_native_host(data_dir: &Path) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        windows::unregister_native_host(data_dir)
    }
    #[cfg(all(unix, not(target_os = "android")))]
    {
        unix::unregister_native_host(data_dir)
    }
    #[cfg(not(any(target_os = "windows", all(unix, not(target_os = "android")))))]
    {
        let _ = data_dir;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;
    use rusqlite::Connection;
    use crate::crypto::KdfParams;
    use crate::db;
    use crate::models::{CustomField, FieldType, VaultEntry};

    #[test]
    fn test_native_framing_roundtrip_and_limits() {
        let payload = br#"{"type":"ping"}"#;
        let mut buf = Vec::new();
        write_frame(&mut buf, payload).unwrap();
        assert_eq!(&buf[..4], &(payload.len() as u32).to_le_bytes());

        let mut cursor = Cursor::new(buf);
        let decoded = read_frame(&mut cursor).unwrap().unwrap();
        assert_eq!(decoded, payload);
        assert!(read_frame(&mut cursor).unwrap().is_none());

        let mut huge = Vec::new();
        huge.extend_from_slice(&((MAX_NATIVE_MESSAGE_BYTES + 1) as u32).to_le_bytes());
        assert!(read_frame(&mut Cursor::new(huge)).is_err());
    }

    #[test]
    fn test_extension_id_validation_and_manifest() {
        let good = "abcdefghijklmnopabcdefghijklmnop";
        assert_eq!(validate_extension_id(good).unwrap(), good);
        assert!(validate_extension_id("short").is_err());
        assert!(validate_extension_id("zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz").is_err());

        let manifest = build_native_host_manifest(r"C:\App\host.cmd", good);
        assert!(manifest.contains(NATIVE_HOST_NAME));
        assert!(manifest.contains(&format!("chrome-extension://{}/", good)));

        let ff_manifest = build_firefox_native_host_manifest(r"C:\App\host.cmd");
        assert!(ff_manifest.contains(NATIVE_HOST_NAME));
        assert!(ff_manifest.contains(FIREFOX_EXTENSION_ID));
        assert!(ff_manifest.contains("allowed_extensions"));
    }

    #[test]
    fn test_native_update_login_preserves_password_history() {
        let conn = Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        let master_key = [0x44u8; 32];
        db::initialize_vault(&conn, &master_key, &[0x22u8; 16], &KdfParams::default()).unwrap();
        db::create_entry(
            &conn,
            &master_key,
            &VaultEntry {
                id: "upd-1".to_string(),
                title: "Example".to_string(),
                category: "login".to_string(),
                is_favorite: false,
                fields: vec![
                    CustomField {
                        id: "u1".to_string(),
                        label: "Username".to_string(),
                        field_type: FieldType::Text,
                        value: "alice@example.com".to_string(),
                    },
                    CustomField {
                        id: "p1".to_string(),
                        label: "Password".to_string(),
                        field_type: FieldType::Concealed,
                        value: "old-secret-123".to_string(),
                    },
                ],
                notes: None,
                password_history: Vec::new(),
                password_updated_at: None,
                android_packages: Vec::new(),
                categories: Vec::new(),
                template: None,
                icon: None,
                created_at: 100,
                updated_at: 100,
            },
        )
        .unwrap();

        let state = AppState::with_timeout(conn, 300);
        state
            .write_session()
            .unwrap()
            .unlock(zeroize::Zeroizing::new(master_key));

        let req = br#"{"type":"update_login","entry_id":"upd-1","password":"new-secret-456","url":"https://example.com/login"}"#;
        let resp = handle_native_request_json(&state, req, &|| {});
        assert!(resp.ok);
        assert_eq!(resp.entry_id.as_deref(), Some("upd-1"));

        let conn_guard = state.db.lock().unwrap();
        let updated = db::get_entry_by_id(&conn_guard, &master_key, "upd-1")
            .unwrap()
            .unwrap();
        assert_eq!(updated.fields[1].value, "new-secret-456");
        assert_eq!(updated.password_history.len(), 1);
        assert_eq!(updated.password_history[0].value, "old-secret-123");
    }

    #[test]
    fn test_native_request_etld_matching_and_lock_guard() {
        let conn = Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        let master_key = [0x55u8; 32];
        db::initialize_vault(&conn, &master_key, &[0x11u8; 16], &KdfParams::default()).unwrap();
        db::create_entry(
            &conn,
            &master_key,
            &VaultEntry {
                id: "ext-1".to_string(),
                title: "GitHub".to_string(),
                category: "login".to_string(),
                is_favorite: false,
                fields: vec![
                    CustomField {
                        id: "f1".to_string(),
                        label: "Username".to_string(),
                        field_type: FieldType::Text,
                        value: "alice".to_string(),
                    },
                    CustomField {
                        id: "f2".to_string(),
                        label: "Password".to_string(),
                        field_type: FieldType::Concealed,
                        value: "SuperSecret!".to_string(),
                    },
                    CustomField {
                        id: "f3".to_string(),
                        label: "Website".to_string(),
                        field_type: FieldType::Url,
                        value: "https://github.com/login".to_string(),
                    },
                ],
                notes: None,
                password_history: vec![],
                password_updated_at: None,
                android_packages: vec![],
                categories: vec![],
                template: None,
                icon: None,
                created_at: 1000,
                updated_at: 1000,
            },
        )
        .unwrap();

        let state = AppState::with_timeout(conn, 300);

        let locked_resp = handle_native_request_json(
            &state,
            br#"{"type":"get_matches","url":"https://github.com"}"#,
            &|| {},
        );
        assert!(locked_resp.ok);
        assert_eq!(locked_resp.unlocked, Some(false));
        assert!(locked_resp.matches.is_none());

        state
            .write_session()
            .unwrap()
            .unlock(zeroize::Zeroizing::new(master_key));

        let list_resp = handle_native_request_json(
            &state,
            br#"{"type":"get_matches","url":"https://github.com/settings"}"#,
            &|| {},
        );
        assert!(list_resp.ok);
        assert_eq!(list_resp.unlocked, Some(true));
        assert!(list_resp.password.is_none());
        let matches = list_resp.matches.unwrap();
        assert_eq!(matches.len(), 1);
        assert_eq!(matches[0].id, "ext-1");

        let phish_resp = handle_native_request_json(
            &state,
            br#"{"type":"get_credentials","entry_id":"ext-1","url":"https://evil-github.com"}"#,
            &|| {},
        );
        assert!(!phish_resp.ok);

        let downgrade_resp = handle_native_request_json(
            &state,
            br#"{"type":"get_credentials","entry_id":"ext-1","url":"http://github.com"}"#,
            &|| {},
        );
        assert!(!downgrade_resp.ok);

        let cred_resp = handle_native_request_json(
            &state,
            br#"{"type":"get_credentials","entry_id":"ext-1","url":"https://github.com/login"}"#,
            &|| {},
        );
        assert!(cred_resp.ok);
        assert_eq!(cred_resp.username.as_deref().map(String::as_str), Some("alice"));
        assert_eq!(cred_resp.password.as_deref().map(String::as_str), Some("SuperSecret!"));

        let created = handle_native_request_json(
            &state,
            br#"{"type":"create_login","title":"Local App","username":"dev@local","password":"LocalPassword!1","url":"http://localhost:3000/login"}"#,
            &|| {},
        );
        assert!(created.ok);
        let new_id = created.entry_id.unwrap();

        let search = handle_native_request_json(
            &state,
            br#"{"type":"search_entries","query":"local"}"#,
            &|| {},
        );
        assert!(search.ok);
        assert!(search.password.is_none());
        let search_items = search.matches.unwrap();
        assert_eq!(search_items.len(), 1);
        assert_eq!(search_items[0].id, new_id);

        let manual_req = serde_json::json!({
            "type": "get_credentials",
            "entry_id": new_id,
            "url": "https://other.example.com",
            "allow_manual": true
        });
        let manual_resp = handle_native_request_json(
            &state,
            &serde_json::to_vec(&manual_req).unwrap(),
            &|| {},
        );
        assert!(manual_resp.ok);
        assert_eq!(manual_resp.username.as_deref().map(String::as_str), Some("dev@local"));
        assert_eq!(manual_resp.password.as_deref().map(String::as_str), Some("LocalPassword!1"));
    }

    #[test]
    fn test_native_passkey_create_and_get_roundtrip() {
        let conn = Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        let master_key = [0x77u8; 32];
        db::initialize_vault(&conn, &master_key, &[0x11u8; 16], &KdfParams::default()).unwrap();

        let state = AppState::with_timeout(conn, 300);
        state
            .write_session()
            .unwrap()
            .unlock(zeroize::Zeroizing::new(master_key));

        let create_req = serde_json::json!({
            "type": "passkey_create",
            "origin": "https://example.com",
            "rp_id": "example.com",
            "rp_name": "Example",
            "user_handle": "dXNlci0x",
            "user_name": "alice@example.com",
            "user_display_name": "Alice"
        });
        let create_resp = handle_native_request_json(
            &state,
            &serde_json::to_vec(&create_req).unwrap(),
            &|| {},
        );
        assert!(create_resp.ok);
        let pk_create = create_resp.passkey_create.unwrap();
        let entry_id = create_resp.entry_id.unwrap();

        let get_req = serde_json::json!({
            "type": "passkey_get",
            "origin": "https://example.com",
            "rp_id": "example.com",
            "client_data_json": r#"{"type":"webauthn.get","challenge":"abc","origin":"https://example.com"}"#,
            "allow_credentials": [pk_create.credential_id]
        });
        let get_resp = handle_native_request_json(
            &state,
            &serde_json::to_vec(&get_req).unwrap(),
            &|| {},
        );
        assert!(get_resp.ok);
        let assertion = get_resp.passkey_assertion.unwrap();
        assert_eq!(assertion.credential_id, pk_create.credential_id);
        assert!(!assertion.signature.is_empty());

        // Safe summary listing exposes metadata without private key
        let conn_guard = state.db.lock().unwrap();
        let summaries = db::list_entry_passkeys(&conn_guard, &master_key, &entry_id).unwrap();
        assert_eq!(summaries.len(), 1);
        assert!(summaries[0].last_used_at.is_some());
    }
}
