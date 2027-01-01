// ============================================================================
// File: entries.rs
// Description: Encrypted vault entry CRUD, header listing, SQL search, and
//              streaming single-row deep header search with zero bulk plaintext.
// ============================================================================

use std::collections::HashSet;

use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use crate::crypto::{cipher, totp};
use crate::models::{
    CustomField, FieldType, PasskeyCredential, PasskeySummary, PasswordHistoryItem, VaultEntry,
    VaultEntryHeader, VaultItemPayload, PAYLOAD_VERSION_V1,
};
use crate::util::{unix_now_secs as current_unix_timestamp, uuid_v4 as generate_uuid_v4};
use super::error::DbError;
use super::settings::get_or_create_local_device_id;

pub const MAX_PASSWORD_HISTORY_ITEMS: usize = 10;
pub const TRASH_RETENTION_SECS: i64 = 30 * 24 * 60 * 60;
pub const MAX_CATEGORIES_PER_ENTRY: usize = 20;

// Internal borrowed payload structure to serialize dynamic fields without heap cloning.
#[derive(Serialize)]
struct VaultItemPayloadRef<'a> {
    payload_version: u32,
    fields: &'a [CustomField],
    notes: Option<&'a str>,
    password_history: &'a [PasswordHistoryItem],
    password_updated_at: Option<i64>,
    android_packages: &'a [String],
    categories: &'a [String],
    template: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    icon: Option<&'a str>,
    passkeys: &'a [PasskeyCredential],
}

fn has_non_empty_concealed(fields: &[CustomField]) -> bool {
    fields
        .iter()
        .any(|f| f.field_type == FieldType::Concealed && !f.value.is_empty())
}

fn sanitize_android_packages(packages: &[String]) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut normalized = Vec::new();
    for raw in packages {
        if let Some(pkg) = crate::autofill::normalize_android_package(raw) {
            if seen.insert(pkg.clone()) {
                normalized.push(pkg);
            }
        }
    }
    normalized
}

// ----------------------------------------------------------------------------
// Payload Helpers & Category Sanitization
// ----------------------------------------------------------------------------

// ----------------------------------------------------------------------------
// 1. sanitize_entry_categories
// - Normalizes an entry's many-to-many category list, ensuring `primary` is
//   always first, deduplicated case-insensitively, and capped at 20 items.
//
// Args:
//   - primary: Primary category string stored in the `entries.category` column.
//   - extra: Additional category tags to append after `primary`.
//
// Return:
//   - Vec<String>: Deduplicated, sanitized category list.
// ----------------------------------------------------------------------------
pub fn sanitize_entry_categories(primary: &str, extra: &[String]) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut normalized = Vec::new();
    let primary_trimmed = primary.trim();
    if !primary_trimmed.is_empty() && seen.insert(primary_trimmed.to_lowercase()) {
        normalized.push(primary_trimmed.to_string());
    }
    for raw in extra {
        let trimmed = raw.trim();
        if trimmed.is_empty() || trimmed.chars().any(|c| c.is_control()) {
            continue;
        }
        if seen.insert(trimmed.to_lowercase()) {
            normalized.push(trimmed.to_string());
            if normalized.len() >= MAX_CATEGORIES_PER_ENTRY {
                break;
            }
        }
    }
    normalized
}

fn is_builtin_category(lower_cat: &str) -> bool {
    crate::models::entry::is_builtin_template(lower_cat)
}

fn normalize_optional_template(template: Option<&str>, category: &str) -> Option<String> {
    if let Some(raw) = template {
        let norm = raw.trim().to_lowercase();
        if crate::models::entry::is_builtin_template(&norm) {
            return Some(norm);
        }
    }
    let cat_norm = category.trim().to_lowercase();
    if crate::models::entry::is_builtin_template(&cat_norm) {
        Some(cat_norm)
    } else {
        None
    }
}

// ----------------------------------------------------------------------------
// Core Vault Entry CRUD & Header Listing
// ----------------------------------------------------------------------------

// ----------------------------------------------------------------------------
// 2. create_entry
// - Encrypts and persists a new dynamic vault entry into SQLite with initial
//   sync metadata (`revision = 1`, `sync_dirty = 1`).
//
// Args:
//   - conn: Active SQLite connection.
//   - master_key: Active 32-byte vault master key.
//   - entry: Vault entry record to encrypt and insert.
//
// Return:
//   - Result<(), DbError>: Unit result on successful insertion.
// ----------------------------------------------------------------------------
pub fn create_entry(
    conn: &Connection,
    master_key: &[u8; 32],
    entry: &VaultEntry,
) -> Result<(), DbError> {
    let initial_pwd_ts = entry.password_updated_at.or_else(|| {
        if has_non_empty_concealed(&entry.fields) {
            let ts = if entry.updated_at > 0 {
                entry.updated_at
            } else if entry.created_at > 0 {
                entry.created_at
            } else {
                current_unix_timestamp()
            };
            Some(ts)
        } else {
            None
        }
    });
    let normalized_packages = sanitize_android_packages(&entry.android_packages);
    let normalized_categories = sanitize_entry_categories(&entry.category, &entry.categories);
    let resolved_template = normalize_optional_template(entry.template.as_deref(), &entry.category);
    let payload = VaultItemPayloadRef {
        payload_version: PAYLOAD_VERSION_V1,
        fields: &entry.fields,
        notes: entry.notes.as_deref(),
        password_history: &entry.password_history,
        password_updated_at: initial_pwd_ts,
        android_packages: &normalized_packages,
        categories: &normalized_categories,
        template: resolved_template.as_deref(),
        icon: entry.icon.as_deref(),
        passkeys: &[],
    };

    let json_bytes = Zeroizing::new(serde_json::to_vec(&payload)?);
    let encrypted_data = cipher::encrypt(master_key, &json_bytes)?;

    let is_fav_int = if entry.is_favorite { 1 } else { 0 };
    let device_id = get_or_create_local_device_id(conn)?;
    conn.execute(
        "INSERT INTO entries (
             id, title, category, is_favorite, encrypted_data,
             created_at, updated_at, deleted_at, purged_at, revision, updated_by, sync_dirty
         )
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, NULL, NULL, 1, ?8, 1)",
        params![
            entry.id,
            entry.title,
            entry.category,
            is_fav_int,
            encrypted_data,
            entry.created_at,
            entry.updated_at,
            device_id
        ],
    )?;

    Ok(())
}

// ----------------------------------------------------------------------------
// 3. get_entry_by_id
// - Retrieves and decrypts a single non-purged vault entry by its unique ID.
//
// Args:
//   - conn: Active SQLite connection.
//   - master_key: Active 32-byte vault master key.
//   - id: Unique vault entry UUID.
//
// Return:
//   - Result<Option<VaultEntry>, DbError>: Decrypted entry, or None if absent.
// ----------------------------------------------------------------------------
pub fn get_entry_by_id(
    conn: &Connection,
    master_key: &[u8; 32],
    id: &str,
) -> Result<Option<VaultEntry>, DbError> {
    let mut stmt = conn.prepare(
        "SELECT id, title, category, is_favorite, encrypted_data, created_at, updated_at
         FROM entries WHERE id = ?1 AND purged_at IS NULL",
    )?;

    let row_data = stmt
        .query_row(params![id], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, Vec<u8>>(4)?,
                row.get::<_, i64>(5)?,
                row.get::<_, i64>(6)?,
            ))
        })
        .optional()?;

    let (item_id, title, category, is_fav, encrypted_data, created_at, updated_at) = match row_data {
        Some(tuple) => tuple,
        None => return Ok(None),
    };

    let decrypted_bytes = cipher::decrypt(master_key, &encrypted_data)?;
    let mut payload: VaultItemPayload = serde_json::from_slice(&decrypted_bytes)?;

        let resolved_template = payload
            .template
            .take()
            .or_else(|| normalize_optional_template(None, &category));
        let resolved_categories = sanitize_entry_categories(&category, &payload.categories);
        Ok(Some(VaultEntry {
            id: item_id,
            title,
            category,
            is_favorite: is_fav == 1,
            fields: std::mem::take(&mut payload.fields),
            notes: payload.notes.take(),
            password_history: std::mem::take(&mut payload.password_history),
            password_updated_at: payload.password_updated_at,
            android_packages: std::mem::take(&mut payload.android_packages),
            categories: resolved_categories,
            template: resolved_template,
            icon: payload.icon.take(),
            created_at,
            updated_at,
        }))
}

