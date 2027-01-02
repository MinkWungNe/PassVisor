// ============================================================================
// File: mod.rs
// Description: Zero-Knowledge BYOS Sync engine facade, provider trait, typed
//              errors, and unit/integration tests.
// ============================================================================

pub mod encoding;
pub mod engine;
pub mod merge;
pub mod oauth;
pub mod providers;
pub mod wire;

use serde::{Deserialize, Serialize};
use thiserror::Error;
use zeroize::Zeroizing;

use crate::crypto::CryptoError;
use crate::db::{DbError, SyncConfig};
use wire::{RemoteDeltaMeta, RemoteVaultManifest};

// ============================================================================
// Error Types & Sync Transfer Models
// ============================================================================

// ----------------------------------------------------------------------------
// 1. SyncError
// - Unified typed error enum covering DB, crypto, auth, network, and provider failures.
// ----------------------------------------------------------------------------
#[derive(Debug, Error)]
pub enum SyncError {
    #[error("Database error: {0}")]
    Database(#[from] DbError),

    #[error("SQLite error: {0}")]
    Sqlite(#[from] rusqlite::Error),

    #[error("Cryptographic error: {0}")]
    Crypto(String),

    #[error("Invalid sync format: {0}")]
    InvalidFormat(String),

    #[error("Vault ID mismatch: {0}")]
    VaultMismatch(String),

    #[error("Remote vault Master Password changed: {0}")]
    MasterPasswordChangedRemotely(String),

    #[error("No PassVisor sync vault found at the specified location")]
    RemoteNotFound,

    #[error("Vault is already initialized on this device")]
    VaultAlreadyInitialized,

    #[error("Invalid Master Password for remote sync vault")]
    InvalidMasterPassword,

    #[error("Authentication expired or unauthorized: {0}")]
    AuthExpired(String),

    #[error("Authorization was cancelled")]
    AuthCancelled,

    #[error("Network request failed: {0}")]
    Network(String),

    #[error("Storage provider error: {0}")]
    Provider(String),

    #[error("Cloud provider rate limit reached: {0}")]
    RateLimited(String),

    #[error("Invalid sync configuration: {0}")]
    InvalidConfig(String),
}

impl From<CryptoError> for SyncError {
    fn from(err: CryptoError) -> Self {
        Self::Crypto(err.to_string())
    }
}

/// Summary returned to frontend after completing a sync cycle.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SyncCycleReport {
    pub applied_deltas: usize,
    pub pushed_items: usize,
    pub conflicts_preserved: usize,
    pub compacted: bool,
    pub synced_at: i64,
}

/// Non-secret metadata discovered from an existing remote vault during Device B setup.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RemoteVaultInspectResult {
    pub vault_id: String,
    pub key_version: i64,
    pub updated_at: i64,
    pub has_checkpoint: bool,
    pub delta_count: usize,
}

/// Result returned when Device B successfully joins an existing remote vault.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct JoinSyncResult {
    pub vault_id: String,
    pub imported_entries: usize,
    pub imported_categories: usize,
    pub synced_at: i64,
}

// ============================================================================
// Storage Provider Trait
// ============================================================================

// ----------------------------------------------------------------------------
// 2. SyncStorageProvider
// - Abstract remote storage backend implemented in Rust (Local, WebDAV, GDrive, S3, OneDrive).
// ----------------------------------------------------------------------------
pub trait SyncStorageProvider: Send + Sync {
    fn check_connection(&self) -> Result<(), SyncError>;
    fn read_manifest(&self) -> Result<Option<RemoteVaultManifest>, SyncError>;
    fn write_manifest(&self, manifest: &RemoteVaultManifest) -> Result<(), SyncError>;
    fn list_deltas(&self) -> Result<Vec<RemoteDeltaMeta>, SyncError>;
    fn list_checkpoints(&self) -> Result<Vec<String>, SyncError>;
    fn download_blob(&self, remote_path: &str) -> Result<Zeroizing<Vec<u8>>, SyncError>;
    fn upload_blob_immutable(&self, remote_path: &str, bytes: &[u8]) -> Result<(), SyncError>;
    fn delete_old_blobs(&self, paths: &[String]) -> Result<(), SyncError>;
    fn delete_all_remote_data(&self) -> Result<(), SyncError> {
        let mut paths = Vec::new();
        for delta in self.list_deltas()? {
            paths.push(delta.path);
        }
        paths.extend(self.list_checkpoints()?);
        paths.push("manifest.json".to_string());
        self.delete_old_blobs(&paths)
    }
    fn take_updated_config(&self) -> Option<SyncConfig> {
        None
    }
}

// ============================================================================
// Public Re-exports
// ============================================================================

pub use engine::{
    inspect_remote_vault, join_remote_vault, reauth_remote_key_rotation,
    replace_local_vault_with_remote, run_sync_cycle, COMPACTION_DELTA_THRESHOLD,
};
pub use providers::build_provider;

