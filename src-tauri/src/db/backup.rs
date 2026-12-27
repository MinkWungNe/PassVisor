// ============================================================================
// File: backup.rs
// Description: Encrypted `.pvbackup` envelope serialization, AEAD key wrapping,
//              conflict-aware preview/import inside atomic SQLite transactions.
// ============================================================================

use std::collections::{HashMap, HashSet};

use rusqlite::{params, Connection, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use zeroize::{Zeroize, Zeroizing, ZeroizeOnDrop};

use crate::crypto::{
    cipher, kdf, CryptoError, KdfParams, MAX_KDF_ITERATIONS, MAX_KDF_MEMORY_KIB,
    MAX_KDF_PARALLELISM,
};
use crate::models::{CustomCategory, VaultEntry};
use crate::util::{unix_now_secs as current_unix_timestamp, uuid_v4 as generate_uuid_v4};
use super::categories::validate_category_name;
use super::entries::{create_entry, get_entry_by_id, list_entry_headers, update_entry};
use super::error::DbError;
use super::settings::get_or_create_local_device_id;
use super::vault::{get_vault_kdf_params, get_vault_salt};

pub const BACKUP_FORMAT_ID: &str = "passvisor-backup";
pub const ENCRYPTED_JSON_FORMAT_ID: &str = "passvisor-encrypted-json";
pub const BACKUP_FORMAT_VERSION: u32 = 1;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ExportFormat {
    PvBackup,
    EncryptedJson,
    PlaintextCsv,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConflictMode {
    Skip,
    Overwrite,
    KeepBoth,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupEnvelope {
    pub format: String,
    pub version: u32,
    pub kdf_memory_kib: u32,
    pub kdf_iterations: u32,
    pub kdf_parallelism: u32,
    pub salt: [u8; 16],
    pub ciphertext: Vec<u8>,
}

#[derive(Clone, Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
pub struct BackupAttachment {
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
    pub data_b64: String,
    #[zeroize(skip)]
    pub created_at: i64,
    #[zeroize(skip)]
    pub updated_at: i64,
}

impl std::fmt::Debug for BackupAttachment {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("BackupAttachment")
            .field("id", &self.id)
            .field("entry_id", &self.entry_id)
            .field("filename", &self.filename)
            .field("mime_type", &self.mime_type)
            .field("size_bytes", &self.size_bytes)
            .field("data_b64", &"[REDACTED]")
            .field("created_at", &self.created_at)
            .field("updated_at", &self.updated_at)
            .finish()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
pub struct VaultBackupPayload {
    pub exported_at: i64,
    #[zeroize(skip)]
    pub categories: Vec<CustomCategory>,
    pub entries: Vec<VaultEntry>,
    #[serde(default)]
    pub attachments: Vec<BackupAttachment>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct BackupPreview {
    pub format: String,
    pub total_entries: usize,
    pub new_entries: usize,
    pub conflicts: usize,
    pub categories_count: usize,
    pub exported_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ImportResult {
    pub imported: usize,
    pub overwritten: usize,
    pub skipped: usize,
    pub categories_added: usize,
}

pub(crate) fn normalize_entry_key(title: &str, category: &str) -> (String, String) {
    (title.trim().to_lowercase(), category.trim().to_lowercase())
}

// ----------------------------------------------------------------------------
// 1. collect_vault_backup_payload
// - Collects all active categories, decrypted entries, and attachments from
//   the unlocked vault into a zeroized backup payload.
//
// Args:
//   - conn: Active SQLite connection.
//   - master_key: Active 32-byte vault master key.
//
// Return:
//   - Result<(VaultBackupPayload, [u8; 16], KdfParams), DbError>: Backup
//     payload along with the vault's salt and Argon2id KDF parameters.
// ----------------------------------------------------------------------------
pub fn collect_vault_backup_payload(
    conn: &Connection,
    master_key: &[u8; 32],
) -> Result<(VaultBackupPayload, [u8; 16], KdfParams), DbError> {
    let salt = get_vault_salt(conn)?;
    let params = get_vault_kdf_params(conn)?;
    let categories = super::categories::list_categories(conn)?;
    let headers = list_entry_headers(conn)?;

    let mut entries = Vec::with_capacity(headers.len());
    let mut attachments = Vec::new();
    for header in headers {
        if let Some(entry) = get_entry_by_id(conn, master_key, &header.id)? {
            for meta in super::attachments::list_entry_attachments(conn, &entry.id)? {
                if let Some((m, bytes)) =
                    super::attachments::get_entry_attachment_bytes(conn, master_key, &meta.id)?
                {
                    attachments.push(BackupAttachment {
                        id: m.id,
                        entry_id: m.entry_id,
                        filename: m.filename,
                        mime_type: m.mime_type,
                        size_bytes: m.size_bytes,
                        data_b64: crate::sync::encoding::base64_encode(&bytes),
                        created_at: m.created_at,
                        updated_at: m.updated_at,
                    });
                }
            }
            entries.push(entry);
        }
    }

    Ok((
        VaultBackupPayload {
            exported_at: current_unix_timestamp(),
            categories,
            entries,
            attachments,
        },
        salt,
        params,
    ))
}

// ----------------------------------------------------------------------------
// 2. seal_backup_payload
// - Encrypts a `VaultBackupPayload` into a self-contained `.pvbackup` JSON
//   envelope byte vector.
//
// Args:
//   - payload: Decrypted vault backup payload to seal.
//   - backup_key: 32-byte symmetric encryption key.
//   - salt: 16-byte Argon2id salt recorded in the envelope header.
//   - params: Argon2id KDF cost parameters recorded in the envelope header.
//
// Return:
//   - Result<Vec<u8>, DbError>: Pretty-printed JSON bytes of `BackupEnvelope`.
// ----------------------------------------------------------------------------
pub fn seal_backup_payload(
    payload: &VaultBackupPayload,
    backup_key: &[u8; 32],
    salt: [u8; 16],
    params: KdfParams,
) -> Result<Vec<u8>, DbError> {
    seal_envelope_with_format(BACKUP_FORMAT_ID, payload, backup_key, salt, params)
}

// ----------------------------------------------------------------------------
// 3. seal_encrypted_json_payload
// - Encrypts a `VaultBackupPayload` into a `passvisor-encrypted-json` v1
//   envelope byte vector.
//
// Args:
//   - payload: Decrypted vault backup payload to seal.
//   - backup_key: 32-byte symmetric encryption key.
//   - salt: 16-byte Argon2id salt recorded in the envelope header.
//   - params: Argon2id KDF cost parameters recorded in the envelope header.
//
// Return:
//   - Result<Vec<u8>, DbError>: Pretty-printed JSON bytes of `BackupEnvelope`.
// ----------------------------------------------------------------------------
pub fn seal_encrypted_json_payload(
    payload: &VaultBackupPayload,
    backup_key: &[u8; 32],
    salt: [u8; 16],
    params: KdfParams,
) -> Result<Vec<u8>, DbError> {
    seal_envelope_with_format(ENCRYPTED_JSON_FORMAT_ID, payload, backup_key, salt, params)
}

fn seal_envelope_with_format(
    format_id: &str,
    payload: &VaultBackupPayload,
    backup_key: &[u8; 32],
    salt: [u8; 16],
    params: KdfParams,
) -> Result<Vec<u8>, DbError> {
    let plaintext = Zeroizing::new(serde_json::to_vec_pretty(payload)?);
    let ciphertext = cipher::encrypt(backup_key, &plaintext)?;

    let envelope = BackupEnvelope {
        format: format_id.to_string(),
        version: BACKUP_FORMAT_VERSION,
        kdf_memory_kib: params.memory_kib,
        kdf_iterations: params.iterations,
        kdf_parallelism: params.parallelism,
        salt,
        ciphertext,
    };

    Ok(serde_json::to_vec_pretty(&envelope)?)
}

// ----------------------------------------------------------------------------
// 4. serialize_vault_plaintext_csv
// - Serializes decrypted vault entries (excluding standalone TOTP items) into
//   a zeroized plaintext CSV byte vector.
//
// Args:
//   - entries: Slice of decrypted vault entries to export.
//
// Return:
//   - Result<Zeroizing<Vec<u8>>, DbError>: UTF-8 CSV bytes in zeroized memory.
// ----------------------------------------------------------------------------
pub fn serialize_vault_plaintext_csv(entries: &[VaultEntry]) -> Result<Zeroizing<Vec<u8>>, DbError> {
    let mut wtr = csv::Writer::from_writer(Vec::new());
    wtr.write_record([
        "title",
        "category",
        "is_favorite",
        "categories",
        "username",
        "password",
        "url",
        "totp",
        "notes",
        "extra_fields",
    ])
    .map_err(|e| DbError::InvalidOperation(format!("CSV header error: {}", e)))?;

    for entry in entries {
        if entry.category.eq_ignore_ascii_case("totp") {
            continue;
        }
        let mut username = String::new();
        let mut password = Zeroizing::new(String::new());
        let mut url = String::new();
        let mut totp = Zeroizing::new(String::new());
        let mut extras: Zeroizing<Vec<Zeroizing<String>>> = Zeroizing::new(Vec::new());

        for f in &entry.fields {
            if f.value.is_empty() {
                continue;
            }
            match f.field_type {
                crate::models::FieldType::Text if username.is_empty() => username = f.value.clone(),
                crate::models::FieldType::Concealed if password.is_empty() => {
                    *password = f.value.clone()
                }
                crate::models::FieldType::Url if url.is_empty() => url = f.value.clone(),
                crate::models::FieldType::Totp if totp.is_empty() => *totp = f.value.clone(),
                _ => extras.push(Zeroizing::new(format!("{}: {}", f.label, f.value))),
            }
        }

        let extras_joined = Zeroizing::new(
            extras
                .iter()
                .map(|s| s.as_str())
                .collect::<Vec<_>>()
                .join(" | "),
        );

        wtr.write_record([
            entry.title.as_str(),
            entry.category.as_str(),
            if entry.is_favorite { "true" } else { "false" },
            &entry.categories.join(", "),
            username.as_str(),
            password.as_str(),
            url.as_str(),
            totp.as_str(),
            entry.notes.as_deref().unwrap_or(""),
            extras_joined.as_str(),
        ])
        .map_err(|e| DbError::InvalidOperation(format!("CSV row error: {}", e)))?;
    }

    let bytes = wtr
        .into_inner()
        .map_err(|e| DbError::InvalidOperation(format!("CSV finalize error: {}", e)))?;
    Ok(Zeroizing::new(bytes))
}

// ----------------------------------------------------------------------------
// 5. parse_backup_envelope
// - Parses and validates `.pvbackup` or encrypted-JSON envelope headers and
//   enforces Argon2id KDF safety bounds before key derivation.
//
// Args:
//   - raw: Raw UTF-8 JSON bytes of the backup envelope.
//
// Return:
//   - Result<BackupEnvelope, DbError>: Validated backup envelope structure.
// ----------------------------------------------------------------------------
pub fn parse_backup_envelope(raw: &[u8]) -> Result<BackupEnvelope, DbError> {
    let envelope: BackupEnvelope = serde_json::from_slice(raw)?;
    if (envelope.format != BACKUP_FORMAT_ID && envelope.format != ENCRYPTED_JSON_FORMAT_ID)
        || envelope.version != BACKUP_FORMAT_VERSION
    {
        return Err(DbError::InvalidBackupFormat(format!(
            "Unsupported backup format '{}' v{}.",
            envelope.format, envelope.version
        )));
    }
    if envelope.kdf_memory_kib == 0
        || envelope.kdf_memory_kib > MAX_KDF_MEMORY_KIB
        || envelope.kdf_iterations == 0
        || envelope.kdf_iterations > MAX_KDF_ITERATIONS
        || envelope.kdf_parallelism == 0
        || envelope.kdf_parallelism > MAX_KDF_PARALLELISM
    {
        return Err(DbError::InvalidBackupFormat(
            "Backup KDF parameters exceed safety bounds.".to_string(),
        ));
    }
    Ok(envelope)
}

// ----------------------------------------------------------------------------
// 6. open_backup_envelope
// - Decrypts a validated `BackupEnvelope` using either a candidate password
//   or the active session master key.
//
// Args:
//   - envelope: Validated backup envelope to decrypt.
//   - password: Optional backup master password; uses active session key if None.
//   - active_session_key: Current 32-byte unlocked vault master key.
//
// Return:
//   - Result<VaultBackupPayload, DbError>: Decrypted vault backup payload.
// ----------------------------------------------------------------------------
pub fn open_backup_envelope(
    envelope: &BackupEnvelope,
    password: Option<Zeroizing<String>>,
    active_session_key: &[u8; 32],
) -> Result<VaultBackupPayload, DbError> {
    let decrypted = match password {
        Some(pwd) => {
            let params = KdfParams {
                memory_kib: envelope.kdf_memory_kib,
                iterations: envelope.kdf_iterations,
                parallelism: envelope.kdf_parallelism,
            };
            let derived = kdf::derive_key_with_params(pwd, &envelope.salt, &params)?;
            cipher::decrypt(&derived, &envelope.ciphertext)
                .map_err(|e| match e {
                    CryptoError::DecryptionFailed => DbError::InvalidMasterPassword,
                    other => DbError::CryptoError(other),
                })?
        }
        None => cipher::decrypt(active_session_key, &envelope.ciphertext).map_err(|e| match e {
            CryptoError::DecryptionFailed => DbError::InvalidMasterPassword,
            other => DbError::CryptoError(other),
        })?,
    };

    let payload: VaultBackupPayload = serde_json::from_slice(&decrypted)?;
    Ok(payload)
}

// ----------------------------------------------------------------------------
// 7. preview_entries_against_vault
// - Computes new-entry and conflict counts for incoming entries without
//   mutating the database.
//
// Args:
//   - conn: Active SQLite connection.
//   - incoming: Slice of candidate entries to check against existing headers.
//
// Return:
//   - Result<(usize, usize), DbError>: Tuple of `(new_entries, conflicts)`.
// ----------------------------------------------------------------------------
pub fn preview_entries_against_vault(
    conn: &Connection,
    incoming: &[VaultEntry],
) -> Result<(usize, usize), DbError> {
    let existing = list_entry_headers(conn)?;
    let existing_ids: HashSet<&str> = existing.iter().map(|h| h.id.as_str()).collect();
    let existing_keys: HashSet<(String, String)> = existing
        .iter()
        .map(|h| normalize_entry_key(&h.title, &h.category))
        .collect();

    let mut conflicts = 0usize;
    let mut new_entries = 0usize;
    for entry in incoming {
        if existing_ids.contains(entry.id.as_str())
            || existing_keys.contains(&normalize_entry_key(&entry.title, &entry.category))
        {
            conflicts += 1;
        } else {
            new_entries += 1;
        }
    }

    Ok((new_entries, conflicts))
}

// ----------------------------------------------------------------------------
// 8. apply_vault_import
// - Atomically imports categories and entries into the unlocked vault inside
//   a single SQLite transaction.
//
// Args:
//   - conn: Active SQLite connection.
//   - master_key: Active 32-byte vault master key.
//   - categories: Custom categories to create if absent.
//   - entries: Decrypted entries to import under `conflict_mode`.
//   - conflict_mode: Resolution strategy (`Skip`, `Overwrite`, or `KeepBoth`).
//
// Return:
//   - Result<ImportResult, DbError>: Summary counts of the import operation.
// ----------------------------------------------------------------------------
pub fn apply_vault_import(
    conn: &Connection,
    master_key: &[u8; 32],
    categories: &[CustomCategory],
    entries: &[VaultEntry],
    conflict_mode: ConflictMode,
) -> Result<ImportResult, DbError> {
    apply_vault_import_with_attachments(conn, master_key, categories, entries, &[], conflict_mode)
}

// ----------------------------------------------------------------------------
// 9. apply_vault_import_with_attachments
// - Atomically imports categories, entries, and optional decrypted attachments
//   into the unlocked vault inside one IMMEDIATE SQLite transaction.
//
// Args:
//   - conn: Active SQLite connection.
//   - master_key: Active 32-byte vault master key.
//   - categories: Custom categories to create if absent.
//   - entries: Decrypted entries to import under `conflict_mode`.
//   - attachments: Optional base64-encoded backup attachments to re-encrypt.
//   - conflict_mode: Resolution strategy (`Skip`, `Overwrite`, or `KeepBoth`).
//
// Return:
//   - Result<ImportResult, DbError>: Summary counts of the import operation.
// ----------------------------------------------------------------------------
pub fn apply_vault_import_with_attachments(
    conn: &Connection,
    master_key: &[u8; 32],
    categories: &[CustomCategory],
    entries: &[VaultEntry],
    attachments: &[BackupAttachment],
    conflict_mode: ConflictMode,
) -> Result<ImportResult, DbError> {
    if entries.len() > super::importers::MAX_IMPORT_ENTRIES {
        return Err(DbError::InvalidBackupFormat(format!(
            "Backup exceeds maximum limit of {} entries.",
            super::importers::MAX_IMPORT_ENTRIES
        )));
    }
    let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;

    let mut valid_categories: HashMap<String, String> = [
        "login", "card", "note", "identity", "wifi", "ssh_key", "bank", "totp",
    ]
        .iter()
        .map(|s| ((*s).to_string(), (*s).to_string()))
        .collect();
    let mut existing_cat_names: HashSet<String> = HashSet::new();
    for cat in super::categories::list_categories(&tx)? {
        let lower = cat.name.to_lowercase();
        existing_cat_names.insert(lower.clone());
        valid_categories.insert(lower, cat.name);
    }

    let mut categories_added = 0usize;
    let now = current_unix_timestamp();
    let device_id = get_or_create_local_device_id(&tx)?;

    for cat in categories {
        if let Ok((clean_name, norm_lower)) = validate_category_name(&cat.name) {
            if !existing_cat_names.contains(&norm_lower) {
                let new_cat_id = generate_uuid_v4();
                let created_at = if cat.created_at > 0 { cat.created_at } else { now };
                let updated_at = if cat.updated_at > 0 { cat.updated_at } else { created_at };
                tx.execute(
                    "INSERT INTO categories (
                         id, name, created_at, updated_at, deleted_at, revision, updated_by, sync_dirty
                     )
                     VALUES (?1, ?2, ?3, ?4, NULL, 1, ?5, 1)",
                    params![new_cat_id, clean_name, created_at, updated_at, device_id],
                )?;
                existing_cat_names.insert(norm_lower.clone());
                valid_categories.insert(norm_lower, clean_name);
                categories_added += 1;
            }
        }
    }

    let existing_headers = list_entry_headers(&tx)?;
    let active_ids: HashSet<String> = existing_headers.iter().map(|h| h.id.clone()).collect();
    let mut all_id_map: HashSet<String> = {
        let mut stmt = tx.prepare("SELECT id FROM entries")?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
        let mut ids = HashSet::new();
        for r in rows {
            ids.insert(r?);
        }
        ids
    };
    let mut key_to_id: HashMap<(String, String), String> = HashMap::new();
    for h in existing_headers {
        key_to_id
            .entry(normalize_entry_key(&h.title, &h.category))
            .or_insert(h.id);
    }

    let mut imported = 0usize;
    let mut overwritten = 0usize;
    let mut skipped = 0usize;
    let mut old_to_new_entry_id: HashMap<String, String> = HashMap::new();

    for raw_entry in entries {
        let orig_entry_id = raw_entry.id.clone();
        let mut entry = raw_entry.clone();
        if entry.title.trim().is_empty() {
            entry.title = "Untitled".to_string();
        }
        let normalized_cat = entry.category.trim().to_lowercase();
        entry.category = valid_categories
            .get(&normalized_cat)
            .cloned()
            .unwrap_or_else(|| "login".to_string());

        if entry.created_at <= 0 {
            entry.created_at = now;
        }
        if entry.updated_at <= 0 {
            entry.updated_at = now;
        }

        let norm_key = normalize_entry_key(&entry.title, &entry.category);
        let matched_existing_id = if !entry.id.is_empty() && active_ids.contains(&entry.id) {
            Some(entry.id.clone())
        } else {
            key_to_id.get(&norm_key).cloned()
        };

        match matched_existing_id {
            Some(existing_id) => match conflict_mode {
                ConflictMode::Skip => {
                    skipped += 1;
                }
                ConflictMode::Overwrite => {
                    entry.id = existing_id;
                    update_entry(&tx, master_key, &entry)?;
                    if !orig_entry_id.is_empty() {
                        old_to_new_entry_id.insert(orig_entry_id, entry.id.clone());
                    }
                    overwritten += 1;
                }
                ConflictMode::KeepBoth => {
                    if entry.id.is_empty() || all_id_map.contains(&entry.id) {
                        entry.id = generate_uuid_v4();
                    }
                    create_entry(&tx, master_key, &entry)?;
                    all_id_map.insert(entry.id.clone());
                    if !orig_entry_id.is_empty() {
                        old_to_new_entry_id.insert(orig_entry_id, entry.id.clone());
                    }
                    imported += 1;
                }
            },
            None => {
                if entry.id.is_empty() || all_id_map.contains(&entry.id) {
                    entry.id = generate_uuid_v4();
                }
                create_entry(&tx, master_key, &entry)?;
                all_id_map.insert(entry.id.clone());
                key_to_id.insert(norm_key, entry.id.clone());
                if !orig_entry_id.is_empty() {
                    old_to_new_entry_id.insert(orig_entry_id, entry.id.clone());
                }
                imported += 1;
            }
        }
    }

    let max_b64_len = super::attachments::MAX_ATTACHMENT_BYTES
        .div_ceil(3)
        .saturating_mul(4)
        .saturating_add(4);
    for att in attachments {
        let Some(target_entry_id) = old_to_new_entry_id.get(&att.entry_id) else {
            continue;
        };
        if att.data_b64.len() > max_b64_len {
            return Err(DbError::InvalidBackupFormat(format!(
                "Backup attachment '{}' exceeds maximum size limit.",
                att.filename
            )));
        }
        if let Ok(raw_bytes) = crate::sync::encoding::base64_decode(&att.data_b64) {
            let raw_bytes = Zeroizing::new(raw_bytes);
            let _ = super::attachments::add_entry_attachment(
                &tx,
                master_key,
                target_entry_id,
                &att.filename,
                Some(&att.mime_type),
                &raw_bytes,
            );
        }
    }

    tx.commit()?;

    Ok(ImportResult {
        imported,
        overwritten,
        skipped,
        categories_added,
    })
}

#[cfg(test)]
mod tests {
    use super::{apply_vault_import_with_attachments, BackupAttachment, ConflictMode};
    use crate::db::{init_schema, DbError, MAX_ATTACHMENT_BYTES};
    use crate::models::VaultEntry;
    use rusqlite::Connection;

    #[test]
    fn test_backup_attachment_debug_redacts_data_b64() {
        let att = BackupAttachment {
            id: "att-1".to_string(),
            entry_id: "entry-1".to_string(),
            filename: "secret.key".to_string(),
            mime_type: "text/plain".to_string(),
            size_bytes: 12,
            data_b64: "RFVNTVlfU0VDUkVUX0JBQ0tVUA==".to_string(),
            created_at: 100,
            updated_at: 100,
        };
        let dbg = format!("{:?}", att);
        assert!(!dbg.contains("RFVNTVlfU0VDUkVUX0JBQ0tVUA=="));
        assert!(dbg.contains("[REDACTED]"));
    }

    #[test]
    fn test_apply_vault_import_rejects_oversized_attachment_base64() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let key = [0x55u8; 32];
        let mut entry = VaultEntry::default();
        entry.id = "entry-dummy-1".to_string();
        entry.title = "Dummy".to_string();
        entry.category = "login".to_string();
        entry.created_at = 100;
        entry.updated_at = 100;
        let oversized_b64 = "A".repeat(MAX_ATTACHMENT_BYTES.div_ceil(3) * 4 + 16);
        let att = BackupAttachment {
            id: "att-big".to_string(),
            entry_id: "entry-dummy-1".to_string(),
            filename: "huge.bin".to_string(),
            mime_type: "application/octet-stream".to_string(),
            size_bytes: MAX_ATTACHMENT_BYTES + 10,
            data_b64: oversized_b64,
            created_at: 100,
            updated_at: 100,
        };
        let res = apply_vault_import_with_attachments(
            &conn,
            &key,
            &[],
            &[entry],
            &[att],
            ConflictMode::Overwrite,
        );
        assert!(matches!(res, Err(DbError::InvalidBackupFormat(_))));
    }
}
