// ============================================================================
// File: vault.rs
// Description: Vault metadata persistence, Argon2id parameter lookup, and
//              AEAD verifier validation for PassVisor local SQLite storage.
// ============================================================================

use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use zeroize::Zeroizing;

use crate::crypto::{cipher, CryptoError, KdfParams};
use crate::util::{unix_now_secs as current_unix_timestamp, uuid_v4};
use super::error::DbError;
use super::schema::{SCHEMA_VERSION, VERIFIER_TOKEN_V1};

/// Checks whether a Master Password has already been set up in the database.
pub fn is_vault_initialized(conn: &Connection) -> Result<bool, DbError> {
    let mut stmt = conn.prepare("SELECT COUNT(*) FROM vault_meta WHERE id = 1")?;
    let count: i64 = stmt.query_row([], |row| row.get(0))?;
    Ok(count > 0)
}

/// Stores initial vault metadata (vault_id, salt, verifier token, KDF params, schema).
pub fn initialize_vault(
    conn: &Connection,
    master_key: &[u8; 32],
    salt: &[u8; 16],
    params: &KdfParams,
) -> Result<(), DbError> {
    if is_vault_initialized(conn)? {
        return Err(DbError::VaultAlreadyInitialized);
    }

    let vault_id = uuid_v4();
    let verifier = cipher::encrypt(master_key, VERIFIER_TOKEN_V1)?;
    let now = current_unix_timestamp();
    conn.execute(
        "INSERT INTO vault_meta (
             id, vault_id, salt, verifier, kdf_memory, kdf_iterations,
             kdf_parallelism, key_version, schema_version, created_at, updated_at
         )
         VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, 1, ?7, ?8, ?8)",
        params![
            vault_id,
            salt.as_slice(),
            verifier,
            params.memory_kib,
            params.iterations,
            params.parallelism,
            SCHEMA_VERSION,
            now
        ],
    )?;

    Ok(())
}

/// Initializes vault metadata on a joining device using the exact remote vault_id, salt, verifier,
/// KDF parameters, and key_version from the synced manifest.
pub fn initialize_vault_from_sync(
    conn: &Connection,
    vault_id: &str,
    salt: &[u8; 16],
    verifier: &[u8],
    params: &KdfParams,
    key_version: i64,
) -> Result<(), DbError> {
    if is_vault_initialized(conn)? {
        return Err(DbError::VaultAlreadyInitialized);
    }

    let now = current_unix_timestamp();
    conn.execute(
        "INSERT INTO vault_meta (
             id, vault_id, salt, verifier, kdf_memory, kdf_iterations,
             kdf_parallelism, key_version, schema_version, created_at, updated_at
         )
         VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)",
        params![
            vault_id,
            salt.as_slice(),
            verifier,
            params.memory_kib,
            params.iterations,
            params.parallelism,
            key_version,
            SCHEMA_VERSION,
            now
        ],
    )?;

    Ok(())
}

/// Retrieves the persistent UUID v4 identifier for this vault.
pub fn get_vault_id(conn: &Connection) -> Result<String, DbError> {
    conn.query_row("SELECT vault_id FROM vault_meta WHERE id = 1", [], |row| row.get(0))
        .optional()?
        .ok_or(DbError::VaultUninitialized)
}

/// Retrieves the raw encrypted verifier envelope from vault metadata.
pub fn get_vault_verifier(conn: &Connection) -> Result<Vec<u8>, DbError> {
    conn.query_row("SELECT verifier FROM vault_meta WHERE id = 1", [], |row| row.get(0))
        .optional()?
        .ok_or(DbError::VaultUninitialized)
}

/// Retrieves the monotonic master key version stored in vault metadata.
pub fn get_vault_key_version(conn: &Connection) -> Result<i64, DbError> {
    conn.query_row(
        "SELECT key_version FROM vault_meta WHERE id = 1",
        [],
        |row| row.get(0),
    )
    .optional()?
    .ok_or(DbError::VaultUninitialized)
}

/// Retrieves the 16-byte KDF salt from vault metadata.
pub fn get_vault_salt(conn: &Connection) -> Result<[u8; 16], DbError> {
    let salt_vec: Option<Vec<u8>> = conn
        .query_row("SELECT salt FROM vault_meta WHERE id = 1", [], |row| row.get(0))
        .optional()?;

    match salt_vec {
        Some(bytes) if bytes.len() == 16 => {
            let mut salt = [0u8; 16];
            salt.copy_from_slice(&bytes);
            Ok(salt)
        }
        Some(_) => Err(DbError::CryptoError(CryptoError::PayloadTooShort)),
        None => Err(DbError::VaultUninitialized),
    }
}