// ----------------------------------------------------------------------------
// 4. list_entry_headers
// - Retrieves lightweight summary headers for all active entries without
//   decrypting encrypted payloads.
//
// Args:
//   - conn: Active SQLite connection.
//
// Return:
//   - Result<Vec<VaultEntryHeader>, DbError>: Active entry headers ordered by
//     favorite status and descending update timestamp.
// ----------------------------------------------------------------------------
pub fn list_entry_headers(conn: &Connection) -> Result<Vec<VaultEntryHeader>, DbError> {
    let mut stmt = conn.prepare(
        "SELECT id, title, category, is_favorite, updated_at
         FROM entries
         WHERE deleted_at IS NULL
         ORDER BY is_favorite DESC, updated_at DESC",
    )?;

    let rows = stmt.query_map([], |row| {
        let is_fav: i64 = row.get(3)?;
        Ok(VaultEntryHeader {
            id: row.get(0)?,
            title: row.get(1)?,
            category: row.get(2)?,
            is_favorite: is_fav == 1,
            updated_at: row.get(4)?,
            deleted_at: None,
            categories: Vec::new(),
            template: None,
            icon: None,
        })
    })?;

    let mut headers = Vec::new();
    for row in rows {
        headers.push(row?);
    }

    Ok(headers)
}

// ----------------------------------------------------------------------------
// 5. list_entry_headers_with_meta
// - Streams active entries to populate lightweight headers with decrypted
//   categories and template, zeroizing each payload per loop iteration.
//
// Args:
//   - conn: Active SQLite connection.
//   - master_key: Active 32-byte vault master key.
//
// Return:
//   - Result<Vec<VaultEntryHeader>, DbError>: Active headers with category and
//     template metadata populated.
// ----------------------------------------------------------------------------
pub fn list_entry_headers_with_meta(
    conn: &Connection,
    master_key: &[u8; 32],
) -> Result<Vec<VaultEntryHeader>, DbError> {
    let mut stmt = conn.prepare(
        "SELECT id, title, category, is_favorite, encrypted_data, updated_at
         FROM entries
         WHERE deleted_at IS NULL
         ORDER BY is_favorite DESC, updated_at DESC",
    )?;

    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, i64>(3)?,
            row.get::<_, Vec<u8>>(4)?,
            row.get::<_, i64>(5)?,
        ))
    })?;

    let mut headers = Vec::new();
    for row in rows {
        let (id, title, category, is_fav, encrypted_data, updated_at) = row?;
        let (categories, template, icon) = if encrypted_data.is_empty() {
            (
                sanitize_entry_categories(&category, &[]),
                normalize_optional_template(None, &category),
                None,
            )
        } else {
            let decrypted_bytes = cipher::decrypt(master_key, &encrypted_data)?;
            let mut payload: VaultItemPayload = serde_json::from_slice(&decrypted_bytes)?;
            let tpl = payload
                .template
                .take()
                .or_else(|| normalize_optional_template(None, &category));
            let cats = sanitize_entry_categories(&category, &payload.categories);
            let icon = payload.icon.take();
            (cats, tpl, icon)
        };
        headers.push(VaultEntryHeader {
            id,
            title,
            category,
            is_favorite: is_fav == 1,
            updated_at,
            deleted_at: None,
            categories,
            template,
            icon,
        });
    }

    Ok(headers)
}

// ----------------------------------------------------------------------------
// 6. update_entry
// - Re-encrypts and updates an existing non-purged entry, tracking changed
//   concealed fields in `password_history` (capped at 10) and preserving passkeys.
//
// Args:
//   - conn: Active SQLite connection.
//   - master_key: Active 32-byte vault master key.
//   - entry: Updated vault entry data to persist.
//
// Return:
//   - Result<(), DbError>: Unit result, or EntryNotFound if missing/purged.
// ----------------------------------------------------------------------------
pub fn update_entry(
    conn: &Connection,
    master_key: &[u8; 32],
    entry: &VaultEntry,
) -> Result<(), DbError> {
    let existing = get_entry_by_id(conn, master_key, &entry.id)?
        .ok_or_else(|| DbError::EntryNotFound(entry.id.clone()))?;

    let change_ts = if entry.updated_at > 0 {
        entry.updated_at
    } else {
        current_unix_timestamp()
    };

    let mut merged_history = if !existing.password_history.is_empty() {
        existing.password_history.clone()
    } else {
        entry.password_history.clone()
    };

    let mut password_changed = false;
    let mut matched_new_indices: HashSet<usize> = HashSet::new();

    for old_f in &existing.fields {
        if old_f.field_type != FieldType::Concealed || old_f.value.is_empty() {
            continue;
        }

        let matched_idx = entry
            .fields
            .iter()
            .position(|nf| nf.id == old_f.id && nf.field_type == FieldType::Concealed)
            .or_else(|| {
                entry.fields.iter().enumerate().find_map(|(idx, nf)| {
                    if !matched_new_indices.contains(&idx)
                        && nf.field_type == FieldType::Concealed
                        && nf.label.eq_ignore_ascii_case(&old_f.label)
                    {
                        Some(idx)
                    } else {
                        None
                    }
                })
            });

        let changed = match matched_idx {
            Some(idx) => {
                matched_new_indices.insert(idx);
                entry.fields[idx].value != old_f.value
            }
            None => true,
        };

        if changed {
            password_changed = true;
            let already_latest = merged_history
                .first()
                .map(|h| h.field_label == old_f.label && h.value == old_f.value)
                .unwrap_or(false);
            if !already_latest {
                merged_history.insert(
                    0,
                    PasswordHistoryItem {
                        field_label: old_f.label.clone(),
                        value: old_f.value.clone(),
                        changed_at: change_ts,
                    },
                );
            }
        }
    }

    // Detect brand-new non-empty concealed fields or previously empty concealed fields newly populated
    for (idx, new_f) in entry.fields.iter().enumerate() {
        if new_f.field_type == FieldType::Concealed && !new_f.value.is_empty() {
            if !matched_new_indices.contains(&idx) {
                password_changed = true;
                break;
            }
            if let Some(old_f) = existing.fields.iter().find(|of| of.id == new_f.id) {
                if old_f.value.is_empty() {
                    password_changed = true;
                    break;
                }
            }
        }
    }

    merged_history.truncate(MAX_PASSWORD_HISTORY_ITEMS);

    let merged_password_updated_at = if password_changed {
        Some(change_ts)
    } else {
        existing.password_updated_at.or(entry.password_updated_at)
    };

    let merged_android_packages = sanitize_android_packages(&entry.android_packages);
    let merged_categories = sanitize_entry_categories(&entry.category, &entry.categories);
    let merged_template = normalize_optional_template(
        entry.template.as_deref().or(existing.template.as_deref()),
        &entry.category,
    );

    let existing_passkeys = load_raw_entry_passkeys(conn, master_key, &entry.id)?;

    let payload = VaultItemPayloadRef {
        payload_version: PAYLOAD_VERSION_V1,
        fields: &entry.fields,
        notes: entry.notes.as_deref(),
        password_history: &merged_history,
        password_updated_at: merged_password_updated_at,
        android_packages: &merged_android_packages,
        categories: &merged_categories,
        template: merged_template.as_deref(),
        icon: entry.icon.as_deref(),
        passkeys: &existing_passkeys,
    };
    let json_bytes = Zeroizing::new(serde_json::to_vec(&payload)?);
    let encrypted_data = cipher::encrypt(master_key, &json_bytes)?;

    let is_fav_int = if entry.is_favorite { 1 } else { 0 };
    let device_id = get_or_create_local_device_id(conn)?;
    let rows_affected = conn.execute(
        "UPDATE entries
         SET title = ?1, category = ?2, is_favorite = ?3, encrypted_data = ?4, updated_at = ?5,
             revision = revision + 1, updated_by = ?6, sync_dirty = 1
         WHERE id = ?7 AND purged_at IS NULL",
        params![
            entry.title,
            entry.category,
            is_fav_int,
            encrypted_data,
            entry.updated_at,
            device_id,
            entry.id
        ],
    )?;

    if rows_affected == 0 {
        return Err(DbError::EntryNotFound(entry.id.clone()));
    }

    Ok(())
}

