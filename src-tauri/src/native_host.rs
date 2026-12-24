// ============================================================================
// File: native_host.rs
// Description: Desktop Browser Extension Native Messaging bridge (Chrome/Edge/
//              Brave MV3) using 4-byte LE stdin/stdout framing and a local
//              Windows Named Pipe to reach the running PassVisor app without
//              opening any HTTP/TCP port.
// ============================================================================

use std::io::{self, Read, Write};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::autofill::{find_autofill_matches, parse_url_host_and_scheme, search_autofill_entries};
use crate::commands::AppState;
use crate::crypto::totp;
use crate::db;
use crate::models::{CustomField, FieldType, VaultEntry};
use crate::util::{unix_now_secs, uuid_v4};

pub const NATIVE_HOST_NAME: &str = "com.minkwungne.passvisor";
pub const FIREFOX_EXTENSION_ID: &str = "passvisor@minkwungne.com";
pub const MAX_NATIVE_MESSAGE_BYTES: usize = 1024 * 1024; // 1 MiB Chrome limit
pub const NATIVE_HOST_ARG: &str = "--native-host";

/// Incoming request from the Chromium MV3 browser extension.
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

/// Outgoing response envelope returned over Named Pipe / Native Messaging stdout.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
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
    pub username: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub password: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub totp_code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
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

/// Computes a deterministic per-user Named Pipe path on Windows (no PII in pipe name).
pub fn native_pipe_path() -> String {
    // shortcut: uses USERNAME hash instead of Windows SID, upgrade if multi-user hardening is needed
    let user = std::env::var("USERNAME")
        .or_else(|_| std::env::var("USER"))
        .unwrap_or_else(|_| "default".to_string());
    let mut hasher = Sha256::new();
    hasher.update(b"passvisor-nm-pipe|v1|");
    hasher.update(user.as_bytes());
    let digest = hasher.finalize();
    let hex_prefix: String = digest.iter().take(8).map(|b| format!("{:02x}", b)).collect();
    format!(r"\\.\pipe\passvisor-nm-{}", hex_prefix)
}

/// Reads a single 4-byte little-endian length-prefixed JSON frame from `reader`.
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

/// Writes a single 4-byte little-endian length-prefixed JSON frame to `writer`.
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
) -> Result<Vec<crate::autofill::AutofillCredential>, NativeResponse> {
    let master_key = state
        .get_active_session_key()
        .map_err(|_| NativeResponse::locked())?;
    let parsed = parse_url_host_and_scheme(url).ok_or_else(|| NativeResponse::err("INVALID_URL"))?;
    let conn = state
        .db
        .lock()
        .map_err(|_| NativeResponse::err("INTERNAL_ERROR"))?;
    find_autofill_matches(
        &conn,
        &master_key,
        Some(&parsed.host),
        parsed.scheme.as_deref(),
        None,
    )
    .map_err(|_| NativeResponse::err("QUERY_FAILED"))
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
        username: Some(c.username.clone()),
        password: Some(c.password.clone()),
        totp_code: c.totp_code.clone(),
        ..NativeResponse::default()
    }
}

/// Processes a single JSON request against `AppState`, reusing `autofill` eTLD+1 matching.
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
                Err(resp) => return resp,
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
                // Re-verify eTLD+1 & HTTPS anti-downgrade before releasing password material
                let creds = match match_url_entries(state, &url) {
                    Ok(list) => list,
                    Err(resp) => return resp,
                };
                return match creds.iter().find(|c| c.entry_id == entry_id) {
                    Some(c) => cred_response(c),
                    None => NativeResponse::err("ENTRY_NOT_MATCHED"),
                };
            }

            // Explicit manual pick from Search Vault (user already selected the card)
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
                username: Some(username),
                password: Some(password),
                totp_code,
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
                if !clean_url.is_empty() && !entry.fields.iter().any(|f| f.field_type == FieldType::Url) {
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
    }
}

/// Validates a Chromium Extension ID (32 lowercase letters in `[a-p]`).
pub fn validate_extension_id(raw: &str) -> Result<String, String> {
    let id = raw.trim().to_ascii_lowercase();
    if id.len() != 32 || !id.bytes().all(|b| matches!(b, b'a'..=b'p')) {
        return Err("Extension ID must be 32 characters (a-p).".to_string());
    }
    Ok(id)
}

/// Builds the Native Messaging Host JSON manifest string for Chrome/Edge/Brave.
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

/// Builds the Native Messaging Host JSON manifest string for Firefox MV3.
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

