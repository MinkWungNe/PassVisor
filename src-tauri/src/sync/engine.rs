// ============================================================================
// File: engine.rs
// Description: Core Zero-Knowledge BYOS Sync engine orchestrating pull, merge,
//              immutable delta upload, checkpoint compaction, device joining,
//              and cross-device master key rotation recovery.
// ============================================================================

use std::collections::HashSet;
use std::sync::{Arc, Mutex};

use rusqlite::{params, Connection, Transaction, TransactionBehavior};
use zeroize::Zeroizing;

use crate::crypto::{cipher, kdf, CryptoError};
use crate::db::{
    self, get_or_create_local_device_id, get_sync_state, get_vault_id, get_vault_kdf_params,
    get_vault_key_version, get_vault_salt, get_vault_verifier, initialize_vault_from_sync,
    list_all_attachments, list_all_categories, list_all_entries, list_dirty_attachments,
    list_dirty_categories, list_dirty_entries, mark_synced_attachment_revisions,
    mark_synced_revisions, record_sync_error, record_sync_success, save_sync_config,
    update_encrypted_sync_config, SyncConfig, VERIFIER_TOKEN_V1,
};
use crate::util::{
    unix_now_millis as current_unix_millis, unix_now_secs as current_unix_secs,
    uuid_v4 as generate_uuid_v4,
};
use super::encoding::base64_encode;
use super::merge::{merge_sync_attachments, merge_sync_batch, MergeStats};
use super::wire::{
    open_checkpoint, open_delta, peek_envelope_header, seal_checkpoint, seal_delta,
    RemoteDeltaMeta, RemoteVaultManifest, SyncAttachmentRecord, SyncCategoryRecord,
    SyncCheckpointPayload, SyncDeltaPayload, SyncEntryRecord, SYNC_FORMAT_VERSION,
};
use super::{
    JoinSyncResult, RemoteVaultInspectResult, SyncCycleReport, SyncError, SyncStorageProvider,
};

// ============================================================================
// Constants & Internal Snapshot Helpers
// ============================================================================

pub const COMPACTION_DELTA_THRESHOLD: usize = 20;

// ----------------------------------------------------------------------------
// 1. prune_after_checkpoint
// - Best-effort deletion of superseded deltas and older checkpoints after compaction.
//
// Args:
//   - provider: Active remote storage provider.
//   - new_ckpt_id: Filename of the newly uploaded checkpoint to retain.
//   - old_deltas: Superseded delta descriptors to delete.
//   - old_checkpoints: Previous checkpoint paths to prune.
// ----------------------------------------------------------------------------
fn prune_after_checkpoint(
    provider: &dyn SyncStorageProvider,
    new_ckpt_id: &str,
    old_deltas: Vec<RemoteDeltaMeta>,
    old_checkpoints: Vec<String>,
) {
    let new_ckpt_path = format!("checkpoints/{}", new_ckpt_id);
    let mut to_prune: Vec<String> = old_deltas.into_iter().map(|d| d.path).collect();
    for cp in old_checkpoints {
        if cp != new_ckpt_path {
            to_prune.push(cp);
        }
    }
    if !to_prune.is_empty() {
        let _ = provider.delete_old_blobs(&to_prune);
    }
}

// ----------------------------------------------------------------------------
// 2. download_matching_remote_state
// - Downloads and decrypts the latest remote checkpoint and matching deltas.
//
// Args:
//   - provider: Active remote storage provider.
//   - manifest: Validated remote vault manifest.
//   - key: 32-byte master key matching the manifest key_version.
//
// Return:
//   - Result<(Option<SyncCheckpointPayload>, Vec<(String, SyncDeltaPayload)>, Vec<String>), SyncError>:
//     Decrypted checkpoint, ordered delta payloads, and applied delta names.
// ----------------------------------------------------------------------------
type DownloadedRemoteState = (
    Option<SyncCheckpointPayload>,
    Vec<(String, SyncDeltaPayload)>,
    Vec<String>,
);

type SyncRevisionList = Vec<(String, i64)>;

type UploadedCheckpointSummary = (
    String,
    SyncRevisionList,
    SyncRevisionList,
    SyncRevisionList,
    usize,
);

fn download_matching_remote_state(
    provider: &dyn SyncStorageProvider,
    manifest: &RemoteVaultManifest,
    key: &[u8; 32],
) -> Result<DownloadedRemoteState, SyncError> {
    let ckpt_payload = if let Some(ref ckpt_id) = manifest.latest_checkpoint_id {
        let raw_ckpt = provider.download_blob(&format!("checkpoints/{}", ckpt_id))?;
        Some(open_checkpoint(
            key,
            &manifest.vault_id,
            manifest.key_version,
            &raw_ckpt,
        )?)
    } else {
        None
    };

    let mut remote_deltas = provider.list_deltas()?;
    sort_deltas_deterministically(&mut remote_deltas);
    let mut delta_payloads: Vec<(String, SyncDeltaPayload)> = Vec::new();
    let mut applied_delta_names: Vec<String> = Vec::new();

    for delta_meta in &remote_deltas {
        let raw_delta = provider.download_blob(&delta_meta.path)?;
        let header = peek_envelope_header(&raw_delta)?;
        if header.vault_id != manifest.vault_id {
            continue;
        }
        if header.key_version < manifest.key_version {
            applied_delta_names.push(delta_meta.name.clone());
            continue;
        }
        if header.key_version > manifest.key_version {
            return Err(SyncError::MasterPasswordChangedRemotely(format!(
                "Remote delta '{}' uses newer key_version {}",
                delta_meta.name, header.key_version
            )));
        }
        let opened = open_delta(
            key,
            &manifest.vault_id,
            manifest.key_version,
            &raw_delta,
        )?;
        applied_delta_names.push(delta_meta.name.clone());
        delta_payloads.push((delta_meta.name.clone(), opened));
    }

    Ok((ckpt_payload, delta_payloads, applied_delta_names))
}

