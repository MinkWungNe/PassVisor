// ============================================================================
// File: sync.rs
// Description: Local SQLite persistence for encrypted BYOS sync configuration,
//              cursor tracking, dirty-row queries, and revision-safe clearing.
// ============================================================================

use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

use crate::crypto::cipher;
use super::error::DbError;

// ----------------------------------------------------------------------------
// Sync Provider Types & Encrypted Configuration Models
// ----------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SyncProviderType {
    None,
    LocalFolder,
    WebDav,
    GDrive,
    S3Compatible,
    OneDrive,
}

impl SyncProviderType {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::None => "none",
            Self::LocalFolder => "local_folder",
            Self::WebDav => "web_dav",
            Self::GDrive => "g_drive",
            Self::S3Compatible => "s3_compatible",
            Self::OneDrive => "one_drive",
        }
    }

    pub fn from_db_str(raw: &str) -> Self {
        match raw.trim().to_lowercase().as_str() {
            "local_folder" => Self::LocalFolder,
            "webdav" | "web_dav" => Self::WebDav,
            "gdrive" | "g_drive" => Self::GDrive,
            "s3" | "s3_compatible" => Self::S3Compatible,
            "onedrive" | "one_drive" => Self::OneDrive,
            _ => Self::None,
        }
    }
}

/// Encrypted BYOS provider configuration stored inside `sync_state.encrypted_config`.
#[derive(Clone, Serialize, Deserialize, PartialEq, Eq, Zeroize, ZeroizeOnDrop)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum SyncConfig {
    LocalFolder {
        folder_path: String,
    },
    WebDav {
        url: String,
        username: String,
        password: String,
    },
    GDrive {
        access_token: String,
        refresh_token: String,
        expires_at: i64,
        client_id: String,
        client_secret: Option<String>,
        account_email: Option<String>,
    },
    S3Compatible {
        endpoint: String,
        region: String,
        bucket: String,
        #[serde(default)]
        prefix: Option<String>,
        access_key_id: String,
        secret_access_key: String,
        #[serde(default)]
        force_path_style: bool,
    },
    OneDrive {
        access_token: String,
        refresh_token: String,
        expires_at: i64,
        client_id: String,
        account_email: Option<String>,
    },
}

impl std::fmt::Debug for SyncConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::LocalFolder { folder_path } => f
                .debug_struct("SyncConfig::LocalFolder")
                .field("folder_path", folder_path)
                .finish(),
            Self::WebDav { url, username, .. } => f
                .debug_struct("SyncConfig::WebDav")
                .field("url", url)
                .field("username", username)
                .field("password", &"[REDACTED]")
                .finish(),
            Self::GDrive {
                expires_at,
                account_email,
                ..
            } => f
                .debug_struct("SyncConfig::GDrive")
                .field("expires_at", expires_at)
                .field("account_email", account_email)
                .field("tokens", &"[REDACTED]")
                .finish(),
            Self::S3Compatible {
                endpoint,
                region,
                bucket,
                prefix,
                force_path_style,
                ..
            } => f
                .debug_struct("SyncConfig::S3Compatible")
                .field("endpoint", endpoint)
                .field("region", region)
                .field("bucket", bucket)
                .field("prefix", prefix)
                .field("force_path_style", force_path_style)
                .field("credentials", &"[REDACTED]")
                .finish(),
            Self::OneDrive {
                expires_at,
                account_email,
                ..
            } => f
                .debug_struct("SyncConfig::OneDrive")
                .field("expires_at", expires_at)
                .field("account_email", account_email)
                .field("tokens", &"[REDACTED]")
                .finish(),
        }
    }
}

impl SyncConfig {
    pub fn provider_type(&self) -> SyncProviderType {
        match self {
            Self::LocalFolder { .. } => SyncProviderType::LocalFolder,
            Self::WebDav { .. } => SyncProviderType::WebDav,
            Self::GDrive { .. } => SyncProviderType::GDrive,
            Self::S3Compatible { .. } => SyncProviderType::S3Compatible,
            Self::OneDrive { .. } => SyncProviderType::OneDrive,
        }
    }

