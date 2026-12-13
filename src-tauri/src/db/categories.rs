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
const RESERVED_CATEGORIES: &[&str] = &["all", "favorites", "login", "card", "note", "totp"];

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

/// Lists all user-defined categories ordered alphabetically.
pub fn list_categories(conn: &Connection) -> Result<Vec<CustomCategory>, DbError> {
    let mut stmt = conn.prepare(
        "SELECT id, name, created_at FROM categories ORDER BY name COLLATE NOCASE ASC",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(CustomCategory {
            id: row.get(0)?,
            name: row.get(1)?,
            created_at: row.get(2)?,
        })
    })?;

    let mut categories = Vec::new();
    for row in rows {
        categories.push(row?);
    }
    Ok(categories)
}

/// Validates, deduplicates (case-insensitive), and inserts a custom category.
pub fn create_category(conn: &Connection, raw_name: &str) -> Result<CustomCategory, DbError> {
    let (name, id) = validate_category_name(raw_name)?;

    let exists: Option<String> = conn
        .query_row("SELECT name FROM categories WHERE id = ?1", params![id], |row| row.get(0))
        .optional()?;
    if exists.is_some() {
        return Err(DbError::CategoryAlreadyExists(name));
    }

    let now = current_unix_timestamp();
    conn.execute(
        "INSERT INTO categories (id, name, created_at) VALUES (?1, ?2, ?3)",
        params![id, name, now],
    )?;

    Ok(CustomCategory {
        id,
        name,
        created_at: now,
    })
}

/// Deletes a custom category and reassigns its entries to 'note' atomically.
pub fn delete_category(conn: &Connection, id: &str) -> Result<bool, DbError> {
    let name_opt: Option<String> = conn
        .query_row("SELECT name FROM categories WHERE id = ?1", params![id], |row| row.get(0))
        .optional()?;

    let cat_name = match name_opt {
        Some(name) => name,
        None => return Ok(false),
    };

    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "UPDATE entries SET category = 'note' WHERE category = ?1",
        params![cat_name],
    )?;
    tx.execute("DELETE FROM categories WHERE id = ?1", params![id])?;
    tx.commit()?;

    Ok(true)
}
