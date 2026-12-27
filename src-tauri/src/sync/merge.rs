// ============================================================================
// File: merge.rs
// Description: Deterministic Last-Write-Wins (LWW) entry/category merge with
//              purge dominance, Unicode category deduplication, and offline
//              conflict password history preservation.
// ============================================================================

use std::collections::{HashMap, HashSet};

use rusqlite::{params, Transaction};
use zeroize::Zeroizing;

use crate::crypto::cipher;
use crate::db::{
    list_all_attachments, list_all_categories, list_all_entries, RawAttachmentRow, RawCategoryRow,
    RawEntryRow, MAX_PASSWORD_HISTORY_ITEMS,
};
use crate::models::{FieldType, PasswordHistoryItem, VaultItemPayload};
use crate::util::unix_now_secs as current_unix_timestamp;
use super::wire::{SyncAttachmentRecord, SyncCategoryRecord, SyncEntryRecord};
use super::SyncError;

// ============================================================================
// Merge Statistics & Category Helpers
// ============================================================================

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct MergeStats {
    pub applied_entries: usize,
    pub applied_categories: usize,
    pub conflicts_preserved: usize,
}

fn is_builtin_category(cat: &str) -> bool {
    matches!(
        cat.trim().to_lowercase().as_str(),
        "login" | "card" | "note" | "identity" | "wifi" | "ssh_key" | "bank" | "totp"
    )
}

// ============================================================================
// Attachment LWW Merge
// ============================================================================

// ----------------------------------------------------------------------------
// 1. merge_sync_attachments
// - Merges remote encrypted attachment rows using deterministic LWW ordering.
//
// Args:
//   - tx: Active SQLite write transaction.
//   - incoming: Slice of remote SyncAttachmentRecord items to merge.
//
// Return:
//   - Result<usize, SyncError>: Number of attachment rows inserted or updated.
// ----------------------------------------------------------------------------
pub fn merge_sync_attachments(
    tx: &Transaction<'_>,
    incoming: &[SyncAttachmentRecord],
) -> Result<usize, SyncError> {
    if incoming.is_empty() {
        return Ok(0);
    }
    let local_map: HashMap<String, RawAttachmentRow> = list_all_attachments(tx)?
        .into_iter()
        .map(|a| (a.id.clone(), a))
        .collect();

    let mut applied = 0usize;
    for remote in incoming {
        let blob = remote.decode_encrypted_blob()?;
        match local_map.get(&remote.id) {
            Some(local) => {
                // Deletion tombstone wins on equal/greater timestamp; otherwise standard LWW
                let remote_wins = if remote.deleted_at.is_some() && local.deleted_at.is_none() {
                    remote_beats_local(
                        remote.updated_at,
                        remote.revision,
                        &remote.updated_by,
                        local.updated_at,
                        local.revision,
                        &local.updated_by,
                    ) != std::cmp::Ordering::Less
                } else {
                    remote_beats_local(
                        remote.updated_at,
                        remote.revision,
                        &remote.updated_by,
                        local.updated_at,
                        local.revision,
                        &local.updated_by,
                    ) == std::cmp::Ordering::Greater
                };
                if remote_wins {
                    tx.execute(
                        "UPDATE attachments
                         SET entry_id = ?1, filename = ?2, mime_type = ?3, size_bytes = ?4,
                             encrypted_blob = ?5, created_at = ?6, updated_at = ?7, deleted_at = ?8,
                             revision = ?9, updated_by = ?10, sync_dirty = 0
                         WHERE id = ?11",
                        params![
                            remote.entry_id,
                            remote.filename,
                            remote.mime_type,
                            remote.size_bytes as i64,
                            blob,
                            remote.created_at,
                            remote.updated_at,
                            remote.deleted_at,
                            remote.revision,
                            remote.updated_by,
                            remote.id
                        ],
                    )?;
                    applied += 1;
                }
            }
            None => {
                tx.execute(
                    "INSERT INTO attachments (
                         id, entry_id, filename, mime_type, size_bytes, encrypted_blob,
                         created_at, updated_at, deleted_at, revision, updated_by, sync_dirty
                     )
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 0)",
                    params![
                        remote.id,
                        remote.entry_id,
                        remote.filename,
                        remote.mime_type,
                        remote.size_bytes as i64,
                        blob,
                        remote.created_at,
                        remote.updated_at,
                        remote.deleted_at,
                        remote.revision,
                        remote.updated_by
                    ],
                )?;
                applied += 1;
            }
        }
    }
    Ok(applied)
}

