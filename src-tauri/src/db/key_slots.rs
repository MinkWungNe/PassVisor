// ============================================================================
// File: key_slots.rs
// Description: SQLite repository for hardware-wrapped master key slots
//              (`key_slots` table) supporting Windows Hello, Android Biometric,
//              and future key_version revocation.
// ============================================================================

use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};

use crate::util::{unix_now_secs, uuid_v4};
use super::error::DbError;
use super::vault::get_vault_key_version;

/// Persisted row in the `key_slots` table holding an OS-wrapped master key blob.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KeySlotRecord {
    pub id: String,
    pub slot_type: String,
    pub wrapped_key: Vec<u8>,
    pub metadata: String,
    pub key_version: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

// ----------------------------------------------------------------------------
// 1. upsert_key_slot
// - Atomically replaces any existing slot for `slot_type` with a freshly wrapped
//   key bound to `key_version`.
//
// Args:
//   - conn: Active SQLite connection.
//   - slot_type: Platform/mechanism identifier (e.g., "windows_hello", "android_biometric").
//   - wrapped_key: Hardware- or OS-wrapped 32-byte master key ciphertext.
//   - metadata: JSON-serialized non-secret wrapping descriptor.
//   - key_version: Vault key version at the time of wrapping.
//
// Return:
//   - Result<KeySlotRecord, DbError>: Newly persisted key slot record.
// ----------------------------------------------------------------------------
pub fn upsert_key_slot(
    conn: &Connection,
    slot_type: &str,
    wrapped_key: &[u8],
    metadata: &str,
    key_version: i64,
) -> Result<KeySlotRecord, DbError> {
    if slot_type.trim().is_empty() {
        return Err(DbError::InvalidOperation(
            "Key slot type cannot be empty".to_string(),
        ));
    }
    if wrapped_key.is_empty() {
        return Err(DbError::InvalidOperation(
            "Wrapped key payload cannot be empty".to_string(),
        ));
    }

    // Step 1. Replace any prior slot for this slot_type inside an IMMEDIATE transaction
    let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
    tx.execute(
        "DELETE FROM key_slots WHERE slot_type = ?1",
        params![slot_type],
    )?;

    let id = uuid_v4();
    let now = unix_now_secs();
    tx.execute(
        "INSERT INTO key_slots (
             id, slot_type, wrapped_key, metadata, key_version, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
        params![id, slot_type, wrapped_key, metadata, key_version, now],
    )?;

    tx.commit()?;

    Ok(KeySlotRecord {
        id,
        slot_type: slot_type.to_string(),
        wrapped_key: wrapped_key.to_vec(),
        metadata: metadata.to_string(),
        key_version,
        created_at: now,
        updated_at: now,
    })
}

// ----------------------------------------------------------------------------
// 2. get_valid_key_slot
// - Fetches the active slot for `slot_type`, verifying it matches the vault's
//   current `key_version`. Stale slots are automatically deleted and return None.
//
// Args:
//   - conn: Active SQLite connection.
//   - slot_type: Slot type identifier to look up.
//
// Return:
//   - Result<Option<KeySlotRecord>, DbError>: Valid slot or None if absent/stale.
// ----------------------------------------------------------------------------
pub fn get_valid_key_slot(
    conn: &Connection,
    slot_type: &str,
) -> Result<Option<KeySlotRecord>, DbError> {
    let current_key_version = get_vault_key_version(conn)?;

    let mut stmt = conn.prepare(
        "SELECT id, slot_type, wrapped_key, metadata, key_version, created_at, updated_at
         FROM key_slots
         WHERE slot_type = ?1
         ORDER BY updated_at DESC
         LIMIT 1",
    )?;

    let record_opt = stmt
        .query_row(params![slot_type], |row| {
            Ok(KeySlotRecord {
                id: row.get(0)?,
                slot_type: row.get(1)?,
                wrapped_key: row.get(2)?,
                metadata: row.get(3)?,
                key_version: row.get(4)?,
                created_at: row.get(5)?,
                updated_at: row.get(6)?,
            })
        })
        .optional()?;

    match record_opt {
        Some(record) if record.key_version == current_key_version => Ok(Some(record)),
        Some(_) => {
            // Auto-revoke mismatched slot left behind from an earlier key_version
            conn.execute(
                "DELETE FROM key_slots WHERE slot_type = ?1",
                params![slot_type],
            )?;
            Ok(None)
        }
        None => Ok(None),
    }
}