struct LocalSnapshotMeta {
    vault_id: String,
    key_version: i64,
    salt: [u8; 16],
    kdf_params: crate::crypto::KdfParams,
    verifier: Vec<u8>,
    device_id: String,
    sync_state: db::SyncStateRecord,
}

fn load_local_meta(conn: &Connection) -> Result<LocalSnapshotMeta, SyncError> {
    Ok(LocalSnapshotMeta {
        vault_id: get_vault_id(conn)?,
        key_version: get_vault_key_version(conn)?,
        salt: get_vault_salt(conn)?,
        kdf_params: get_vault_kdf_params(conn)?,
        verifier: get_vault_verifier(conn)?,
        device_id: get_or_create_local_device_id(conn)?,
        sync_state: get_sync_state(conn)?,
    })
}

fn build_manifest(
    meta: &LocalSnapshotMeta,
    checkpoint_id: Option<String>,
    checkpoint_seq: u64,
    updated_at: i64,
) -> RemoteVaultManifest {
    RemoteVaultManifest {
        format_version: SYNC_FORMAT_VERSION,
        vault_id: meta.vault_id.clone(),
        key_version: meta.key_version,
        salt_b64: base64_encode(&meta.salt),
        kdf_memory: meta.kdf_params.memory_kib,
        kdf_iterations: meta.kdf_params.iterations,
        kdf_parallelism: meta.kdf_params.parallelism,
        verifier_b64: base64_encode(&meta.verifier),
        latest_checkpoint_id: checkpoint_id,
        latest_checkpoint_seq: checkpoint_seq,
        updated_at,
    }
}

fn persist_refreshed_provider_config(
    db: &Arc<Mutex<Connection>>,
    master_key: &[u8; 32],
    provider: &dyn SyncStorageProvider,
) {
    if let Some(updated_cfg) = provider.take_updated_config() {
        if let Ok(conn) = db.lock() {
            let _ = update_encrypted_sync_config(&conn, master_key, &updated_cfg);
        }
    }
}

fn record_db_error(db: &Arc<Mutex<Connection>>, msg: &str) {
    if let Ok(conn) = db.lock() {
        let _ = record_sync_error(&conn, msg);
    }
}

// ----------------------------------------------------------------------------
// 3. upload_full_checkpoint
// - Seals all local entries, categories, and attachments into a `.pvsync` checkpoint
//   and updates the remote `manifest.json`.
//
// Args:
//   - db: Shared SQLite connection mutex.
//   - master_key: 32-byte vault master key.
//   - provider: Active remote storage provider.
//   - meta: Local vault metadata snapshot.
//   - checkpoint_seq: Monotonic checkpoint sequence number.
//
// Return:
//   - Result<(String, Vec<(String, i64)>, Vec<(String, i64)>, Vec<(String, i64)>, usize), SyncError>:
//     Checkpoint ID, synced revision tuples for entries/categories/attachments, and item count.
// ----------------------------------------------------------------------------
fn upload_full_checkpoint(
    db: &Arc<Mutex<Connection>>,
    master_key: &[u8; 32],
    provider: &dyn SyncStorageProvider,
    meta: &LocalSnapshotMeta,
    checkpoint_seq: u64,
) -> Result<UploadedCheckpointSummary, SyncError> {
    let (entries, categories, attachments, entry_revs, cat_revs, att_revs) = {
        let conn = db
            .lock()
            .map_err(|e| SyncError::Provider(format!("DB mutex poisoned: {}", e)))?;
        let raw_entries = list_all_entries(&conn)?;
        let raw_cats = list_all_categories(&conn)?;
        let raw_atts = list_all_attachments(&conn)?;
        let e_revs: Vec<(String, i64)> =
            raw_entries.iter().map(|e| (e.id.clone(), e.revision)).collect();
        let c_revs: Vec<(String, i64)> =
            raw_cats.iter().map(|c| (c.id.clone(), c.revision)).collect();
        let a_revs: Vec<(String, i64)> =
            raw_atts.iter().map(|a| (a.id.clone(), a.revision)).collect();
        let sync_entries: Vec<SyncEntryRecord> =
            raw_entries.iter().map(SyncEntryRecord::from_raw).collect();
        let sync_cats: Vec<SyncCategoryRecord> =
            raw_cats.iter().map(SyncCategoryRecord::from).collect();
        let sync_atts: Vec<SyncAttachmentRecord> =
            raw_atts.iter().map(SyncAttachmentRecord::from_raw).collect();
        (sync_entries, sync_cats, sync_atts, e_revs, c_revs, a_revs)
    };

    let item_count = entries.len() + categories.len() + attachments.len();
    let now = current_unix_secs();
    let checkpoint_id = format!("ckpt_{:06}_{}.pvsync", checkpoint_seq, generate_uuid_v4());
    let checkpoint_path = format!("checkpoints/{}", checkpoint_id);

    let payload = SyncCheckpointPayload {
        vault_id: meta.vault_id.clone(),
        key_version: meta.key_version,
        checkpoint_seq,
        created_at: now,
        entries,
        categories,
        attachments,
    };
    let blob = seal_checkpoint(master_key, &payload)?;
    provider.upload_blob_immutable(&checkpoint_path, &blob)?;

    let manifest = build_manifest(meta, Some(checkpoint_id.clone()), checkpoint_seq, now);
    provider.write_manifest(&manifest)?;

    Ok((checkpoint_id, entry_revs, cat_revs, att_revs, item_count))
}

