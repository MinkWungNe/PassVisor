// ============================================================================
// File: entries.rs
// Description: Vault entry CRUD, search, and lightweight header listing IPC
//              commands guarded by active session validation and auto-lock check.
// ============================================================================

use std::io::Read;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, ToSocketAddrs};
use std::sync::Arc;
use std::time::Duration;
use tauri::State;

use crate::db;
use crate::models::{VaultEntry, VaultEntryHeader};
use crate::util::unix_now_secs;
use super::error::CommandError;
use super::state::{ensure_window_label, AppState};

const MAX_ENTRY_ID_CHARS: usize = 128;
const MAX_ENTRY_TITLE_CHARS: usize = 256;
const MAX_ENTRY_CATEGORY_CHARS: usize = 128;
const MAX_ENTRY_CATEGORIES: usize = 64;
const MAX_ENTRY_FIELDS: usize = 256;
const MAX_FIELD_LABEL_CHARS: usize = 256;
const MAX_FIELD_VALUE_BYTES: usize = 64 * 1024;
const MAX_ENTRY_NOTES_BYTES: usize = 256 * 1024;
const MAX_ENTRY_ANDROID_PACKAGES: usize = 64;
const MAX_ANDROID_PACKAGE_CHARS: usize = 255;
const MAX_BULK_ENTRY_IDS: usize = 5_000;
const MAX_FUTURE_TIMESTAMP_DRIFT_SECS: i64 = 86_400;
const MAX_ENTRY_ICON_BYTES: usize = 24 * 1024;
const MAX_FAVICON_HTML_BYTES: usize = 128 * 1024;
const MAX_FAVICON_IMAGE_BYTES: usize = 512 * 1024;
const MAX_FAVICON_REDIRECTS: usize = 3;

fn validate_entry_icon(icon: &str) -> Result<(), CommandError> {
    if icon.len() > MAX_ENTRY_ICON_BYTES || icon.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(CommandError::InvalidInput(
            "Entry icon exceeds maximum size or contains invalid characters.".to_string(),
        ));
    }
    let valid_prefix = icon.starts_with("data:image/webp;base64,")
        || icon.starts_with("data:image/png;base64,")
        || icon.starts_with("data:image/jpeg;base64,");
    if !valid_prefix {
        return Err(CommandError::InvalidInput(
            "Entry icon must be a base64-encoded WebP, PNG, or JPEG data URL.".to_string(),
        ));
    }
    Ok(())
}

fn validate_entry_input(entry: &VaultEntry) -> Result<(), CommandError> {
    let trimmed_id = entry.id.trim();
    if trimmed_id.is_empty()
        || trimmed_id.chars().count() > MAX_ENTRY_ID_CHARS
        || trimmed_id.chars().any(|c| c.is_control())
    {
        return Err(CommandError::InvalidInput(
            "Invalid entry ID.".to_string(),
        ));
    }
    if entry.title.trim().is_empty()
        || entry.title.chars().count() > MAX_ENTRY_TITLE_CHARS
        || entry.title.chars().any(|c| c.is_control())
    {
        return Err(CommandError::InvalidInput(
            "Entry title is empty, exceeds maximum length, or contains control characters.".to_string(),
        ));
    }
    if entry.category.chars().count() > MAX_ENTRY_CATEGORY_CHARS
        || entry.category.chars().any(|c| c.is_control())
    {
        return Err(CommandError::InvalidInput(
            "Entry category exceeds maximum length or contains control characters.".to_string(),
        ));
    }
    if entry.categories.len() > MAX_ENTRY_CATEGORIES {
        return Err(CommandError::InvalidInput(format!(
            "Entry cannot exceed {} categories.",
            MAX_ENTRY_CATEGORIES
        )));
    }
    for cat in &entry.categories {
        if cat.chars().count() > MAX_ENTRY_CATEGORY_CHARS
            || cat.chars().any(|c| c.is_control())
        {
            return Err(CommandError::InvalidInput(
                "Entry category exceeds maximum length or contains control characters.".to_string(),
            ));
        }
    }
    if let Some(ref tpl) = entry.template {
        if tpl.chars().count() > MAX_ENTRY_CATEGORY_CHARS
            || tpl.chars().any(|c| c.is_control())
        {
            return Err(CommandError::InvalidInput(
                "Entry template exceeds maximum length or contains control characters.".to_string(),
            ));
        }
    }
    if let Some(ref icon) = entry.icon {
        validate_entry_icon(icon)?;
    }
    if entry.fields.len() > MAX_ENTRY_FIELDS {
        return Err(CommandError::InvalidInput(format!(
            "Entry cannot exceed {} fields.",
            MAX_ENTRY_FIELDS
        )));
    }
    for f in &entry.fields {
        if f.label.chars().count() > MAX_FIELD_LABEL_CHARS
            || f.label.chars().any(|c| c.is_control())
        {
            return Err(CommandError::InvalidInput(
                "Field label exceeds maximum length or contains control characters.".to_string(),
            ));
        }
        if f.value.len() > MAX_FIELD_VALUE_BYTES || f.value.contains('\0') {
            return Err(CommandError::InvalidInput(
                "Field value exceeds maximum size or contains invalid null bytes.".to_string(),
            ));
        }
    }
    if let Some(ref notes) = entry.notes {
        if notes.len() > MAX_ENTRY_NOTES_BYTES || notes.contains('\0') {
            return Err(CommandError::InvalidInput(
                "Entry notes exceed maximum size or contain invalid null bytes.".to_string(),
            ));
        }
    }
    if entry.password_history.len() > db::MAX_PASSWORD_HISTORY_ITEMS {
        return Err(CommandError::InvalidInput(format!(
            "Password history cannot exceed {} items.",
            db::MAX_PASSWORD_HISTORY_ITEMS
        )));
    }
    if entry.android_packages.len() > MAX_ENTRY_ANDROID_PACKAGES {
        return Err(CommandError::InvalidInput(format!(
            "Android package list cannot exceed {} items.",
            MAX_ENTRY_ANDROID_PACKAGES
        )));
    }
    for pkg in &entry.android_packages {
        if pkg.chars().count() > MAX_ANDROID_PACKAGE_CHARS
            || pkg.chars().any(|c| c.is_control())
        {
            return Err(CommandError::InvalidInput(
                "Android package name exceeds maximum length or contains control characters.".to_string(),
            ));
        }
    }
    let max_ts = unix_now_secs().saturating_add(MAX_FUTURE_TIMESTAMP_DRIFT_SECS);
    if entry.created_at < 0
        || entry.updated_at < 0
        || entry.created_at > max_ts
        || entry.updated_at > max_ts
    {
        return Err(CommandError::InvalidInput(
            "Entry timestamp is out of valid range.".to_string(),
        ));
    }
    Ok(())
}

