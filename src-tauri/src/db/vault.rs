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

// ----------------------------------------------------------------------------
// 1. is_vault_initialized
// - Checks whether a Master Password has already been set up in `vault_meta`.
//
// Args:
//   - conn: Active SQLite connection.
//
// Return:
//   - Result<bool, DbError>: True if `vault_meta` row exists, else false.
// ----------------------------------------------------------------------------
pub fn is_vault_initialized(conn: &Connection) -> Result<bool, DbError> {
    let mut stmt = conn.prepare("SELECT COUNT(*) FROM vault_meta WHERE id = 1")?;
    let count: i64 = stmt.query_row([], |row| row.get(0))?;
    Ok(count > 0)
}

// ----------------------------------------------------------------------------
// 2. initialize_vault
// - Persists initial vault metadata (vault_id, salt, verifier token, KDF
//   parameters, and schema version) for a brand-new vault.
//
// Args:
//   - conn: Active SQLite connection.
//   - master_key: 32-byte derived master key used to encrypt the verifier token.
//   - salt: 16-byte random Argon2id salt.
//   - params: Argon2id KDF cost parameters.
//
// Return:
//   - Result<(), DbError>: Unit result, or VaultAlreadyInitialized if present.
// ----------------------------------------------------------------------------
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

// ----------------------------------------------------------------------------
// 3. initialize_vault_from_sync
// - Initializes vault metadata on a joining device using the exact remote
//   vault_id, salt, verifier, KDF parameters, and key_version from sync.
//
// Args:
//   - conn: Active SQLite connection.
//   - vault_id: Remote vault UUID v4 identifier.
//   - salt: Remote 16-byte Argon2id salt.
//   - verifier: Remote encrypted verifier envelope bytes.
//   - params: Remote Argon2id KDF cost parameters.
//   - key_version: Remote monotonic master key version.
//
// Return:
//   - Result<(), DbError>: Unit result, or VaultAlreadyInitialized if present.
// ----------------------------------------------------------------------------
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

// ----------------------------------------------------------------------------
// 4. get_vault_id
// - Retrieves the persistent UUID v4 identifier for this vault.
//
// Args:
//   - conn: Active SQLite connection.
//
// Return:
//   - Result<String, DbError>: Vault UUID string, or VaultUninitialized.
// ----------------------------------------------------------------------------
pub fn get_vault_id(conn: &Connection) -> Result<String, DbError> {
    conn.query_row("SELECT vault_id FROM vault_meta WHERE id = 1", [], |row| row.get(0))
        .optional()?
        .ok_or(DbError::VaultUninitialized)
}

// ----------------------------------------------------------------------------
// 5. get_vault_verifier
// - Retrieves the raw encrypted verifier envelope from `vault_meta`.
//
// Args:
//   - conn: Active SQLite connection.
//
// Return:
//   - Result<Vec<u8>, DbError>: Encrypted verifier blob, or VaultUninitialized.
// ----------------------------------------------------------------------------
pub fn get_vault_verifier(conn: &Connection) -> Result<Vec<u8>, DbError> {
    conn.query_row("SELECT verifier FROM vault_meta WHERE id = 1", [], |row| row.get(0))
        .optional()?
        .ok_or(DbError::VaultUninitialized)
}

// ----------------------------------------------------------------------------
// 6. get_vault_key_version
// - Retrieves the monotonic master key version stored in `vault_meta`.
//
// Args:
//   - conn: Active SQLite connection.
//
// Return:
//   - Result<i64, DbError>: Current key version, or VaultUninitialized.
// ----------------------------------------------------------------------------
pub fn get_vault_key_version(conn: &Connection) -> Result<i64, DbError> {
    conn.query_row(
        "SELECT key_version FROM vault_meta WHERE id = 1",
        [],
        |row| row.get(0),
    )
    .optional()?
    .ok_or(DbError::VaultUninitialized)
}

// ----------------------------------------------------------------------------
// 7. get_vault_salt
// - Retrieves the 16-byte Argon2id KDF salt from `vault_meta`.
//
// Args:
//   - conn: Active SQLite connection.
//
// Return:
//   - Result<[u8; 16], DbError>: 16-byte salt array, or error if missing/corrupt.
// ----------------------------------------------------------------------------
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

// ----------------------------------------------------------------------------
// 8. get_vault_kdf_params
// - Retrieves the Argon2id KDF parameters stored with this vault.
//
// Args:
//   - conn: Active SQLite connection.
//
// Return:
//   - Result<KdfParams, DbError>: Stored KDF cost parameters, or VaultUninitialized.
// ----------------------------------------------------------------------------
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

// ----------------------------------------------------------------------------
// 9. verify_master_key
// - Validates a candidate master key by decrypting and comparing the stored
//   AEAD verifier token.
//
// Args:
//   - conn: Active SQLite connection.
//   - candidate_key: Candidate 32-byte symmetric master key.
//
// Return:
//   - Result<bool, DbError>: True if key authenticates the verifier, else false.
// ----------------------------------------------------------------------------
pub fn verify_master_key(conn: &Connection, candidate_key: &[u8; 32]) -> Result<bool, DbError> {
    let verifier_opt: Option<Vec<u8>> = conn
        .query_row("SELECT verifier FROM vault_meta WHERE id = 1", [], |row| row.get(0))
        .optional()?;

    let verifier_bytes = match verifier_opt {
        Some(v) => v,
        None => return Err(DbError::VaultUninitialized),
    };

    match cipher::decrypt(candidate_key, &verifier_bytes) {
        Ok(decrypted) => Ok(cipher::ct_eq(&decrypted, VERIFIER_TOKEN_V1)),
        Err(CryptoError::DecryptionFailed) => Ok(false),
        Err(e) => Err(DbError::CryptoError(e)),
    }
}