fn sort_deltas_deterministically(deltas: &mut [RemoteDeltaMeta]) {
    deltas.sort_by(|a, b| a.name.cmp(&b.name).then_with(|| a.path.cmp(&b.path)));
}

// ============================================================================
// Core Sync Cycle Orchestration
// ============================================================================

// ----------------------------------------------------------------------------
// 4. run_sync_cycle
// - Runs a full single-flight BYOS sync cycle (pull, merge, push delta, compact).
//   Never holds the SQLite mutex across disk or network provider I/O.
//
// Args:
//   - db: Shared SQLite connection mutex.
//   - master_key: 32-byte unlocked vault master key.
//   - provider: Active remote storage provider.
//
// Return:
//   - Result<SyncCycleReport, SyncError>: Summary of applied deltas, pushed items, and compaction.
// ----------------------------------------------------------------------------
pub fn run_sync_cycle(
    db: &Arc<Mutex<Connection>>,
    master_key: &[u8; 32],
    provider: &dyn SyncStorageProvider,
) -> Result<SyncCycleReport, SyncError> {
    let result = run_sync_cycle_inner(db, master_key, provider);
    persist_refreshed_provider_config(db, master_key, provider);
    if let Err(ref err) = result {
        record_db_error(db, &err.to_string());
    }
    result
}