// ----------------------------------------------------------------------------
// Trash Lifecycle, Duplication & Bulk Operations
// ----------------------------------------------------------------------------

// ----------------------------------------------------------------------------
// 7. soft_delete_entry
// - Moves an active entry into Trash (soft-delete), preserving its encrypted
//   payload for recovery and marking it dirty for sync.
//
// Args:
//   - conn: Active SQLite connection.
//   - id: Unique vault entry UUID.
//
// Return:
//   - Result<bool, DbError>: True if an active entry was moved to Trash.
// ----------------------------------------------------------------------------
pub fn soft_delete_entry(conn: &Connection, id: &str) -> Result<bool, DbError> {
    let now = current_unix_timestamp();
    let device_id = get_or_create_local_device_id(conn)?;
    let rows_affected = conn.execute(
        "UPDATE entries
         SET deleted_at = ?1,
             updated_at = ?1,
             revision = revision + 1,
             updated_by = ?2,
             sync_dirty = 1
         WHERE id = ?3 AND deleted_at IS NULL AND purged_at IS NULL",
        params![now, device_id, id],
    )?;
    Ok(rows_affected > 0)
}

// ----------------------------------------------------------------------------
// 8. list_trashed_entries
// - Lists lightweight summary headers for all recoverable entries currently in
//   Trash ordered by deletion time descending.
//
// Args:
//   - conn: Active SQLite connection.
//
// Return:
//   - Result<Vec<VaultEntryHeader>, DbError>: Trashed entry summary headers.
// ----------------------------------------------------------------------------
pub fn list_trashed_entries(conn: &Connection) -> Result<Vec<VaultEntryHeader>, DbError> {
    let mut stmt = conn.prepare(
        "SELECT id, title, category, is_favorite, updated_at, deleted_at
         FROM entries
         WHERE deleted_at IS NOT NULL AND purged_at IS NULL
         ORDER BY deleted_at DESC",
    )?;

    let rows = stmt.query_map([], |row| {
        let is_fav: i64 = row.get(3)?;
        Ok(VaultEntryHeader {
            id: row.get(0)?,
            title: row.get(1)?,
            category: row.get(2)?,
            is_favorite: is_fav == 1,
            updated_at: row.get(4)?,
            deleted_at: row.get(5)?,
            categories: Vec::new(),
            template: None,
            icon: None,
        })
    })?;

    let mut headers = Vec::new();
    for row in rows {
        headers.push(row?);
    }

    Ok(headers)
}

// ----------------------------------------------------------------------------
// 9. restore_entry
// - Restores a trashed entry back to the active vault, reassigning orphaned
//   custom categories to 'note'.
//
// Args:
//   - conn: Active SQLite connection.
//   - id: Unique trashed entry UUID.
//
// Return:
//   - Result<bool, DbError>: True if a trashed entry was restored.
// ----------------------------------------------------------------------------
pub fn restore_entry(conn: &Connection, id: &str) -> Result<bool, DbError> {
    let category_opt: Option<String> = conn
        .query_row(
            "SELECT category FROM entries WHERE id = ?1 AND deleted_at IS NOT NULL AND purged_at IS NULL",
            params![id],
            |row| row.get(0),
        )
        .optional()?;

    let raw_category = match category_opt {
        Some(cat) => cat,
        None => return Ok(false),
    };

    let lower_cat = raw_category.trim().to_lowercase();
    let is_builtin = is_builtin_category(&lower_cat);
    let target_category = if is_builtin {
        lower_cat
    } else {
        let active_custom: Option<String> = conn
            .query_row(
                "SELECT name FROM categories WHERE deleted_at IS NULL AND LOWER(name) = LOWER(?1)",
                params![raw_category],
                |row| row.get(0),
            )
            .optional()?;
        active_custom.unwrap_or_else(|| "note".to_string())
    };

    let now = current_unix_timestamp();
    let device_id = get_or_create_local_device_id(conn)?;
    let rows_affected = conn.execute(
        "UPDATE entries
         SET category = ?1,
             deleted_at = NULL,
             updated_at = ?2,
             revision = revision + 1,
             updated_by = ?3,
             sync_dirty = 1
         WHERE id = ?4 AND deleted_at IS NOT NULL AND purged_at IS NULL",
        params![target_category, now, device_id, id],
    )?;
    Ok(rows_affected > 0)
}

fn purge_trash_before(conn: &Connection, cutoff: Option<i64>) -> Result<usize, DbError> {
    let now = current_unix_timestamp();
    let device_id = get_or_create_local_device_id(conn)?;
    let rows_affected = conn.execute(
        "UPDATE entries
         SET title = '',
             is_favorite = 0,
             encrypted_data = X'',
             purged_at = ?1,
             updated_at = ?1,
             revision = revision + 1,
             updated_by = ?2,
             sync_dirty = 1
         WHERE deleted_at IS NOT NULL AND purged_at IS NULL AND (?3 IS NULL OR deleted_at <= ?3)",
        params![now, device_id, cutoff],
    )?;
    Ok(rows_affected)
}

// ----------------------------------------------------------------------------
// 10. duplicate_entry
// - Duplicates an active vault entry with fresh UUIDs and a "(Copy)" suffix,
//   excluding password history.
//
// Args:
//   - conn: Active SQLite connection.
//   - master_key: Active 32-byte vault master key.
//   - id: Source vault entry UUID to duplicate.
//
// Return:
//   - Result<VaultEntry, DbError>: Newly created duplicate vault entry.
// ----------------------------------------------------------------------------
pub fn duplicate_entry(
    conn: &Connection,
    master_key: &[u8; 32],
    id: &str,
) -> Result<VaultEntry, DbError> {
    let source = get_entry_by_id(conn, master_key, id)?
        .ok_or_else(|| DbError::EntryNotFound(id.to_string()))?;

    let now = current_unix_timestamp();
    let mut copy_fields = Vec::with_capacity(source.fields.len());
    for f in &source.fields {
        copy_fields.push(CustomField {
            id: generate_uuid_v4(),
            label: f.label.clone(),
            field_type: f.field_type,
            value: f.value.clone(),
        });
    }

    let duplicated = VaultEntry {
        id: generate_uuid_v4(),
        title: format!("{} (Copy)", source.title.trim()),
        category: source.category.clone(),
        is_favorite: false,
        fields: copy_fields,
        notes: source.notes.clone(),
        password_history: Vec::new(),
        password_updated_at: if has_non_empty_concealed(&source.fields) {
            Some(now)
        } else {
            None
        },
        android_packages: source.android_packages.clone(),
        categories: source.categories.clone(),
        template: source.template.clone(),
        icon: source.icon.clone(),
        created_at: now,
        updated_at: now,
    };

    create_entry(conn, master_key, &duplicated)?;
    Ok(duplicated)
}