// ----------------------------------------------------------------------------
// 3. has_valid_key_slot
// - Convenience check returning true if a valid, non-stale slot exists.
//
// Args:
//   - conn: Active SQLite connection.
//   - slot_type: Slot type identifier to check.
//
// Return:
//   - Result<bool, DbError>: Whether a valid slot is present.
// ----------------------------------------------------------------------------
pub fn has_valid_key_slot(conn: &Connection, slot_type: &str) -> Result<bool, DbError> {
    Ok(get_valid_key_slot(conn, slot_type)?.is_some())
}

// ----------------------------------------------------------------------------
// 4. delete_key_slot_by_type
// - Deletes all slots matching `slot_type`.
//
// Args:
//   - conn: Active SQLite connection.
//   - slot_type: Slot type identifier to remove.
//
// Return:
//   - Result<bool, DbError>: True if at least one row was removed.
// ----------------------------------------------------------------------------
pub fn delete_key_slot_by_type(conn: &Connection, slot_type: &str) -> Result<bool, DbError> {
    let affected = conn.execute(
        "DELETE FROM key_slots WHERE slot_type = ?1",
        params![slot_type],
    )?;
    Ok(affected > 0)
}

/// Inserts an additional key slot without deleting sibling slots of the same `slot_type`
/// (used for multi-key hardware FIDO2 slots).
pub fn insert_key_slot(
    conn: &Connection,
    id: &str,
    slot_type: &str,
    wrapped_key: &[u8],
    metadata: &str,
    key_version: i64,
) -> Result<KeySlotRecord, DbError> {
    if id.trim().is_empty() || slot_type.trim().is_empty() {
        return Err(DbError::InvalidOperation(
            "Key slot id and type cannot be empty".to_string(),
        ));
    }
    if wrapped_key.is_empty() {
        return Err(DbError::InvalidOperation(
            "Wrapped key payload cannot be empty".to_string(),
        ));
    }

    let now = unix_now_secs();
    conn.execute(
        "INSERT INTO key_slots (
             id, slot_type, wrapped_key, metadata, key_version, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
        params![id, slot_type, wrapped_key, metadata, key_version, now],
    )?;

    Ok(KeySlotRecord {
        id: id.to_string(),
        slot_type: slot_type.to_string(),
        wrapped_key: wrapped_key.to_vec(),
        metadata: metadata.to_string(),
        key_version,
        created_at: now,
        updated_at: now,
    })
}

/// Lists all valid slots for `slot_type` matching the vault's current `key_version`,
/// automatically purging any stale slots left over from previous key versions.
pub fn list_valid_key_slots(
    conn: &Connection,
    slot_type: &str,
) -> Result<Vec<KeySlotRecord>, DbError> {
    let current_key_version = get_vault_key_version(conn)?;
    conn.execute(
        "DELETE FROM key_slots WHERE slot_type = ?1 AND key_version != ?2",
        params![slot_type, current_key_version],
    )?;

    let mut stmt = conn.prepare(
        "SELECT id, slot_type, wrapped_key, metadata, key_version, created_at, updated_at
         FROM key_slots
         WHERE slot_type = ?1 AND key_version = ?2
         ORDER BY created_at ASC",
    )?;
    let rows = stmt.query_map(params![slot_type, current_key_version], |row| {
        Ok(KeySlotRecord {
            id: row.get(0)?,
            slot_type: row.get(1)?,
            wrapped_key: row.get(2)?,
            metadata: row.get(3)?,
            key_version: row.get(4)?,
            created_at: row.get(5)?,
            updated_at: row.get(6)?,
        })
    })?;

    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

/// Deletes a single key slot identified by `id` and `slot_type`.
pub fn delete_key_slot_by_id(
    conn: &Connection,
    id: &str,
    slot_type: &str,
) -> Result<bool, DbError> {
    let affected = conn.execute(
        "DELETE FROM key_slots WHERE id = ?1 AND slot_type = ?2",
        params![id, slot_type],
    )?;
    Ok(affected > 0)
}