// ============================================================================
// Deterministic LWW Ordering & Batch Merge
// ============================================================================

// ----------------------------------------------------------------------------
// 2. remote_beats_local
// - Compares (updated_at, revision, updated_by) tuples for deterministic LWW resolution.
//
// Args:
//   - remote_ts: Remote Unix timestamp.
//   - remote_rev: Remote monotonic revision counter.
//   - remote_by: Remote device identifier tie-breaker.
//   - local_ts: Local Unix timestamp.
//   - local_rev: Local monotonic revision counter.
//   - local_by: Local device identifier tie-breaker.
//
// Return:
//   - std::cmp::Ordering: Total ordering between remote and local versions.
// ----------------------------------------------------------------------------
fn remote_beats_local(
    remote_ts: i64,
    remote_rev: i64,
    remote_by: &str,
    local_ts: i64,
    local_rev: i64,
    local_by: &str,
) -> std::cmp::Ordering {
    (remote_ts, remote_rev, remote_by).cmp(&(local_ts, local_rev, local_by))
}

fn is_canonical_category_a_winner(
    a_created: i64,
    a_id: &str,
    b_created: i64,
    b_id: &str,
) -> bool {
    (a_created, a_id) <= (b_created, b_id)
}

// ----------------------------------------------------------------------------
// 3. merge_sync_batch
// - Merges remote categories and entries inside an active SQLite transaction
//   with Unicode category deduplication, purge dominance, and conflict preservation.
//
// Args:
//   - tx: Active SQLite write transaction.
//   - master_key: 32-byte vault master key (used transiently on offline conflicts).
//   - local_device_id: Local device identifier for conflict/canonical rewrites.
//   - incoming_categories: Remote category records to merge.
//   - incoming_entries: Remote entry records to merge.
//
// Return:
//   - Result<MergeStats, SyncError>: Counts of applied records and preserved conflicts.
// ----------------------------------------------------------------------------
pub fn merge_sync_batch(
    tx: &Transaction<'_>,
    master_key: &[u8; 32],
    local_device_id: &str,
    incoming_categories: &[SyncCategoryRecord],
    incoming_entries: &[SyncEntryRecord],
) -> Result<MergeStats, SyncError> {
    let mut stats = MergeStats::default();
    let now = current_unix_timestamp();

    // Step 1. Load existing categories and resolve incoming category updates + Unicode name collisions
    let mut local_cats: HashMap<String, RawCategoryRow> = list_all_categories(tx)?
        .into_iter()
        .map(|c| (c.id.clone(), c))
        .collect();
    let mut canonical_name_map: HashMap<String, String> = HashMap::new();

    for remote in incoming_categories {
        if let Some(local) = local_cats.get(&remote.id).cloned() {
            let cmp = remote_beats_local(
                remote.updated_at,
                remote.revision,
                &remote.updated_by,
                local.updated_at,
                local.revision,
                &local.updated_by,
            );
            if cmp == std::cmp::Ordering::Greater {
                // Before resurrecting/updating an active category, verify no other active row holds the same name
                if remote.deleted_at.is_none() {
                    let norm = remote.name.to_lowercase();
                    let other_active = local_cats
                        .values()
                        .find(|c| c.id != remote.id && c.deleted_at.is_none() && c.name.to_lowercase() == norm)
                        .cloned();
                    if let Some(other) = other_active {
                        if is_canonical_category_a_winner(
                            remote.created_at,
                            &remote.id,
                            other.created_at,
                            &other.id,
                        ) {
                            let bump_ts = now.max(other.updated_at + 1);
                            let new_rev = other.revision + 1;
                            tx.execute(
                                "UPDATE categories
                                 SET deleted_at = ?1, updated_at = ?1, revision = ?2, updated_by = ?3, sync_dirty = 1
                                 WHERE id = ?4",
                                params![bump_ts, new_rev, local_device_id, other.id],
                            )?;
                            tx.execute(
                                "UPDATE entries
                                 SET category = ?1, updated_at = ?2, revision = revision + 1, updated_by = ?3, sync_dirty = 1
                                 WHERE deleted_at IS NULL AND LOWER(category) = LOWER(?4)",
                                params![remote.name, bump_ts, local_device_id, other.name],
                            )?;
                            if let Some(entry_mut) = local_cats.get_mut(&other.id) {
                                entry_mut.deleted_at = Some(bump_ts);
                                entry_mut.updated_at = bump_ts;
                                entry_mut.revision = new_rev;
                                entry_mut.updated_by = local_device_id.to_string();
                                entry_mut.sync_dirty = true;
                            }
                            canonical_name_map.insert(other.name.to_lowercase(), remote.name.clone());
                        } else {
                            // Other row is canonical; keep remote soft-deleted instead
                            let bump_ts = now.max(remote.updated_at + 1);
                            let new_rev = remote.revision.max(local.revision) + 1;
                            tx.execute(
                                "UPDATE categories
                                 SET name = ?1, deleted_at = ?2, updated_at = ?2, revision = ?3, updated_by = ?4, sync_dirty = 1
                                 WHERE id = ?5",
                                params![remote.name, bump_ts, new_rev, local_device_id, remote.id],
                            )?;
                            if let Some(entry_mut) = local_cats.get_mut(&remote.id) {
                                entry_mut.name = remote.name.clone();
                                entry_mut.deleted_at = Some(bump_ts);
                                entry_mut.updated_at = bump_ts;
                                entry_mut.revision = new_rev;
                                entry_mut.updated_by = local_device_id.to_string();
                                entry_mut.sync_dirty = true;
                            }
                            canonical_name_map.insert(norm, other.name);
                            stats.applied_categories += 1;
                            continue;
                        }
                    }
                }

                tx.execute(
                    "UPDATE categories
                     SET name = ?1, created_at = ?2, updated_at = ?3, deleted_at = ?4,
                         revision = ?5, updated_by = ?6, sync_dirty = 0
                     WHERE id = ?7",
                    params![
                        remote.name,
                        remote.created_at,
                        remote.updated_at,
                        remote.deleted_at,
                        remote.revision,
                        remote.updated_by,
                        remote.id
                    ],
                )?;
                local_cats.insert(
                    remote.id.clone(),
                    RawCategoryRow {
                        id: remote.id.clone(),
                        name: remote.name.clone(),
                        created_at: remote.created_at,
                        updated_at: remote.updated_at,
                        deleted_at: remote.deleted_at,
                        revision: remote.revision,
                        updated_by: remote.updated_by.clone(),
                        sync_dirty: false,
                    },
                );
                stats.applied_categories += 1;
            }
            continue;
        }

        // New category ID not yet in local DB
        if remote.deleted_at.is_none() {
            let norm = remote.name.to_lowercase();
            let active_collision = local_cats
                .values()
                .find(|c| c.deleted_at.is_none() && c.name.to_lowercase() == norm)
                .cloned();

            if let Some(existing_active) = active_collision {
                if is_canonical_category_a_winner(
                    existing_active.created_at,
                    &existing_active.id,
                    remote.created_at,
                    &remote.id,
                ) {
                    // Keep local active canonical; insert remote as soft-deleted tombstone
                    let bump_ts = now.max(remote.updated_at + 1);
                    let new_rev = remote.revision + 1;
                    tx.execute(
                        "INSERT INTO categories (
                             id, name, created_at, updated_at, deleted_at, revision, updated_by, sync_dirty
                         )
                         VALUES (?1, ?2, ?3, ?4, ?4, ?5, ?6, 1)",
                        params![
                            remote.id,
                            remote.name,
                            remote.created_at,
                            bump_ts,
                            new_rev,
                            local_device_id
                        ],
                    )?;
                    local_cats.insert(
                        remote.id.clone(),
                        RawCategoryRow {
                            id: remote.id.clone(),
                            name: remote.name.clone(),
                            created_at: remote.created_at,
                            updated_at: bump_ts,
                            deleted_at: Some(bump_ts),
                            revision: new_rev,
                            updated_by: local_device_id.to_string(),
                            sync_dirty: true,
                        },
                    );
                    canonical_name_map.insert(norm, existing_active.name);
                } else {
                    // Remote is canonical: soft-delete local collision FIRST to satisfy unique index
                    let bump_ts = now.max(existing_active.updated_at + 1);
                    let local_new_rev = existing_active.revision + 1;
                    tx.execute(
                        "UPDATE categories
                         SET deleted_at = ?1, updated_at = ?1, revision = ?2, updated_by = ?3, sync_dirty = 1
                         WHERE id = ?4",
                        params![bump_ts, local_new_rev, local_device_id, existing_active.id],
                    )?;
                    tx.execute(
                        "UPDATE entries
                         SET category = ?1, updated_at = ?2, revision = revision + 1, updated_by = ?3, sync_dirty = 1
                         WHERE deleted_at IS NULL AND LOWER(category) = LOWER(?4)",
                        params![remote.name, bump_ts, local_device_id, existing_active.name],
                    )?;
                    if let Some(entry_mut) = local_cats.get_mut(&existing_active.id) {
                        entry_mut.deleted_at = Some(bump_ts);
                        entry_mut.updated_at = bump_ts;
                        entry_mut.revision = local_new_rev;
                        entry_mut.updated_by = local_device_id.to_string();
                        entry_mut.sync_dirty = true;
                    }

                    tx.execute(
                        "INSERT INTO categories (
                             id, name, created_at, updated_at, deleted_at, revision, updated_by, sync_dirty
                         )
                         VALUES (?1, ?2, ?3, ?4, NULL, ?5, ?6, 0)",
                        params![
                            remote.id,
                            remote.name,
                            remote.created_at,
                            remote.updated_at,
                            remote.revision,
                            remote.updated_by
                        ],
                    )?;
                    local_cats.insert(
                        remote.id.clone(),
                        RawCategoryRow {
                            id: remote.id.clone(),
                            name: remote.name.clone(),
                            created_at: remote.created_at,
                            updated_at: remote.updated_at,
                            deleted_at: None,
                            revision: remote.revision,
                            updated_by: remote.updated_by.clone(),
                            sync_dirty: false,
                        },
                    );
                    canonical_name_map.insert(norm, remote.name.clone());
                }
                stats.applied_categories += 1;
                continue;
            }
        }

        tx.execute(
            "INSERT INTO categories (
                 id, name, created_at, updated_at, deleted_at, revision, updated_by, sync_dirty
             )
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0)",
            params![
                remote.id,
                remote.name,
                remote.created_at,
                remote.updated_at,
                remote.deleted_at,
                remote.revision,
                remote.updated_by
            ],
        )?;
        local_cats.insert(
            remote.id.clone(),
            RawCategoryRow {
                id: remote.id.clone(),
                name: remote.name.clone(),
                created_at: remote.created_at,
                updated_at: remote.updated_at,
                deleted_at: remote.deleted_at,
                revision: remote.revision,
                updated_by: remote.updated_by.clone(),
                sync_dirty: false,
            },
        );
        stats.applied_categories += 1;
    }

    // Build lookup of active category names for orphaned-category cleanup
    let active_cat_names: HashMap<String, String> = local_cats
        .values()
        .filter(|c| c.deleted_at.is_none())
        .map(|c| (c.name.to_lowercase(), c.name.clone()))
        .collect();
    let deleted_cat_names: HashSet<String> = local_cats
        .values()
        .filter(|c| c.deleted_at.is_some())
        .map(|c| c.name.to_lowercase())
        .collect();

    // Step 2. Merge incoming entries with LWW + purge dominance + conflict password preservation
    let mut local_entries: HashMap<String, RawEntryRow> = list_all_entries(tx)?
        .into_iter()
        .map(|e| (e.id.clone(), e))
        .collect();

    for remote in incoming_entries {
        let mut resolved_category = if is_builtin_category(&remote.category) {
            remote.category.trim().to_lowercase()
        } else {
            let norm = remote.category.to_lowercase();
            canonical_name_map
                .get(&norm)
                .or_else(|| active_cat_names.get(&norm))
                .cloned()
                .unwrap_or_else(|| {
                    if deleted_cat_names.contains(&norm) {
                        "note".to_string()
                    } else {
                        remote.category.clone()
                    }
                })
        };

        let remote_encrypted = if remote.purged_at.is_some() {
            Vec::new()
        } else {
            remote.decode_encrypted_data()?
        };
        let remote_title = if remote.purged_at.is_some() {
            String::new()
        } else {
            remote.title.clone()
        };
        let remote_fav = if remote.purged_at.is_some() {
            false
        } else {
            remote.is_favorite
        };
        if remote.purged_at.is_some() && !is_builtin_category(&resolved_category) {
            resolved_category = "note".to_string();
        }

        let Some(local) = local_entries.get(&remote.id).cloned() else {
            tx.execute(
                "INSERT INTO entries (
                     id, title, category, is_favorite, encrypted_data,
                     created_at, updated_at, deleted_at, purged_at,
                     revision, updated_by, sync_dirty
                 )
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 0)",
                params![
                    remote.id,
                    remote_title,
                    resolved_category,
                    if remote_fav { 1 } else { 0 },
                    remote_encrypted,
                    remote.created_at,
                    remote.updated_at,
                    remote.deleted_at,
                    remote.purged_at,
                    remote.revision,
                    remote.updated_by
                ],
            )?;
            stats.applied_entries += 1;
            continue;
        };

        // Purge dominance check
        if remote.purged_at.is_some() && remote.updated_at >= local.updated_at {
            if local.purged_at.is_some()
                && local.updated_at == remote.updated_at
                && local.revision == remote.revision
            {
                continue;
            }
            let purged_ts = remote.purged_at;
            let deleted_ts = remote.deleted_at.or(purged_ts);
            let rev = remote.revision.max(local.revision);
            tx.execute(
                "UPDATE entries
                 SET title = '', category = ?1, is_favorite = 0, encrypted_data = X'',
                     deleted_at = ?2, purged_at = ?3, updated_at = ?4,
                     revision = ?5, updated_by = ?6, sync_dirty = 0
                 WHERE id = ?7",
                params![
                    resolved_category,
                    deleted_ts,
                    purged_ts,
                    remote.updated_at,
                    rev,
                    remote.updated_by,
                    remote.id
                ],
            )?;
            stats.applied_entries += 1;
            continue;
        }
        if local.purged_at.is_some() && local.updated_at >= remote.updated_at {
            if !local.sync_dirty && remote.purged_at.is_none() {
                tx.execute(
                    "UPDATE entries SET sync_dirty = 1 WHERE id = ?1",
                    params![local.id],
                )?;
            }
            continue;
        }

        let cmp = remote_beats_local(
            remote.updated_at,
            remote.revision,
            &remote.updated_by,
            local.updated_at,
            local.revision,
            &local.updated_by,
        );
        if cmp == std::cmp::Ordering::Equal {
            continue;
        }
        let remote_wins = cmp == std::cmp::Ordering::Greater;

        // Check for dual offline modification conflict to preserve losing password snapshot
        let both_active_payloads = local.sync_dirty
            && local.purged_at.is_none()
            && remote.purged_at.is_none()
            && !local.encrypted_data.is_empty()
            && !remote_encrypted.is_empty()
            && local.encrypted_data != remote_encrypted;

        if both_active_payloads {
            let (winner_blob, loser_blob, loser_ts, win_title, win_cat, win_fav, win_created, win_updated, win_deleted) =
                if remote_wins {
                    (
                        &remote_encrypted,
                        &local.encrypted_data,
                        local.updated_at,
                        &remote_title,
                        &resolved_category,
                        remote_fav,
                        remote.created_at.min(local.created_at),
                        remote.updated_at,
                        remote.deleted_at,
                    )
                } else {
                    (
                        &local.encrypted_data,
                        &remote_encrypted,
                        remote.updated_at,
                        &local.title,
                        &local.category,
                        local.is_favorite,
                        local.created_at.min(remote.created_at),
                        local.updated_at,
                        local.deleted_at,
                    )
                };

            if let Some((reencrypted_winner, preserved_count)) =
                preserve_conflicting_passwords(master_key, winner_blob, loser_blob, loser_ts)?
            {
                let next_rev = local.revision.max(remote.revision) + 1;
                tx.execute(
                    "UPDATE entries
                     SET title = ?1, category = ?2, is_favorite = ?3, encrypted_data = ?4,
                         created_at = ?5, updated_at = ?6, deleted_at = ?7,
                         revision = ?8, updated_by = ?9, sync_dirty = 1
                     WHERE id = ?10",
                    params![
                        win_title,
                        win_cat,
                        if win_fav { 1 } else { 0 },
                        reencrypted_winner,
                        win_created,
                        win_updated,
                        win_deleted,
                        next_rev,
                        local_device_id,
                        remote.id
                    ],
                )?;
                stats.conflicts_preserved += preserved_count;
                stats.applied_entries += 1;
                continue;
            }
        }

        if remote_wins {
            tx.execute(
                "UPDATE entries
                 SET title = ?1, category = ?2, is_favorite = ?3, encrypted_data = ?4,
                     created_at = ?5, updated_at = ?6, deleted_at = ?7, purged_at = ?8,
                     revision = ?9, updated_by = ?10, sync_dirty = 0
                 WHERE id = ?11",
                params![
                    remote_title,
                    resolved_category,
                    if remote_fav { 1 } else { 0 },
                    remote_encrypted,
                    remote.created_at,
                    remote.updated_at,
                    remote.deleted_at,
                    remote.purged_at,
                    remote.revision,
                    remote.updated_by,
                    remote.id
                ],
            )?;
            local_entries.insert(
                remote.id.clone(),
                RawEntryRow {
                    id: remote.id.clone(),
                    title: remote_title,
                    category: resolved_category,
                    is_favorite: remote_fav,
                    encrypted_data: remote_encrypted,
                    created_at: remote.created_at,
                    updated_at: remote.updated_at,
                    deleted_at: remote.deleted_at,
                    purged_at: remote.purged_at,
                    revision: remote.revision,
                    updated_by: remote.updated_by.clone(),
                    sync_dirty: false,
                },
            );
            stats.applied_entries += 1;
        }
    }

    // Step 3. Reassign active local entries whose custom category was soft-deleted remotely
    for deleted_norm in &deleted_cat_names {
        if !active_cat_names.contains_key(deleted_norm) {
            let affected = tx.execute(
                "UPDATE entries
                 SET category = 'note', updated_at = ?1, revision = revision + 1, updated_by = ?2, sync_dirty = 1
                 WHERE deleted_at IS NULL AND purged_at IS NULL AND LOWER(category) = ?3",
                params![now, local_device_id, deleted_norm],
            )?;
            stats.applied_entries += affected;
        }
    }

    Ok(stats)
}