// ----------------------------------------------------------------------------
// 11. bulk_move_category
// - Atomically moves multiple active non-TOTP entries to a target built-in or
//   custom category inside one IMMEDIATE transaction.
//
// Args:
//   - conn: Active SQLite connection.
//   - ids: Slice of entry UUIDs to move.
//   - target_category: Destination built-in or active custom category name.
//
// Return:
//   - Result<usize, DbError>: Count of entries updated.
// ----------------------------------------------------------------------------
pub fn bulk_move_category(
    conn: &Connection,
    ids: &[String],
    target_category: &str,
) -> Result<usize, DbError> {
    if ids.is_empty() {
        return Ok(0);
    }

    let trimmed = target_category.trim();
    let lower = trimmed.to_lowercase();
    let resolved_category = if is_builtin_category(&lower) && lower != "totp" {
        lower
    } else {
        let active_custom: Option<String> = conn
            .query_row(
                "SELECT name FROM categories WHERE deleted_at IS NULL AND LOWER(name) = LOWER(?1)",
                params![trimmed],
                |row| row.get(0),
            )
            .optional()?;
        active_custom.ok_or_else(|| {
            DbError::InvalidCategoryName(format!("Target category '{}' does not exist.", trimmed))
        })?
    };

    let now = current_unix_timestamp();
    let device_id = get_or_create_local_device_id(conn)?;
    let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
    let mut moved = 0usize;
    for id in ids {
        let affected = tx.execute(
            "UPDATE entries
             SET category = ?1, updated_at = ?2, revision = revision + 1, updated_by = ?3, sync_dirty = 1
             WHERE id = ?4 AND deleted_at IS NULL AND purged_at IS NULL AND LOWER(category) != 'totp'",
            params![resolved_category, now, device_id, id],
        )?;
        moved += affected;
    }
    tx.commit()?;
    Ok(moved)
}

/// Outcome of an atomic bulk label add/remove operation across active entries.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub struct BulkLabelUpdateResult {
    pub updated: usize,
    pub skipped_limit: usize,
}

