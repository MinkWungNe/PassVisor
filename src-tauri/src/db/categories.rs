// ============================================================================
// File: categories.rs
// Description: Custom category validation, normalization, CRUD, and atomic entry
//              reassignment on deletion.
// ============================================================================

use rusqlite::{params, Connection, OptionalExtension};

use crate::models::CustomCategory;
use crate::util::{unix_now_secs as current_unix_timestamp, uuid_v4};
use super::error::DbError;

pub const MAX_CATEGORY_NAME_LEN: usize = 32;
const RESERVED_CATEGORIES: &[&str] = &[
    "all",
    "favorites",
    "login",
    "card",
    "note",
    "identity",
    "wifi",
    "ssh_key",
    "bank",
    "totp",
    "trash",
];

// ----------------------------------------------------------------------------
// 1. validate_category_name
// - Sanitizes a raw category name and enforces length, character whitelist,
//   and built-in reserved-name checks.
//
// Args:
//   - raw: User-supplied category name string.
//
// Return:
//   - Result<(String, String), DbError>: Sanitized display name and lowercased key.
// ----------------------------------------------------------------------------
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

// ----------------------------------------------------------------------------
// 2. list_categories
// - Lists all active user-defined categories ordered alphabetically.
//
// Args:
//   - conn: Active SQLite connection.
//
// Return:
//   - Result<Vec<CustomCategory>, DbError>: Active custom categories list.
// ----------------------------------------------------------------------------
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

fn ensure_category_name_unique(
    conn: &Connection,
    display_name: &str,
    normalized: &str,
    exclude_id: Option<&str>,
) -> Result<(), DbError> {
    let mut stmt = conn.prepare(
        "SELECT name FROM categories WHERE deleted_at IS NULL AND (?1 IS NULL OR id != ?1)",
    )?;
    let rows = stmt.query_map(params![exclude_id], |row| row.get::<_, String>(0))?;
    for existing in rows {
        if existing?.to_lowercase() == normalized {
            return Err(DbError::CategoryAlreadyExists(display_name.to_string()));
        }
    }
    Ok(())
}

// ----------------------------------------------------------------------------
// 3. create_category
// - Validates, deduplicates (Unicode case-insensitive among active categories),
//   and inserts a new custom category row.
//
// Args:
//   - conn: Active SQLite connection.
//   - raw_name: Raw category display name to create.
//
// Return:
//   - Result<CustomCategory, DbError>: Newly created custom category record.
// ----------------------------------------------------------------------------
pub fn create_category(conn: &Connection, raw_name: &str) -> Result<CustomCategory, DbError> {
    let (name, normalized) = validate_category_name(raw_name)?;
    ensure_category_name_unique(conn, &name, &normalized, None)?;

    let id = uuid_v4();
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

// ----------------------------------------------------------------------------
// 4. delete_category
// - Soft-deletes a custom category (creating a sync tombstone) and atomically
//   reassigns referencing active entries to 'note'.
//
// Args:
//   - conn: Active SQLite connection.
//   - id: Unique identifier of the category to delete.
//
// Return:
//   - Result<bool, DbError>: True if an active category was deleted, else false.
// ----------------------------------------------------------------------------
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

// ----------------------------------------------------------------------------
// 5. rename_category
// - Atomically renames an active custom category and updates all referencing
//   active entries in a single transaction.
//
// Args:
//   - conn: Active SQLite connection.
//   - id: Unique identifier of the category to rename.
//   - raw_new_name: Proposed new category display name.
//
// Return:
//   - Result<CustomCategory, DbError>: Updated custom category record.
// ----------------------------------------------------------------------------
pub fn rename_category(
    conn: &Connection,
    id: &str,
    raw_new_name: &str,
) -> Result<CustomCategory, DbError> {
    let (new_name, normalized) = validate_category_name(raw_new_name)?;

    let existing_row: Option<(String, i64)> = conn
        .query_row(
            "SELECT name, created_at FROM categories WHERE id = ?1 AND deleted_at IS NULL",
            params![id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;

    let (old_name, created_at) = match existing_row {
        Some(row) => row,
        None => return Err(DbError::InvalidOperation("Category not found.".to_string())),
    };

    // Enforce Unicode case-insensitive uniqueness among OTHER active categories
    ensure_category_name_unique(conn, &new_name, &normalized, Some(id))?;

    let now = current_unix_timestamp();
    let device_id = super::settings::get_or_create_local_device_id(conn)?;
    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "UPDATE categories
         SET name = ?1, updated_at = ?2, revision = revision + 1, updated_by = ?3, sync_dirty = 1
         WHERE id = ?4 AND deleted_at IS NULL",
        params![new_name, now, device_id, id],
    )?;
    tx.execute(
        "UPDATE entries
         SET category = ?1, updated_at = ?2, revision = revision + 1, updated_by = ?3, sync_dirty = 1
         WHERE deleted_at IS NULL AND LOWER(category) = LOWER(?4)",
        params![new_name, now, device_id, old_name],
    )?;
    tx.commit()?;

    Ok(CustomCategory {
        id: id.to_string(),
        name: new_name,
        created_at,
        updated_at: now,
    })
}