fn run_sync_cycle_inner(
    db: &Arc<Mutex<Connection>>,
    master_key: &[u8; 32],
    provider: &dyn SyncStorageProvider,
) -> Result<SyncCycleReport, SyncError> {
    let meta = {
        let conn = db
            .lock()
            .map_err(|e| SyncError::Provider(format!("DB mutex poisoned: {}", e)))?;
        load_local_meta(&conn)?
    };

    let remote_manifest_opt = provider.read_manifest()?;

    // Case 1: Brand new remote storage -> seed initial checkpoint + manifest
    let Some(remote_manifest) = remote_manifest_opt else {
        let now = current_unix_secs();
        let (ckpt_id, entry_revs, cat_revs, att_revs, pushed_items) =
            upload_full_checkpoint(db, master_key, provider, &meta, 1)?;
        let conn = db
            .lock()
            .map_err(|e| SyncError::Provider(format!("DB mutex poisoned: {}", e)))?;
        mark_synced_revisions(&conn, &entry_revs, &cat_revs)?;
        mark_synced_attachment_revisions(&conn, &att_revs)?;
        record_sync_success(
            &conn,
            Some(&ckpt_id),
            1,
            &[],
            meta.sync_state.local_delta_seq,
            now,
        )?;
        return Ok(SyncCycleReport {
            applied_deltas: 0,
            pushed_items,
            conflicts_preserved: 0,
            compacted: true,
            synced_at: now,
        });
    };

    let _ = remote_manifest.validate_and_decode()?;

    // Case 2: Independent vault mismatch
    if remote_manifest.vault_id != meta.vault_id {
        return Err(SyncError::VaultMismatch(format!(
            "Remote folder/account already hosts another PassVisor vault ({}). Use .pvbackup migration instead.",
            remote_manifest.vault_id
        )));
    }

    // Case 3: Remote master password was rotated by another device
    if remote_manifest.key_version > meta.key_version {
        return Err(SyncError::MasterPasswordChangedRemotely(format!(
            "Remote vault key_version {} is newer than local {}",
            remote_manifest.key_version, meta.key_version
        )));
    }

    // Case 4: Local master password was rotated -> re-seal full checkpoint under new key_version
    if meta.key_version > remote_manifest.key_version {
        let now = current_unix_secs();
        let next_seq = remote_manifest.latest_checkpoint_seq.saturating_add(1).max(1);
        let old_deltas = provider.list_deltas().unwrap_or_default();
        let old_checkpoints = provider.list_checkpoints().unwrap_or_default();

        let (ckpt_id, entry_revs, cat_revs, att_revs, pushed_items) =
            upload_full_checkpoint(db, master_key, provider, &meta, next_seq)?;
        prune_after_checkpoint(provider, &ckpt_id, old_deltas, old_checkpoints);

        let conn = db
            .lock()
            .map_err(|e| SyncError::Provider(format!("DB mutex poisoned: {}", e)))?;
        mark_synced_revisions(&conn, &entry_revs, &cat_revs)?;
        mark_synced_attachment_revisions(&conn, &att_revs)?;
        record_sync_success(
            &conn,
            Some(&ckpt_id),
            next_seq,
            &[],
            meta.sync_state.local_delta_seq,
            now,
        )?;
        return Ok(SyncCycleReport {
            applied_deltas: 0,
            pushed_items,
            conflicts_preserved: 0,
            compacted: true,
            synced_at: now,
        });
    }

    // Case 5: Matching vault_id and key_version -> pull checkpoint/deltas, merge, push dirty delta
    let mut applied_deltas_set: HashSet<String> =
        meta.sync_state.applied_deltas.iter().cloned().collect();
    let mut applied_deltas_vec = meta.sync_state.applied_deltas.clone();
    let mut current_ckpt_id = meta.sync_state.last_checkpoint_id.clone();
    let mut current_ckpt_seq = meta.sync_state.last_checkpoint_seq;
    let mut applied_units = 0usize;
    let mut conflicts_preserved = 0usize;

    // 5a. Pull latest checkpoint if unseen
    if let Some(ref remote_ckpt_id) = remote_manifest.latest_checkpoint_id {
        if current_ckpt_id.as_deref() != Some(remote_ckpt_id.as_str()) {
            let ckpt_path = format!("checkpoints/{}", remote_ckpt_id);
            let raw_ckpt = provider.download_blob(&ckpt_path)?;
            let ckpt_payload =
                open_checkpoint(master_key, &meta.vault_id, meta.key_version, &raw_ckpt)?;

            let conn = db
                .lock()
                .map_err(|e| SyncError::Provider(format!("DB mutex poisoned: {}", e)))?;
            let tx = Transaction::new_unchecked(&conn, TransactionBehavior::Immediate)?;
            let stats = merge_sync_batch(
                &tx,
                master_key,
                &meta.device_id,
                &ckpt_payload.categories,
                &ckpt_payload.entries,
            )?;
            let applied_atts = merge_sync_attachments(&tx, &ckpt_payload.attachments)?;
            tx.execute(
                "UPDATE sync_state SET last_checkpoint_id = ?1, last_checkpoint_seq = ?2 WHERE id = 1",
                params![remote_ckpt_id, remote_manifest.latest_checkpoint_seq as i64],
            )?;
            tx.commit()?;
            conflicts_preserved += stats.conflicts_preserved;
            if stats.applied_entries > 0 || stats.applied_categories > 0 || applied_atts > 0 {
                applied_units += 1;
            }
            current_ckpt_id = Some(remote_ckpt_id.clone());
            current_ckpt_seq = remote_manifest.latest_checkpoint_seq;
        }
    }

    // 5b. List and apply unseen deltas in deterministic timestamp order
    let mut remote_deltas = provider.list_deltas()?;
    sort_deltas_deterministically(&mut remote_deltas);
    let total_remote_deltas_before_push = remote_deltas.len();
    // SYNC-01: Only deltas already observed and merged (plus our own delta pushed in 5c)
    // may be pruned during compaction — never re-list and delete concurrent deltas from other devices.
    let mut deltas_eligible_for_prune: Vec<RemoteDeltaMeta> = remote_deltas.clone();

    let unseen_deltas: Vec<RemoteDeltaMeta> = remote_deltas
        .iter()
        .filter(|d| !applied_deltas_set.contains(&d.name) && !applied_deltas_set.contains(&d.path))
        .cloned()
        .collect();

    if !unseen_deltas.is_empty() {
        let mut downloaded_payloads: Vec<(String, SyncDeltaPayload)> = Vec::new();
        for delta_meta in &unseen_deltas {
            let raw_blob = provider.download_blob(&delta_meta.path)?;
            let header = peek_envelope_header(&raw_blob)?;
            if header.vault_id != meta.vault_id {
                return Err(SyncError::VaultMismatch(format!(
                    "Delta '{}' belongs to vault '{}'",
                    delta_meta.name, header.vault_id
                )));
            }
            if header.key_version > meta.key_version {
                return Err(SyncError::MasterPasswordChangedRemotely(format!(
                    "Delta '{}' uses newer key_version {}",
                    delta_meta.name, header.key_version
                )));
            }
            if header.key_version < meta.key_version {
                // Obsolete pre-rotation delta already superseded by checkpoint
                applied_deltas_set.insert(delta_meta.name.clone());
                applied_deltas_vec.push(delta_meta.name.clone());
                continue;
            }
            let delta_payload =
                open_delta(master_key, &meta.vault_id, meta.key_version, &raw_blob)?;
            downloaded_payloads.push((delta_meta.name.clone(), delta_payload));
        }

        if !downloaded_payloads.is_empty() {
            let conn = db
                .lock()
                .map_err(|e| SyncError::Provider(format!("DB mutex poisoned: {}", e)))?;
            let tx = Transaction::new_unchecked(&conn, TransactionBehavior::Immediate)?;
            let mut batch_stats = MergeStats::default();
            for (delta_name, payload) in &downloaded_payloads {
                let s = merge_sync_batch(
                    &tx,
                    master_key,
                    &meta.device_id,
                    &payload.categories,
                    &payload.entries,
                )?;
                let _ = merge_sync_attachments(&tx, &payload.attachments)?;
                batch_stats.applied_entries += s.applied_entries;
                batch_stats.applied_categories += s.applied_categories;
                batch_stats.conflicts_preserved += s.conflicts_preserved;
                if applied_deltas_set.insert(delta_name.clone()) {
                    applied_deltas_vec.push(delta_name.clone());
                }
            }
            let deltas_json = serde_json::to_string(&applied_deltas_vec)
                .map_err(|e| SyncError::InvalidFormat(e.to_string()))?;
            tx.execute(
                "UPDATE sync_state SET applied_deltas_json = ?1 WHERE id = 1",
                params![deltas_json],
            )?;
            tx.commit()?;
            conflicts_preserved += batch_stats.conflicts_preserved;
            applied_units += downloaded_payloads.len();
        }
    }

    // 5c. Collect local dirty rows and push immutable `.pvdelta`
    let (dirty_entries, dirty_cats, dirty_atts, entry_revs, cat_revs, att_revs) = {
        let conn = db
            .lock()
            .map_err(|e| SyncError::Provider(format!("DB mutex poisoned: {}", e)))?;
        let re = list_dirty_entries(&conn)?;
        let rc = list_dirty_categories(&conn)?;
        let ra = list_dirty_attachments(&conn)?;
        let e_revs: Vec<(String, i64)> = re.iter().map(|e| (e.id.clone(), e.revision)).collect();
        let c_revs: Vec<(String, i64)> = rc.iter().map(|c| (c.id.clone(), c.revision)).collect();
        let a_revs: Vec<(String, i64)> = ra.iter().map(|a| (a.id.clone(), a.revision)).collect();
        let se: Vec<SyncEntryRecord> = re.iter().map(SyncEntryRecord::from_raw).collect();
        let sc: Vec<SyncCategoryRecord> = rc.iter().map(SyncCategoryRecord::from).collect();
        let sa: Vec<SyncAttachmentRecord> = ra.iter().map(SyncAttachmentRecord::from_raw).collect();
        (se, sc, sa, e_revs, c_revs, a_revs)
    };

    let pushed_items = dirty_entries.len() + dirty_cats.len() + dirty_atts.len();
    let mut next_local_seq = meta.sync_state.local_delta_seq;
    let mut total_deltas_after_push = total_remote_deltas_before_push;

    if pushed_items > 0 {
        next_local_seq = next_local_seq.saturating_add(1);
        let ts_millis = current_unix_millis();
        let now_secs = current_unix_secs();
        let delta_name = format!(
            "{:013}_{}_{:06}.pvdelta",
            ts_millis, meta.device_id, next_local_seq
        );
        let delta_path = format!("deltas/{}", delta_name);
        let delta_payload = SyncDeltaPayload {
            vault_id: meta.vault_id.clone(),
            key_version: meta.key_version,
            device_id: meta.device_id.clone(),
            seq: next_local_seq,
            created_at: now_secs,
            entries: dirty_entries,
            categories: dirty_cats,
            attachments: dirty_atts,
        };
        let blob = seal_delta(master_key, &delta_payload)?;
        provider.upload_blob_immutable(&delta_path, &blob)?;

        {
            let conn = db
                .lock()
                .map_err(|e| SyncError::Provider(format!("DB mutex poisoned: {}", e)))?;
            mark_synced_revisions(&conn, &entry_revs, &cat_revs)?;
            mark_synced_attachment_revisions(&conn, &att_revs)?;
        }

        if applied_deltas_set.insert(delta_name.clone()) {
            applied_deltas_vec.push(delta_name.clone());
        }
        deltas_eligible_for_prune.push(RemoteDeltaMeta {
            name: delta_name,
            path: delta_path,
        });
        total_deltas_after_push += 1;
    }

    // 5d. Compact checkpoint if trailing delta count reached threshold
    let mut compacted = false;
    if total_deltas_after_push >= COMPACTION_DELTA_THRESHOLD {
        // Re-check remote manifest before compacting: if another device already compacted
        // concurrently, skip compaction to avoid overwriting its manifest or pruning its blobs.
        let latest_remote = provider.read_manifest()?;
        let concurrent_compaction = latest_remote
            .as_ref()
            .map(|m| {
                m.latest_checkpoint_seq > remote_manifest.latest_checkpoint_seq
                    || m.key_version > meta.key_version
            })
            .unwrap_or(false);

        if !concurrent_compaction {
            let next_ckpt_seq = remote_manifest
                .latest_checkpoint_seq
                .max(current_ckpt_seq)
                .saturating_add(1);
            let existing_checkpoints = provider.list_checkpoints()?;

            let (new_ckpt_id, ckpt_entry_revs, ckpt_cat_revs, ckpt_att_revs, _) =
                upload_full_checkpoint(db, master_key, provider, &meta, next_ckpt_seq)?;
            prune_after_checkpoint(
                provider,
                &new_ckpt_id,
                deltas_eligible_for_prune,
                existing_checkpoints,
            );

            {
                let conn = db
                    .lock()
                    .map_err(|e| SyncError::Provider(format!("DB mutex poisoned: {}", e)))?;
                mark_synced_revisions(&conn, &ckpt_entry_revs, &ckpt_cat_revs)?;
                mark_synced_attachment_revisions(&conn, &ckpt_att_revs)?;
            }

            current_ckpt_id = Some(new_ckpt_id);
            current_ckpt_seq = next_ckpt_seq;
            applied_deltas_vec.clear();
            compacted = true;
        }
    }

    let synced_at = current_unix_secs();
    {
        let conn = db
            .lock()
            .map_err(|e| SyncError::Provider(format!("DB mutex poisoned: {}", e)))?;
        record_sync_success(
            &conn,
            current_ckpt_id.as_deref(),
            current_ckpt_seq,
            &applied_deltas_vec,
            next_local_seq,
            synced_at,
        )?;
    }

    Ok(SyncCycleReport {
        applied_deltas: applied_units,
        pushed_items,
        conflicts_preserved,
        compacted,
        synced_at,
    })
}