fn validate_bulk_ids(ids: &[String]) -> Result<(), CommandError> {
    if ids.len() > MAX_BULK_ENTRY_IDS {
        return Err(CommandError::InvalidInput(format!(
            "Bulk operation cannot exceed {} entries.",
            MAX_BULK_ENTRY_IDS
        )));
    }
    Ok(())
}

// ----------------------------------------------------------------------------
// 1. exec_list_entry_headers
// - Core execution logic for querying entry headers without decryption overhead.
//
// Args:
//   - state: Shared AppState reference.
//
// Return:
//   - Result<Vec<VaultEntryHeader>, CommandError>: List of entry headers if unlocked.
// ----------------------------------------------------------------------------
pub async fn exec_list_entry_headers(state: &AppState) -> Result<Vec<VaultEntryHeader>, CommandError> {
    // Step 1. Guard against locked or expired session
    let key = state.get_active_session_key()?;

    // Step 2. Query SQLite for headers with decrypted categories and template
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    let headers = db::list_entry_headers_with_meta(&conn, &key)?;

    Ok(headers)
}

// ----------------------------------------------------------------------------
// 2. list_entry_headers
// - Tauri IPC command wrapper for listing lightweight card headers.
//
// Args:
//   - state: Managed Tauri AppState injection.
//
// Return:
//   - Result<Vec<VaultEntryHeader>, CommandError>: List of headers for Dashboard.
// ----------------------------------------------------------------------------
#[tauri::command]
pub async fn list_entry_headers(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Vec<VaultEntryHeader>, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_list_entry_headers(&state).await
}

// ----------------------------------------------------------------------------
// 3. exec_get_entry
// - Retrieves and decrypts a specific entry payload by its unique ID.
//
// Args:
//   - state: Shared AppState reference.
//   - id: Unique entry identifier string.
//
// Return:
//   - Result<Option<VaultEntry>, CommandError>: Decrypted entry or None if not found.
// ----------------------------------------------------------------------------
pub async fn exec_get_entry(state: &AppState, id: String) -> Result<Option<VaultEntry>, CommandError> {
    // Step 1. Guard against locked or expired session and retrieve master key
    let key = state.get_active_session_key()?;

    // Step 2. Retrieve row from SQLite and decrypt payload
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    let entry = db::get_entry_by_id(&conn, &key, &id)?;

    Ok(entry)
}

// ----------------------------------------------------------------------------
// 4. get_entry
// - Tauri IPC command wrapper for retrieving and decrypting a single entry.
//
// Args:
//   - state: Managed Tauri AppState injection.
//   - id: Unique entry identifier string.
//
// Return:
//   - Result<Option<VaultEntry>, CommandError>: Decrypted entry or None if not found.
// ----------------------------------------------------------------------------
#[tauri::command]
pub async fn get_entry(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    id: String,
) -> Result<Option<VaultEntry>, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_get_entry(&state, id).await
}

// ----------------------------------------------------------------------------
// 5. exec_create_entry
// - Encrypts and persists a new vault item in the database.
//
// Args:
//   - state: Shared AppState reference.
//   - entry: The in-memory VaultEntry containing custom fields and metadata.
//
// Return:
//   - Result<(), CommandError>: Ok on successful encryption and insertion.
// ----------------------------------------------------------------------------
pub async fn exec_create_entry(state: &AppState, entry: VaultEntry) -> Result<(), CommandError> {
    // Step 1. Guard session and validate frontend payload bounds
    let key = state.get_active_session_key()?;
    validate_entry_input(&entry)?;

    // Step 2. Encrypt dynamic fields and persist into SQLite
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    db::create_entry(&conn, &key, &entry)?;

    Ok(())
}