// ----------------------------------------------------------------------------
// 11b. bulk_update_entry_labels
// - Atomically adds and/or removes custom labels inside each active non-TOTP
//   entry's encrypted payload without altering its immutable template or fields.
//
// Args:
//   - conn: Active SQLite connection.
//   - master_key: Active 32-byte vault master key.
//   - ids: Slice of entry UUIDs to update.
//   - add_labels: Custom label names to add to each entry.
//   - remove_labels: Custom label names to remove from each entry.
//
// Return:
//   - Result<BulkLabelUpdateResult, DbError>: Counts of updated entries and
//     entries that hit `MAX_CATEGORIES_PER_ENTRY`.
// ----------------------------------------------------------------------------
pub fn bulk_update_entry_labels(
    conn: &Connection,
    master_key: &[u8; 32],
    ids: &[String],
    add_labels: &[String],
    remove_labels: &[String],
) -> Result<BulkLabelUpdateResult, DbError> {
    if ids.is_empty() || (add_labels.is_empty() && remove_labels.is_empty()) {
        return Ok(BulkLabelUpdateResult {
            updated: 0,
            skipped_limit: 0,
        });
    }

    let mut resolved_adds: Vec<String> = Vec::new();
    let mut add_seen: HashSet<String> = HashSet::new();
    for raw in add_labels {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let lower = trimmed.to_lowercase();
        if is_builtin_category(&lower) {
            return Err(DbError::InvalidCategoryName(format!(
                "Cannot assign built-in template '{}' as a label.",
                trimmed
            )));
        }
        if !add_seen.insert(lower) {
            continue;
        }
        let active_custom: Option<String> = conn
            .query_row(
                "SELECT name FROM categories WHERE deleted_at IS NULL AND LOWER(name) = LOWER(?1)",
                params![trimmed],
                |row| row.get(0),
            )
            .optional()?;
        let canonical = active_custom.ok_or_else(|| {
            DbError::InvalidCategoryName(format!("Target label '{}' does not exist.", trimmed))
        })?;
        resolved_adds.push(canonical);
    }

    let mut remove_set: HashSet<String> = HashSet::new();
    for raw in remove_labels {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let lower = trimmed.to_lowercase();
        if !is_builtin_category(&lower) {
            remove_set.insert(lower);
        }
    }

    if resolved_adds.is_empty() && remove_set.is_empty() {
        return Ok(BulkLabelUpdateResult {
            updated: 0,
            skipped_limit: 0,
        });
    }

    // If a label is listed in both add and remove, explicit add takes precedence
    for added in &resolved_adds {
        remove_set.remove(&added.to_lowercase());
    }

    let now = current_unix_timestamp();
    let device_id = get_or_create_local_device_id(conn)?;
    let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
    let mut updated = 0usize;
    let mut skipped_limit = 0usize;
    let mut seen_ids: HashSet<&str> = HashSet::new();

    for id in ids {
        if !seen_ids.insert(id.as_str()) {
            continue;
        }
        let row_opt: Option<(String, Vec<u8>)> = tx
            .query_row(
                "SELECT category, encrypted_data
                 FROM entries
                 WHERE id = ?1 AND deleted_at IS NULL AND purged_at IS NULL AND LOWER(category) != 'totp'",
                params![id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;

        let (category, encrypted_data) = match row_opt {
            Some(r) => r,
            None => continue,
        };
        if encrypted_data.is_empty() {
            continue;
        }

        let decrypted = cipher::decrypt(master_key, &encrypted_data)?;
        let mut payload: VaultItemPayload = serde_json::from_slice(&decrypted)?;
        let resolved_tpl = payload
            .template
            .clone()
            .or_else(|| normalize_optional_template(None, &category));

        let original_cats = sanitize_entry_categories(&category, &payload.categories);
        let mut next_cats: Vec<String> = Vec::with_capacity(original_cats.len() + resolved_adds.len());
        let mut next_seen: HashSet<String> = HashSet::new();

        // Keep immutable primary template/category first
        let primary = resolved_tpl.as_deref().unwrap_or(&category);
        if !primary.trim().is_empty() {
            next_seen.insert(primary.trim().to_lowercase());
            next_cats.push(primary.trim().to_string());
        }

        // Keep existing custom labels that are not being removed
        for existing in &original_cats {
            let lower = existing.to_lowercase();
            if is_builtin_category(&lower) || remove_set.contains(&lower) {
                continue;
            }
            if next_seen.insert(lower) && next_cats.len() < MAX_CATEGORIES_PER_ENTRY {
                next_cats.push(existing.clone());
            }
        }

        // Append newly added custom labels up to MAX_CATEGORIES_PER_ENTRY
        let mut hit_limit = false;
        for add_lbl in &resolved_adds {
            let lower = add_lbl.to_lowercase();
            if next_seen.contains(&lower) {
                continue;
            }
            if next_cats.len() >= MAX_CATEGORIES_PER_ENTRY {
                hit_limit = true;
                continue;
            }
            next_seen.insert(lower);
            next_cats.push(add_lbl.clone());
        }

        if hit_limit {
            skipped_limit += 1;
        }

        if next_cats == original_cats && payload.template == resolved_tpl {
            continue;
        }

        payload.categories = next_cats;
        payload.template = resolved_tpl;

        let json_bytes = Zeroizing::new(serde_json::to_vec(&payload)?);
        let re_encrypted = cipher::encrypt(master_key, &json_bytes)?;
        tx.execute(
            "UPDATE entries
             SET encrypted_data = ?1, updated_at = ?2, revision = revision + 1, updated_by = ?3, sync_dirty = 1
             WHERE id = ?4",
            params![re_encrypted, now, device_id, id],
        )?;
        updated += 1;
    }

    tx.commit()?;
    Ok(BulkLabelUpdateResult {
        updated,
        skipped_limit,
    })
}

// ----------------------------------------------------------------------------
// 12. bulk_soft_delete_entries
// - Atomically soft-deletes multiple active entries into Trash.
//
// Args:
//   - conn: Active SQLite connection.
//   - ids: Slice of entry UUIDs to move to Trash.
//
// Return:
//   - Result<usize, DbError>: Count of entries soft-deleted.
// ----------------------------------------------------------------------------
pub fn bulk_soft_delete_entries(conn: &Connection, ids: &[String]) -> Result<usize, DbError> {
    if ids.is_empty() {
        return Ok(0);
    }
    let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
    let mut deleted = 0usize;
    for id in ids {
        if soft_delete_entry(&tx, id)? {
            deleted += 1;
        }
    }
    tx.commit()?;
    Ok(deleted)
}

// ----------------------------------------------------------------------------
// 13. bulk_restore_entries
// - Atomically restores multiple trashed entries back to the active vault.
//
// Args:
//   - conn: Active SQLite connection.
//   - ids: Slice of trashed entry UUIDs to restore.
//
// Return:
//   - Result<usize, DbError>: Count of entries restored.
// ----------------------------------------------------------------------------
pub fn bulk_restore_entries(conn: &Connection, ids: &[String]) -> Result<usize, DbError> {
    if ids.is_empty() {
        return Ok(0);
    }
    let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
    let mut restored = 0usize;
    for id in ids {
        if restore_entry(&tx, id)? {
            restored += 1;
        }
    }
    tx.commit()?;
    Ok(restored)
}

// ----------------------------------------------------------------------------
// 14. empty_trash
// - Permanently scrubs all entries currently in Trash into purged sync
//   tombstones.
//
// Args:
//   - conn: Active SQLite connection.
//
// Return:
//   - Result<usize, DbError>: Count of trashed entries permanently purged.
// ----------------------------------------------------------------------------
pub fn empty_trash(conn: &Connection) -> Result<usize, DbError> {
    purge_trash_before(conn, None)
}

// ----------------------------------------------------------------------------
// 15. auto_purge_expired_trash
// - Automatically scrubs trashed entries older than `retention_secs` into
//   purged sync tombstones.
//
// Args:
//   - conn: Active SQLite connection.
//   - retention_secs: Maximum age in seconds before trashed items expire.
//
// Return:
//   - Result<usize, DbError>: Count of expired trashed entries purged.
// ----------------------------------------------------------------------------
pub fn auto_purge_expired_trash(conn: &Connection, retention_secs: i64) -> Result<usize, DbError> {
    let cutoff = current_unix_timestamp().saturating_sub(retention_secs.max(0));
    purge_trash_before(conn, Some(cutoff))
}

// ----------------------------------------------------------------------------
// 16. purge_entry
// - Permanently scrubs an entry's title and encrypted payload while retaining
//   a purged tombstone for Delta + Checkpoint synchronization.
//
// Args:
//   - conn: Active SQLite connection.
//   - id: Unique vault entry UUID to purge.
//
// Return:
//   - Result<bool, DbError>: True if a non-purged entry was scrubbed.
// ----------------------------------------------------------------------------
pub fn purge_entry(conn: &Connection, id: &str) -> Result<bool, DbError> {
    let now = current_unix_timestamp();
    let device_id = get_or_create_local_device_id(conn)?;
    let rows_affected = conn.execute(
        "UPDATE entries
         SET title = '',
             is_favorite = 0,
             encrypted_data = X'',
             deleted_at = COALESCE(deleted_at, ?1),
             purged_at = ?1,
             updated_at = ?1,
             revision = revision + 1,
             updated_by = ?2,
             sync_dirty = 1
         WHERE id = ?3 AND purged_at IS NULL",
        params![now, device_id, id],
    )?;
    Ok(rows_affected > 0)
}

// ----------------------------------------------------------------------------
// Favorites, Search & Category Payload Synchronization
// ----------------------------------------------------------------------------

// ----------------------------------------------------------------------------
// 17. toggle_favorite
// - Toggles the favorite flag of an active vault entry and bumps sync metadata.
//
// Args:
//   - conn: Active SQLite connection.
//   - id: Unique active vault entry UUID.
//
// Return:
//   - Result<bool, DbError>: New favorite state (`true` if now favorited).
// ----------------------------------------------------------------------------
pub fn toggle_favorite(conn: &Connection, id: &str) -> Result<bool, DbError> {
    let current_fav: Option<i64> = conn
        .query_row(
            "SELECT is_favorite FROM entries WHERE id = ?1 AND deleted_at IS NULL",
            params![id],
            |row| row.get(0),
        )
        .optional()?;

    let current = match current_fav {
        Some(val) => val,
        None => return Err(DbError::EntryNotFound(id.to_string())),
    };

    let next = if current == 1 { 0 } else { 1 };
    let now = current_unix_timestamp();
    let device_id = get_or_create_local_device_id(conn)?;
    conn.execute(
        "UPDATE entries
         SET is_favorite = ?1, updated_at = ?2, revision = revision + 1, updated_by = ?3, sync_dirty = 1
         WHERE id = ?4 AND deleted_at IS NULL",
        params![next, now, device_id, id],
    )?;

    Ok(next == 1)
}

// ----------------------------------------------------------------------------
// 18. search_entry_headers
// - Searches active lightweight entry headers by SQL `LIKE` on title and
//   optional category filter without decrypting payloads.
//
// Args:
//   - conn: Active SQLite connection.
//   - query: Substring query (LIKE wildcards are escaped automatically).
//   - category: Optional exact category filter.
//
// Return:
//   - Result<Vec<VaultEntryHeader>, DbError>: Matching active entry headers.
// ----------------------------------------------------------------------------
pub fn search_entry_headers(
    conn: &Connection,
    query: &str,
    category: Option<&str>,
) -> Result<Vec<VaultEntryHeader>, DbError> {
    let escaped_query = query
        .trim()
        .replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_");
    let mut stmt = conn.prepare(
        "SELECT id, title, category, is_favorite, updated_at
         FROM entries
         WHERE deleted_at IS NULL
           AND (?1 IS NULL OR category = ?1)
           AND (?2 = '' OR title LIKE '%' || ?2 || '%' ESCAPE '\\')
         ORDER BY is_favorite DESC, updated_at DESC",
    )?;

    let rows = stmt.query_map(params![category, escaped_query], |row| {
        let is_fav: i64 = row.get(3)?;
        Ok(VaultEntryHeader {
            id: row.get(0)?,
            title: row.get(1)?,
            category: row.get(2)?,
            is_favorite: is_fav == 1,
            updated_at: row.get(4)?,
            deleted_at: None,
            categories: Vec::new(),
            template: None,
            icon: None,
        })
    })?;

    let mut headers = Vec::new();
    for row in rows {
        headers.push(row?);
    }

    Ok(headers)
}

// ----------------------------------------------------------------------------
// 19. sync_payload_categories_change
// - Propagates a custom category rename or deletion into encrypted
//   `payload.categories` lists across affected active entries.
//
// Args:
//   - conn: Active SQLite connection.
//   - master_key: Active 32-byte vault master key.
//   - old_name: Previous category name to match case-insensitively.
//   - new_name: Replacement category name, or None when deleted.
//
// Return:
//   - Result<usize, DbError>: Count of entries re-encrypted and updated.
// ----------------------------------------------------------------------------
pub fn sync_payload_categories_change(
    conn: &Connection,
    master_key: &[u8; 32],
    old_name: &str,
    new_name: Option<&str>,
) -> Result<usize, DbError> {
    let run = |c: &Connection| -> Result<usize, DbError> {
        let headers = list_entry_headers_with_meta(c, master_key)?;
        let old_lower = old_name.to_lowercase();
        let mut updated_count = 0usize;
        for h in headers {
            if !h.categories.iter().any(|c| c.to_lowercase() == old_lower) {
                continue;
            }
            if let Some(mut entry) = get_entry_by_id(c, master_key, &h.id)? {
                let mut next_cats: Vec<String> = entry
                    .categories
                    .iter()
                    .filter_map(|c| {
                        if c.to_lowercase() == old_lower {
                            new_name.map(String::from)
                        } else {
                            Some(c.clone())
                        }
                    })
                    .collect();
                if next_cats.is_empty() {
                    next_cats.push("note".to_string());
                }
                entry.category = next_cats[0].clone();
                entry.categories = next_cats;
                entry.updated_at = current_unix_timestamp();
                update_entry(c, master_key, &entry)?;
                updated_count += 1;
            }
        }
        Ok(updated_count)
    };

    if conn.is_autocommit() {
        let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
        let updated = run(&tx)?;
        tx.commit()?;
        Ok(updated)
    } else {
        run(conn)
    }
}

fn payload_matches_query(payload: &VaultItemPayload, query_lower: &str) -> bool {
    if payload.categories.iter().any(|c| c.to_lowercase().contains(query_lower)) {
        return true;
    }
    if let Some(ref note) = payload.notes {
        if note.to_lowercase().contains(query_lower) {
            return true;
        }
    }

    // Never match concealed secrets, PIN/CVV codes, TOTP seeds, or visual dividers
    for field in &payload.fields {
        if matches!(
            field.field_type,
            FieldType::Concealed | FieldType::Pin | FieldType::Totp | FieldType::Divider
        ) {
            continue;
        }
        if field.label.to_lowercase().contains(query_lower)
            || field.value.to_lowercase().contains(query_lower)
        {
            return true;
        }
    }

    false
}

/// Safe public summary of a TOTP authenticator item returned to the UI without exposing seeds.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TotpItemSummary {
    pub entry_id: String,
    pub entry_title: String,
    pub entry_category: String,
    pub is_standalone: bool,
    pub is_favorite: bool,
    pub field_id: String,
    pub field_label: String,
    pub account_hint: Option<String>,
    pub issuer: Option<String>,
    pub code: Option<String>,
    pub digits: u32,
    pub period: u64,
    pub remaining_seconds: u64,
    pub is_invalid: bool,
}

fn extract_account_hint(payload: &VaultItemPayload, is_standalone: bool) -> Option<String> {
    let semantic_match = payload.fields.iter().find(|f| {
        if f.field_type != FieldType::Text || f.value.trim().is_empty() {
            return false;
        }
        let lbl = f.label.to_lowercase();
        lbl.contains("account")
            || lbl.contains("user")
            || lbl.contains("email")
            || lbl.contains("login")
            || lbl.contains("tài khoản")
            || lbl.contains("tên đăng nhập")
    });
    if let Some(field) = semantic_match {
        return Some(field.value.trim().to_string());
    }
    if is_standalone {
        if let Some(first_text) = payload
            .fields
            .iter()
            .find(|f| f.field_type == FieldType::Text && !f.value.trim().is_empty())
        {
            return Some(first_text.value.trim().to_string());
        }
    }
    None
}

// ----------------------------------------------------------------------------
// TOTP Authenticator Summaries & Linking
// ----------------------------------------------------------------------------

// ----------------------------------------------------------------------------
// 20. list_totp_summaries
// - Streams all active encrypted entries, computes live RFC 6238 OTP codes
//   for TOTP fields, and drops decrypted seeds inside Rust.
//
// Args:
//   - conn: Active SQLite connection.
//   - master_key: Active 32-byte vault master key.
//
// Return:
//   - Result<Vec<TotpItemSummary>, DbError>: Safe public TOTP code summaries.
// ----------------------------------------------------------------------------
pub fn list_totp_summaries(
    conn: &Connection,
    master_key: &[u8; 32],
) -> Result<Vec<TotpItemSummary>, DbError> {
    let mut stmt = conn.prepare(
        "SELECT id, title, category, is_favorite, encrypted_data
         FROM entries
         WHERE deleted_at IS NULL
         ORDER BY is_favorite DESC, title COLLATE NOCASE ASC, updated_at DESC",
    )?;

    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, i64>(3)?,
            row.get::<_, Vec<u8>>(4)?,
        ))
    })?;

    let mut summaries = Vec::new();
    for row in rows {
        let (entry_id, entry_title, entry_category, is_fav, encrypted_data) = row?;
        let decrypted_bytes = cipher::decrypt(master_key, &encrypted_data)?;
        let payload: VaultItemPayload = serde_json::from_slice(&decrypted_bytes)?;

        let is_standalone = entry_category.eq_ignore_ascii_case("totp");
        let fallback_account = extract_account_hint(&payload, is_standalone);
        let has_explicit_text_field = is_standalone
            && payload.fields.iter().any(|f| f.field_type == FieldType::Text);

        for field in &payload.fields {
            if field.field_type != FieldType::Totp {
                continue;
            }
            let generated = totp::parse_totp_input(&field.value)
                .and_then(|cfg| totp::generate_totp_now(&cfg));

            match generated {
                Ok(res) => {
                    let resolved_account = if has_explicit_text_field {
                        fallback_account.clone()
                    } else {
                        res.account.or_else(|| fallback_account.clone())
                    };
                    summaries.push(TotpItemSummary {
                        entry_id: entry_id.clone(),
                        entry_title: entry_title.clone(),
                        entry_category: entry_category.clone(),
                        is_standalone,
                        is_favorite: is_fav == 1,
                        field_id: field.id.clone(),
                        field_label: field.label.clone(),
                        account_hint: resolved_account,
                        issuer: res.issuer,
                        code: Some(res.code),
                        digits: res.digits,
                        period: res.period,
                        remaining_seconds: res.remaining_seconds,
                        is_invalid: false,
                    });
                }
                Err(_) => summaries.push(TotpItemSummary {
                    entry_id: entry_id.clone(),
                    entry_title: entry_title.clone(),
                    entry_category: entry_category.clone(),
                    is_standalone,
                    is_favorite: is_fav == 1,
                    field_id: field.id.clone(),
                    field_label: field.label.clone(),
                    account_hint: fallback_account.clone(),
                    issuer: None,
                    code: None,
                    digits: 6,
                    period: 30,
                    remaining_seconds: 0,
                    is_invalid: true,
                }),
            }
        }
    }

    Ok(summaries)
}