// ============================================================================
// Conflict Password Preservation Helper
// ============================================================================

// ----------------------------------------------------------------------------
// 4. preserve_conflicting_passwords
// - Decrypts winner and loser payloads transiently and appends differing concealed
//   values from the losing branch into `winner.password_history`.
//
// Args:
//   - master_key: 32-byte vault master key.
//   - winner_blob: AEAD ciphertext of the winning entry version.
//   - loser_blob: AEAD ciphertext of the losing entry version.
//   - loser_updated_at: Timestamp recorded for preserved password history entries.
//
// Return:
//   - Result<Option<(Vec<u8>, usize)>, SyncError>: Re-encrypted winner blob and preserved count,
//     or None if no new concealed values differed.
// ----------------------------------------------------------------------------
fn preserve_conflicting_passwords(
    master_key: &[u8; 32],
    winner_blob: &[u8],
    loser_blob: &[u8],
    loser_updated_at: i64,
) -> Result<Option<(Vec<u8>, usize)>, SyncError> {
    let winner_bytes = cipher::decrypt(master_key, winner_blob)?;
    let loser_bytes = cipher::decrypt(master_key, loser_blob)?;

    let mut winner_payload: VaultItemPayload = serde_json::from_slice(&winner_bytes)
        .map_err(|e| SyncError::InvalidFormat(format!("Winner payload parse failed: {}", e)))?;
    let loser_payload: VaultItemPayload = serde_json::from_slice(&loser_bytes)
        .map_err(|e| SyncError::InvalidFormat(format!("Loser payload parse failed: {}", e)))?;

    let winner_concealed_vals: HashSet<&str> = winner_payload
        .fields
        .iter()
        .filter(|f| f.field_type == FieldType::Concealed && !f.value.is_empty())
        .map(|f| f.value.as_str())
        .collect();

    let mut new_history_items: Vec<PasswordHistoryItem> = Vec::new();
    let mut preserved = 0usize;

    for lf in &loser_payload.fields {
        if lf.field_type != FieldType::Concealed || lf.value.is_empty() {
            continue;
        }
        if winner_concealed_vals.contains(lf.value.as_str()) {
            continue;
        }
        let already_in_history = winner_payload
            .password_history
            .iter()
            .chain(new_history_items.iter())
            .any(|h| h.value == lf.value);
        if !already_in_history {
            new_history_items.push(PasswordHistoryItem {
                field_label: lf.label.clone(),
                value: lf.value.clone(),
                changed_at: loser_updated_at,
            });
            preserved += 1;
        }
    }

    for lh in &loser_payload.password_history {
        if lh.value.is_empty() || winner_concealed_vals.contains(lh.value.as_str()) {
            continue;
        }
        let already_in_history = winner_payload
            .password_history
            .iter()
            .chain(new_history_items.iter())
            .any(|h| h.value == lh.value);
        if !already_in_history {
            new_history_items.push(lh.clone());
        }
    }

    if new_history_items.is_empty() {
        return Ok(None);
    }

    winner_payload.password_history.extend(new_history_items);
    winner_payload
        .password_history
        .sort_by_key(|item| std::cmp::Reverse(item.changed_at));
    winner_payload
        .password_history
        .truncate(MAX_PASSWORD_HISTORY_ITEMS);

    let reserialized = Zeroizing::new(
        serde_json::to_vec(&winner_payload)
            .map_err(|e| SyncError::InvalidFormat(format!("Winner payload serialize failed: {}", e)))?,
    );
    let reencrypted = cipher::encrypt(master_key, &reserialized)?;

    Ok(Some((reencrypted, preserved)))
}