// ----------------------------------------------------------------------------
// 6. create_entry
// - Tauri IPC command wrapper for creating a new vault entry.
//
// Args:
//   - state: Managed Tauri AppState injection.
//   - entry: The in-memory VaultEntry containing custom fields and metadata.
//
// Return:
//   - Result<(), CommandError>: Ok on successful creation.
// ----------------------------------------------------------------------------
#[tauri::command]
pub async fn create_entry(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    entry: VaultEntry,
) -> Result<(), CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_create_entry(&state, entry).await
}

// ----------------------------------------------------------------------------
// 7. exec_update_entry
// - Re-encrypts payload and updates an existing entry in the database.
//
// Args:
//   - state: Shared AppState reference.
//   - entry: The updated in-memory VaultEntry reference.
//
// Return:
//   - Result<(), CommandError>: Ok on successful update, or EntryNotFound.
// ----------------------------------------------------------------------------
pub async fn exec_update_entry(state: &AppState, entry: VaultEntry) -> Result<(), CommandError> {
    // Step 1. Guard session and validate frontend payload bounds
    let key = state.get_active_session_key()?;
    validate_entry_input(&entry)?;

    // Step 2. Re-encrypt payload and update record in SQLite
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    db::update_entry(&conn, &key, &entry)?;

    Ok(())
}

// ----------------------------------------------------------------------------
// 8. update_entry
// - Tauri IPC command wrapper for updating an existing vault entry.
//
// Args:
//   - state: Managed Tauri AppState injection.
//   - entry: The updated in-memory VaultEntry reference.
//
// Return:
//   - Result<(), CommandError>: Ok on successful update.
// ----------------------------------------------------------------------------
#[tauri::command]
pub async fn update_entry(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    entry: VaultEntry,
) -> Result<(), CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_update_entry(&state, entry).await
}

// ----------------------------------------------------------------------------
// 11. exec_toggle_favorite
// - Toggles the favorite status of a vault entry.
//
// Args:
//   - state: Shared AppState reference.
//   - id: Unique entry identifier string.
//
// Return:
//   - Result<bool, CommandError>: Returns the new boolean favorite status.
// ----------------------------------------------------------------------------
pub async fn exec_toggle_favorite(state: &AppState, id: String) -> Result<bool, CommandError> {
    // Step 1. Guard session
    let _key = state.get_active_session_key()?;

    // Step 2. Toggle favorite integer in SQLite
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    let new_fav = db::toggle_favorite(&conn, &id)?;

    Ok(new_fav)
}

// ----------------------------------------------------------------------------
// 12. toggle_favorite
// - Tauri IPC command wrapper for toggling favorite flag on an entry.
//
// Args:
//   - state: Managed Tauri AppState injection.
//   - id: Unique entry identifier string.
//
// Return:
//   - Result<bool, CommandError>: Returns the new boolean favorite status.
// ----------------------------------------------------------------------------
#[tauri::command]
pub async fn toggle_favorite(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    id: String,
) -> Result<bool, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_toggle_favorite(&state, id).await
}

/// Searches entry headers by title, non-concealed fields, and notes on a blocking worker thread.
pub async fn exec_search_entry_headers(
    state: &AppState,
    query: String,
    category: Option<String>,
) -> Result<Vec<VaultEntryHeader>, CommandError> {
    // Step 1. Guard session and retrieve master key
    let key = state.get_active_session_key()?;

    // Step 2. Empty query skips decryption; non-empty query streams one row at a time off the async thread
    if query.trim().is_empty() {
        let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
        return Ok(db::search_entry_headers(&conn, &query, category.as_deref())?);
    }

    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || {
        let conn = db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
        Ok::<_, CommandError>(db::search_entry_headers_deep(
            &conn,
            &key,
            &query,
            category.as_deref(),
        )?)
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))?
}

/// Tauri IPC command wrapper for header-only and streaming deep header search.
#[tauri::command]
pub async fn search_entry_headers(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    query: String,
    category: Option<String>,
) -> Result<Vec<VaultEntryHeader>, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_search_entry_headers(&state, query, category).await
}

/// Soft-deletes an active entry into Trash while preserving its encrypted payload.
pub async fn exec_soft_delete_entry(state: &AppState, id: String) -> Result<bool, CommandError> {
    let _key = state.get_active_session_key()?;
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::soft_delete_entry(&conn, &id)?)
}

#[tauri::command]
pub async fn soft_delete_entry(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    id: String,
) -> Result<bool, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_soft_delete_entry(&state, id).await
}

/// Lists lightweight headers of all recoverable entries currently in Trash.
pub async fn exec_list_trashed_entries(state: &AppState) -> Result<Vec<VaultEntryHeader>, CommandError> {
    let _key = state.get_active_session_key()?;
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::list_trashed_entries(&conn)?)
}

#[tauri::command]
pub async fn list_trashed_entries(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Vec<VaultEntryHeader>, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_list_trashed_entries(&state).await
}

/// Restores a trashed entry back to the active vault.
pub async fn exec_restore_entry(state: &AppState, id: String) -> Result<bool, CommandError> {
    let _key = state.get_active_session_key()?;
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::restore_entry(&conn, &id)?)
}

#[tauri::command]
pub async fn restore_entry(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    id: String,
) -> Result<bool, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_restore_entry(&state, id).await
}

/// Permanently scrubs a single entry into a purged tombstone.
pub async fn exec_purge_entry(state: &AppState, id: String) -> Result<bool, CommandError> {
    let _key = state.get_active_session_key()?;
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::purge_entry(&conn, &id)?)
}