// ----------------------------------------------------------------------------
// 21. link_totp_to_entry
// - Atomically moves TOTP field(s) from a standalone `totp` record into an
//   active vault card and purges the standalone record into a tombstone.
//
// Args:
//   - conn: Active SQLite connection.
//   - master_key: Active 32-byte vault master key.
//   - standalone_id: UUID of the standalone `totp` entry to migrate.
//   - target_entry_id: UUID of the destination vault card.
//
// Return:
//   - Result<(), DbError>: Unit result on transaction commit.
// ----------------------------------------------------------------------------
pub fn link_totp_to_entry(
    conn: &Connection,
    master_key: &[u8; 32],
    standalone_id: &str,
    target_entry_id: &str,
) -> Result<(), DbError> {
    if standalone_id == target_entry_id {
        return Err(DbError::InvalidOperation(
            "Cannot link a TOTP record to itself.".to_string(),
        ));
    }

    let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;

    let standalone_active: Option<Option<i64>> = tx
        .query_row(
            "SELECT deleted_at FROM entries WHERE id = ?1 AND purged_at IS NULL",
            params![standalone_id],
            |row| row.get(0),
        )
        .optional()?;
    if !matches!(standalone_active, Some(None)) {
        return Err(DbError::EntryNotFound(standalone_id.to_string()));
    }

    let standalone = get_entry_by_id(&tx, master_key, standalone_id)?
        .ok_or_else(|| DbError::EntryNotFound(standalone_id.to_string()))?;
    if !standalone.category.eq_ignore_ascii_case("totp") {
        return Err(DbError::InvalidOperation(
            "Source entry is not a standalone TOTP item.".to_string(),
        ));
    }

    let target_active: Option<Option<i64>> = tx
        .query_row(
            "SELECT deleted_at FROM entries WHERE id = ?1 AND purged_at IS NULL",
            params![target_entry_id],
            |row| row.get(0),
        )
        .optional()?;
    if !matches!(target_active, Some(None)) {
        return Err(DbError::EntryNotFound(target_entry_id.to_string()));
    }

    let mut target = get_entry_by_id(&tx, master_key, target_entry_id)?
        .ok_or_else(|| DbError::EntryNotFound(target_entry_id.to_string()))?;
    if target.category.eq_ignore_ascii_case("totp") {
        return Err(DbError::InvalidOperation(
            "Target entry must be a vault card, not another standalone TOTP item.".to_string(),
        ));
    }

    let totp_fields: Vec<CustomField> = standalone
        .fields
        .iter()
        .filter(|f| f.field_type == FieldType::Totp)
        .cloned()
        .collect();
    if totp_fields.is_empty() {
        return Err(DbError::InvalidOperation(
            "Source TOTP item contains no TOTP fields.".to_string(),
        ));
    }

    let mut existing_ids: HashSet<String> = target.fields.iter().map(|f| f.id.clone()).collect();
    for mut tf in totp_fields {
        if existing_ids.contains(&tf.id) {
            tf.id = generate_uuid_v4();
        }
        existing_ids.insert(tf.id.clone());
        target.fields.push(tf);
    }

    target.is_favorite = target.is_favorite || standalone.is_favorite;
    target.updated_at = current_unix_timestamp();

    update_entry(&tx, master_key, &target)?;
    purge_entry(&tx, standalone_id)?;
    tx.commit()?;

    Ok(())
}