    /// Returns a non-secret, human-readable label safe to expose across Tauri IPC.
    pub fn public_label(&self) -> String {
        match self {
            Self::LocalFolder { folder_path } => folder_path.clone(),
            Self::WebDav { url, .. } => sanitize_url_for_display(url),
            Self::GDrive { account_email, .. } => account_email
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or("Google Drive")
                .to_string(),
            Self::S3Compatible {
                endpoint, bucket, ..
            } => format!("{} ({})", bucket.trim(), sanitize_url_for_display(endpoint)),
            Self::OneDrive { account_email, .. } => account_email
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or("OneDrive")
                .to_string(),
        }
    }
}

fn sanitize_url_for_display(raw: &str) -> String {
    let trimmed = raw.trim();
    if let Some(scheme_idx) = trimmed.find("://") {
        let scheme = &trimmed[..scheme_idx + 3];
        let rest = &trimmed[scheme_idx + 3..];
        let without_creds = match rest.find('@') {
            Some(at_idx) => &rest[at_idx + 1..],
            None => rest,
        };
        format!("{}{}", scheme, without_creds)
    } else {
        trimmed.to_string()
    }
}

/// Non-secret local sync cursor & state persisted in SQLite `sync_state`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SyncStateRecord {
    pub provider_type: SyncProviderType,
    pub last_checkpoint_id: Option<String>,
    pub last_checkpoint_seq: u64,
    pub last_synced_at: Option<i64>,
    pub applied_deltas: Vec<String>,
    pub last_error: Option<String>,
    pub local_delta_seq: u64,
}

impl Default for SyncStateRecord {
    fn default() -> Self {
        Self {
            provider_type: SyncProviderType::None,
            last_checkpoint_id: None,
            last_checkpoint_seq: 0,
            last_synced_at: None,
            applied_deltas: Vec::new(),
            last_error: None,
            local_delta_seq: 0,
        }
    }
}

/// Full local SQLite `entries` row used by the sync engine and merge logic.
#[derive(Clone, Zeroize, ZeroizeOnDrop)]
pub struct RawEntryRow {
    #[zeroize(skip)]
    pub id: String,
    pub title: String,
    #[zeroize(skip)]
    pub category: String,
    #[zeroize(skip)]
    pub is_favorite: bool,
    pub encrypted_data: Vec<u8>,
    #[zeroize(skip)]
    pub created_at: i64,
    #[zeroize(skip)]
    pub updated_at: i64,
    #[zeroize(skip)]
    pub deleted_at: Option<i64>,
    #[zeroize(skip)]
    pub purged_at: Option<i64>,
    #[zeroize(skip)]
    pub revision: i64,
    #[zeroize(skip)]
    pub updated_by: String,
    #[zeroize(skip)]
    pub sync_dirty: bool,
}

/// Full local SQLite `categories` row used by the sync engine and merge logic.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RawCategoryRow {
    pub id: String,
    pub name: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub deleted_at: Option<i64>,
    pub revision: i64,
    pub updated_by: String,
    pub sync_dirty: bool,
}

// ----------------------------------------------------------------------------
// Sync State & Encrypted Configuration Persistence
// ----------------------------------------------------------------------------

// ----------------------------------------------------------------------------
// 1. get_sync_state
// - Reads the current `sync_state` cursor metadata without exposing secrets.
//
// Args:
//   - conn: Active SQLite connection.
//
// Return:
//   - Result<SyncStateRecord, DbError>: Persisted sync cursor state or default.
// ----------------------------------------------------------------------------
pub fn get_sync_state(conn: &Connection) -> Result<SyncStateRecord, DbError> {
    let row_opt = conn
        .query_row(
            "SELECT provider_type, last_checkpoint_id, last_checkpoint_seq,
                    last_synced_at, applied_deltas_json, last_error, local_delta_seq
             FROM sync_state
             WHERE id = 1",
            [],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, Option<String>>(1)?,
                    row.get::<_, i64>(2)?,
                    row.get::<_, Option<i64>>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, Option<String>>(5)?,
                    row.get::<_, i64>(6)?,
                ))
            },
        )
        .optional()?;

    let Some((
        provider_raw,
        last_checkpoint_id,
        last_checkpoint_seq,
        last_synced_at,
        applied_deltas_json,
        last_error,
        local_delta_seq,
    )) = row_opt
    else {
        return Ok(SyncStateRecord::default());
    };

    let applied_deltas: Vec<String> = serde_json::from_str(&applied_deltas_json).unwrap_or_default();

    Ok(SyncStateRecord {
        provider_type: SyncProviderType::from_db_str(&provider_raw),
        last_checkpoint_id,
        last_checkpoint_seq: last_checkpoint_seq.max(0) as u64,
        last_synced_at,
        applied_deltas,
        last_error,
        local_delta_seq: local_delta_seq.max(0) as u64,
    })
}