#[tauri::command]
pub async fn purge_entry(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    id: String,
) -> Result<bool, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_purge_entry(&state, id).await
}

/// Permanently scrubs all entries in Trash into purged tombstones.
pub async fn exec_empty_trash(state: &AppState) -> Result<usize, CommandError> {
    let _key = state.get_active_session_key()?;
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::empty_trash(&conn)?)
}

#[tauri::command]
pub async fn empty_trash(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<usize, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_empty_trash(&state).await
}

/// Duplicates an active vault entry with a new UUID and "(Copy)" suffix.
pub async fn exec_duplicate_entry(state: &AppState, id: String) -> Result<VaultEntry, CommandError> {
    let key = state.get_active_session_key()?;
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::duplicate_entry(&conn, &key, &id)?)
}

#[tauri::command]
pub async fn duplicate_entry(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    id: String,
) -> Result<VaultEntry, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_duplicate_entry(&state, id).await
}

/// Atomically moves multiple active entries to another category.
pub async fn exec_bulk_move_category(
    state: &AppState,
    ids: Vec<String>,
    category: String,
) -> Result<usize, CommandError> {
    let _key = state.get_active_session_key()?;
    validate_bulk_ids(&ids)?;
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::bulk_move_category(&conn, &ids, &category)?)
}

#[tauri::command]
pub async fn bulk_move_category(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    ids: Vec<String>,
    category: String,
) -> Result<usize, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_bulk_move_category(&state, ids, category).await
}

/// Atomically adds and/or removes custom labels on multiple active entries.
pub async fn exec_bulk_update_entry_labels(
    state: &AppState,
    ids: Vec<String>,
    add_labels: Vec<String>,
    remove_labels: Vec<String>,
) -> Result<db::BulkLabelUpdateResult, CommandError> {
    let key = state.get_active_session_key()?;
    validate_bulk_ids(&ids)?;
    if add_labels.len() > MAX_ENTRY_CATEGORIES || remove_labels.len() > MAX_ENTRY_CATEGORIES {
        return Err(CommandError::InvalidInput(format!(
            "Cannot modify more than {} labels in a single operation.",
            MAX_ENTRY_CATEGORIES
        )));
    }
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::bulk_update_entry_labels(
        &conn,
        &key,
        &ids,
        &add_labels,
        &remove_labels,
    )?)
}

#[tauri::command]
pub async fn bulk_update_entry_labels(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    ids: Vec<String>,
    add_labels: Vec<String>,
    remove_labels: Vec<String>,
) -> Result<db::BulkLabelUpdateResult, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_bulk_update_entry_labels(&state, ids, add_labels, remove_labels).await
}

// ----------------------------------------------------------------------------
// Direct-Only SSRF-Hardened Website Favicon Fetcher
// ----------------------------------------------------------------------------

#[derive(Debug, Clone)]
struct ParsedHttpUrl {
    scheme: String,
    host: String,
    port: u16,
    authority: String,
    path_and_query: String,
}

impl ParsedHttpUrl {
    fn origin(&self) -> String {
        format!("{}://{}", self.scheme, self.authority)
    }

    fn full_url(&self) -> String {
        format!("{}://{}{}", self.scheme, self.authority, self.path_and_query)
    }
}

fn parse_http_url(raw: &str) -> Result<ParsedHttpUrl, CommandError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 2048 || trimmed.chars().any(|c| c.is_control()) {
        return Err(CommandError::InvalidInput("Invalid website URL.".to_string()));
    }
    let with_scheme = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_string()
    } else if trimmed.contains("://") {
        return Err(CommandError::InvalidInput(
            "Only http and https URLs are supported.".to_string(),
        ));
    } else {
        format!("https://{}", trimmed)
    };

    let (scheme, rest) = with_scheme
        .split_once("://")
        .ok_or_else(|| CommandError::InvalidInput("Invalid website URL.".to_string()))?;
    let scheme_lower = scheme.to_ascii_lowercase();
    if scheme_lower != "http" && scheme_lower != "https" {
        return Err(CommandError::InvalidInput(
            "Only http and https URLs are supported.".to_string(),
        ));
    }

    let (authority_raw, path_part) = match rest.find(['/', '?', '#']) {
        Some(idx) => (&rest[..idx], &rest[idx..]),
        None => (rest, "/"),
    };
    if authority_raw.is_empty() || authority_raw.contains('@') {
        return Err(CommandError::InvalidInput("Invalid website host.".to_string()));
    }

    let default_port = if scheme_lower == "https" { 443 } else { 80 };
    let (host, port) = if authority_raw.starts_with('[') {
        let end = authority_raw
            .find(']')
            .ok_or_else(|| CommandError::InvalidInput("Invalid IPv6 host.".to_string()))?;
        let h = &authority_raw[1..end];
        let after = &authority_raw[end + 1..];
        let p = if let Some(port_str) = after.strip_prefix(':') {
            port_str
                .parse::<u16>()
                .map_err(|_| CommandError::InvalidInput("Invalid port.".to_string()))?
        } else if after.is_empty() {
            default_port
        } else {
            return Err(CommandError::InvalidInput("Invalid host authority.".to_string()));
        };
        (h.to_ascii_lowercase(), p)
    } else if let Some((h, port_str)) = authority_raw.rsplit_once(':') {
        let p = port_str
            .parse::<u16>()
            .map_err(|_| CommandError::InvalidInput("Invalid port.".to_string()))?;
        (h.to_ascii_lowercase(), p)
    } else {
        (authority_raw.to_ascii_lowercase(), default_port)
    };

    if host.is_empty() || host.contains(char::is_whitespace) {
        return Err(CommandError::InvalidInput("Invalid website host.".to_string()));
    }

    let path_and_query = match path_part.split_once('#') {
        Some((before_hash, _)) => {
            if before_hash.is_empty() {
                "/".to_string()
            } else if before_hash.starts_with('/') {
                before_hash.to_string()
            } else {
                format!("/{}", before_hash)
            }
        }
        None => {
            if path_part.starts_with('/') {
                path_part.to_string()
            } else {
                format!("/{}", path_part)
            }
        }
    };

    Ok(ParsedHttpUrl {
        scheme: scheme_lower,
        host,
        port,
        authority: authority_raw.to_string(),
        path_and_query,
    })
}

