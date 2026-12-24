// ============================================================================
// File: attachments.rs
// Description: Encrypted file attachments stored in SQLite `attachments` table
//              with AAD-bound XChaCha20-Poly1305 encryption, size caps, and sync support.
// ============================================================================

use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

use crate::crypto::cipher;
use crate::util::{unix_now_secs as current_unix_timestamp, uuid_v4 as generate_uuid_v4};
use super::error::DbError;
use super::settings::get_or_create_local_device_id;

pub const MAX_ATTACHMENT_BYTES: usize = 5 * 1024 * 1024; // 5 MiB
pub const MAX_ATTACHMENTS_PER_ENTRY: usize = 10;
pub const MAX_ATTACHMENT_FILENAME_LEN: usize = 128;

/// Lightweight attachment metadata returned to UI (zero decryption overhead).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AttachmentMeta {
    pub id: String,
    pub entry_id: String,
    pub filename: String,
    pub mime_type: String,
    pub size_bytes: usize,
    pub created_at: i64,
    pub updated_at: i64,
}

/// Full local SQLite `attachments` row used by BYOS sync and master-key rotation.
#[derive(Clone, Zeroize, ZeroizeOnDrop)]
pub struct RawAttachmentRow {
    #[zeroize(skip)]
    pub id: String,
    #[zeroize(skip)]
    pub entry_id: String,
    #[zeroize(skip)]
    pub filename: String,
    #[zeroize(skip)]
    pub mime_type: String,
    #[zeroize(skip)]
    pub size_bytes: usize,
    pub encrypted_blob: Vec<u8>,
    #[zeroize(skip)]
    pub created_at: i64,
    #[zeroize(skip)]
    pub updated_at: i64,
    #[zeroize(skip)]
    pub deleted_at: Option<i64>,
    #[zeroize(skip)]
    pub revision: i64,
    #[zeroize(skip)]
    pub updated_by: String,
    #[zeroize(skip)]
    pub sync_dirty: bool,
}

pub fn attachment_aad(entry_id: &str, attachment_id: &str) -> Vec<u8> {
    format!("passvisor-att|v1|{}|{}", entry_id, attachment_id).into_bytes()
}

pub fn sanitize_attachment_filename(raw: &str) -> Result<String, DbError> {
    let base = raw
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(raw)
        .trim();
    if base.is_empty() || base.chars().any(|c| c.is_control()) {
        return Err(DbError::InvalidOperation("Invalid attachment filename.".to_string()));
    }
    let clean: String = base.chars().take(MAX_ATTACHMENT_FILENAME_LEN).collect();
    if clean == "." || clean == ".." {
        return Err(DbError::InvalidOperation("Invalid attachment filename.".to_string()));
    }
    Ok(clean)
}

pub fn infer_mime_type(filename: &str) -> String {
    let ext = filename
        .rsplit('.')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    match ext.as_str() {
        "txt" | "log" | "md" => "text/plain",
        "json" => "application/json",
        "pdf" => "application/pdf",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "pem" | "key" | "pub" | "crt" | "cer" => "application/x-pem-file",
        "csv" => "text/csv",
        _ => "application/octet-stream",
    }
    .to_string()
}