// ----------------------------------------------------------------------------
// 2. get_decrypted_sync_config
// - Decrypts the configured `SyncConfig` from `sync_state.encrypted_config`
//   into zeroized memory.
//
// Args:
//   - conn: Active SQLite connection.
//   - master_key: Active 32-byte vault master key.
//
// Return:
//   - Result<Option<Zeroizing<SyncConfig>>, DbError>: Decrypted config or None.
// ----------------------------------------------------------------------------
pub fn get_decrypted_sync_config(
    conn: &Connection,
    master_key: &[u8; 32],
) -> Result<Option<Zeroizing<SyncConfig>>, DbError> {
    let blob_opt: Option<Option<Vec<u8>>> = conn
        .query_row(
            "SELECT encrypted_config FROM sync_state WHERE id = 1",
            [],
            |row| row.get(0),
        )
        .optional()?;

    let Some(Some(blob)) = blob_opt else {
        return Ok(None);
    };
    if blob.is_empty() {
        return Ok(None);
    }

    let plaintext = cipher::decrypt(master_key, &blob)?;
    let config: SyncConfig = serde_json::from_slice(&plaintext)?;
    Ok(Some(Zeroizing::new(config)))
}

// ----------------------------------------------------------------------------
// 3. save_sync_config
// - Encrypts and persists `SyncConfig`, resetting cursors and marking all
//   local rows dirty if the sync provider target changes.
//
// Args:
//   - conn: Active SQLite connection.
//   - master_key: Active 32-byte vault master key.
//   - config: Provider configuration to encrypt and store.
//
// Return:
//   - Result<(), DbError>: Unit result on success.
// ----------------------------------------------------------------------------
pub fn save_sync_config(
    conn: &Connection,
    master_key: &[u8; 32],
    config: &SyncConfig,
) -> Result<(), DbError> {
    let plaintext = Zeroizing::new(serde_json::to_vec(config)?);
    let encrypted_blob = cipher::encrypt(master_key, &plaintext)?;
    let new_type = config.provider_type();

    let prev_config = get_decrypted_sync_config(conn, master_key).ok().flatten();
    let target_changed = match prev_config {
        Some(prev) => match (&*prev, config) {
            (
                SyncConfig::LocalFolder { folder_path: a },
                SyncConfig::LocalFolder { folder_path: b },
            ) => a != b,
            (SyncConfig::WebDav { url: a, username: ua, .. }, SyncConfig::WebDav { url: b, username: ub, .. }) => {
                a != b || ua != ub
            }
            (SyncConfig::GDrive { account_email: a, .. }, SyncConfig::GDrive { account_email: b, .. }) => {
                a != b
            }
            (
                SyncConfig::OneDrive { account_email: a, .. },
                SyncConfig::OneDrive { account_email: b, .. },
            ) => !(a.is_some() && a == b),
            (
                SyncConfig::S3Compatible {
                    endpoint: ea,
                    region: ra,
                    bucket: ba,
                    prefix: pa,
                    force_path_style: fa,
                    ..
                },
                SyncConfig::S3Compatible {
                    endpoint: eb,
                    region: rb,
                    bucket: bb,
                    prefix: pb,
                    force_path_style: fb,
                    ..
                },
            ) => ea != eb || ra != rb || ba != bb || pa != pb || fa != fb,
            _ => true,
        },
        None => true,
    };

    let apply_sql = |c: &Connection| -> Result<(), DbError> {
        if target_changed {
            c.execute(
                "INSERT INTO sync_state (
                     id, provider_type, encrypted_config, last_checkpoint_id,
                     last_checkpoint_seq, last_synced_at, applied_deltas_json,
                     last_error, local_delta_seq
                 )
                 VALUES (1, ?1, ?2, NULL, 0, NULL, '[]', NULL, 0)
                 ON CONFLICT(id) DO UPDATE SET
                     provider_type = excluded.provider_type,
                     encrypted_config = excluded.encrypted_config,
                     last_checkpoint_id = NULL,
                     last_checkpoint_seq = 0,
                     last_synced_at = NULL,
                     applied_deltas_json = '[]',
                     last_error = NULL,
                     local_delta_seq = 0",
                params![new_type.as_str(), encrypted_blob],
            )?;
            // Mark all local rows dirty so the new provider receives the full state if empty
            c.execute("UPDATE entries SET sync_dirty = 1", [])?;
            c.execute("UPDATE categories SET sync_dirty = 1", [])?;
            c.execute("UPDATE attachments SET sync_dirty = 1", [])?;
        } else {
            c.execute(
                "INSERT INTO sync_state (id, provider_type, encrypted_config, last_error)
                 VALUES (1, ?1, ?2, NULL)
                 ON CONFLICT(id) DO UPDATE SET
                     provider_type = excluded.provider_type,
                     encrypted_config = excluded.encrypted_config,
                     last_error = NULL",
                params![new_type.as_str(), encrypted_blob],
            )?;
        }
        Ok(())
    };

    if conn.is_autocommit() {
        let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
        apply_sql(&tx)?;
        tx.commit()?;
    } else {
        apply_sql(conn)?;
    }

    Ok(())
}