/// Helper for `--native-host` proxy: forwards stdin/stdout frames to the running PassVisor app.
#[cfg(target_os = "windows")]
pub fn run_native_host_proxy() {
    use std::fs::OpenOptions;

    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut reader = stdin.lock();
    let mut writer = stdout.lock();
    let pipe_path = native_pipe_path();

    while let Ok(Some(req_bytes)) = read_frame(&mut reader) {
        let resp_bytes = match OpenOptions::new().read(true).write(true).open(&pipe_path) {
            Ok(mut pipe) => {
                let res = write_frame(&mut pipe, &req_bytes).and_then(|_| read_frame(&mut pipe));
                match res {
                    Ok(Some(bytes)) => bytes,
                    _ => serde_json::to_vec(&NativeResponse::err("APP_COMMUNICATION_FAILED"))
                        .unwrap_or_default(),
                }
            }
            Err(_) => {
                serde_json::to_vec(&NativeResponse::err("PASSVISOR_NOT_RUNNING"))
                    .unwrap_or_default()
            }
        };

        if write_frame(&mut writer, &resp_bytes).is_err() {
            break;
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn run_native_host_proxy() {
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

#[cfg(target_os = "windows")]
fn to_wide_null(s: &str) -> Vec<u16> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    OsStr::new(s)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

/// Spawns the background Windows Named Pipe listener serving the `--native-host` proxy.
#[cfg(target_os = "windows")]
pub fn spawn_named_pipe_server(app_handle: tauri::AppHandle) {
    use std::os::windows::io::FromRawHandle;
    use tauri::Manager;
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows::Win32::Storage::FileSystem::{
        FlushFileBuffers, PIPE_ACCESS_DUPLEX,
    };
    use windows::Win32::System::Pipes::{
        ConnectNamedPipe, CreateNamedPipeW, DisconnectNamedPipe,
        PIPE_READMODE_BYTE, PIPE_REJECT_REMOTE_CLIENTS, PIPE_TYPE_BYTE, PIPE_WAIT,
    };

    let pipe_name = native_pipe_path();
    let wide_name = to_wide_null(&pipe_name);

    std::thread::spawn(move || loop {
        let handle = unsafe {
            CreateNamedPipeW(
                PCWSTR(wide_name.as_ptr()),
                PIPE_ACCESS_DUPLEX,
                PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS,
                1,
                64 * 1024,
                64 * 1024,
                0,
                None,
            )
        };
        if handle == INVALID_HANDLE_VALUE {
            std::thread::sleep(std::time::Duration::from_millis(500));
            continue;
        }

        let connected = unsafe { ConnectNamedPipe(handle, None) }.is_ok()
            || unsafe { windows::Win32::Foundation::GetLastError() }
                == windows::Win32::Foundation::ERROR_PIPE_CONNECTED;

        if connected {
            // Borrow raw handle temporarily via File wrapper without double-closing
            let mut file = unsafe { std::fs::File::from_raw_handle(handle.0) };
            if let Ok(Some(req_bytes)) = read_frame(&mut file) {
                let state = app_handle.state::<AppState>();
                let show_handle = app_handle.clone();
                let resp = handle_native_request_json(&state, &req_bytes, &move || {
                    crate::show_main_window(&show_handle);
                });
                if resp.ok && resp.entry_id.is_some() && resp.password.is_none() {
                    let _ = tauri::Emitter::emit(&app_handle, "vault-changed", ());
                }
                if let Ok(resp_bytes) = serde_json::to_vec(&resp) {
                    let _ = write_frame(&mut file, &resp_bytes);
                }
                let _ = unsafe { FlushFileBuffers(handle) };
            }
            // Release File without closing handle so DisconnectNamedPipe + CloseHandle run cleanly
            let raw = std::os::windows::io::IntoRawHandle::into_raw_handle(file);
            let _ = raw;
            let _ = unsafe { DisconnectNamedPipe(handle) };
        }
        let _ = unsafe { CloseHandle(handle) };
    });
}

#[cfg(not(target_os = "windows"))]
pub fn spawn_named_pipe_server(_app_handle: tauri::AppHandle) {}

/// Browser Native Messaging Registry targets supported on Windows.
#[cfg(target_os = "windows")]
const CHROMIUM_REG_KEYS: &[&str] = &[
    r"Software\Google\Chrome\NativeMessagingHosts\com.minkwungne.passvisor",
    r"Software\Microsoft\Edge\NativeMessagingHosts\com.minkwungne.passvisor",
    r"Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\com.minkwungne.passvisor",
];

#[cfg(target_os = "windows")]
const FIREFOX_REG_KEY: &str =
    r"Software\Mozilla\NativeMessagingHosts\com.minkwungne.passvisor";

#[cfg(target_os = "windows")]
fn write_hkcu_default_string(subkey: &str, value: &str) -> Result<(), String> {
    use windows::core::PCWSTR;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegCreateKeyExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_WRITE,
        REG_OPTION_NON_VOLATILE, REG_SZ,
    };

    let wide_val = to_wide_null(value);
    let val_bytes: &[u8] = unsafe {
        std::slice::from_raw_parts(wide_val.as_ptr() as *const u8, wide_val.len() * 2)
    };
    let wide_key = to_wide_null(subkey);
    let mut hkey = HKEY::default();
    let status = unsafe {
        RegCreateKeyExW(
            HKEY_CURRENT_USER,
            PCWSTR(wide_key.as_ptr()),
            Some(0),
            None,
            REG_OPTION_NON_VOLATILE,
            KEY_WRITE,
            None,
            &mut hkey,
            None,
        )
    };
    if status.is_err() {
        return Err(format!("Failed to create registry key: {}", subkey));
    }
    let set_status = unsafe {
        RegSetValueExW(hkey, PCWSTR::null(), Some(0), REG_SZ, Some(val_bytes))
    };
    let _ = unsafe { RegCloseKey(hkey) };
    if set_status.is_err() {
        return Err(format!("Failed to write registry value for: {}", subkey));
    }
    Ok(())
}

#[cfg(target_os = "windows")]
pub fn register_windows_native_host(
    chromium_manifest_path: &str,
    firefox_manifest_path: &str,
) -> Result<(), String> {
    for subkey in CHROMIUM_REG_KEYS {
        write_hkcu_default_string(subkey, chromium_manifest_path)?;
    }
    write_hkcu_default_string(FIREFOX_REG_KEY, firefox_manifest_path)?;
    Ok(())
}

#[cfg(target_os = "windows")]
pub fn unregister_windows_native_host() -> Result<(), String> {
    use windows::core::PCWSTR;
    use windows::Win32::System::Registry::{RegDeleteTreeW, HKEY_CURRENT_USER};

    for subkey in CHROMIUM_REG_KEYS.iter().copied().chain(std::iter::once(FIREFOX_REG_KEY)) {
        let wide_key = to_wide_null(subkey);
        let _ = unsafe { RegDeleteTreeW(HKEY_CURRENT_USER, PCWSTR(wide_key.as_ptr())) };
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;
    use rusqlite::Connection;
    use crate::db;
    use crate::crypto::KdfParams;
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

        // Oversized frame rejected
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
                created_at: 100,
                updated_at: 100,
            },
        )
        .unwrap();

        let state = AppState::with_timeout(conn, 300);
        state.write_session().unwrap().unlock(zeroize::Zeroizing::new(master_key));

        let req = br#"{"type":"update_login","entry_id":"upd-1","password":"new-secret-456","url":"https://example.com/login"}"#;
        let resp = handle_native_request_json(&state, req, &|| {});
        assert!(resp.ok);
        assert_eq!(resp.entry_id.as_deref(), Some("upd-1"));

        let conn_guard = state.db.lock().unwrap();
        let updated = db::get_entry_by_id(&conn_guard, &master_key, "upd-1").unwrap().unwrap();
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
                created_at: 1000,
                updated_at: 1000,
            },
        )
        .unwrap();

        let state = AppState::with_timeout(conn, 300);

        // Locked vault never leaks entries
        let locked_resp = handle_native_request_json(
            &state,
            br#"{"type":"get_matches","url":"https://github.com"}"#,
            &|| {},
        );
        assert!(locked_resp.ok);
        assert_eq!(locked_resp.unlocked, Some(false));
        assert!(locked_resp.matches.is_none());

        // Unlock vault
        state.write_session().unwrap().unlock(zeroize::Zeroizing::new(master_key));

        // Listing returns metadata only (no password)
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

        // Anti-phishing: unrelated domain rejected on get_credentials
        let phish_resp = handle_native_request_json(
            &state,
            br#"{"type":"get_credentials","entry_id":"ext-1","url":"https://evil-github.com"}"#,
            &|| {},
        );
        assert!(!phish_resp.ok);

        // HTTP downgrade rejected when saved URL is HTTPS
        let downgrade_resp = handle_native_request_json(
            &state,
            br#"{"type":"get_credentials","entry_id":"ext-1","url":"http://github.com"}"#,
            &|| {},
        );
        assert!(!downgrade_resp.ok);

        // Valid HTTPS match releases credentials
        let cred_resp = handle_native_request_json(
            &state,
            br#"{"type":"get_credentials","entry_id":"ext-1","url":"https://github.com/login"}"#,
            &|| {},
        );
        assert!(cred_resp.ok);
        assert_eq!(cred_resp.username.as_deref(), Some("alice"));
        assert_eq!(cred_resp.password.as_deref(), Some("SuperSecret!"));

        // Create a new login directly from extension popup
        let created = handle_native_request_json(
            &state,
            br#"{"type":"create_login","title":"Local App","username":"dev@local","password":"LocalPassword!1","url":"http://localhost:3000/login"}"#,
            &|| {},
        );
        assert!(created.ok);
        let new_id = created.entry_id.unwrap();

        // Manual search finds the newly created login without leaking password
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

        // Manual fill flag releases credentials for user-selected entry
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
        assert_eq!(manual_resp.username.as_deref(), Some("dev@local"));
        assert_eq!(manual_resp.password.as_deref(), Some("LocalPassword!1"));
    }
}
