// ============================================================================
// File: categories.rs
// Description: Custom category validation, normalization, CRUD, and atomic entry
//              reassignment on deletion.
// ============================================================================

use std::time::{SystemTime, UNIX_EPOCH};
use rusqlite::{params, Connection, OptionalExtension};

use crate::models::CustomCategory;
use super::error::DbError;

pub const MAX_CATEGORY_NAME_LEN: usize = 32;
const RESERVED_CATEGORIES: &[&str] = &["all", "favorites", "login", "card", "note", "totp", "trash"];

fn current_unix_timestamp() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

/// Sanitizes and enforces whitelist + reserved-name checks for custom categories.
pub fn validate_category_name(raw: &str) -> Result<(String, String), DbError> {
    if raw.chars().any(|c| c.is_control() || (c.is_whitespace() && c != ' ')) {
        return Err(DbError::InvalidCategoryName(
            "Category name contains invalid control or whitespace characters.".to_string(),
        ));
    }

    let clean = raw
        .trim()
        .split(' ')
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" ");

    let char_count = clean.chars().count();
    if char_count == 0 || char_count > MAX_CATEGORY_NAME_LEN {
        return Err(DbError::InvalidCategoryName(format!(
            "Category name must be between 1 and {} characters.",
            MAX_CATEGORY_NAME_LEN
        )));
    }

    if !clean
        .chars()
        .all(|c| c.is_alphabetic() || c.is_numeric() || matches!(c, ' ' | '_' | '-' | '+'))
    {
        return Err(DbError::InvalidCategoryName(
            "Only letters, numbers, spaces, '_', '-', and '+' are allowed.".to_string(),
        ));
    }

    let normalized = clean.to_lowercase();
    if RESERVED_CATEGORIES.contains(&normalized.as_str()) {
        return Err(DbError::InvalidCategoryName(format!(
            "'{}' is a built-in reserved category.",
            clean
        )));
    }

    Ok((clean, normalized))
}

/// Lists all active user-defined categories ordered alphabetically.
pub fn list_categories(conn: &Connection) -> Result<Vec<CustomCategory>, DbError> {
    let mut stmt = conn.prepare(
        "SELECT id, name, created_at, updated_at
         FROM categories
         WHERE deleted_at IS NULL
         ORDER BY name COLLATE NOCASE ASC",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(CustomCategory {
            id: row.get(0)?,
            name: row.get(1)?,
            created_at: row.get(2)?,
            updated_at: row.get(3)?,
        })
    })?;

    let mut categories = Vec::new();
    for row in rows {
        categories.push(row?);
    }
    Ok(categories)
}

/// Validates, deduplicates (Unicode case-insensitive among active categories), and inserts a custom category.
pub fn create_category(conn: &Connection, raw_name: &str) -> Result<CustomCategory, DbError> {
    let (name, normalized) = validate_category_name(raw_name)?;

    {
        let mut stmt = conn.prepare("SELECT name FROM categories WHERE deleted_at IS NULL")?;
        let existing_names = stmt.query_map([], |row| row.get::<_, String>(0))?;
        for existing in existing_names {
            if existing?.to_lowercase() == normalized {
                return Err(DbError::CategoryAlreadyExists(name));
            }
        }
    }

    let id = super::backup::generate_uuid_v4();
    let now = current_unix_timestamp();
    let device_id = super::settings::get_or_create_local_device_id(conn)?;
    conn.execute(
        "INSERT INTO categories (id, name, created_at, updated_at, deleted_at, revision, updated_by, sync_dirty)
         VALUES (?1, ?2, ?3, ?3, NULL, 1, ?4, 1)",
        params![id, name, now, device_id],
    )?;

    Ok(CustomCategory {
        id,
        name,
        created_at: now,
        updated_at: now,
    })
}

/// Soft-deletes a custom category (creating a sync tombstone) and reassigns active entries to 'note' atomically.
pub fn delete_category(conn: &Connection, id: &str) -> Result<bool, DbError> {
    let name_opt: Option<String> = conn
        .query_row(
            "SELECT name FROM categories WHERE id = ?1 AND deleted_at IS NULL",
            params![id],
            |row| row.get(0),
        )
        .optional()?;

    let cat_name = match name_opt {
        Some(name) => name,
        None => return Ok(false),
    };

    let now = current_unix_timestamp();
    let device_id = super::settings::get_or_create_local_device_id(conn)?;
    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "UPDATE entries
         SET category = 'note', updated_at = ?1, revision = revision + 1, updated_by = ?2, sync_dirty = 1
         WHERE deleted_at IS NULL AND LOWER(category) = LOWER(?3)",
        params![now, device_id, cat_name],
    )?;
    tx.execute(
        "UPDATE categories
         SET deleted_at = ?1, updated_at = ?1, revision = revision + 1, updated_by = ?2, sync_dirty = 1
         WHERE id = ?3 AND deleted_at IS NULL",
        params![now, device_id, id],
    )?;
    tx.commit()?;

    Ok(true)
}