// ----------------------------------------------------------------------------
// 4. update_encrypted_sync_config
// - Updates only the encrypted provider config in place without resetting
//   sync cursors (e.g., after silent OAuth token refresh).
//
// Args:
//   - conn: Active SQLite connection.
//   - master_key: Active 32-byte vault master key.
//   - config: Updated provider configuration to encrypt and persist.
//
// Return:
//   - Result<(), DbError>: Unit result on success.
// ----------------------------------------------------------------------------
pub fn update_encrypted_sync_config(
    conn: &Connection,
    master_key: &[u8; 32],
    config: &SyncConfig,
) -> Result<(), DbError> {
    let plaintext = Zeroizing::new(serde_json::to_vec(config)?);
    let encrypted_blob = cipher::encrypt(master_key, &plaintext)?;
    conn.execute(
        "UPDATE sync_state SET provider_type = ?1, encrypted_config = ?2 WHERE id = 1",
        params![config.provider_type().as_str(), encrypted_blob],
    )?;
    Ok(())
}

// ----------------------------------------------------------------------------
// 5. clear_sync_state
// - Disconnects BYOS sync locally by deleting the `sync_state` row.
//
// Args:
//   - conn: Active SQLite connection.
//
// Return:
//   - Result<(), DbError>: Unit result on success.
// ----------------------------------------------------------------------------
pub fn clear_sync_state(conn: &Connection) -> Result<(), DbError> {
    conn.execute("DELETE FROM sync_state WHERE id = 1", [])?;
    Ok(())
}

// ----------------------------------------------------------------------------
// 6. record_sync_success
// - Updates `sync_state` cursors and clears `last_error` after a completed
//   sync cycle.
//
// Args:
//   - conn: Active SQLite connection.
//   - last_checkpoint_id: Latest applied or written checkpoint identifier.
//   - last_checkpoint_seq: Monotonic checkpoint sequence number.
//   - applied_deltas: List of delta filenames already applied locally.
//   - local_delta_seq: Next local delta sequence counter.
//   - synced_at: Unix timestamp in seconds when sync completed.
//
// Return:
//   - Result<(), DbError>: Unit result on success.
// ----------------------------------------------------------------------------
pub fn record_sync_success(
    conn: &Connection,
    last_checkpoint_id: Option<&str>,
    last_checkpoint_seq: u64,
    applied_deltas: &[String],
    local_delta_seq: u64,
    synced_at: i64,
) -> Result<(), DbError> {
    let deltas_json = serde_json::to_string(applied_deltas)?;
    conn.execute(
        "UPDATE sync_state
         SET last_checkpoint_id = ?1,
             last_checkpoint_seq = ?2,
             last_synced_at = ?3,
             applied_deltas_json = ?4,
             last_error = NULL,
             local_delta_seq = ?5
         WHERE id = 1",
        params![
            last_checkpoint_id,
            last_checkpoint_seq as i64,
            synced_at,
            deltas_json,
            local_delta_seq as i64
        ],
    )?;
    Ok(())
}