fn is_public_ipv4(ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    !(ip.is_private()
        || ip.is_loopback()
        || ip.is_link_local()
        || ip.is_broadcast()
        || ip.is_documentation()
        || ip.is_unspecified()
        || ip.is_multicast()
        || (o[0] == 100 && (o[1] & 0b1100_0000) == 64) // CGNAT 100.64.0.0/10
        || o[0] == 0
        || o[0] >= 240)
}

fn is_public_ipv6(ip: Ipv6Addr) -> bool {
    if let Some(v4) = ip.to_ipv4_mapped() {
        return is_public_ipv4(v4);
    }
    let seg0 = ip.segments()[0];
    let is_unique_local = (seg0 & 0xfe00) == 0xfc00;
    let is_link_local = (seg0 & 0xffc0) == 0xfe80;
    !(ip.is_loopback() || ip.is_unspecified() || ip.is_multicast() || is_unique_local || is_link_local)
}

fn is_public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_public_ipv4(v4),
        IpAddr::V6(v6) => is_public_ipv6(v6),
    }
}

fn validate_ssrf_safe(parsed: &ParsedHttpUrl) -> Result<(), CommandError> {
    let host = parsed.host.trim_end_matches('.');
    if host.is_empty()
        || host == "localhost"
        || host.ends_with(".localhost")
        || host.ends_with(".local")
        || host.ends_with(".internal")
        || host.ends_with(".localdomain")
    {
        return Err(CommandError::InvalidInput(
            "Local or private network addresses are not allowed.".to_string(),
        ));
    }
    if let Ok(ip) = host.parse::<IpAddr>() {
        if !is_public_ip(ip) {
            return Err(CommandError::InvalidInput(
                "Private IP addresses are not allowed.".to_string(),
            ));
        }
        return Ok(());
    }
    let addrs = (host, parsed.port)
        .to_socket_addrs()
        .map_err(|_| CommandError::InternalError("Could not resolve website host.".to_string()))?;
    let mut saw_any = false;
    for addr in addrs {
        saw_any = true;
        if !is_public_ip(addr.ip()) {
            return Err(CommandError::InvalidInput(
                "Website resolves to a private or restricted IP address.".to_string(),
            ));
        }
    }
    if !saw_any {
        return Err(CommandError::InternalError(
            "Could not resolve website host.".to_string(),
        ));
    }
    Ok(())
}

fn resolve_relative_url(base: &ParsedHttpUrl, href: &str) -> Result<ParsedHttpUrl, CommandError> {
    let h = href.trim();
    if h.starts_with("http://") || h.starts_with("https://") {
        return parse_http_url(h);
    }
    if h.starts_with("//") {
        return parse_http_url(&format!("{}:{}", base.scheme, h));
    }
    if h.starts_with('/') {
        return parse_http_url(&format!("{}{}", base.origin(), h));
    }
    let dir = match base.path_and_query.split_once('?').map(|(p, _)| p).unwrap_or(&base.path_and_query).rfind('/') {
        Some(idx) => &base.path_and_query[..=idx],
        None => "/",
    };
    parse_http_url(&format!("{}{}{}", base.origin(), dir, h))
}

fn fetch_url_capped(start: &ParsedHttpUrl, max_bytes: usize) -> Result<(ParsedHttpUrl, Vec<u8>), CommandError> {
    let agent = ureq::AgentBuilder::new()
        .redirects(0)
        .timeout_connect(Duration::from_secs(4))
        .timeout_read(Duration::from_secs(5))
        .user_agent("PassVisor-Favicon/1.0")
        .build();

    let mut current = start.clone();
    for _ in 0..=MAX_FAVICON_REDIRECTS {
        validate_ssrf_safe(&current)?;
        let resp = match agent.get(&current.full_url()).call() {
            Ok(r) => r,
            Err(ureq::Error::Status(code, r)) if (300..400).contains(&code) => r,
            Err(_) => {
                return Err(CommandError::InternalError(
                    "Could not reach website.".to_string(),
                ));
            }
        };

        let status = resp.status();
        if (300..400).contains(&status) {
            if let Some(loc) = resp.header("Location") {
                current = resolve_relative_url(&current, loc)?;
                continue;
            }
            return Err(CommandError::InternalError("Invalid redirect.".to_string()));
        }
        if !(200..300).contains(&status) {
            return Err(CommandError::InternalError(format!(
                "Website returned HTTP {}.",
                status
            )));
        }

        let mut buf = Vec::new();
        let mut reader = resp.into_reader().take((max_bytes + 1) as u64);
        reader
            .read_to_end(&mut buf)
            .map_err(|_| CommandError::InternalError("Failed to read website response.".to_string()))?;
        if buf.len() > max_bytes {
            buf.truncate(max_bytes);
        }
        return Ok((current, buf));
    }

    Err(CommandError::InternalError("Too many redirects.".to_string()))
}

