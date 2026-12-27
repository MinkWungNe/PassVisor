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

// ----------------------------------------------------------------------------
// 1. get_setting
// - Reads a raw string value from the `app_settings` table by key.
//
// Args:
//   - conn: Active SQLite connection.
//   - key: Setting key identifier.
//
// Return:
//   - Result<Option<String>, DbError>: Stored value if present, or None.
// ----------------------------------------------------------------------------
pub fn get_setting(conn: &Connection, key: &str) -> Result<Option<String>, DbError> {
    Ok(conn
        .query_row(
            "SELECT value FROM app_settings WHERE key = ?1",
            params![key],
            |row| row.get(0),
        )
        .optional()?)
}

// ----------------------------------------------------------------------------
// 2. set_setting
// - Inserts or updates a raw string value in the `app_settings` table.
//
// Args:
//   - conn: Active SQLite connection.
//   - key: Setting key identifier.
//   - value: Raw string value to persist.
//
// Return:
//   - Result<(), DbError>: Unit result on successful upsert.
// ----------------------------------------------------------------------------
pub fn set_setting(conn: &Connection, key: &str, value: &str) -> Result<(), DbError> {
    conn.execute(
        "INSERT INTO app_settings (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )?;
    Ok(())
}

// ----------------------------------------------------------------------------
// 3. get_auto_lock_timeout_secs
// - Reads the validated auto-lock timeout from `app_settings`, falling back
//   to `default_secs` when absent or outside the allowed list.
//
// Args:
//   - conn: Active SQLite connection.
//   - default_secs: Fallback timeout in seconds.
//
// Return:
//   - Result<u64, DbError>: Validated auto-lock timeout in seconds.
// ----------------------------------------------------------------------------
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

// ----------------------------------------------------------------------------
// 4. set_auto_lock_timeout_secs
// - Persists the user-configured auto-lock timeout into `app_settings`.
//
// Args:
//   - conn: Active SQLite connection.
//   - secs: Auto-lock timeout duration in seconds.
//
// Return:
//   - Result<(), DbError>: Unit result on success.
// ----------------------------------------------------------------------------
pub fn set_auto_lock_timeout_secs(conn: &Connection, secs: u64) -> Result<(), DbError> {
    set_setting(conn, SETTING_AUTO_LOCK_TIMEOUT, &secs.to_string())
}

// ----------------------------------------------------------------------------
// 5. get_or_create_local_device_id
// - Retrieves the persistent non-PII local device UUID, generating and saving
//   a new UUID v4 if none exists.
//
// Args:
//   - conn: Active SQLite connection.
//
// Return:
//   - Result<String, DbError>: Persistent local device identifier.
// ----------------------------------------------------------------------------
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

// ----------------------------------------------------------------------------
// 6. get_minimize_to_tray
// - Reads whether closing the desktop window minimizes PassVisor to the tray.
//
// Args:
//   - conn: Active SQLite connection.
//
// Return:
//   - Result<bool, DbError>: True if minimize-to-tray is enabled.
// ----------------------------------------------------------------------------
pub fn get_minimize_to_tray(conn: &Connection) -> Result<bool, DbError> {
    Ok(matches!(
        get_setting(conn, SETTING_MINIMIZE_TO_TRAY)?.as_deref(),
        Some("1") | Some("true")
    ))
}

// ----------------------------------------------------------------------------
// 7. set_minimize_to_tray
// - Persists the desktop minimize-to-tray preference into `app_settings`.
//
// Args:
//   - conn: Active SQLite connection.
//   - enabled: Whether closing the window should minimize to the system tray.
//
// Return:
//   - Result<(), DbError>: Unit result on success.
// ----------------------------------------------------------------------------
pub fn set_minimize_to_tray(conn: &Connection, enabled: bool) -> Result<(), DbError> {
    set_setting(conn, SETTING_MINIMIZE_TO_TRAY, if enabled { "1" } else { "0" })
}