/// Retrieves the Argon2id KDF parameters stored with this vault.
pub fn get_vault_kdf_params(conn: &Connection) -> Result<KdfParams, DbError> {
    let params_opt = conn
        .query_row(
            "SELECT kdf_memory, kdf_iterations, kdf_parallelism FROM vault_meta WHERE id = 1",
            [],
            |row| {
                Ok(KdfParams {
                    memory_kib: row.get(0)?,
                    iterations: row.get(1)?,
                    parallelism: row.get(2)?,
                })
            },
        )
        .optional()?;

    match params_opt {
        Some(p) => Ok(p),
        None => Err(DbError::VaultUninitialized),
    }
}

/// Validates a candidate master key by decrypting the stored verifier envelope.
pub fn verify_master_key(conn: &Connection, candidate_key: &[u8; 32]) -> Result<bool, DbError> {
    let verifier_opt: Option<Vec<u8>> = conn
        .query_row("SELECT verifier FROM vault_meta WHERE id = 1", [], |row| row.get(0))
        .optional()?;

    let verifier_bytes = match verifier_opt {
        Some(v) => v,
        None => return Err(DbError::VaultUninitialized),
    };

    match cipher::decrypt(candidate_key, &verifier_bytes) {
        Ok(decrypted) => Ok(&*decrypted == VERIFIER_TOKEN_V1),
        Err(CryptoError::DecryptionFailed) => Ok(false),
        Err(e) => Err(DbError::CryptoError(e)),
    }
}

/// Atomically re-encrypts vault_meta verifier and every non-purged entry under a new key,
/// bumps vault key_version, and revokes any outdated key_slots within the same transaction.
/// Rolls back automatically if any entry fails decryption, encryption, or update.
pub fn rotate_master_key(
    conn: &Connection,
    old_key: &[u8; 32],
    new_key: &[u8; 32],
    new_salt: &[u8; 16],
    new_params: &KdfParams,
) -> Result<(), DbError> {
    let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;

    if !verify_master_key(&tx, old_key)? {
        return Err(DbError::InvalidMasterPassword);
    }

    let encrypted_rows: Vec<(String, Vec<u8>)> = {
        let mut stmt = tx.prepare("SELECT id, encrypted_data FROM entries WHERE purged_at IS NULL")?;
        let rows = stmt.query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, Vec<u8>>(1)?))
        })?;
        let mut collected = Vec::new();
        for row in rows {
            collected.push(row?);
        }
        collected
    };

    for (id, encrypted_data) in encrypted_rows {
        let plaintext: Zeroizing<Vec<u8>> = cipher::decrypt(old_key, &encrypted_data)?;
        let reencrypted = cipher::encrypt(new_key, &plaintext)?;
        tx.execute(
            "UPDATE entries SET encrypted_data = ?1, sync_dirty = 1 WHERE id = ?2",
            params![reencrypted, id],
        )?;
    }

    let now = current_unix_timestamp();
    let new_verifier = cipher::encrypt(new_key, VERIFIER_TOKEN_V1)?;
    tx.execute(
        "UPDATE vault_meta
         SET salt = ?1, verifier = ?2, kdf_memory = ?3, kdf_iterations = ?4, kdf_parallelism = ?5,
             key_version = key_version + 1, updated_at = ?6
         WHERE id = 1",
        params![
            new_salt.as_slice(),
            new_verifier,
            new_params.memory_kib,
            new_params.iterations,
            new_params.parallelism,
            now
        ],
    )?;

    let new_key_version: i64 = tx.query_row(
        "SELECT key_version FROM vault_meta WHERE id = 1",
        [],
        |row| row.get(0),
    )?;
    tx.execute(
        "DELETE FROM key_slots WHERE key_version < ?1",
        params![new_key_version],
    )?;

    // Re-encrypt stored encrypted attachments and BYOS sync credentials atomically
    super::attachments::reencrypt_attachments_in_tx(&tx, old_key, new_key)?;
    reencrypt_sync_config_in_tx(&tx, old_key, new_key)?;

    tx.commit()?;
    Ok(())
}

/// Re-encrypts `sync_state.encrypted_config` from `old_key` to `new_key` inside an active transaction.
pub(crate) fn reencrypt_sync_config_in_tx(
    tx: &Transaction<'_>,
    old_key: &[u8; 32],
    new_key: &[u8; 32],
) -> Result<(), DbError> {
    let sync_cfg_opt: Option<Option<Vec<u8>>> = tx
        .query_row(
            "SELECT encrypted_config FROM sync_state WHERE id = 1",
            [],
            |row| row.get(0),
        )
        .optional()?;
    if let Some(Some(enc_cfg)) = sync_cfg_opt {
        if !enc_cfg.is_empty() {
            let plain_cfg: Zeroizing<Vec<u8>> = cipher::decrypt(old_key, &enc_cfg)?;
            let reencrypted_cfg = cipher::encrypt(new_key, &plain_cfg)?;
            tx.execute(
                "UPDATE sync_state SET encrypted_config = ?1 WHERE id = 1",
                params![reencrypted_cfg],
            )?;
        }
    }
    Ok(())
}