fn extract_attr(tag: &str, attr_name: &str) -> Option<String> {
    let lower = tag.to_ascii_lowercase();
    let needle = format!("{}=", attr_name);
    let mut search_from = 0usize;
    while let Some(pos) = lower[search_from..].find(&needle) {
        let abs = search_from + pos;
        let prev_ok = abs == 0
            || lower.as_bytes()[abs - 1].is_ascii_whitespace()
            || lower.as_bytes()[abs - 1] == b'<';
        let after = &tag[abs + needle.len()..];
        if prev_ok {
            let trimmed = after.trim_start();
            if let Some(quote) = trimmed.chars().next().filter(|c| *c == '"' || *c == '\'') {
                if let Some(end) = trimmed[1..].find(quote) {
                    return Some(trimmed[1..1 + end].trim().to_string());
                }
            } else {
                let end = trimmed
                    .find(|c: char| c.is_ascii_whitespace() || c == '>' || c == '/')
                    .unwrap_or(trimmed.len());
                if end > 0 {
                    return Some(trimmed[..end].trim().to_string());
                }
            }
        }
        search_from = abs + needle.len();
    }
    None
}

fn extract_icon_hrefs_from_html(html: &str) -> Vec<String> {
    let mut preferred: Vec<String> = Vec::new();
    let mut standard: Vec<String> = Vec::new();
    let lower = html.to_ascii_lowercase();
    let mut cursor = 0usize;
    while let Some(rel_start) = lower[cursor..].find("<link") {
        let start = cursor + rel_start;
        let Some(rel_end) = lower[start..].find('>') else {
            break;
        };
        let end = start + rel_end + 1;
        let tag = &html[start..end];
        cursor = end;

        let Some(rel_val) = extract_attr(tag, "rel") else {
            continue;
        };
        let rel_lower = rel_val.to_ascii_lowercase();
        let is_apple = rel_lower.contains("apple-touch-icon") || rel_lower.contains("fluid-icon");
        let is_icon = is_apple || rel_lower.split_whitespace().any(|tok| tok == "icon");
        if !is_icon {
            continue;
        }
        let Some(href) = extract_attr(tag, "href") else {
            continue;
        };
        if href.is_empty() || href.to_ascii_lowercase().starts_with("data:") {
            continue;
        }
        let href_lower = href.to_ascii_lowercase();
        if href_lower.ends_with(".svg") || href_lower.contains(".svg?") {
            continue;
        }
        if is_apple {
            preferred.push(href);
        } else {
            standard.push(href);
        }
    }
    preferred.extend(standard);
    preferred.truncate(5);
    preferred
}

fn sniff_raster_image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() >= 8 && bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Some("image/png");
    }
    if bytes.len() >= 3 && bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return Some("image/jpeg");
    }
    if bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        return Some("image/webp");
    }
    if bytes.len() >= 6 && (bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a")) {
        return Some("image/gif");
    }
    if bytes.len() >= 4 && bytes.starts_with(&[0x00, 0x00, 0x01, 0x00]) {
        return Some("image/x-icon");
    }
    None
}

fn encode_base64_std(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3F) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((triple >> 6) & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(triple & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

/// Fetches a website's favicon directly from the target origin (zero 3rd-party services),
/// returning a raster `data:image/...;base64,...` URL ready for frontend 64x64 normalization.
pub async fn exec_fetch_website_favicon(
    state: &AppState,
    url: String,
) -> Result<String, CommandError> {
    let _key = state.get_active_session_key()?;
    let _favicon_guard = state.acquire_favicon_guard()?;
    state.check_and_mark_favicon_fetch()?;
    let target = parse_http_url(&url)?;
    validate_ssrf_safe(&target)?;

    tauri::async_runtime::spawn_blocking(move || {
        let mut candidates: Vec<ParsedHttpUrl> = Vec::new();
        let mut fallback_origin = target.clone();

        if let Ok((final_page, html_bytes)) = fetch_url_capped(&target, MAX_FAVICON_HTML_BYTES) {
            fallback_origin = final_page.clone();
            if let Some(mime) = sniff_raster_image_mime(&html_bytes) {
                return Ok(format!("data:{};base64,{}", mime, encode_base64_std(&html_bytes)));
            }
            let html = String::from_utf8_lossy(&html_bytes);
            for href in extract_icon_hrefs_from_html(&html) {
                if let Ok(resolved) = resolve_relative_url(&final_page, &href) {
                    candidates.push(resolved);
                }
            }
        }

        if let Ok(ico_url) = parse_http_url(&format!("{}/favicon.ico", fallback_origin.origin())) {
            candidates.push(ico_url);
        }

        for candidate in candidates {
            if let Ok((_, img_bytes)) = fetch_url_capped(&candidate, MAX_FAVICON_IMAGE_BYTES) {
                if let Some(mime) = sniff_raster_image_mime(&img_bytes) {
                    return Ok(format!("data:{};base64,{}", mime, encode_base64_std(&img_bytes)));
                }
            }
        }

        Err(CommandError::InternalError(
            "No usable icon found on this website.".to_string(),
        ))
    })
    .await
    .map_err(|_| CommandError::InternalError("Favicon fetch task failed.".to_string()))?
}

#[tauri::command]
pub async fn fetch_website_favicon(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    url: String,
) -> Result<String, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_fetch_website_favicon(&state, url).await
}

/// Atomically soft-deletes multiple active entries into Trash.
pub async fn exec_bulk_soft_delete_entries(
    state: &AppState,
    ids: Vec<String>,
) -> Result<usize, CommandError> {
    let _key = state.get_active_session_key()?;
    validate_bulk_ids(&ids)?;
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::bulk_soft_delete_entries(&conn, &ids)?)
}