// ============================================================================
// Remote Vault Inspection & Device Joining
// ============================================================================

// ----------------------------------------------------------------------------
// 5. inspect_remote_vault
// - Inspects an existing remote sync vault manifest without mutating local state.
//
// Args:
//   - provider: Remote storage provider configured in discovery mode.
//
// Return:
//   - Result<RemoteVaultInspectResult, SyncError>: Non-secret metadata of the remote vault.
// ----------------------------------------------------------------------------
pub fn inspect_remote_vault(
    provider: &dyn SyncStorageProvider,
) -> Result<RemoteVaultInspectResult, SyncError> {
    let Some(manifest) = provider.read_manifest()? else {
        return Err(SyncError::RemoteNotFound);
    };
    let _ = manifest.validate_and_decode()?;
    let deltas = provider.list_deltas()?;
    Ok(RemoteVaultInspectResult {
        vault_id: manifest.vault_id,
        key_version: manifest.key_version,
        updated_at: manifest.updated_at,
        has_checkpoint: manifest.latest_checkpoint_id.is_some(),
        delta_count: deltas.len(),
    })
}

fn join_or_replace_remote_vault(
    db: &Arc<Mutex<Connection>>,
    provider: &dyn SyncStorageProvider,
    sync_config: &SyncConfig,
    master_password: Zeroizing<String>,
    replace_existing: bool,
) -> Result<(Zeroizing<[u8; 32]>, JoinSyncResult), SyncError> {
    if !replace_existing {
        let conn = db
            .lock()
            .map_err(|e| SyncError::Provider(format!("DB mutex poisoned: {}", e)))?;
        if db::is_vault_initialized(&conn)? {
            return Err(SyncError::VaultAlreadyInitialized);
        }
    }

    let Some(manifest) = provider.read_manifest()? else {
        return Err(SyncError::RemoteNotFound);
    };
    let (salt, verifier, kdf_params) = manifest.validate_and_decode()?;

    let master_key = kdf::derive_key_with_params(master_password, &salt, &kdf_params)?;
    let verifier_plain = cipher::decrypt(&master_key, &verifier).map_err(|e| match e {
        CryptoError::DecryptionFailed => SyncError::InvalidMasterPassword,
        other => SyncError::Crypto(other.to_string()),
    })?;
    if !cipher::ct_eq(&verifier_plain, VERIFIER_TOKEN_V1) {
        return Err(SyncError::InvalidMasterPassword);
    }

    // Download checkpoint & matching deltas before opening write transaction
    let (ckpt_payload, delta_payloads, applied_delta_names) =
        download_matching_remote_state(provider, &manifest, &master_key)?;

    let effective_config = provider
        .take_updated_config()
        .unwrap_or_else(|| sync_config.clone());

    let conn = db
        .lock()
        .map_err(|e| SyncError::Provider(format!("DB mutex poisoned: {}", e)))?;
    let device_id = get_or_create_local_device_id(&conn)?;
    let tx = Transaction::new_unchecked(&conn, TransactionBehavior::Immediate)?;

    if replace_existing {
        tx.execute_batch(
            "DELETE FROM attachments;
             DELETE FROM entries;
             DELETE FROM categories;
             DELETE FROM key_slots;
             DELETE FROM sync_state;
             DELETE FROM vault_meta;",
        )?;
    }

    initialize_vault_from_sync(
        &tx,
        &manifest.vault_id,
        &salt,
        &verifier,
        &kdf_params,
        manifest.key_version,
    )?;

    // Persist sync_config BEFORE merging remote state so save_sync_config's dirty reset
    // runs while entries/categories are still empty and merged items stay sync_dirty = 0.
    save_sync_config(&tx, &master_key, &effective_config)?;

    if let Some(ref ckpt) = ckpt_payload {
        merge_sync_batch(&tx, &master_key, &device_id, &ckpt.categories, &ckpt.entries)?;
        merge_sync_attachments(&tx, &ckpt.attachments)?;
    }
    for (_, dp) in &delta_payloads {
        merge_sync_batch(&tx, &master_key, &device_id, &dp.categories, &dp.entries)?;
        merge_sync_attachments(&tx, &dp.attachments)?;
    }

    let now = current_unix_secs();
    record_sync_success(
        &tx,
        manifest.latest_checkpoint_id.as_deref(),
        manifest.latest_checkpoint_seq,
        &applied_delta_names,
        0,
        now,
    )?;

    let imported_entries: i64 = tx.query_row(
        "SELECT COUNT(*) FROM entries WHERE purged_at IS NULL",
        [],
        |row| row.get(0),
    )?;
    let imported_categories: i64 = tx.query_row(
        "SELECT COUNT(*) FROM categories WHERE deleted_at IS NULL",
        [],
        |row| row.get(0),
    )?;

    tx.commit()?;

    Ok((
        master_key,
        JoinSyncResult {
            vault_id: manifest.vault_id,
            imported_entries: imported_entries.max(0) as usize,
            imported_categories: imported_categories.max(0) as usize,
            synced_at: now,
        },
    ))
}