// ----------------------------------------------------------------------------
// Streaming Deep Header Search
// ----------------------------------------------------------------------------

// ----------------------------------------------------------------------------
// 22. search_entry_headers_deep
// - Searches active entries across titles, notes, categories, and non-secret
//   fields one row at a time, zeroizing each payload immediately per iteration.
//
// Args:
//   - conn: Active SQLite connection.
//   - master_key: Active 32-byte vault master key.
//   - query: Case-insensitive search query string.
//   - category: Optional category filter.
//
// Return:
//   - Result<Vec<VaultEntryHeader>, DbError>: Matching active entry headers.
// ----------------------------------------------------------------------------
pub fn search_entry_headers_deep(
    conn: &Connection,
    master_key: &[u8; 32],
    query: &str,
    category: Option<&str>,
) -> Result<Vec<VaultEntryHeader>, DbError> {
    let query_lower = query.trim().to_lowercase();
    if query_lower.is_empty() {
        return search_entry_headers(conn, "", category);
    }

    let cat_lower = category.map(|c| c.to_lowercase());
    let mut stmt = conn.prepare(
        "SELECT id, title, category, is_favorite, encrypted_data, updated_at
         FROM entries
         WHERE deleted_at IS NULL
         ORDER BY is_favorite DESC, updated_at DESC",
    )?;

    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, i64>(3)?,
            row.get::<_, Vec<u8>>(4)?,
            row.get::<_, i64>(5)?,
        ))
    })?;

    let mut headers = Vec::new();
    for row in rows {
        let (id, title, entry_category, is_fav, encrypted_data, updated_at) = row?;

        if let Some(ref filter_cat) = cat_lower {
            if entry_category.to_lowercase() != *filter_cat {
                continue;
            }
        }

        let mut header = VaultEntryHeader {
            id,
            title,
            category: entry_category,
            is_favorite: is_fav == 1,
            updated_at,
            deleted_at: None,
            categories: Vec::new(),
            template: None,
            icon: None,
        };

        if header.title.to_lowercase().contains(&query_lower) {
            headers.push(header);
            continue;
        }

        // Decrypt and inspect only this single entry's payload; Zeroizing & ZeroizeOnDrop clear RAM at scope end.
        let decrypted_bytes = cipher::decrypt(master_key, &encrypted_data)?;
        let mut payload: VaultItemPayload = serde_json::from_slice(&decrypted_bytes)?;
        if payload_matches_query(&payload, &query_lower) {
            header.categories = sanitize_entry_categories(&header.category, &payload.categories);
            header.template = payload
                .template
                .take()
                .or_else(|| normalize_optional_template(None, &header.category));
            header.icon = payload.icon.take();
            headers.push(header);
        }
    }

    Ok(headers)
}

fn load_raw_entry_passkeys(
    conn: &Connection,
    master_key: &[u8; 32],
    entry_id: &str,
) -> Result<Vec<PasskeyCredential>, DbError> {
    let encrypted_opt: Option<Vec<u8>> = conn
        .query_row(
            "SELECT encrypted_data FROM entries WHERE id = ?1 AND purged_at IS NULL",
            params![entry_id],
            |row| row.get(0),
        )
        .optional()?;
    let Some(encrypted_data) = encrypted_opt else {
        return Ok(Vec::new());
    };
    if encrypted_data.is_empty() {
        return Ok(Vec::new());
    }
    let decrypted_bytes = cipher::decrypt(master_key, &encrypted_data)?;
    let mut payload: VaultItemPayload = serde_json::from_slice(&decrypted_bytes)?;
    Ok(std::mem::take(&mut payload.passkeys))
}

fn update_entry_payload_passkeys(
    conn: &Connection,
    master_key: &[u8; 32],
    entry_id: &str,
    mutate: impl FnOnce(&mut Vec<PasskeyCredential>) -> bool,
) -> Result<bool, DbError> {
    let encrypted_opt: Option<Vec<u8>> = conn
        .query_row(
            "SELECT encrypted_data FROM entries WHERE id = ?1 AND deleted_at IS NULL AND purged_at IS NULL",
            params![entry_id],
            |row| row.get(0),
        )
        .optional()?;
    let Some(encrypted_data) = encrypted_opt else {
        return Err(DbError::EntryNotFound(entry_id.to_string()));
    };
    let decrypted_bytes = cipher::decrypt(master_key, &encrypted_data)?;
    let mut payload: VaultItemPayload = serde_json::from_slice(&decrypted_bytes)?;
    if !mutate(&mut payload.passkeys) {
        return Ok(false);
    }

    let json_bytes = Zeroizing::new(serde_json::to_vec(&payload)?);
    let new_encrypted = cipher::encrypt(master_key, &json_bytes)?;
    let now = current_unix_timestamp();
    let device_id = get_or_create_local_device_id(conn)?;
    conn.execute(
        "UPDATE entries
         SET encrypted_data = ?1, updated_at = ?2, revision = revision + 1, updated_by = ?3, sync_dirty = 1
         WHERE id = ?4 AND purged_at IS NULL",
        params![new_encrypted, now, device_id, entry_id],
    )?;
    Ok(true)
}

// ----------------------------------------------------------------------------
// WebAuthn Passkey Credential Storage
// ----------------------------------------------------------------------------

// ----------------------------------------------------------------------------
// 23. list_entry_passkeys
// - Lists safe non-secret WebAuthn Passkey metadata attached to a vault entry.
//
// Args:
//   - conn: Active SQLite connection.
//   - master_key: Active 32-byte vault master key.
//   - entry_id: Parent vault entry UUID.
//
// Return:
//   - Result<Vec<PasskeySummary>, DbError>: Non-secret passkey summaries.
// ----------------------------------------------------------------------------
pub fn list_entry_passkeys(
    conn: &Connection,
    master_key: &[u8; 32],
    entry_id: &str,
) -> Result<Vec<PasskeySummary>, DbError> {
    let creds = load_raw_entry_passkeys(conn, master_key, entry_id)?;
    Ok(creds.iter().map(PasskeySummary::from).collect())
}

