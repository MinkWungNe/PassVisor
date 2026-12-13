// ============================================================================
// File: entries.rs
// Description: Encrypted vault entry CRUD, header listing, SQL search, and
//              streaming single-row deep header search with zero bulk plaintext.
// ============================================================================

use std::collections::HashSet;
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use crate::crypto::{cipher, totp};
use crate::models::{CustomField, FieldType, VaultEntry, VaultEntryHeader, VaultItemPayload};
use super::backup::generate_uuid_v4;
use super::error::DbError;

// Internal borrowed payload structure to serialize dynamic fields without heap cloning.
#[derive(Serialize)]
struct VaultItemPayloadRef<'a> {
    fields: &'a [CustomField],
    notes: Option<&'a str>,
}

/// Encrypts and persists a new dynamic vault item into SQLite database.
pub fn create_entry(
    conn: &Connection,
    master_key: &[u8; 32],
    entry: &VaultEntry,
) -> Result<(), DbError> {
    let payload = VaultItemPayloadRef {
        fields: &entry.fields,
        notes: entry.notes.as_deref(),
    };

    let json_bytes = Zeroizing::new(serde_json::to_vec(&payload)?);
    let encrypted_data = cipher::encrypt(master_key, &json_bytes)?;

    let is_fav_int = if entry.is_favorite { 1 } else { 0 };
    conn.execute(
        "INSERT INTO entries (id, title, category, is_favorite, encrypted_data, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            entry.id,
            entry.title,
            entry.category,
            is_fav_int,
            encrypted_data,
            entry.created_at,
            entry.updated_at
        ],
    )?;

    Ok(())
}

/// Retrieves and decrypts a single vault item by its unique ID.
pub fn get_entry_by_id(
    conn: &Connection,
    master_key: &[u8; 32],
    id: &str,
) -> Result<Option<VaultEntry>, DbError> {
    let mut stmt = conn.prepare(
        "SELECT id, title, category, is_favorite, encrypted_data, created_at, updated_at
         FROM entries WHERE id = ?1",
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

    Ok(Some(VaultEntry {
        id: item_id,
        title,
        category,
        is_favorite: is_fav == 1,
        fields: std::mem::take(&mut payload.fields),
        notes: payload.notes.take(),
        created_at,
        updated_at,
    }))
}

/// Retrieves lightweight summary headers for all entries without decrypting payloads.
pub fn list_entry_headers(conn: &Connection) -> Result<Vec<VaultEntryHeader>, DbError> {
    let mut stmt = conn.prepare(
        "SELECT id, title, category, is_favorite, updated_at
         FROM entries ORDER BY is_favorite DESC, updated_at DESC",
    )?;

    let rows = stmt.query_map([], |row| {
        let is_fav: i64 = row.get(3)?;
        Ok(VaultEntryHeader {
            id: row.get(0)?,
            title: row.get(1)?,
            category: row.get(2)?,
            is_favorite: is_fav == 1,
            updated_at: row.get(4)?,
        })
    })?;

    let mut headers = Vec::new();
    for row in rows {
        headers.push(row?);
    }

    Ok(headers)
}

/// Re-encrypts payload and updates an existing entry in the database.
pub fn update_entry(
    conn: &Connection,
    master_key: &[u8; 32],
    entry: &VaultEntry,
) -> Result<(), DbError> {
    let payload = VaultItemPayloadRef {
        fields: &entry.fields,
        notes: entry.notes.as_deref(),
    };
    let json_bytes = Zeroizing::new(serde_json::to_vec(&payload)?);
    let encrypted_data = cipher::encrypt(master_key, &json_bytes)?;

    let is_fav_int = if entry.is_favorite { 1 } else { 0 };
    let rows_affected = conn.execute(
        "UPDATE entries
         SET title = ?1, category = ?2, is_favorite = ?3, encrypted_data = ?4, updated_at = ?5
         WHERE id = ?6",
        params![
            entry.title,
            entry.category,
            is_fav_int,
            encrypted_data,
            entry.updated_at,
            entry.id
        ],
    )?;

    if rows_affected == 0 {
        return Err(DbError::EntryNotFound(entry.id.clone()));
    }

    Ok(())
}

/// Deletes an entry from SQLite database by its ID.
pub fn delete_entry(conn: &Connection, id: &str) -> Result<bool, DbError> {
    let rows_affected = conn.execute("DELETE FROM entries WHERE id = ?1", params![id])?;
    Ok(rows_affected > 0)
}

/// Toggles the favorite status of a vault entry.
pub fn toggle_favorite(conn: &Connection, id: &str) -> Result<bool, DbError> {
    let current_fav: Option<i64> = conn
        .query_row("SELECT is_favorite FROM entries WHERE id = ?1", params![id], |row| row.get(0))
        .optional()?;

    let current = match current_fav {
        Some(val) => val,
        None => return Err(DbError::EntryNotFound(id.to_string())),
    };

    let next = if current == 1 { 0 } else { 1 };
    conn.execute(
        "UPDATE entries SET is_favorite = ?1 WHERE id = ?2",
        params![next, id],
    )?;

    Ok(next == 1)
}

/// Searches lightweight entry headers by title and category without decryption.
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
         WHERE (?1 IS NULL OR category = ?1)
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
        })
    })?;

    let mut headers = Vec::new();
    for row in rows {
        headers.push(row?);
    }

    Ok(headers)
}

