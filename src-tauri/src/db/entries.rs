// ============================================================================
// File: entries.rs
// Description: Encrypted vault entry CRUD, header listing, SQL search, and
//              streaming single-row deep header search with zero bulk plaintext.
// ============================================================================

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use zeroize::Zeroizing;

use crate::crypto::cipher;
use crate::models::{CustomField, FieldType, VaultEntry, VaultEntryHeader, VaultItemPayload};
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