// ----------------------------------------------------------------------------
// 24. delete_entry_passkey
// - Removes a single Passkey credential from an entry's encrypted payload and
//   marks the entry dirty for sync.
//
// Args:
//   - conn: Active SQLite connection.
//   - master_key: Active 32-byte vault master key.
//   - entry_id: Parent vault entry UUID.
//   - credential_id: Base64url WebAuthn credential ID to delete.
//
// Return:
//   - Result<bool, DbError>: True if a matching credential was removed.
// ----------------------------------------------------------------------------
pub fn delete_entry_passkey(
    conn: &Connection,
    master_key: &[u8; 32],
    entry_id: &str,
    credential_id: &str,
) -> Result<bool, DbError> {
    update_entry_payload_passkeys(conn, master_key, entry_id, |list| {
        let before = list.len();
        list.retain(|c| c.credential_id != credential_id);
        list.len() != before
    })
}

// ----------------------------------------------------------------------------
// 25. touch_passkey_last_used
// - Updates `last_used_at` on a stored Passkey credential after a successful
//   WebAuthn assertion.
//
// Args:
//   - conn: Active SQLite connection.
//   - master_key: Active 32-byte vault master key.
//   - entry_id: Parent vault entry UUID.
//   - credential_id: Base64url WebAuthn credential ID that was used.
//
// Return:
//   - Result<(), DbError>: Unit result on success.
// ----------------------------------------------------------------------------
pub fn touch_passkey_last_used(
    conn: &Connection,
    master_key: &[u8; 32],
    entry_id: &str,
    credential_id: &str,
) -> Result<(), DbError> {
    let now = current_unix_timestamp();
    let _ = update_entry_payload_passkeys(conn, master_key, entry_id, |list| {
        if let Some(c) = list.iter_mut().find(|c| c.credential_id == credential_id) {
            c.last_used_at = Some(now);
            return true;
        }
        false
    })?;
    Ok(())
}

// ----------------------------------------------------------------------------
// 26. find_passkeys_for_rp
// - Streams active entries to locate all Passkeys matching `rp_id` and
//   optional `allow_credential_ids`.
//
// Args:
//   - conn: Active SQLite connection.
//   - master_key: Active 32-byte vault master key.
//   - rp_id: Relying Party domain identifier (case-insensitive).
//   - allow_credential_ids: Optional allowlist of credential IDs; empty means any.
//
// Return:
//   - Result<Vec<(String, String, PasskeyCredential)>, DbError>: Matching
//     `(entry_id, entry_title, credential)` tuples.
// ----------------------------------------------------------------------------
pub fn find_passkeys_for_rp(
    conn: &Connection,
    master_key: &[u8; 32],
    rp_id: &str,
    allow_credential_ids: &[String],
) -> Result<Vec<(String, String, PasskeyCredential)>, DbError> {
    let target_rp = rp_id.trim().to_ascii_lowercase();
    let mut stmt = conn.prepare(
        "SELECT id, title, encrypted_data
         FROM entries
         WHERE deleted_at IS NULL AND purged_at IS NULL
         ORDER BY is_favorite DESC, updated_at DESC",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, Vec<u8>>(2)?,
        ))
    })?;

    let mut matches = Vec::new();
    for row in rows {
        let (entry_id, title, encrypted_data) = row?;
        if encrypted_data.is_empty() {
            continue;
        }
        let decrypted_bytes = cipher::decrypt(master_key, &encrypted_data)?;
        let mut payload: VaultItemPayload = serde_json::from_slice(&decrypted_bytes)?;
        for pk in std::mem::take(&mut payload.passkeys) {
            if pk.rp_id.to_ascii_lowercase() != target_rp {
                continue;
            }
            if !allow_credential_ids.is_empty()
                && !allow_credential_ids.iter().any(|id| id == &pk.credential_id)
            {
                continue;
            }
            matches.push((entry_id.clone(), title.clone(), pk));
        }
    }
    Ok(matches)
}

// ----------------------------------------------------------------------------
// 27. save_passkey_to_vault
// - Attaches a newly created Passkey to an existing matching login entry (same
//   RP and username) or creates a new `login` entry automatically.
//
// Args:
//   - conn: Active SQLite connection.
//   - master_key: Active 32-byte vault master key.
//   - cred: Newly generated WebAuthn Passkey credential.
//   - origin_url: Optional website origin URL for newly created entries.
//
// Return:
//   - Result<String, DbError>: Target vault `entry_id` holding the passkey.
// ----------------------------------------------------------------------------
pub fn save_passkey_to_vault(
    conn: &Connection,
    master_key: &[u8; 32],
    cred: PasskeyCredential,
    origin_url: Option<&str>,
) -> Result<String, DbError> {
    let target_rp = cred.rp_id.to_ascii_lowercase();
    let target_user = cred.user_name.trim().to_ascii_lowercase();

    // Try attaching to an existing active login entry that matches RP domain & username
    let mut stmt = conn.prepare(
        "SELECT id, encrypted_data FROM entries WHERE deleted_at IS NULL AND purged_at IS NULL",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, Vec<u8>>(1)?))
    })?;

    let mut matched_entry_id: Option<String> = None;
    for row in rows {
        let (entry_id, encrypted_data) = row?;
        if encrypted_data.is_empty() {
            continue;
        }
        let decrypted_bytes = cipher::decrypt(master_key, &encrypted_data)?;
        let payload: VaultItemPayload = serde_json::from_slice(&decrypted_bytes)?;

        let url_matches = payload.fields.iter().any(|f| {
            f.field_type == FieldType::Url
                && f.value.to_ascii_lowercase().contains(&target_rp)
        });
        let user_matches = target_user.is_empty()
            || payload.fields.iter().any(|f| {
                f.field_type == FieldType::Text
                    && f.value.trim().to_ascii_lowercase() == target_user
            });

        if url_matches && user_matches {
            matched_entry_id = Some(entry_id);
            break;
        }
    }

    if let Some(entry_id) = matched_entry_id {
        let cred_clone = cred.clone();
        update_entry_payload_passkeys(conn, master_key, &entry_id, |list| {
            list.retain(|existing| existing.credential_id != cred_clone.credential_id);
            list.push(cred_clone);
            true
        })?;
        return Ok(entry_id);
    }

    // Create a brand-new login entry for this Passkey
    let entry_id = generate_uuid_v4();
    let now = current_unix_timestamp();
    let mut fields = Vec::new();
    if !cred.user_name.trim().is_empty() {
        fields.push(CustomField {
            id: generate_uuid_v4(),
            label: "Username".to_string(),
            field_type: FieldType::Text,
            value: cred.user_name.clone(),
        });
    }
    let url_val = origin_url
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| format!("https://{}", cred.rp_id));
    fields.push(CustomField {
        id: generate_uuid_v4(),
        label: "Website".to_string(),
        field_type: FieldType::Url,
        value: url_val,
    });

    let title = if !cred.rp_name.trim().is_empty() {
        cred.rp_name.clone()
    } else {
        cred.rp_id.clone()
    };

    let entry = VaultEntry {
        id: entry_id.clone(),
        title,
        category: "login".to_string(),
        is_favorite: false,
        fields,
        notes: None,
        password_history: Vec::new(),
        password_updated_at: None,
        android_packages: Vec::new(),
        categories: vec!["login".to_string()],
        template: Some("login".to_string()),
        icon: None,
        created_at: now,
        updated_at: now,
    };
    if conn.is_autocommit() {
        let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
        create_entry(&tx, master_key, &entry)?;
        update_entry_payload_passkeys(&tx, master_key, &entry_id, |list| {
            list.push(cred);
            true
        })?;
        tx.commit()?;
    } else {
        create_entry(conn, master_key, &entry)?;
        update_entry_payload_passkeys(conn, master_key, &entry_id, |list| {
            list.push(cred);
            true
        })?;
    }

    Ok(entry_id)
}