// ----------------------------------------------------------------------------
// 6. join_remote_vault
// - Joins an existing remote synced vault onto an uninitialized local device.
//   Verifies Master Password against remote verifier before writing SQLite state.
//
// Args:
//   - db: Shared SQLite connection mutex.
//   - provider: Remote storage provider.
//   - sync_config: Sync configuration to persist upon successful join.
//   - master_password: User-entered Master Password in zeroized memory.
//
// Return:
//   - Result<(Zeroizing<[u8; 32]>, JoinSyncResult), SyncError>: Derived master key and import summary.
// ----------------------------------------------------------------------------
pub fn join_remote_vault(
    db: &Arc<Mutex<Connection>>,
    provider: &dyn SyncStorageProvider,
    sync_config: &SyncConfig,
    master_password: Zeroizing<String>,
) -> Result<(Zeroizing<[u8; 32]>, JoinSyncResult), SyncError> {
    join_or_replace_remote_vault(db, provider, sync_config, master_password, false)
}

// ----------------------------------------------------------------------------
// 7. replace_local_vault_with_remote
// - Atomically replaces an existing local vault with a remote synced vault after
//   verifying the remote Master Password and downloading/decrypting all blobs.
//
// Args:
//   - db: Shared SQLite connection mutex.
//   - provider: Remote storage provider.
//   - sync_config: Sync configuration to persist after replacement.
//   - master_password: Remote vault Master Password in zeroized memory.
//
// Return:
//   - Result<(Zeroizing<[u8; 32]>, JoinSyncResult), SyncError>: Derived master key and import summary.
// ----------------------------------------------------------------------------
pub fn replace_local_vault_with_remote(
    db: &Arc<Mutex<Connection>>,
    provider: &dyn SyncStorageProvider,
    sync_config: &SyncConfig,
    master_password: Zeroizing<String>,
) -> Result<(Zeroizing<[u8; 32]>, JoinSyncResult), SyncError> {
    join_or_replace_remote_vault(db, provider, sync_config, master_password, true)
}