#[tauri::command]
pub async fn bulk_soft_delete_entries(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    ids: Vec<String>,
) -> Result<usize, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_bulk_soft_delete_entries(&state, ids).await
}

/// Atomically restores multiple trashed entries back to the active vault.
pub async fn exec_bulk_restore_entries(
    state: &AppState,
    ids: Vec<String>,
) -> Result<usize, CommandError> {
    let _key = state.get_active_session_key()?;
    validate_bulk_ids(&ids)?;
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::bulk_restore_entries(&conn, &ids)?)
}

#[tauri::command]
pub async fn bulk_restore_entries(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    ids: Vec<String>,
) -> Result<usize, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_bulk_restore_entries(&state, ids).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{CustomField, FieldType};
    use rusqlite::Connection;
    use zeroize::Zeroizing;

    fn unlocked_state() -> AppState {
        let conn = Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        let state = AppState::new(conn);
        {
            let mut session = state.write_session().unwrap();
            session.unlock(Zeroizing::new([0x33u8; 32]));
        }
        state
    }

    #[test]
    fn test_create_entry_and_bulk_reject_malformed_or_oversized_inputs() {
        let state = unlocked_state();
        tauri::async_runtime::block_on(async {
            // Empty entry ID rejected
            let mut bad = VaultEntry::default();
            bad.id = "   ".to_string();
            bad.title = "Test".to_string();
            bad.category = "login".to_string();
            bad.created_at = 1000;
            bad.updated_at = 1000;
            assert!(matches!(
                exec_create_entry(&state, bad.clone()).await,
                Err(CommandError::InvalidInput(_))
            ));

            // Far-future timestamp rejected (prevents LWW sync poisoning)
            bad.id = "entry-1".to_string();
            bad.updated_at = unix_now_secs() + 1_000_000;
            assert!(matches!(
                exec_create_entry(&state, bad.clone()).await,
                Err(CommandError::InvalidInput(_))
            ));

            // Excessive fields count rejected
            bad.updated_at = 1000;
            bad.fields = (0..=MAX_ENTRY_FIELDS)
                .map(|i| CustomField {
                    id: format!("f-{}", i),
                    label: "L".to_string(),
                    field_type: FieldType::Text,
                    value: "v".to_string(),
                })
                .collect();
            assert!(matches!(
                exec_create_entry(&state, bad).await,
                Err(CommandError::InvalidInput(_))
            ));

            // Bulk IDs exceeding cap rejected
            let too_many_ids: Vec<String> = (0..=MAX_BULK_ENTRY_IDS)
                .map(|i| format!("id-{}", i))
                .collect();
            assert!(matches!(
                exec_bulk_soft_delete_entries(&state, too_many_ids).await,
                Err(CommandError::InvalidInput(_))
            ));
        });
    }

    #[test]
    fn test_create_entry_rejects_whitespace_title_null_bytes_and_accepts_unicode_emoji() {
        let state = unlocked_state();
        tauri::async_runtime::block_on(async {
            // Whitespace-only title rejected
            let mut entry = VaultEntry::default();
            entry.id = "entry-ws".to_string();
            entry.title = "   \t  ".to_string();
            entry.category = "login".to_string();
            entry.categories = vec!["login".to_string()];
            entry.template = Some("login".to_string());
            entry.created_at = 1000;
            entry.updated_at = 1000;
            assert!(matches!(
                exec_create_entry(&state, entry.clone()).await,
                Err(CommandError::InvalidInput(_))
            ));

            // Null byte in field value rejected
            entry.title = "Valid Title".to_string();
            entry.fields = vec![CustomField {
                id: "pwd".to_string(),
                label: "Password".to_string(),
                field_type: FieldType::Concealed,
                value: "abc\0def".to_string(),
            }];
            assert!(matches!(
                exec_create_entry(&state, entry.clone()).await,
                Err(CommandError::InvalidInput(_))
            ));

            // Null byte in notes rejected
            entry.fields[0].value = "SafePass!123".to_string();
            entry.notes = Some("note\0hidden".to_string());
            assert!(matches!(
                exec_create_entry(&state, entry.clone()).await,
                Err(CommandError::InvalidInput(_))
            ));

            // Unicode + emoji title, field, and notes accepted cleanly
            entry.id = "entry-emoji".to_string();
            entry.title = "🔐 Tài khoản Ngân hàng Việt Nam 🚀".to_string();
            entry.notes = Some("Ghi chú có tiếng Việt & emoji ✅\nLine 2".to_string());
            assert!(exec_create_entry(&state, entry).await.is_ok());
        });
    }

    #[test]
    fn test_bulk_update_entry_labels_preserves_template_and_rejects_builtin() {
        let state = unlocked_state();
        tauri::async_runtime::block_on(async {
            {
                let conn = state.db.lock().unwrap();
                db::create_category(&conn, "Work").unwrap();
                db::create_category(&conn, "Finance").unwrap();
                db::create_category(&conn, "Personal").unwrap();
            }

            let mut e1 = VaultEntry::default();
            e1.id = "lbl-1".to_string();
            e1.title = "GitHub".to_string();
            e1.category = "login".to_string();
            e1.categories = vec!["login".to_string(), "Personal".to_string()];
            e1.template = Some("login".to_string());
            e1.created_at = 1000;
            e1.updated_at = 1000;
            exec_create_entry(&state, e1).await.unwrap();

            let mut e2 = VaultEntry::default();
            e2.id = "lbl-2".to_string();
            e2.title = "Visa".to_string();
            e2.category = "card".to_string();
            e2.categories = vec!["card".to_string(), "Work".to_string(), "Personal".to_string()];
            e2.template = Some("card".to_string());
            e2.created_at = 1000;
            e2.updated_at = 1000;
            exec_create_entry(&state, e2).await.unwrap();

            // Built-in template cannot be added as a label
            let bad = exec_bulk_update_entry_labels(
                &state,
                vec!["lbl-1".to_string()],
                vec!["card".to_string()],
                vec![],
            )
            .await;
            assert!(bad.is_err());

            // Add Finance and remove Personal across both; Work on lbl-2 and both templates stay intact
            let res = exec_bulk_update_entry_labels(
                &state,
                vec!["lbl-1".to_string(), "lbl-2".to_string()],
                vec!["Finance".to_string()],
                vec!["Personal".to_string()],
            )
            .await
            .unwrap();
            assert_eq!(res.updated, 2);
            assert_eq!(res.skipped_limit, 0);

            let loaded1 = exec_get_entry(&state, "lbl-1".to_string()).await.unwrap().unwrap();
            let loaded2 = exec_get_entry(&state, "lbl-2".to_string()).await.unwrap().unwrap();
            assert_eq!(loaded1.template.as_deref(), Some("login"));
            assert_eq!(loaded1.categories, vec!["login", "Finance"]);
            assert_eq!(loaded2.template.as_deref(), Some("card"));
            assert_eq!(loaded2.categories, vec!["card", "Work", "Finance"]);
        });
    }

    #[test]
    fn test_entry_icon_validation_and_persistence() {
        let state = unlocked_state();
        tauri::async_runtime::block_on(async {
            let valid_icon = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
            let mut entry = VaultEntry::default();
            entry.id = "icon-ok".to_string();
            entry.title = "With Icon".to_string();
            entry.category = "login".to_string();
            entry.categories = vec!["login".to_string()];
            entry.template = Some("login".to_string());
            entry.icon = Some(valid_icon.to_string());
            entry.created_at = 1000;
            entry.updated_at = 1000;

            exec_create_entry(&state, entry.clone()).await.unwrap();
            let loaded = exec_get_entry(&state, "icon-ok".to_string()).await.unwrap().unwrap();
            assert_eq!(loaded.icon.as_deref(), Some(valid_icon));

            let headers = exec_list_entry_headers(&state).await.unwrap();
            assert_eq!(headers[0].icon.as_deref(), Some(valid_icon));

            // Reject SVG data URL
            entry.id = "icon-svg".to_string();
            entry.icon = Some("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=".to_string());
            assert!(matches!(
                exec_create_entry(&state, entry.clone()).await,
                Err(CommandError::InvalidInput(_))
            ));

            // Reject oversized icon
            entry.id = "icon-big".to_string();
            entry.icon = Some(format!("data:image/png;base64,{}", "A".repeat(MAX_ENTRY_ICON_BYTES + 1)));
            assert!(matches!(
                exec_create_entry(&state, entry).await,
                Err(CommandError::InvalidInput(_))
            ));
        });
    }

    #[test]
    fn test_favicon_ssrf_and_magic_byte_guards() {
        for blocked in [
            "http://localhost/favicon.ico",
            "http://127.0.0.1/favicon.ico",
            "http://192.168.1.1/favicon.ico",
            "http://10.0.0.1/favicon.ico",
            "http://169.254.169.254/latest/meta-data/",
            "http://[::1]/favicon.ico",
            "https://printer.local",
            "https://admin.internal",
        ] {
            let parsed = parse_http_url(blocked).unwrap();
            assert!(
                validate_ssrf_safe(&parsed).is_err(),
                "Expected SSRF guard to block {}",
                blocked
            );
        }

        assert_eq!(sniff_raster_image_mime(b"\x89PNG\r\n\x1a\n1234"), Some("image/png"));
        assert_eq!(sniff_raster_image_mime(&[0xFF, 0xD8, 0xFF, 0xE0]), Some("image/jpeg"));
        assert_eq!(sniff_raster_image_mime(b"RIFF\x00\x00\x00\x00WEBP"), Some("image/webp"));
        assert_eq!(sniff_raster_image_mime(&[0x00, 0x00, 0x01, 0x00]), Some("image/x-icon"));
        assert_eq!(sniff_raster_image_mime(b"<svg xmlns='http://www.w3.org/2000/svg'></svg>"), None);
        assert_eq!(sniff_raster_image_mime(b"<!DOCTYPE html><html></html>"), None);
    }
}