// ============================================================================
// Unit & Integration Tests
// ============================================================================

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::path::PathBuf;
    use std::sync::{Arc, Mutex};
    use std::thread;

    use rusqlite::{params, Connection, Transaction, TransactionBehavior};
    use zeroize::Zeroizing;

    use crate::crypto::{kdf, KdfParams};
    use crate::db::{
        self, create_category, create_entry, get_entry_by_id,
        get_sync_state, get_vault_id, get_vault_key_version, init_schema, initialize_vault,
        list_categories, list_trashed_entries, purge_entry, restore_entry,
        rotate_master_key, save_sync_config, soft_delete_entry, update_entry, SyncConfig,
        SyncProviderType,
    };
    use crate::models::{CustomField, FieldType, VaultEntry};
    use super::encoding::{base64_decode, base64_encode, base64url_encode, url_decode, url_encode};
    use super::merge::merge_sync_batch;
    use super::oauth::{
        build_google_authorize_url, exchange_auth_code_with_endpoint, generate_pkce_pair,
        parse_oauth_callback_query,
    };
    use super::providers::gdrive::GDriveProvider;
    use super::providers::local_folder::LocalFolderProvider;
    use super::providers::webdav::{parse_propfind_hrefs, WebDavProvider};
    use super::wire::{
        open_checkpoint, open_delta, seal_checkpoint, seal_delta, SyncCategoryRecord,
        SyncCheckpointPayload, SyncDeltaPayload, SyncEntryRecord,
    };

    struct TempDirGuard(PathBuf);
    impl TempDirGuard {
        fn new(prefix: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("{}_{:016x}", prefix, rand::random::<u64>()));
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
        fn path_str(&self) -> String {
            self.0.to_string_lossy().to_string()
        }
    }
    impl Drop for TempDirGuard {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn setup_vault_db(password: &str) -> (Arc<Mutex<Connection>>, Zeroizing<[u8; 32]>) {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let salt = kdf::generate_salt();
        let params = KdfParams {
            memory_kib: 8 * 1024,
            iterations: 1,
            parallelism: 1,
        };
        let key = kdf::derive_key_with_params(
            Zeroizing::new(password.to_string()),
            &salt,
            &params,
        )
        .unwrap();
        initialize_vault(&conn, &key, &salt, &params).unwrap();
        (Arc::new(Mutex::new(conn)), key)
    }

    fn make_login(id: &str, title: &str, pwd: &str, ts: i64) -> VaultEntry {
        VaultEntry {
            id: id.to_string(),
            title: title.to_string(),
            category: "login".to_string(),
            is_favorite: false,
            fields: vec![
                CustomField {
                    id: "user".to_string(),
                    label: "Username".to_string(),
                    field_type: FieldType::Text,
                    value: "alice@example.com".to_string(),
                },
                CustomField {
                    id: "pass".to_string(),
                    label: "Password".to_string(),
                    field_type: FieldType::Concealed,
                    value: pwd.to_string(),
                },
            ],
            notes: None,
            password_history: Vec::new(),
            password_updated_at: Some(ts),
            android_packages: Vec::new(),
            categories: Vec::new(),
            template: Some("login".to_string()),
            icon: None,
            created_at: ts,
            updated_at: ts,
        }
    }

    #[test]
    fn test_encoding_roundtrips() {
        for sample in [&b""[..], &b"f"[..], &b"fo"[..], &b"foo"[..], &b"PassVisor-v0.4.0\x00\xff"[..]] {
            let b64 = base64_encode(sample);
            assert_eq!(base64_decode(&b64).unwrap(), sample);
            let b64u = base64url_encode(sample);
            assert!(!b64u.contains('='));
            assert_eq!(base64_decode(&b64u).unwrap(), sample);
        }
        let raw = "https://example.com/a b+c?x=1&y=Ngân Hàng";
        let enc = url_encode(raw);
        assert_eq!(url_decode(&enc).unwrap(), raw);
    }

    #[test]
    fn test_wire_seal_open_tamper_and_header_binding() {
        let key = [0x33u8; 32];
        let wrong_key = [0x44u8; 32];

        let ckpt = SyncCheckpointPayload {
            vault_id: "vault-a".to_string(),
            key_version: 1,
            checkpoint_seq: 1,
            created_at: 1700000000,
            entries: vec![],
            categories: vec![],
            attachments: vec![],
        };
        let mut raw_ckpt = seal_checkpoint(&key, &ckpt).unwrap();
        let opened = open_checkpoint(&key, "vault-a", 1, &raw_ckpt).unwrap();
        assert_eq!(opened.vault_id, "vault-a");

        assert!(matches!(
            open_checkpoint(&wrong_key, "vault-a", 1, &raw_ckpt),
            Err(SyncError::Crypto(_))
        ));
        assert!(matches!(
            open_checkpoint(&key, "vault-other", 1, &raw_ckpt),
            Err(SyncError::VaultMismatch(_))
        ));
        assert!(matches!(
            open_checkpoint(&key, "vault-a", 1, {
                raw_ckpt[0] = b'{';
                // Tamper key_version field in JSON header while keeping ciphertext untouched
                let mut val: serde_json::Value = serde_json::from_slice(&raw_ckpt).unwrap();
                val["vault_id"] = serde_json::Value::String("vault-b".to_string());
                &serde_json::to_vec(&val).unwrap()
            }),
            Err(SyncError::VaultMismatch(_))
        ));

        // Direct AAD mismatch check when header vault_id matches expected but differs from sealed AAD
        let mut tampered: serde_json::Value = serde_json::from_slice(&raw_ckpt).unwrap();
        tampered["key_version"] = serde_json::json!(2);
        let tampered_bytes = serde_json::to_vec(&tampered).unwrap();
        assert!(matches!(
            open_checkpoint(&key, "vault-a", 2, &tampered_bytes),
            Err(SyncError::Crypto(_))
        ));

        let delta = SyncDeltaPayload {
            vault_id: "vault-a".to_string(),
            key_version: 1,
            device_id: "dev-1".to_string(),
            seq: 5,
            created_at: 1700000100,
            entries: vec![],
            categories: vec![],
            attachments: vec![],
        };
        let raw_delta = seal_delta(&key, &delta).unwrap();
        let opened_delta = open_delta(&key, "vault-a", 1, &raw_delta).unwrap();
        assert_eq!(opened_delta.seq, 5);
    }

    #[test]
    fn test_merge_conflict_password_preservation_purge_dominance_and_unicode_categories() {
        let (db, key) = setup_vault_db("MergeMaster!1");
        let conn = db.lock().unwrap();

        // Seed entry locally (sync_dirty = 1) with password "LocalWinnerPassword" at t=2000
        create_entry(
            &conn,
            &key,
            &make_login("e-conflict", "GitHub", "LocalWinnerPassword", 2000),
        )
        .unwrap();

        // Seed local custom category "Ngân Hàng" at created_at=1000
        let local_cat = create_category(&conn, "Ngân Hàng").unwrap();
        conn.execute(
            "UPDATE categories SET created_at = 1000, updated_at = 1000 WHERE id = ?1",
            params![local_cat.id],
        )
        .unwrap();

        // Prepare remote conflicting entry at older t=1500 with "RemoteLoserPassword"
        let tmp_conn = Connection::open_in_memory().unwrap();
        init_schema(&tmp_conn).unwrap();
        create_entry(
            &tmp_conn,
            &key,
            &make_login("e-conflict", "GitHub", "RemoteLoserPassword", 1500),
        )
        .unwrap();
        create_entry(
            &tmp_conn,
            &key,
            &make_login("e-purged", "Old Account", "DeleteMe", 1000),
        )
        .unwrap();
        purge_entry(&tmp_conn, "e-purged").unwrap();
        let remote_raw = db::list_all_entries(&tmp_conn).unwrap();
        let remote_entries: Vec<SyncEntryRecord> =
            remote_raw.iter().map(SyncEntryRecord::from_raw).collect();

        // Remote category with same Unicode name ("ngân hàng") and earlier created_at=500 -> remote UUID becomes canonical!
        let remote_cat = SyncCategoryRecord {
            id: "00000000-0000-4000-8000-000000000001".to_string(),
            name: "ngân hàng".to_string(),
            created_at: 500,
            updated_at: 500,
            deleted_at: None,
            revision: 1,
            updated_by: "dev-remote".to_string(),
        };

        let tx = Transaction::new_unchecked(&conn, TransactionBehavior::Immediate).unwrap();
        let stats = merge_sync_batch(&tx, &key, "dev-local", &[remote_cat], &remote_entries).unwrap();
        tx.commit().unwrap();

        assert_eq!(stats.conflicts_preserved, 1);

        // Local winner kept title/password AND preserved loser's password in password_history
        let merged = get_entry_by_id(&conn, &key, "e-conflict").unwrap().unwrap();
        assert_eq!(merged.fields[1].value, "LocalWinnerPassword");
        assert_eq!(merged.password_history.len(), 1);
        assert_eq!(merged.password_history[0].value, "RemoteLoserPassword");

        // Purged entry stored as scrubbed tombstone
        assert!(get_entry_by_id(&conn, &key, "e-purged").unwrap().is_none());

        // Only 1 active category exists with canonical remote UUID
        let active_cats = list_categories(&conn).unwrap();
        assert_eq!(active_cats.len(), 1);
        assert_eq!(active_cats[0].id, "00000000-0000-4000-8000-000000000001");
    }

    #[test]
    fn test_local_folder_e2e_two_device_sync_compaction_and_vault_mismatch() {
        let sync_dir = TempDirGuard::new("passvisor_sync_e2e");
        let (db_a, key_a) = setup_vault_db("SharedMaster!2026");

        // Device A creates initial entry & custom category, configures LocalFolder, and syncs
        {
            let conn_a = db_a.lock().unwrap();
            create_category(&conn_a, "Work").unwrap();
            create_entry(&conn_a, &key_a, &make_login("item-1", "GitLab", "gl_pass_1", 1000))
                .unwrap();
            save_sync_config(
                &conn_a,
                &key_a,
                &SyncConfig::LocalFolder {
                    folder_path: sync_dir.path_str(),
                },
            )
            .unwrap();
        }

        let vid_a = get_vault_id(&db_a.lock().unwrap()).unwrap();
        let prov_a = LocalFolderProvider::new(&sync_dir.path_str(), Some(vid_a.clone())).unwrap();
        let rep1 = run_sync_cycle(&db_a, &key_a, &prov_a).unwrap();
        assert!(rep1.compacted);
        assert_eq!(rep1.pushed_items, 2);

        // VaultMismatch: an independent Vault C pointing to the same folder must be rejected
        let (db_c, key_c) = setup_vault_db("OtherMaster!2026");
        let vid_c = get_vault_id(&db_c.lock().unwrap()).unwrap();
        let prov_c = LocalFolderProvider::new(&sync_dir.path_str(), Some(vid_c)).unwrap();
        assert!(matches!(
            run_sync_cycle(&db_c, &key_c, &prov_c),
            Err(SyncError::VaultMismatch(_))
        ));

        // Device B (uninitialized) inspects and joins
        let db_b = Arc::new(Mutex::new(Connection::open_in_memory().unwrap()));
        init_schema(&db_b.lock().unwrap()).unwrap();
        let prov_b_disc = LocalFolderProvider::new(&sync_dir.path_str(), None).unwrap();
        let inspected = inspect_remote_vault(&prov_b_disc).unwrap();
        assert_eq!(inspected.vault_id, vid_a);
        assert!(inspected.has_checkpoint);

        // Wrong password fails cleanly and keeps Device B uninitialized
        let wrong_join = join_remote_vault(
            &db_b,
            &prov_b_disc,
            &SyncConfig::LocalFolder {
                folder_path: sync_dir.path_str(),
            },
            Zeroizing::new("WrongPassword!".to_string()),
        );
        assert!(matches!(wrong_join, Err(SyncError::InvalidMasterPassword)));
        assert!(!db::is_vault_initialized(&db_b.lock().unwrap()).unwrap());

        // Correct password joins and leaves synced rows clean (pending_changes == 0)
        let (key_b, join_res) = join_remote_vault(
            &db_b,
            &prov_b_disc,
            &SyncConfig::LocalFolder {
                folder_path: sync_dir.path_str(),
            },
            Zeroizing::new("SharedMaster!2026".to_string()),
        )
        .unwrap();
        assert_eq!(join_res.imported_entries, 1);
        assert_eq!(join_res.imported_categories, 1);
        assert_eq!(db::count_pending_changes(&db_b.lock().unwrap()).unwrap(), 0);

        let prov_b = LocalFolderProvider::new(&sync_dir.path_str(), Some(vid_a.clone())).unwrap();

        // Device B edits item-1, creates item-2, soft-deletes & restores item-2, and creates item-3 then purges it
        {
            let conn_b = db_b.lock().unwrap();
            let mut updated = make_login("item-1", "GitLab", "gl_pass_2", 2000);
            updated.is_favorite = true;
            update_entry(&conn_b, &key_b, &updated).unwrap();

            create_entry(&conn_b, &key_b, &make_login("item-2", "AWS", "aws_1", 2100)).unwrap();
            soft_delete_entry(&conn_b, "item-2").unwrap();
            restore_entry(&conn_b, "item-2").unwrap();

            create_entry(&conn_b, &key_b, &make_login("item-3", "Temp", "tmp_1", 2200)).unwrap();
            purge_entry(&conn_b, "item-3").unwrap();
        }
        run_sync_cycle(&db_b, &key_b, &prov_b).unwrap();

        // Device A pulls deltas and converges identically
        let rep_a_pull = run_sync_cycle(&db_a, &key_a, &prov_a).unwrap();
        assert!(rep_a_pull.applied_deltas >= 1);
        {
            let conn_a = db_a.lock().unwrap();
            let e1 = get_entry_by_id(&conn_a, &key_a, "item-1").unwrap().unwrap();
            assert_eq!(e1.fields[1].value, "gl_pass_2");
            assert!(e1.is_favorite);
            assert!(get_entry_by_id(&conn_a, &key_a, "item-2").unwrap().is_some());
            assert!(get_entry_by_id(&conn_a, &key_a, "item-3").unwrap().is_none());
            assert!(list_trashed_entries(&conn_a).unwrap().is_empty());
        }

        // Compaction test: push incremental deltas until threshold (20) triggers automatic compaction
        let mut compacted_at_threshold = false;
        for i in 0..COMPACTION_DELTA_THRESHOLD {
            {
                let conn_a = db_a.lock().unwrap();
                let mut e = make_login("item-1", "GitLab", &format!("pw_{}", i), 3000 + i as i64);
                e.updated_at = 3000 + i as i64;
                update_entry(&conn_a, &key_a, &e).unwrap();
            }
            let r = run_sync_cycle(&db_a, &key_a, &prov_a).unwrap();
            if r.compacted {
                compacted_at_threshold = true;
                break;
            }
        }
        assert!(compacted_at_threshold);
        assert!(prov_a.list_deltas().unwrap().is_empty());
        assert_eq!(prov_a.list_checkpoints().unwrap().len(), 1);
    }

    #[test]
    fn test_cross_device_key_rotation_preserves_offline_edits() {
        let sync_dir = TempDirGuard::new("passvisor_sync_rotate");
        let (db_a, key_a_v1) = setup_vault_db("OldMaster!123");
        {
            let conn_a = db_a.lock().unwrap();
            create_entry(&conn_a, &key_a_v1, &make_login("base-1", "Base", "pw1", 1000)).unwrap();
            save_sync_config(
                &conn_a,
                &key_a_v1,
                &SyncConfig::LocalFolder {
                    folder_path: sync_dir.path_str(),
                },
            )
            .unwrap();
        }
        let vid = get_vault_id(&db_a.lock().unwrap()).unwrap();
        let prov_a = LocalFolderProvider::new(&sync_dir.path_str(), Some(vid.clone())).unwrap();
        run_sync_cycle(&db_a, &key_a_v1, &prov_a).unwrap();

        // Device B joins on v1
        let db_b = Arc::new(Mutex::new(Connection::open_in_memory().unwrap()));
        init_schema(&db_b.lock().unwrap()).unwrap();
        let prov_b_disc = LocalFolderProvider::new(&sync_dir.path_str(), None).unwrap();
        let (key_b_v1, _) = join_remote_vault(
            &db_b,
            &prov_b_disc,
            &SyncConfig::LocalFolder {
                folder_path: sync_dir.path_str(),
            },
            Zeroizing::new("OldMaster!123".to_string()),
        )
        .unwrap();
        let prov_b = LocalFolderProvider::new(&sync_dir.path_str(), Some(vid)).unwrap();

        // Device A rotates Master Password (v1 -> v2), creates a new item, and syncs
        let new_salt = kdf::generate_salt();
        let fast_params = KdfParams {
            memory_kib: 8 * 1024,
            iterations: 1,
            parallelism: 1,
        };
        let key_a_v2 = kdf::derive_key_with_params(
            Zeroizing::new("NewMaster!456".to_string()),
            &new_salt,
            &fast_params,
        )
        .unwrap();
        {
            let conn_a = db_a.lock().unwrap();
            rotate_master_key(&conn_a, &key_a_v1, &key_a_v2, &new_salt, &fast_params).unwrap();
            assert_eq!(get_vault_key_version(&conn_a).unwrap(), 2);
            create_entry(&conn_a, &key_a_v2, &make_login("from-a", "A Item", "a_pw", 2000)).unwrap();
        }
        run_sync_cycle(&db_a, &key_a_v2, &prov_a).unwrap();

        // Device B makes an offline edit under v1 before knowing password rotated
        {
            let conn_b = db_b.lock().unwrap();
            create_entry(&conn_b, &key_b_v1, &make_login("offline-b", "Offline B", "b_pw", 2500))
                .unwrap();
        }

        // Syncing B detects MasterPasswordChangedRemotely
        let sync_err = run_sync_cycle(&db_b, &key_b_v1, &prov_b);
        assert!(matches!(sync_err, Err(SyncError::MasterPasswordChangedRemotely(_))));

        // Re-authenticate Device B with new Master Password -> preserves offline edit & pushes it!
        let (key_b_v2, rep_reauth) = reauth_remote_key_rotation(
            &db_b,
            &prov_b,
            &key_b_v1,
            Zeroizing::new("NewMaster!456".to_string()),
        )
        .unwrap();
        assert_eq!(rep_reauth.pushed_items, 1);

        // Device A syncs and receives Device B's preserved offline edit under v2
        run_sync_cycle(&db_a, &key_a_v2, &prov_a).unwrap();
        {
            let conn_a = db_a.lock().unwrap();
            let got_b = get_entry_by_id(&conn_a, &key_a_v2, "offline-b").unwrap().unwrap();
            assert_eq!(got_b.fields[1].value, "b_pw");
        }
        {
            let conn_b = db_b.lock().unwrap();
            let got_a = get_entry_by_id(&conn_b, &key_b_v2, "from-a").unwrap().unwrap();
            assert_eq!(got_a.fields[1].value, "a_pw");
            assert_eq!(get_sync_state(&conn_b).unwrap().provider_type, SyncProviderType::LocalFolder);
        }
    }

    fn read_http_request(
        stream: &mut std::net::TcpStream,
    ) -> Option<(String, String, String, Vec<u8>)> {
        use std::io::BufRead;
        let mut reader = std::io::BufReader::new(stream);
        let mut head = String::new();
        let mut content_length = 0usize;
        loop {
            let mut line = String::new();
            let n = reader.read_line(&mut line).ok()?;
            if n == 0 {
                return None;
            }
            if line == "\r\n" || line == "\n" {
                break;
            }
            if let Some((k, v)) = line.split_once(':') {
                if k.trim().eq_ignore_ascii_case("content-length") {
                    content_length = v.trim().parse::<usize>().unwrap_or(0);
                }
            }
            head.push_str(&line);
        }
        let first_line = head.lines().next()?.to_string();
        let mut parts = first_line.split_whitespace();
        let method = parts.next()?.to_string();
        let path = parts.next()?.to_string();
        let mut body = vec![0u8; content_length];
        if content_length > 0 {
            reader.read_exact(&mut body).ok()?;
        }
        Some((method, path, head, body))
    }

    fn send_http_bytes(stream: &mut std::net::TcpStream, header: &str, body: &[u8]) {
        let _ = stream.write_all(header.as_bytes());
        if !body.is_empty() {
            let _ = stream.write_all(body);
        }
        let _ = stream.flush();
        let _ = stream.shutdown(std::net::Shutdown::Write);
    }

    #[test]
    fn test_webdav_provider_http_mock_roundtrip() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let base_url = format!("http://{}/dav", addr);
        let store: Arc<Mutex<HashMap<String, Vec<u8>>>> = Arc::new(Mutex::new(HashMap::new()));
        let store_srv = Arc::clone(&store);

        let handle = thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { break };
                let Some((method, path, head, body_bytes)) = read_http_request(&mut stream) else {
                    continue;
                };
                if path == "/__stop" {
                    send_http_bytes(
                        &mut stream,
                        "HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                        &[],
                    );
                    break;
                }

                // Verify HTTP Basic auth header is present ("alice:secret123" -> YWxpY2U6c2VjcmV0MTIz)
                if !head.contains("Authorization: Basic YWxpY2U6c2VjcmV0MTIz") {
                    send_http_bytes(
                        &mut stream,
                        "HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                        &[],
                    );
                    continue;
                }

                let mut map = store_srv.lock().unwrap();
                match method.as_str() {
                    "MKCOL" => {
                        send_http_bytes(
                            &mut stream,
                            "HTTP/1.1 201 Created\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                            &[],
                        );
                    }
                    "PUT" => {
                        map.insert(path, body_bytes);
                        send_http_bytes(
                            &mut stream,
                            "HTTP/1.1 201 Created\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                            &[],
                        );
                    }
                    "GET" => {
                        if let Some(bytes) = map.get(&path) {
                            let hdr = format!(
                                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                                bytes.len()
                            );
                            send_http_bytes(&mut stream, &hdr, bytes);
                        } else {
                            send_http_bytes(
                                &mut stream,
                                "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                                &[],
                            );
                        }
                    }
                    "PROPFIND" => {
                        let mut hrefs = String::new();
                        for key in map.keys() {
                            if key.starts_with(path.trim_end_matches('/')) {
                                hrefs.push_str(&format!("<D:response><D:href>{}</D:href></D:response>", key));
                            }
                        }
                        let xml = format!(
                            r#"<?xml version="1.0"?><D:multistatus xmlns:D="DAV:">{}</D:multistatus>"#,
                            hrefs
                        );
                        let hdr = format!(
                            "HTTP/1.1 207 Multi-Status\r\nContent-Type: application/xml\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                            xml.len()
                        );
                        send_http_bytes(&mut stream, &hdr, xml.as_bytes());
                    }
                    "DELETE" => {
                        map.remove(&path);
                        send_http_bytes(
                            &mut stream,
                            "HTTP/1.1 204 No Content\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                            &[],
                        );
                    }
                    _ => {
                        send_http_bytes(
                            &mut stream,
                            "HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                            &[],
                        );
                    }
                }
            }
        });

        let provider = WebDavProvider::new(
            &base_url,
            "alice",
            Zeroizing::new("secret123".to_string()),
            Some("vault-dav-1".to_string()),
        )
        .unwrap();
        provider.check_connection().unwrap();
        assert!(provider.read_manifest().unwrap().is_none());

        let manifest = wire::RemoteVaultManifest {
            format_version: 1,
            vault_id: "vault-dav-1".to_string(),
            key_version: 1,
            salt_b64: base64_encode(&[1u8; 16]),
            kdf_memory: 65536,
            kdf_iterations: 3,
            kdf_parallelism: 2,
            verifier_b64: base64_encode(&[2u8; 48]),
            latest_checkpoint_id: None,
            latest_checkpoint_seq: 0,
            updated_at: 1700000000,
        };
        provider.write_manifest(&manifest).unwrap();
        assert_eq!(provider.read_manifest().unwrap().unwrap().vault_id, "vault-dav-1");

        provider
            .upload_blob_immutable("deltas/0001_dev_000001.pvdelta", b"delta-bytes")
            .unwrap();
        let deltas = provider.list_deltas().unwrap();
        assert_eq!(deltas.len(), 1);
        assert_eq!(deltas[0].name, "0001_dev_000001.pvdelta");
        assert_eq!(&*provider.download_blob("deltas/0001_dev_000001.pvdelta").unwrap(), b"delta-bytes");

        provider
            .delete_old_blobs(&["deltas/0001_dev_000001.pvdelta".to_string()])
            .unwrap();
        assert!(provider.list_deltas().unwrap().is_empty());

        let _ = ureq::get(&format!("http://{}/__stop", addr)).call();
        let _ = handle.join();

        // Also test namespace-agnostic PROPFIND href decoding
        let parsed_hrefs = parse_propfind_hrefs(
            r#"<d:multistatus><d:response><d:href>/dav/PassVisorSync/v1/deltas/a%20b.pvdelta</d:href></d:response></d:multistatus>"#,
        );
        assert_eq!(parsed_hrefs, vec!["/dav/PassVisorSync/v1/deltas/a b.pvdelta"]);
    }

    #[test]
    fn test_gdrive_pkce_token_refresh_and_appdata_roundtrip() {
        let (verifier, challenge) = generate_pkce_pair();
        assert!(verifier.len() >= 43);
        assert!(!challenge.is_empty());
        let auth_url = build_google_authorize_url(
            "cid-123",
            "http://127.0.0.1:9999/callback",
            &challenge,
            "st-xyz",
        );
        assert!(auth_url.contains("drive.appdata"));
        assert_eq!(
            parse_oauth_callback_query("/callback?code=auth_code_1&state=st-xyz", "st-xyz")
                .unwrap()
                .as_str(),
            "auth_code_1"
        );
        assert!(matches!(
            parse_oauth_callback_query("/callback?code=c&state=bad", "st-xyz"),
            Err(SyncError::AuthExpired(_))
        ));

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let base = format!("http://{}", addr);

        type MockDriveFiles = Arc<Mutex<Vec<(String, String, Vec<u8>)>>>;
        let files_db: MockDriveFiles = Arc::new(Mutex::new(Vec::new()));
        let files_srv = Arc::clone(&files_db);

        let handle = thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { break };
                let Some((method, path, head, body_bytes)) = read_http_request(&mut stream) else {
                    continue;
                };
                if path == "/__stop" {
                    send_http_bytes(
                        &mut stream,
                        "HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                        &[],
                    );
                    break;
                }
                let body = String::from_utf8_lossy(&body_bytes);

                if method == "POST" && path == "/token" {
                    let json = if body.contains("grant_type=authorization_code") {
                        r#"{"access_token":"tok_initial","refresh_token":"ref_tok_1","expires_in":3600}"#
                    } else {
                        r#"{"access_token":"tok_refreshed","expires_in":3600}"#
                    };
                    let hdr = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        json.len()
                    );
                    send_http_bytes(&mut stream, &hdr, json.as_bytes());
                    continue;
                }

                if method == "GET" && path == "/about" {
                    let json = r#"{"user":{"emailAddress":"sync@passvisor.test"}}"#;
                    let hdr = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        json.len()
                    );
                    send_http_bytes(&mut stream, &hdr, json.as_bytes());
                    continue;
                }

                if !head.contains("Authorization: Bearer tok_refreshed") {
                    send_http_bytes(
                        &mut stream,
                        "HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                        &[],
                    );
                    continue;
                }

                let mut guard = files_srv.lock().unwrap();
                if method == "GET" && path.starts_with("/drive/files?") {
                    let list_json = serde_json::json!({
                        "files": guard.iter().map(|(id, name, _)| serde_json::json!({"id": id, "name": name})).collect::<Vec<_>>()
                    })
                    .to_string();
                    let hdr = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        list_json.len()
                    );
                    send_http_bytes(&mut stream, &hdr, list_json.as_bytes());
                } else if method == "POST" && path.starts_with("/upload/files?uploadType=multipart") {
                    let name = if body.contains("manifest.json") {
                        "manifest.json".to_string()
                    } else {
                        "deltas/0001_dev_000001.pvdelta".to_string()
                    };
                    let id = format!("file_{}", guard.len() + 1);
                    guard.push((id.clone(), name, b"encrypted-blob".to_vec()));
                    let ok_json = serde_json::json!({ "id": id }).to_string();
                    let hdr = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        ok_json.len()
                    );
                    send_http_bytes(&mut stream, &hdr, ok_json.as_bytes());
                } else if method == "GET" && path.starts_with("/drive/files/") {
                    let id_part = path
                        .trim_start_matches("/drive/files/")
                        .split('?')
                        .next()
                        .unwrap_or("");
                    if let Some((_, _, data)) = guard.iter().find(|(id, _, _)| id == id_part) {
                        let hdr = format!(
                            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                            data.len()
                        );
                        send_http_bytes(&mut stream, &hdr, data);
                    } else {
                        send_http_bytes(
                            &mut stream,
                            "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                            &[],
                        );
                    }
                } else {
                    send_http_bytes(
                        &mut stream,
                        "HTTP/1.1 204 No Content\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                        &[],
                    );
                }
            }
        });

        let bundle = exchange_auth_code_with_endpoint(
            &format!("{}/token", base),
            Some(&format!("{}/about", base)),
            "cid-123",
            None,
            "auth_code_1",
            &verifier,
            "http://127.0.0.1:9999/callback",
        )
        .unwrap();
        assert_eq!(bundle.account_email.as_deref(), Some("sync@passvisor.test"));

        // Expired token (expires_at = 0) triggers silent refresh before listing & sets updated_config
        let provider = GDriveProvider::with_endpoints(
            &bundle.access_token,
            &bundle.refresh_token,
            0,
            "cid-123",
            None,
            bundle.account_email.clone(),
            &format!("{}/drive", base),
            &format!("{}/upload", base),
            &format!("{}/token", base),
        )
        .unwrap();

        provider.check_connection().unwrap();
        let refreshed = provider.take_updated_config().expect("Expected refreshed token config");
        assert!(matches!(refreshed, SyncConfig::GDrive { ref access_token, .. } if access_token == "tok_refreshed"));

        provider
            .upload_blob_immutable("deltas/0001_dev_000001.pvdelta", b"ignored-in-mock")
            .unwrap();
        let listed = provider.list_deltas().unwrap();
        assert_eq!(listed.len(), 1);
        let downloaded = provider.download_blob("deltas/0001_dev_000001.pvdelta").unwrap();
        assert_eq!(&*downloaded, b"encrypted-blob");

        let _ = ureq::get(&format!("{}/__stop", base)).call();
        let _ = handle.join();
    }

    #[test]
    fn test_join_remote_vault_rejects_tampered_verifier_payload() {
        let sync_dir = TempDirGuard::new("pv_tampered_verifier");
        let provider = LocalFolderProvider::new(&sync_dir.path_str(), None).unwrap();

        let salt = [0x33u8; 16];
        let kdf_params = KdfParams {
            memory_kib: 1024,
            iterations: 1,
            parallelism: 1,
        };
        let dummy_pass = "DummySyncPass123!";
        let derived_key =
            kdf::derive_key_with_params(Zeroizing::new(dummy_pass.to_string()), &salt, &kdf_params)
                .unwrap();

        // Encrypt wrong verifier bytes under the valid derived key
        let bad_verifier =
            crate::crypto::cipher::encrypt(&derived_key, b"WRONG_VERIFIER_TOKEN").unwrap();
        let manifest = RemoteVaultManifest {
            format_version: wire::SYNC_FORMAT_VERSION,
            vault_id: "vault-dummy-tampered".to_string(),
            key_version: 1,
            salt_b64: encoding::base64_encode(&salt),
            kdf_memory: kdf_params.memory_kib,
            kdf_iterations: kdf_params.iterations,
            kdf_parallelism: kdf_params.parallelism,
            verifier_b64: encoding::base64_encode(&bad_verifier),
            latest_checkpoint_id: None,
            latest_checkpoint_seq: 0,
            updated_at: 1_700_000_000,
        };
        provider.write_manifest(&manifest).unwrap();

        let conn = Connection::open_in_memory().unwrap();
        crate::db::init_schema(&conn).unwrap();
        let db = Arc::new(Mutex::new(conn));
        let res = join_remote_vault(
            &db,
            &provider,
            &SyncConfig::LocalFolder {
                folder_path: sync_dir.path_str(),
            },
            Zeroizing::new(dummy_pass.to_string()),
        );
        assert!(matches!(res, Err(SyncError::InvalidMasterPassword)));

        // Local DB must remain uninitialized after failed join
        let conn = db.lock().unwrap();
        assert!(!crate::db::is_vault_initialized(&conn).unwrap());
    }

    #[test]
    fn test_compaction_does_not_delete_concurrent_unmerged_delta() {
        let sync_dir = TempDirGuard::new("pv_compact_race");
        let (db_a, key_a) = setup_vault_db("CompactRace!1");
        let vid = get_vault_id(&db_a.lock().unwrap()).unwrap();
        {
            let conn = db_a.lock().unwrap();
            create_entry(&conn, &key_a, &make_login("e-1", "Seed", "pw0", 1000)).unwrap();
            save_sync_config(
                &conn,
                &key_a,
                &SyncConfig::LocalFolder {
                    folder_path: sync_dir.path_str(),
                },
            )
            .unwrap();
        }
        let inner = LocalFolderProvider::new(&sync_dir.path_str(), Some(vid.clone())).unwrap();
        run_sync_cycle(&db_a, &key_a, &inner).unwrap();

        // Push COMPACTION_DELTA_THRESHOLD - 1 deltas so the next push triggers compaction
        for i in 0..(COMPACTION_DELTA_THRESHOLD - 1) {
            {
                let conn = db_a.lock().unwrap();
                let e = make_login("e-1", "Seed", &format!("pw_{}", i), 2000 + i as i64);
                update_entry(&conn, &key_a, &e).unwrap();
            }
            run_sync_cycle(&db_a, &key_a, &inner).unwrap();
        }

        // Prepare one more local edit that will trigger compaction on Device A
        {
            let conn = db_a.lock().unwrap();
            update_entry(&conn, &key_a, &make_login("e-1", "Seed", "pw_final", 9000)).unwrap();
        }

        // Wrapper provider injects a concurrent delta from Device B right when Device A
        // uploads the new checkpoint, simulating a mid-compaction race.
        let concurrent_delta_path = "deltas/9999999999999_devB_000001.pvdelta".to_string();
        let concurrent_payload = SyncDeltaPayload {
            vault_id: vid.clone(),
            key_version: 1,
            device_id: "devB".to_string(),
            seq: 1,
            created_at: 9500,
            entries: vec![],
            categories: vec![],
            attachments: vec![],
        };
        let concurrent_blob = seal_delta(&key_a, &concurrent_payload).unwrap();

        struct ConcurrentDeltaInjector {
            inner: LocalFolderProvider,
            inject_path: String,
            inject_blob: Vec<u8>,
            injected: Mutex<bool>,
            deleted_paths: Mutex<Vec<String>>,
        }
        impl SyncStorageProvider for ConcurrentDeltaInjector {
            fn check_connection(&self) -> Result<(), SyncError> {
                self.inner.check_connection()
            }
            fn read_manifest(&self) -> Result<Option<RemoteVaultManifest>, SyncError> {
                self.inner.read_manifest()
            }
            fn write_manifest(&self, manifest: &RemoteVaultManifest) -> Result<(), SyncError> {
                self.inner.write_manifest(manifest)
            }
            fn list_deltas(&self) -> Result<Vec<RemoteDeltaMeta>, SyncError> {
                self.inner.list_deltas()
            }
            fn list_checkpoints(&self) -> Result<Vec<String>, SyncError> {
                self.inner.list_checkpoints()
            }
            fn download_blob(&self, remote_path: &str) -> Result<Zeroizing<Vec<u8>>, SyncError> {
                self.inner.download_blob(remote_path)
            }
            fn upload_blob_immutable(&self, remote_path: &str, bytes: &[u8]) -> Result<(), SyncError> {
                self.inner.upload_blob_immutable(remote_path, bytes)?;
                if remote_path.starts_with("checkpoints/") {
                    let mut done = self.injected.lock().unwrap();
                    if !*done {
                        *done = true;
                        self.inner
                            .upload_blob_immutable(&self.inject_path, &self.inject_blob)?;
                    }
                }
                Ok(())
            }
            fn delete_old_blobs(&self, paths: &[String]) -> Result<(), SyncError> {
                self.deleted_paths
                    .lock()
                    .unwrap()
                    .extend(paths.iter().cloned());
                self.inner.delete_old_blobs(paths)
            }
        }

        let wrapper = ConcurrentDeltaInjector {
            inner: LocalFolderProvider::new(&sync_dir.path_str(), Some(vid)).unwrap(),
            inject_path: concurrent_delta_path.clone(),
            inject_blob: concurrent_blob,
            injected: Mutex::new(false),
            deleted_paths: Mutex::new(Vec::new()),
        };

        let rep = run_sync_cycle(&db_a, &key_a, &wrapper).unwrap();
        assert!(rep.compacted);
        // SYNC-01: Concurrent unmerged delta from Device B must NOT be pruned!
        assert!(!wrapper
            .deleted_paths
            .lock()
            .unwrap()
            .contains(&concurrent_delta_path));
        let remaining_deltas = wrapper.list_deltas().unwrap();
        assert!(remaining_deltas
            .iter()
            .any(|d| d.path == concurrent_delta_path));
    }

    #[test]
    fn test_reauth_remote_key_rotation_persists_refreshed_token_on_error() {
        let (db, old_key) = setup_vault_db("OldPass!123");
        let vid = get_vault_id(&db.lock().unwrap()).unwrap();
        {
            let conn = db.lock().unwrap();
            save_sync_config(
                &conn,
                &old_key,
                &SyncConfig::OneDrive {
                    access_token: "OLD_AT".to_string(),
                    refresh_token: "OLD_RT".to_string(),
                    expires_at: 100,
                    client_id: "dummy-cid".to_string(),
                    account_email: Some("alice@example.test".to_string()),
                },
            )
            .unwrap();
        }

        struct RotatingTokenProvider {
            manifest: RemoteVaultManifest,
            updated: Mutex<Option<SyncConfig>>,
        }
        impl SyncStorageProvider for RotatingTokenProvider {
            fn check_connection(&self) -> Result<(), SyncError> {
                Ok(())
            }
            fn read_manifest(&self) -> Result<Option<RemoteVaultManifest>, SyncError> {
                *self.updated.lock().unwrap() = Some(SyncConfig::OneDrive {
                    access_token: "ROTATED_AT".to_string(),
                    refresh_token: "ROTATED_RT".to_string(),
                    expires_at: 9999,
                    client_id: "dummy-cid".to_string(),
                    account_email: Some("alice@example.test".to_string()),
                });
                Ok(Some(self.manifest.clone()))
            }
            fn write_manifest(&self, _: &RemoteVaultManifest) -> Result<(), SyncError> {
                Ok(())
            }
            fn list_deltas(&self) -> Result<Vec<RemoteDeltaMeta>, SyncError> {
                Ok(vec![])
            }
            fn list_checkpoints(&self) -> Result<Vec<String>, SyncError> {
                Ok(vec![])
            }
            fn download_blob(&self, _: &str) -> Result<Zeroizing<Vec<u8>>, SyncError> {
                Err(SyncError::RemoteNotFound)
            }
            fn upload_blob_immutable(&self, _: &str, _: &[u8]) -> Result<(), SyncError> {
                Ok(())
            }
            fn delete_old_blobs(&self, _: &[String]) -> Result<(), SyncError> {
                Ok(())
            }
            fn take_updated_config(&self) -> Option<SyncConfig> {
                self.updated.lock().unwrap().take()
            }
        }

        let new_salt = kdf::generate_salt();
        let fast_params = KdfParams {
            memory_kib: 1024,
            iterations: 1,
            parallelism: 1,
        };
        let real_new_key = kdf::derive_key_with_params(
            Zeroizing::new("RealNewPass!456".to_string()),
            &new_salt,
            &fast_params,
        )
        .unwrap();
        let verifier = crate::crypto::cipher::encrypt(&real_new_key, db::VERIFIER_TOKEN_V1).unwrap();
        let provider = RotatingTokenProvider {
            manifest: RemoteVaultManifest {
                format_version: wire::SYNC_FORMAT_VERSION,
                vault_id: vid,
                key_version: 2,
                salt_b64: base64_encode(&new_salt),
                kdf_memory: fast_params.memory_kib,
                kdf_iterations: fast_params.iterations,
                kdf_parallelism: fast_params.parallelism,
                verifier_b64: base64_encode(&verifier),
                latest_checkpoint_id: None,
                latest_checkpoint_seq: 0,
                updated_at: 2000,
            },
            updated: Mutex::new(None),
        };

        // Fail with wrong password after read_manifest rotated the OneDrive refresh token
        let err = reauth_remote_key_rotation(
            &db,
            &provider,
            &old_key,
            Zeroizing::new("WrongNewPass!".to_string()),
        );
        assert!(matches!(err, Err(SyncError::InvalidMasterPassword)));

        // SYNC-04: Rotated refresh_token must still be persisted in SQLite under old_key
        let saved = db::get_decrypted_sync_config(&db.lock().unwrap(), &old_key)
            .unwrap()
            .unwrap();
        assert!(matches!(
            &*saved,
            SyncConfig::OneDrive { refresh_token, .. } if refresh_token == "ROTATED_RT"
        ));
    }

    #[test]
    fn test_sync_cycle_persists_pull_cursor_when_push_fails() {
        let sync_dir = TempDirGuard::new("pv_pull_cursor");
        let (db_a, key_a) = setup_vault_db("CursorPass!1");
        let vid = get_vault_id(&db_a.lock().unwrap()).unwrap();
        {
            let conn = db_a.lock().unwrap();
            create_entry(&conn, &key_a, &make_login("seed-1", "Seed", "pw1", 1000)).unwrap();
            save_sync_config(
                &conn,
                &key_a,
                &SyncConfig::LocalFolder {
                    folder_path: sync_dir.path_str(),
                },
            )
            .unwrap();
        }
        let prov_a = LocalFolderProvider::new(&sync_dir.path_str(), Some(vid.clone())).unwrap();
        run_sync_cycle(&db_a, &key_a, &prov_a).unwrap();

        // Device B joins, then Device A pushes a new delta
        let db_b = Arc::new(Mutex::new(Connection::open_in_memory().unwrap()));
        init_schema(&db_b.lock().unwrap()).unwrap();
        let prov_b_disc = LocalFolderProvider::new(&sync_dir.path_str(), None).unwrap();
        let (key_b, _) = join_remote_vault(
            &db_b,
            &prov_b_disc,
            &SyncConfig::LocalFolder {
                folder_path: sync_dir.path_str(),
            },
            Zeroizing::new("CursorPass!1".to_string()),
        )
        .unwrap();

        {
            let conn_a = db_a.lock().unwrap();
            create_entry(&conn_a, &key_a, &make_login("from-a-2", "A2", "pw2", 2000)).unwrap();
        }
        run_sync_cycle(&db_a, &key_a, &prov_a).unwrap();

        // Device B also makes a local edit, so Step 5b pulls A's delta and Step 5c tries to push
        {
            let conn_b = db_b.lock().unwrap();
            create_entry(&conn_b, &key_b, &make_login("from-b-1", "B1", "pwb", 2100)).unwrap();
        }

        struct FailOnPushProvider(LocalFolderProvider);
        impl SyncStorageProvider for FailOnPushProvider {
            fn check_connection(&self) -> Result<(), SyncError> {
                self.0.check_connection()
            }
            fn read_manifest(&self) -> Result<Option<RemoteVaultManifest>, SyncError> {
                self.0.read_manifest()
            }
            fn write_manifest(&self, m: &RemoteVaultManifest) -> Result<(), SyncError> {
                self.0.write_manifest(m)
            }
            fn list_deltas(&self) -> Result<Vec<RemoteDeltaMeta>, SyncError> {
                self.0.list_deltas()
            }
            fn list_checkpoints(&self) -> Result<Vec<String>, SyncError> {
                self.0.list_checkpoints()
            }
            fn download_blob(&self, p: &str) -> Result<Zeroizing<Vec<u8>>, SyncError> {
                self.0.download_blob(p)
            }
            fn upload_blob_immutable(&self, _: &str, _: &[u8]) -> Result<(), SyncError> {
                Err(SyncError::Network("simulated mid-sync drop".to_string()))
            }
            fn delete_old_blobs(&self, p: &[String]) -> Result<(), SyncError> {
                self.0.delete_old_blobs(p)
            }
        }

        let failing_prov = FailOnPushProvider(
            LocalFolderProvider::new(&sync_dir.path_str(), Some(vid)).unwrap(),
        );
        let res = run_sync_cycle(&db_b, &key_b, &failing_prov);
        assert!(matches!(res, Err(SyncError::Network(_))));

        // SYNC-10: Pulled delta from A was merged AND recorded in applied_deltas despite push failure
        let conn_b = db_b.lock().unwrap();
        assert!(get_entry_by_id(&conn_b, &key_b, "from-a-2").unwrap().is_some());
        let st = get_sync_state(&conn_b).unwrap();
        assert_eq!(st.applied_deltas.len(), 1);
    }
}