// ----------------------------------------------------------------------------
// 7. record_sync_error
// - Persists a non-secret sync failure summary in `sync_state.last_error`.
//
// Args:
//   - conn: Active SQLite connection.
//   - error_msg: Redacted human-readable error message.
//
// Return:
//   - Result<(), DbError>: Unit result on success.
// ----------------------------------------------------------------------------
pub fn record_sync_error(conn: &Connection, error_msg: &str) -> Result<(), DbError> {
    conn.execute(
        "UPDATE sync_state SET last_error = ?1 WHERE id = 1",
        params![error_msg],
    )?;
    Ok(())
}

// ----------------------------------------------------------------------------
// Dirty-Row Queries & Revision-Safe Clearing
// ----------------------------------------------------------------------------

// ----------------------------------------------------------------------------
// 8. count_pending_changes
// - Counts total local entries, categories, and attachments still marked
//   `sync_dirty = 1` awaiting upload.
//
// Args:
//   - conn: Active SQLite connection.
//
// Return:
//   - Result<usize, DbError>: Total number of pending dirty rows.
// ----------------------------------------------------------------------------
pub fn count_pending_changes(conn: &Connection) -> Result<usize, DbError> {
    let dirty_entries: i64 = conn.query_row(
        "SELECT COUNT(*) FROM entries WHERE sync_dirty = 1",
        [],
        |row| row.get(0),
    )?;
    let dirty_categories: i64 = conn.query_row(
        "SELECT COUNT(*) FROM categories WHERE sync_dirty = 1",
        [],
        |row| row.get(0),
    )?;
    let dirty_attachments: i64 = conn.query_row(
        "SELECT COUNT(*) FROM attachments WHERE sync_dirty = 1",
        [],
        |row| row.get(0),
    )?;
    Ok((dirty_entries.max(0) + dirty_categories.max(0) + dirty_attachments.max(0)) as usize)
}