fn payload_matches_query(payload: &VaultItemPayload, query_lower: &str) -> bool {
    if let Some(ref note) = payload.notes {
        if note.to_lowercase().contains(query_lower) {
            return true;
        }
    }

    // Never match concealed secrets or TOTP seeds
    for field in &payload.fields {
        if matches!(field.field_type, FieldType::Concealed | FieldType::Totp) {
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

fn current_unix_timestamp() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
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

/// Streams all encrypted entries, generates live RFC 6238 OTP codes for TOTP fields,
/// and drops decrypted seeds inside Rust without exposing secrets across IPC.
pub fn list_totp_summaries(
    conn: &Connection,
    master_key: &[u8; 32],
) -> Result<Vec<TotpItemSummary>, DbError> {
    let mut stmt = conn.prepare(
        "SELECT id, title, category, is_favorite, encrypted_data
         FROM entries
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

        for field in &payload.fields {
            if field.field_type != FieldType::Totp {
                continue;
            }
            let generated = totp::parse_totp_input(&field.value)
                .and_then(|cfg| totp::generate_totp_now(&cfg));

            match generated {
                Ok(res) => summaries.push(TotpItemSummary {
                    entry_id: entry_id.clone(),
                    entry_title: entry_title.clone(),
                    entry_category: entry_category.clone(),
                    is_standalone,
                    is_favorite: is_fav == 1,
                    field_id: field.id.clone(),
                    field_label: field.label.clone(),
                    account_hint: res.account.or_else(|| fallback_account.clone()),
                    issuer: res.issuer,
                    code: Some(res.code),
                    digits: res.digits,
                    period: res.period,
                    remaining_seconds: res.remaining_seconds,
                    is_invalid: false,
                }),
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

/// Atomically moves TOTP field(s) from a standalone `category = "totp"` record into
/// an existing vault card and deletes the standalone record inside one SQLite transaction.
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

    let standalone = get_entry_by_id(&tx, master_key, standalone_id)?
        .ok_or_else(|| DbError::EntryNotFound(standalone_id.to_string()))?;
    if !standalone.category.eq_ignore_ascii_case("totp") {
        return Err(DbError::InvalidOperation(
            "Source entry is not a standalone TOTP item.".to_string(),
        ));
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
    delete_entry(&tx, standalone_id)?;
    tx.commit()?;

    Ok(())
}

/// Searches entry headers across titles, notes, and non-concealed fields one row at a time.
/// Short-circuits decryption when filtered out by category or already matched by title, and
/// zeroizes each decrypted payload immediately at the end of its loop iteration.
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

        let header = VaultEntryHeader {
            id,
            title,
            category: entry_category,
            is_favorite: is_fav == 1,
            updated_at,
        };

        if header.title.to_lowercase().contains(&query_lower) {
            headers.push(header);
            continue;
        }

        // Decrypt and inspect only this single entry's payload; Zeroizing & ZeroizeOnDrop clear RAM at scope end.
        let decrypted_bytes = cipher::decrypt(master_key, &encrypted_data)?;
        let payload: VaultItemPayload = serde_json::from_slice(&decrypted_bytes)?;
        if payload_matches_query(&payload, &query_lower) {
            headers.push(header);
        }
    }

    Ok(headers)
}