/// Lists lightweight metadata for all active attachments belonging to an entry.
pub fn list_entry_attachments(
    conn: &Connection,
    entry_id: &str,
) -> Result<Vec<AttachmentMeta>, DbError> {
    let mut stmt = conn.prepare(
        "SELECT id, entry_id, filename, mime_type, size_bytes, created_at, updated_at
         FROM attachments
         WHERE entry_id = ?1 AND deleted_at IS NULL
         ORDER BY created_at DESC",
    )?;
    let rows = stmt.query_map(params![entry_id], |row| {
        Ok(AttachmentMeta {
            id: row.get(0)?,
            entry_id: row.get(1)?,
            filename: row.get(2)?,
            mime_type: row.get(3)?,
            size_bytes: row.get::<_, i64>(4)?.max(0) as usize,
            created_at: row.get(5)?,
            updated_at: row.get(6)?,
        })
    })?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

/// Encrypts raw attachment bytes with AAD binding and persists into `attachments`.
pub fn add_entry_attachment(
    conn: &Connection,
    master_key: &[u8; 32],
    entry_id: &str,
    filename: &str,
    mime_type: Option<&str>,
    raw_bytes: &[u8],
) -> Result<AttachmentMeta, DbError> {
    if raw_bytes.is_empty() {
        return Err(DbError::InvalidOperation("Attachment file is empty.".to_string()));
    }
    if raw_bytes.len() > MAX_ATTACHMENT_BYTES {
        return Err(DbError::InvalidOperation(format!(
            "Attachment exceeds maximum size of {} MiB.",
            MAX_ATTACHMENT_BYTES / (1024 * 1024)
        )));
    }

    let entry_exists: Option<i64> = conn
        .query_row(
            "SELECT 1 FROM entries WHERE id = ?1 AND deleted_at IS NULL AND purged_at IS NULL",
            params![entry_id],
            |row| row.get(0),
        )
        .optional()?;
    if entry_exists.is_none() {
        return Err(DbError::EntryNotFound(entry_id.to_string()));
    }

    let current_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM attachments WHERE entry_id = ?1 AND deleted_at IS NULL",
        params![entry_id],
        |row| row.get(0),
    )?;
    if current_count as usize >= MAX_ATTACHMENTS_PER_ENTRY {
        return Err(DbError::InvalidOperation(format!(
            "Maximum {} attachments per entry reached.",
            MAX_ATTACHMENTS_PER_ENTRY
        )));
    }

    let clean_name = sanitize_attachment_filename(filename)?;
    let resolved_mime = mime_type
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
        .unwrap_or_else(|| infer_mime_type(&clean_name));

    let id = generate_uuid_v4();
    let aad = attachment_aad(entry_id, &id);
    let encrypted_blob = cipher::encrypt_with_aad(master_key, raw_bytes, &aad)?;
    let now = current_unix_timestamp();
    let device_id = get_or_create_local_device_id(conn)?;

    conn.execute(
        "INSERT INTO attachments (
             id, entry_id, filename, mime_type, size_bytes, encrypted_blob,
             created_at, updated_at, deleted_at, revision, updated_by, sync_dirty
         )
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, NULL, 1, ?9, 1)",
        params![
            id,
            entry_id,
            clean_name,
            resolved_mime,
            raw_bytes.len() as i64,
            encrypted_blob,
            now,
            now,
            device_id
        ],
    )?;

    Ok(AttachmentMeta {
        id,
        entry_id: entry_id.to_string(),
        filename: clean_name,
        mime_type: resolved_mime,
        size_bytes: raw_bytes.len(),
        created_at: now,
        updated_at: now,
    })
}

/// Decrypts a single active attachment's contents into a Zeroizing byte buffer.
pub fn get_entry_attachment_bytes(
    conn: &Connection,
    master_key: &[u8; 32],
    attachment_id: &str,
) -> Result<Option<(AttachmentMeta, Zeroizing<Vec<u8>>)>, DbError> {
    let row_opt = conn
        .query_row(
            "SELECT id, entry_id, filename, mime_type, size_bytes, encrypted_blob, created_at, updated_at
             FROM attachments
             WHERE id = ?1 AND deleted_at IS NULL",
            params![attachment_id],
            |row| {
                Ok((
                    AttachmentMeta {
                        id: row.get(0)?,
                        entry_id: row.get(1)?,
                        filename: row.get(2)?,
                        mime_type: row.get(3)?,
                        size_bytes: row.get::<_, i64>(4)?.max(0) as usize,
                        created_at: row.get(6)?,
                        updated_at: row.get(7)?,
                    },
                    row.get::<_, Vec<u8>>(5)?,
                ))
            },
        )
        .optional()?;

    let Some((meta, encrypted_blob)) = row_opt else {
        return Ok(None);
    };

    let aad = attachment_aad(&meta.entry_id, &meta.id);
    let plaintext = cipher::decrypt_with_aad(master_key, &encrypted_blob, &aad)?;
    Ok(Some((meta, plaintext)))
}