// ============================================================================
// Cross-Device Master Key Rotation Recovery
// ============================================================================

// ----------------------------------------------------------------------------
// 8. reauth_remote_key_rotation
// - Handles remote Master Password rotation without losing local offline dirty edits.
//   Re-encrypts local data from old_key to new_key, merges remote state, and pushes.
//
// Args:
//   - db: Shared SQLite connection mutex.
//   - provider: Active remote storage provider.
//   - old_key: Current local 32-byte master key before rotation.
//   - new_master_password: New Master Password set on the remote vault.
//
// Return:
//   - Result<(Zeroizing<[u8; 32]>, SyncCycleReport), SyncError>: New master key and sync report.
// ----------------------------------------------------------------------------
pub fn reauth_remote_key_rotation(
    db: &Arc<Mutex<Connection>>,
    provider: &dyn SyncStorageProvider,
    old_key: &[u8; 32],
    new_master_password: Zeroizing<String>,
) -> Result<(Zeroizing<[u8; 32]>, SyncCycleReport), SyncError> {
    let result = reauth_remote_key_rotation_inner(db, provider, old_key, new_master_password);
    // SYNC-04: If OAuth tokens were rotated before an error occurred, persist them under old_key.
    if result.is_err() {
        persist_refreshed_provider_config(db, old_key, provider);
    }
    result
}

