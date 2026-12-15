// ============================================================================
// File: backup.rs
// Description: Encrypted `.pvbackup` envelope serialization, AEAD key wrapping,
//              conflict-aware preview/import inside atomic SQLite transactions.
// ============================================================================

use std::collections::{HashMap, HashSet};
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use zeroize::{Zeroize, Zeroizing, ZeroizeOnDrop};

use crate::crypto::{cipher, kdf, CryptoError, KdfParams};
use crate::models::{CustomCategory, VaultEntry};
use super::categories::validate_category_name;
use super::entries::{create_entry, get_entry_by_id, list_entry_headers, update_entry};
use super::error::DbError;
use super::settings::get_or_create_local_device_id;
use super::vault::{get_vault_kdf_params, get_vault_salt};

pub const BACKUP_FORMAT_ID: &str = "passvisor-backup";
pub const BACKUP_FORMAT_VERSION: u32 = 1;
const MAX_IMPORT_KDF_MEMORY_KIB: u32 = 512 * 1024; // 512 MiB anti-DoS cap
const MAX_IMPORT_KDF_ITERATIONS: u32 = 20;
const MAX_IMPORT_KDF_PARALLELISM: u32 = 16;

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

#[derive(Debug, Clone, Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
pub struct VaultBackupPayload {
    pub exported_at: i64,
    #[zeroize(skip)]
    pub categories: Vec<CustomCategory>,
    pub entries: Vec<VaultEntry>,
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

fn current_unix_timestamp() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

pub(crate) fn generate_uuid_v4() -> String {
    let mut bytes: [u8; 16] = rand::random();
    bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
    bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant RFC 4122
    format!(
        "{:02x}{:02x}{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
        bytes[0], bytes[1], bytes[2], bytes[3],
        bytes[4], bytes[5],
        bytes[6], bytes[7],
        bytes[8], bytes[9],
        bytes[10], bytes[11], bytes[12], bytes[13], bytes[14], bytes[15]
    )
}

pub(crate) fn normalize_entry_key(title: &str, category: &str) -> (String, String) {
    (title.trim().to_lowercase(), category.trim().to_lowercase())
}

/// Collects all categories and decrypted entries from the unlocked vault into a Zeroizing payload.
pub fn collect_vault_backup_payload(
    conn: &Connection,
    master_key: &[u8; 32],
) -> Result<(VaultBackupPayload, [u8; 16], KdfParams), DbError> {
    let salt = get_vault_salt(conn)?;
    let params = get_vault_kdf_params(conn)?;
    let categories = super::categories::list_categories(conn)?;
    let headers = list_entry_headers(conn)?;

    let mut entries = Vec::with_capacity(headers.len());
    for header in headers {
        if let Some(entry) = get_entry_by_id(conn, master_key, &header.id)? {
            entries.push(entry);
        }
    }

    Ok((
        VaultBackupPayload {
            exported_at: current_unix_timestamp(),
            categories,
            entries,
        },
        salt,
        params,
    ))
}

/// Encrypts a VaultBackupPayload into a self-contained `.pvbackup` JSON byte vector.
pub fn seal_backup_payload(
    payload: &VaultBackupPayload,
    backup_key: &[u8; 32],
    salt: [u8; 16],
    params: KdfParams,
) -> Result<Vec<u8>, DbError> {
    let plaintext = Zeroizing::new(serde_json::to_vec(payload)?);
    let ciphertext = cipher::encrypt(backup_key, &plaintext)?;

    let envelope = BackupEnvelope {
        format: BACKUP_FORMAT_ID.to_string(),
        version: BACKUP_FORMAT_VERSION,
        kdf_memory_kib: params.memory_kib,
        kdf_iterations: params.iterations,
        kdf_parallelism: params.parallelism,
        salt,
        ciphertext,
    };

    Ok(serde_json::to_vec_pretty(&envelope)?)
}

/// Parses and validates `.pvbackup` envelope headers & KDF cost bounds before key derivation.
pub fn parse_backup_envelope(raw: &[u8]) -> Result<BackupEnvelope, DbError> {
    let envelope: BackupEnvelope = serde_json::from_slice(raw)?;
    if envelope.format != BACKUP_FORMAT_ID || envelope.version != BACKUP_FORMAT_VERSION {
        return Err(DbError::InvalidBackupFormat(format!(
            "Unsupported backup format '{}' v{}.",
            envelope.format, envelope.version
        )));
    }
    if envelope.kdf_memory_kib == 0
        || envelope.kdf_memory_kib > MAX_IMPORT_KDF_MEMORY_KIB
        || envelope.kdf_iterations == 0
        || envelope.kdf_iterations > MAX_IMPORT_KDF_ITERATIONS
        || envelope.kdf_parallelism == 0
        || envelope.kdf_parallelism > MAX_IMPORT_KDF_PARALLELISM
    {
        return Err(DbError::InvalidBackupFormat(
            "Backup KDF parameters exceed safety bounds.".to_string(),
        ));
    }
    Ok(envelope)
}

/// Decrypts an already-parsed BackupEnvelope using the supplied candidate key or password.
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

/// Computes preview counts (new entries vs conflicts) for incoming entries without mutating DB.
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

/// Atomically imports categories and entries into the unlocked vault inside one SQLite transaction.
pub fn apply_vault_import(
    conn: &Connection,
    master_key: &[u8; 32],
    categories: &[CustomCategory],
    entries: &[VaultEntry],
    conflict_mode: ConflictMode,
) -> Result<ImportResult, DbError> {
    let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;

    let mut valid_categories: HashMap<String, String> = ["login", "card", "note", "totp"]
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

    for raw_entry in entries {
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
                    overwritten += 1;
                }
                ConflictMode::KeepBoth => {
                    if entry.id.is_empty() || all_id_map.contains(&entry.id) {
                        entry.id = generate_uuid_v4();
                    }
                    create_entry(&tx, master_key, &entry)?;
                    all_id_map.insert(entry.id.clone());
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
                imported += 1;
            }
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