/// Scrubs and tombstones an attachment so deletion propagates cleanly via BYOS sync.
pub fn delete_entry_attachment(conn: &Connection, attachment_id: &str) -> Result<bool, DbError> {
    let now = current_unix_timestamp();
    let device_id = get_or_create_local_device_id(conn)?;
    let affected = conn.execute(
        "UPDATE attachments
         SET encrypted_blob = X'',
             size_bytes = 0,
             deleted_at = ?1,
             updated_at = ?1,
             revision = revision + 1,
             updated_by = ?2,
             sync_dirty = 1
         WHERE id = ?3 AND deleted_at IS NULL",
        params![now, device_id, attachment_id],
    )?;
    Ok(affected > 0)
}

fn query_attachments(conn: &Connection, only_dirty: bool) -> Result<Vec<RawAttachmentRow>, DbError> {
    let sql = if only_dirty {
        "SELECT id, entry_id, filename, mime_type, size_bytes, encrypted_blob,
                created_at, updated_at, deleted_at, revision, updated_by, sync_dirty
         FROM attachments
         WHERE sync_dirty = 1"
    } else {
        "SELECT id, entry_id, filename, mime_type, size_bytes, encrypted_blob,
                created_at, updated_at, deleted_at, revision, updated_by, sync_dirty
         FROM attachments"
    };
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map([], |row| {
        Ok(RawAttachmentRow {
            id: row.get(0)?,
            entry_id: row.get(1)?,
            filename: row.get(2)?,
            mime_type: row.get(3)?,
            size_bytes: row.get::<_, i64>(4)?.max(0) as usize,
            encrypted_blob: row.get(5)?,
            created_at: row.get(6)?,
            updated_at: row.get(7)?,
            deleted_at: row.get(8)?,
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

pub fn list_all_attachments(conn: &Connection) -> Result<Vec<RawAttachmentRow>, DbError> {
    query_attachments(conn, false)
}

pub fn list_dirty_attachments(conn: &Connection) -> Result<Vec<RawAttachmentRow>, DbError> {
    query_attachments(conn, true)
}

pub fn mark_synced_attachment_revisions(
    conn: &Connection,
    att_revs: &[(String, i64)],
) -> Result<(), DbError> {
    if att_revs.is_empty() {
        return Ok(());
    }
    let tx = conn.unchecked_transaction()?;
    {
        let mut stmt = tx.prepare(
            "UPDATE attachments SET sync_dirty = 0 WHERE id = ?1 AND revision = ?2",
        )?;
        for (id, rev) in att_revs {
            stmt.execute(params![id, rev])?;
        }
    }
    tx.commit()?;
    Ok(())
}

/// Re-encrypts all active attachments from `old_key` to `new_key` inside an active transaction.
pub(crate) fn reencrypt_attachments_in_tx(
    tx: &Transaction<'_>,
    old_key: &[u8; 32],
    new_key: &[u8; 32],
) -> Result<(), DbError> {
    let rows: Vec<(String, String, Vec<u8>)> = {
        let mut stmt = tx.prepare(
            "SELECT id, entry_id, encrypted_blob FROM attachments WHERE deleted_at IS NULL",
        )?;
        let iter = stmt.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Vec<u8>>(2)?,
            ))
        })?;
        let mut collected = Vec::new();
        for r in iter {
            collected.push(r?);
        }
        collected
    };

    for (id, entry_id, blob) in rows {
        let aad = attachment_aad(&entry_id, &id);
        let plaintext = cipher::decrypt_with_aad(old_key, &blob, &aad)?;
        let reencrypted = cipher::encrypt_with_aad(new_key, &plaintext, &aad)?;
        tx.execute(
            "UPDATE attachments SET encrypted_blob = ?1, sync_dirty = 1 WHERE id = ?2",
            params![reencrypted, id],
        )?;
    }
    Ok(())
}
