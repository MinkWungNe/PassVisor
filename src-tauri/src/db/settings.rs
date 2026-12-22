// ============================================================================
// File: settings.rs
// Description: Unencrypted application preferences persistence (app_settings).
// ============================================================================

use rusqlite::{params, Connection, OptionalExtension};

use super::error::DbError;

pub const ALLOWED_AUTO_LOCK_TIMEOUTS_SECS: &[u64] = &[60, 300, 900, 1800];
const SETTING_AUTO_LOCK_TIMEOUT: &str = "auto_lock_timeout_secs";
const SETTING_LOCAL_DEVICE_ID: &str = "local_device_id";
const SETTING_MINIMIZE_TO_TRAY: &str = "minimize_to_tray";

/// Reads a raw string value from `app_settings`.
pub fn get_setting(conn: &Connection, key: &str) -> Result<Option<String>, DbError> {
    Ok(conn
        .query_row(
            "SELECT value FROM app_settings WHERE key = ?1",
            params![key],
            |row| row.get(0),
        )
        .optional()?)
}

/// Inserts or updates a raw string value in `app_settings`.
pub fn set_setting(conn: &Connection, key: &str, value: &str) -> Result<(), DbError> {
    conn.execute(
        "INSERT INTO app_settings (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )?;
    Ok(())
}

/// Reads saved auto-lock timeout from app_settings, falling back to default_secs.
pub fn get_auto_lock_timeout_secs(conn: &Connection, default_secs: u64) -> Result<u64, DbError> {
    if let Some(raw) = get_setting(conn, SETTING_AUTO_LOCK_TIMEOUT)? {
        if let Ok(secs) = raw.parse::<u64>() {
            if ALLOWED_AUTO_LOCK_TIMEOUTS_SECS.contains(&secs) {
                return Ok(secs);
            }
        }
    }
    Ok(default_secs)
}

/// Persists user-configured auto-lock timeout into app_settings.
pub fn set_auto_lock_timeout_secs(conn: &Connection, secs: u64) -> Result<(), DbError> {
    set_setting(conn, SETTING_AUTO_LOCK_TIMEOUT, &secs.to_string())
}

/// Retrieves the persistent non-PII local device UUID, generating and storing one if absent.
pub fn get_or_create_local_device_id(conn: &Connection) -> Result<String, DbError> {
    if let Some(id) = get_setting(conn, SETTING_LOCAL_DEVICE_ID)? {
        if !id.trim().is_empty() {
            return Ok(id);
        }
    }

    let device_id = crate::util::uuid_v4();
    set_setting(conn, SETTING_LOCAL_DEVICE_ID, &device_id)?;
    Ok(device_id)
}

/// Reads whether closing the desktop window minimizes PassVisor to the system tray.
pub fn get_minimize_to_tray(conn: &Connection) -> Result<bool, DbError> {
    Ok(matches!(
        get_setting(conn, SETTING_MINIMIZE_TO_TRAY)?.as_deref(),
        Some("1") | Some("true")
    ))
}

/// Persists the desktop minimize-to-tray preference into app_settings.
pub fn set_minimize_to_tray(conn: &Connection, enabled: bool) -> Result<(), DbError> {
    set_setting(conn, SETTING_MINIMIZE_TO_TRAY, if enabled { "1" } else { "0" })
}
