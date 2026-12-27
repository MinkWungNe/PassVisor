// ============================================================================
// File: schema.rs
// Description: SQLite schema definitions, DDL execution, and vault verifier
//              constants for PassVisor password manager.
// ============================================================================

use rusqlite::Connection;

use super::error::DbError;

pub const VERIFIER_TOKEN_V1: &[u8] = b"PASSVISOR_VAULT_VERIFIER_TOKEN_V1";
pub const SCHEMA_VERSION: i32 = 2;

// ----------------------------------------------------------------------------
// 1. init_schema
// - Initializes database tables and indices for vault metadata and entries.
//
// Args:
//   - conn: An open rusqlite Connection reference.
//
// Return:
//   - Result<(), DbError>: Ok if tables and indices are successfully created.
// ----------------------------------------------------------------------------
pub fn init_schema(conn: &Connection) -> Result<(), DbError> {
    // Step 1. Configure SQLite pragmas for integrity and mobile crash resiliency
    conn.execute_batch(
        "PRAGMA foreign_keys = ON;
         PRAGMA journal_mode = WAL;
         PRAGMA synchronous = FULL;",
    )?;

    // Step 2. Create durable Schema v2 tables (vault_meta, entries, categories, app_settings, key_slots)
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS vault_meta (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            vault_id TEXT NOT NULL,
            salt BLOB NOT NULL,
            verifier BLOB NOT NULL,
            kdf_memory INTEGER NOT NULL,
            kdf_iterations INTEGER NOT NULL,
            kdf_parallelism INTEGER NOT NULL,
            key_version INTEGER NOT NULL DEFAULT 1,
            schema_version INTEGER NOT NULL,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS entries (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            category TEXT NOT NULL,
            is_favorite INTEGER NOT NULL DEFAULT 0,
            encrypted_data BLOB NOT NULL,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            deleted_at INTEGER DEFAULT NULL,
            purged_at INTEGER DEFAULT NULL,
            revision INTEGER NOT NULL DEFAULT 1,
            updated_by TEXT NOT NULL DEFAULT '',
            sync_dirty INTEGER NOT NULL DEFAULT 1
        );
        CREATE TABLE IF NOT EXISTS categories (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            deleted_at INTEGER DEFAULT NULL,
            revision INTEGER NOT NULL DEFAULT 1,
            updated_by TEXT NOT NULL DEFAULT '',
            sync_dirty INTEGER NOT NULL DEFAULT 1
        );
        CREATE TABLE IF NOT EXISTS app_settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS key_slots (
            id TEXT PRIMARY KEY,
            slot_type TEXT NOT NULL,
            wrapped_key BLOB NOT NULL,
            metadata TEXT NOT NULL DEFAULT '{}',
            key_version INTEGER NOT NULL,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sync_state (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            provider_type TEXT NOT NULL DEFAULT 'none',
            encrypted_config BLOB DEFAULT NULL,
            last_checkpoint_id TEXT DEFAULT NULL,
            last_checkpoint_seq INTEGER NOT NULL DEFAULT 0,
            last_synced_at INTEGER DEFAULT NULL,
            applied_deltas_json TEXT NOT NULL DEFAULT '[]',
            last_error TEXT DEFAULT NULL,
            local_delta_seq INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS attachments (
            id TEXT PRIMARY KEY,
            entry_id TEXT NOT NULL,
            filename TEXT NOT NULL,
            mime_type TEXT NOT NULL,
            size_bytes INTEGER NOT NULL,
            encrypted_blob BLOB NOT NULL,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            deleted_at INTEGER DEFAULT NULL,
            revision INTEGER NOT NULL DEFAULT 1,
            updated_by TEXT NOT NULL DEFAULT '',
            sync_dirty INTEGER NOT NULL DEFAULT 1
        );
        CREATE INDEX IF NOT EXISTS idx_entries_category ON entries(category);
        CREATE INDEX IF NOT EXISTS idx_entries_updated_at ON entries(updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_entries_is_favorite ON entries(is_favorite);
        CREATE INDEX IF NOT EXISTS idx_entries_deleted_at ON entries(deleted_at);
        CREATE INDEX IF NOT EXISTS idx_entries_sync_dirty ON entries(sync_dirty) WHERE sync_dirty = 1;
        CREATE UNIQUE INDEX IF NOT EXISTS idx_categories_name_active
            ON categories(name COLLATE NOCASE) WHERE deleted_at IS NULL;
        CREATE INDEX IF NOT EXISTS idx_key_slots_type ON key_slots(slot_type);
        CREATE INDEX IF NOT EXISTS idx_attachments_entry_id ON attachments(entry_id);
        CREATE INDEX IF NOT EXISTS idx_attachments_sync_dirty ON attachments(sync_dirty) WHERE sync_dirty = 1;",
    )?;

    // Step 3. Ensure this device has a persistent non-PII local device ID for sync tie-breaking
    super::settings::get_or_create_local_device_id(conn)?;

    Ok(())
}