// ----------------------------------------------------------------------------
// 10. rotate_master_key
// - Atomically re-encrypts the verifier, all non-purged entries, attachments,
//   and sync config under a new key, bumps key_version, and revokes old slots.
//
// Args:
//   - conn: Active SQLite connection.
//   - old_key: Current 32-byte master key used to decrypt existing data.
//   - new_key: New 32-byte master key used to re-encrypt all vault data.
//   - new_salt: Fresh 16-byte Argon2id salt for the new key.
//   - new_params: Argon2id KDF parameters for the new key.
//
// Return:
//   - Result<(), DbError>: Unit result; rolls back atomically on any failure.
// ----------------------------------------------------------------------------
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

// ----------------------------------------------------------------------------
// 11. reencrypt_sync_config_in_tx
// - Re-encrypts `sync_state.encrypted_config` from `old_key` to `new_key`
//   inside an active SQLite transaction.
//
// Args:
//   - tx: Active SQLite transaction.
//   - old_key: Previous 32-byte master key.
//   - new_key: New 32-byte master key.
//
// Return:
//   - Result<(), DbError>: Unit result on success.
// ----------------------------------------------------------------------------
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

// ----------------------------------------------------------------------------
// 12. reset_local_vault
// - Atomically wipes all local vault data (entries, categories, attachments,
//   key_slots, sync_state, vault_meta) while preserving `app_settings`.
//
// Args:
//   - conn: Active SQLite connection.
//
// Return:
//   - Result<(), DbError>: Unit result once all local vault rows are removed.
// ----------------------------------------------------------------------------
pub fn reset_local_vault(conn: &Connection) -> Result<(), DbError> {
    let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
    tx.execute("DELETE FROM attachments", [])?;
    tx.execute("DELETE FROM entries", [])?;
    tx.execute("DELETE FROM categories", [])?;
    tx.execute("DELETE FROM key_slots", [])?;
    tx.execute("DELETE FROM sync_state", [])?;
    tx.execute("DELETE FROM vault_meta", [])?;
    tx.commit()?;
    let _ = conn.execute_batch("VACUUM;");
    Ok(())
}

// ----------------------------------------------------------------------------
// 13. reset_and_initialize_vault_with_sync
// - Atomically wipes the existing local vault, initializes a brand-new vault
//   with a fresh UUID and master key, and attaches the staged sync config.
//
// Args:
//   - conn: Active SQLite connection.
//   - master_key: 32-byte derived master key for the new vault.
//   - salt: 16-byte random Argon2id salt for the new vault.
//   - params: Argon2id KDF cost parameters.
//   - sync_cfg: Staged BYOS SyncConfig to bind to the fresh vault.
//
// Return:
//   - Result<(), DbError>: Unit result on atomic commit.
// ----------------------------------------------------------------------------
pub fn reset_and_initialize_vault_with_sync(
    conn: &Connection,
    master_key: &[u8; 32],
    salt: &[u8; 16],
    params: &KdfParams,
    sync_cfg: &super::sync::SyncConfig,
) -> Result<(), DbError> {
    let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
    tx.execute("DELETE FROM attachments", [])?;
    tx.execute("DELETE FROM entries", [])?;
    tx.execute("DELETE FROM categories", [])?;
    tx.execute("DELETE FROM key_slots", [])?;
    tx.execute("DELETE FROM sync_state", [])?;
    tx.execute("DELETE FROM vault_meta", [])?;

    initialize_vault(&tx, master_key, salt, params)?;
    super::sync::save_sync_config(&tx, master_key, sync_cfg)?;

    tx.commit()?;
    let _ = conn.execute_batch("VACUUM;");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::init_schema;

    #[test]
    fn test_verify_master_key_constant_time_accepts_valid_and_rejects_wrong_or_tampered() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();

        let valid_key = [0x42u8; 32];
        let wrong_key = [0x24u8; 32];
        let salt = [0x11u8; 16];
        let params = KdfParams::default();

        initialize_vault(&conn, &valid_key, &salt, &params).unwrap();

        // 1. Valid master key succeeds
        assert!(verify_master_key(&conn, &valid_key).unwrap());
        // 2. Wrong master key fails AEAD decryption cleanly
        assert!(!verify_master_key(&conn, &wrong_key).unwrap());

        // 3. Ciphertext encrypted under valid key with 1-byte tampered verifier token must fail
        let mut tampered_same_len = VERIFIER_TOKEN_V1.to_vec();
        tampered_same_len[0] ^= 0xFF;
        let tampered_ct = cipher::encrypt(&valid_key, &tampered_same_len).unwrap();
        conn.execute(
            "UPDATE vault_meta SET verifier = ?1 WHERE id = 1",
            params![tampered_ct],
        )
        .unwrap();
        assert!(!verify_master_key(&conn, &valid_key).unwrap());

        // 4. Ciphertext encrypted under valid key with different-length token must fail
        let short_ct = cipher::encrypt(&valid_key, b"short").unwrap();
        conn.execute(
            "UPDATE vault_meta SET verifier = ?1 WHERE id = 1",
            params![short_ct],
        )
        .unwrap();
        assert!(!verify_master_key(&conn, &valid_key).unwrap());
    }
}