fn reauth_remote_key_rotation_inner(
    db: &Arc<Mutex<Connection>>,
    provider: &dyn SyncStorageProvider,
    old_key: &[u8; 32],
    new_master_password: Zeroizing<String>,
) -> Result<(Zeroizing<[u8; 32]>, SyncCycleReport), SyncError> {
    let meta = {
        let conn = db
            .lock()
            .map_err(|e| SyncError::Provider(format!("DB mutex poisoned: {}", e)))?;
        load_local_meta(&conn)?
    };

    let Some(manifest) = provider.read_manifest()? else {
        return Err(SyncError::RemoteNotFound);
    };
    if manifest.vault_id != meta.vault_id {
        return Err(SyncError::VaultMismatch(format!(
            "Remote vault '{}' does not match local '{}'",
            manifest.vault_id, meta.vault_id
        )));
    }
    if manifest.key_version <= meta.key_version {
        return Err(SyncError::InvalidFormat(
            "Remote vault key_version has not changed".to_string(),
        ));
    }

    let (salt, verifier, kdf_params) = manifest.validate_and_decode()?;
    let new_key = kdf::derive_key_with_params(new_master_password, &salt, &kdf_params)?;
    let verifier_plain = cipher::decrypt(&new_key, &verifier).map_err(|e| match e {
        CryptoError::DecryptionFailed => SyncError::InvalidMasterPassword,
        other => SyncError::Crypto(other.to_string()),
    })?;
    if !cipher::ct_eq(&verifier_plain, VERIFIER_TOKEN_V1) {
        return Err(SyncError::InvalidMasterPassword);
    }

    // Download remote checkpoint and deltas encrypted under `new_key`
    let (ckpt_payload, delta_payloads, applied_delta_names) =
        download_matching_remote_state(provider, &manifest, &new_key)?;

    // Atomically re-encrypt local entries & sync_state config from old_key -> new_key,
    // update vault_meta, revoke old key_slots, and merge remote state.
    let mut conflicts_preserved = 0usize;
    let applied_units = delta_payloads.len() + usize::from(ckpt_payload.is_some());
    {
        let conn = db
            .lock()
            .map_err(|e| SyncError::Provider(format!("DB mutex poisoned: {}", e)))?;
        let tx = Transaction::new_unchecked(&conn, TransactionBehavior::Immediate)?;

        let local_rows: Vec<(String, Vec<u8>)> = {
            let mut stmt =
                tx.prepare("SELECT id, encrypted_data FROM entries WHERE purged_at IS NULL")?;
            let rows = stmt.query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, Vec<u8>>(1)?))
            })?;
            let mut list = Vec::new();
            for r in rows {
                list.push(r?);
            }
            list
        };
        for (id, enc) in local_rows {
            if enc.is_empty() {
                continue;
            }
            let plain = cipher::decrypt(old_key, &enc)?;
            let reencrypted = cipher::encrypt(&new_key, &plain)?;
            tx.execute(
                "UPDATE entries SET encrypted_data = ?1 WHERE id = ?2",
                params![reencrypted, id],
            )?;
        }

        db::attachments::reencrypt_attachments_in_tx(&tx, old_key, &new_key)?;
        if let Some(refreshed_cfg) = provider.take_updated_config() {
            update_encrypted_sync_config(&tx, &new_key, &refreshed_cfg)?;
        } else {
            db::vault::reencrypt_sync_config_in_tx(&tx, old_key, &new_key)?;
        }

        let now = current_unix_secs();
        tx.execute(
            "UPDATE vault_meta
             SET salt = ?1, verifier = ?2, kdf_memory = ?3, kdf_iterations = ?4, kdf_parallelism = ?5,
                 key_version = ?6, updated_at = ?7
             WHERE id = 1",
            params![
                salt.as_slice(),
                verifier,
                kdf_params.memory_kib,
                kdf_params.iterations,
                kdf_params.parallelism,
                manifest.key_version,
                now
            ],
        )?;
        tx.execute(
            "DELETE FROM key_slots WHERE key_version < ?1",
            params![manifest.key_version],
        )?;

        if let Some(ref ckpt) = ckpt_payload {
            let s = merge_sync_batch(&tx, &new_key, &meta.device_id, &ckpt.categories, &ckpt.entries)?;
            let _ = merge_sync_attachments(&tx, &ckpt.attachments)?;
            conflicts_preserved += s.conflicts_preserved;
        }
        for (_, dp) in &delta_payloads {
            let s = merge_sync_batch(&tx, &new_key, &meta.device_id, &dp.categories, &dp.entries)?;
            let _ = merge_sync_attachments(&tx, &dp.attachments)?;
            conflicts_preserved += s.conflicts_preserved;
        }

        record_sync_success(
            &tx,
            manifest.latest_checkpoint_id.as_deref(),
            manifest.latest_checkpoint_seq,
            &applied_delta_names,
            meta.sync_state.local_delta_seq,
            now,
        )?;
        tx.commit()?;
    }

    // Run a sync cycle under `new_key` so any preserved local offline edits upload immediately
    let follow_up = run_sync_cycle(db, &new_key, provider)?;
    Ok((
        new_key,
        SyncCycleReport {
            applied_deltas: applied_units + follow_up.applied_deltas,
            pushed_items: follow_up.pushed_items,
            conflicts_preserved: conflicts_preserved + follow_up.conflicts_preserved,
            compacted: follow_up.compacted,
            synced_at: follow_up.synced_at,
        },
    ))
}