fn query_entries(conn: &Connection, only_dirty: bool) -> Result<Vec<RawEntryRow>, DbError> {
    let sql = if only_dirty {
        "SELECT id, title, category, is_favorite, encrypted_data,
                created_at, updated_at, deleted_at, purged_at,
                revision, updated_by, sync_dirty
         FROM entries
         WHERE sync_dirty = 1"
    } else {
        "SELECT id, title, category, is_favorite, encrypted_data,
                created_at, updated_at, deleted_at, purged_at,
                revision, updated_by, sync_dirty
         FROM entries"
    };

    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map([], |row| {
        Ok(RawEntryRow {
            id: row.get(0)?,
            title: row.get(1)?,
            category: row.get(2)?,
            is_favorite: row.get::<_, i64>(3)? == 1,
            encrypted_data: row.get(4)?,
            created_at: row.get(5)?,
            updated_at: row.get(6)?,
            deleted_at: row.get(7)?,
            purged_at: row.get(8)?,
            revision: row.get(9)?,
            updated_by: row.get(10)?,
            sync_dirty: row.get::<_, i64>(11)? == 1,
        })
    })?;

    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

fn query_categories(conn: &Connection, only_dirty: bool) -> Result<Vec<RawCategoryRow>, DbError> {
    let sql = if only_dirty {
        "SELECT id, name, created_at, updated_at, deleted_at, revision, updated_by, sync_dirty
         FROM categories
         WHERE sync_dirty = 1"
    } else {
        "SELECT id, name, created_at, updated_at, deleted_at, revision, updated_by, sync_dirty
         FROM categories"
    };

    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map([], |row| {
        Ok(RawCategoryRow {
            id: row.get(0)?,
            name: row.get(1)?,
            created_at: row.get(2)?,
            updated_at: row.get(3)?,
            deleted_at: row.get(4)?,
            revision: row.get(5)?,
            updated_by: row.get(6)?,
            sync_dirty: row.get::<_, i64>(7)? == 1,
        })
    })?;

    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

// ----------------------------------------------------------------------------
// 9. list_dirty_entries
// - Lists all local entry rows with `sync_dirty = 1` awaiting sync upload.
//
// Args:
//   - conn: Active SQLite connection.
//
// Return:
//   - Result<Vec<RawEntryRow>, DbError>: Dirty entry rows.
// ----------------------------------------------------------------------------
pub fn list_dirty_entries(conn: &Connection) -> Result<Vec<RawEntryRow>, DbError> {
    query_entries(conn, true)
}

// ----------------------------------------------------------------------------
// 10. list_all_entries
// - Lists all local entry rows (including tombstones) for full checkpoints.
//
// Args:
//   - conn: Active SQLite connection.
//
// Return:
//   - Result<Vec<RawEntryRow>, DbError>: Complete list of local entry rows.
// ----------------------------------------------------------------------------
pub fn list_all_entries(conn: &Connection) -> Result<Vec<RawEntryRow>, DbError> {
    query_entries(conn, false)
}

// ----------------------------------------------------------------------------
// 11. list_dirty_categories
// - Lists all local category rows with `sync_dirty = 1` awaiting sync upload.
//
// Args:
//   - conn: Active SQLite connection.
//
// Return:
//   - Result<Vec<RawCategoryRow>, DbError>: Dirty category rows.
// ----------------------------------------------------------------------------
pub fn list_dirty_categories(conn: &Connection) -> Result<Vec<RawCategoryRow>, DbError> {
    query_categories(conn, true)
}

// ----------------------------------------------------------------------------
// 12. list_all_categories
// - Lists all local category rows (including tombstones) for full checkpoints.
//
// Args:
//   - conn: Active SQLite connection.
//
// Return:
//   - Result<Vec<RawCategoryRow>, DbError>: Complete list of category rows.
// ----------------------------------------------------------------------------
pub fn list_all_categories(conn: &Connection) -> Result<Vec<RawCategoryRow>, DbError> {
    query_categories(conn, false)
}

// ----------------------------------------------------------------------------
// 13. mark_synced_revisions
// - Clears `sync_dirty = 0` only for rows whose `revision` still matches what
//   was uploaded, preventing concurrent local edits from losing dirty state.
//
// Args:
//   - conn: Active SQLite connection.
//   - entry_revs: Slice of `(entry_id, revision)` pairs uploaded to remote.
//   - cat_revs: Slice of `(category_id, revision)` pairs uploaded to remote.
//
// Return:
//   - Result<(), DbError>: Unit result on commit.
// ----------------------------------------------------------------------------
pub fn mark_synced_revisions(
    conn: &Connection,
    entry_revs: &[(String, i64)],
    cat_revs: &[(String, i64)],
) -> Result<(), DbError> {
    let tx = conn.unchecked_transaction()?;
    {
        let mut entry_stmt = tx.prepare(
            "UPDATE entries SET sync_dirty = 0 WHERE id = ?1 AND revision = ?2",
        )?;
        for (id, rev) in entry_revs {
            entry_stmt.execute(params![id, rev])?;
        }

        let mut cat_stmt = tx.prepare(
            "UPDATE categories SET sync_dirty = 0 WHERE id = ?1 AND revision = ?2",
        )?;
        for (id, rev) in cat_revs {
            cat_stmt.execute(params![id, rev])?;
        }
    }
    tx.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{
        add_entry_attachment, create_category, create_entry, init_schema, list_dirty_attachments,
        mark_synced_attachment_revisions,
    };
    use crate::models::VaultEntry;

    #[test]
    fn test_save_sync_config_marks_entries_categories_and_attachments_dirty() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let key = [0x33u8; 32];

        let cat = create_category(&conn, "Work").unwrap();
        let mut entry = VaultEntry::default();
        entry.id = "e-sync-1".to_string();
        entry.title = "Dummy".to_string();
        entry.category = "login".to_string();
        entry.created_at = 100;
        entry.updated_at = 100;
        create_entry(&conn, &key, &entry).unwrap();
        let att = add_entry_attachment(&conn, &key, &entry.id, "doc.txt", None, b"hello").unwrap();

        // Clear dirty flags as if previously synced
        mark_synced_revisions(&conn, &[(entry.id.clone(), 1)], &[(cat.id.clone(), 1)]).unwrap();
        mark_synced_attachment_revisions(&conn, &[(att.id.clone(), 1)]).unwrap();
        assert_eq!(count_pending_changes(&conn).unwrap(), 0);

        // Switching sync target must atomically mark entries, categories, AND attachments dirty
        let cfg = SyncConfig::LocalFolder {
            folder_path: "/tmp/dummy-sync-target".to_string(),
        };
        save_sync_config(&conn, &key, &cfg).unwrap();
        assert_eq!(list_dirty_entries(&conn).unwrap().len(), 1);
        assert_eq!(list_dirty_categories(&conn).unwrap().len(), 1);
        assert_eq!(list_dirty_attachments(&conn).unwrap().len(), 1);
    }

    #[test]
    fn test_save_sync_config_onedrive_same_account_preserves_cursors_and_dirty_state() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let key = [0x44u8; 32];

        let mut entry = VaultEntry::default();
        entry.id = "e-od-1".to_string();
        entry.title = "OneDrive Item".to_string();
        entry.category = "login".to_string();
        entry.created_at = 100;
        entry.updated_at = 100;
        create_entry(&conn, &key, &entry).unwrap();

        let cfg1 = SyncConfig::OneDrive {
            access_token: "DUMMY_OLD_ACCESS".to_string(),
            refresh_token: "DUMMY_OLD_REFRESH".to_string(),
            expires_at: 1000,
            client_id: "dummy-cid".to_string(),
            account_email: Some("alice@example.test".to_string()),
        };
        save_sync_config(&conn, &key, &cfg1).unwrap();
        mark_synced_revisions(&conn, &[(entry.id.clone(), 1)], &[]).unwrap();
        record_sync_success(
            &conn,
            Some("ckpt_000001_abc.pvsync"),
            1,
            &["d1.pvdelta".to_string()],
            5,
            2000,
        )
        .unwrap();
        assert_eq!(count_pending_changes(&conn).unwrap(), 0);

        // Re-authenticating the SAME OneDrive account must preserve cursors and sync_dirty = 0
        let cfg2 = SyncConfig::OneDrive {
            access_token: "DUMMY_NEW_ACCESS".to_string(),
            refresh_token: "DUMMY_NEW_REFRESH".to_string(),
            expires_at: 5000,
            client_id: "dummy-cid".to_string(),
            account_email: Some("alice@example.test".to_string()),
        };
        save_sync_config(&conn, &key, &cfg2).unwrap();
        let st = get_sync_state(&conn).unwrap();
        assert_eq!(st.last_checkpoint_id.as_deref(), Some("ckpt_000001_abc.pvsync"));
        assert_eq!(st.local_delta_seq, 5);
        assert_eq!(count_pending_changes(&conn).unwrap(), 0);

        // Switching to a DIFFERENT OneDrive account must reset cursors and mark entries dirty
        let cfg3 = SyncConfig::OneDrive {
            access_token: "DUMMY_BOB_ACCESS".to_string(),
            refresh_token: "DUMMY_BOB_REFRESH".to_string(),
            expires_at: 5000,
            client_id: "dummy-cid".to_string(),
            account_email: Some("bob@example.test".to_string()),
        };
        save_sync_config(&conn, &key, &cfg3).unwrap();
        let st_bob = get_sync_state(&conn).unwrap();
        assert!(st_bob.last_checkpoint_id.is_none());
        assert_eq!(st_bob.local_delta_seq, 0);
        assert_eq!(count_pending_changes(&conn).unwrap(), 1);
    }
}
