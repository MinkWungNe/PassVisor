// ============================================================================
// File: settings.rs
// Description: Unencrypted application preferences persistence (auto-lock timeout).
// ============================================================================

use rusqlite::{params, Connection, OptionalExtension};

use super::error::DbError;

pub const ALLOWED_AUTO_LOCK_TIMEOUTS_SECS: &[u64] = &[60, 300, 900, 1800];
const SETTING_AUTO_LOCK_TIMEOUT: &str = "auto_lock_timeout_secs";
const SETTING_LOCAL_DEVICE_ID: &str = "local_device_id";

/// Reads saved auto-lock timeout from app_settings, falling back to default_secs.
pub fn get_auto_lock_timeout_secs(conn: &Connection, default_secs: u64) -> Result<u64, DbError> {
    let val_opt: Option<String> = conn
        .query_row(
            "SELECT value FROM app_settings WHERE key = ?1",
            params![SETTING_AUTO_LOCK_TIMEOUT],
            |row| row.get(0),
        )
        .optional()?;

    if let Some(raw) = val_opt {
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
    conn.execute(
        "INSERT INTO app_settings (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![SETTING_AUTO_LOCK_TIMEOUT, secs.to_string()],
    )?;
    Ok(())
}

/// Retrieves the persistent non-PII local device UUID, generating and storing one if absent.
pub fn get_or_create_local_device_id(conn: &Connection) -> Result<String, DbError> {
    let existing: Option<String> = conn
        .query_row(
            "SELECT value FROM app_settings WHERE key = ?1",
            params![SETTING_LOCAL_DEVICE_ID],
            |row| row.get(0),
        )
        .optional()?;

    if let Some(id) = existing {
        if !id.trim().is_empty() {
            return Ok(id);
        }
    }

    let device_id = super::backup::generate_uuid_v4();
    conn.execute(
        "INSERT INTO app_settings (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![SETTING_LOCAL_DEVICE_ID, device_id],
    )?;
    Ok(device_id)
}
