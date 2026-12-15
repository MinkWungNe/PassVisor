// ============================================================================
// File: health.rs
// Description: Streaming zero-plaintext-retention Vault Health audit engine and
//              strict opt-in HaveIBeenPwned k-Anonymity breach checker.
// ============================================================================

use std::collections::{BTreeMap, HashMap};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

use crate::crypto::{
    calculate_password_entropy, cipher, parse_hibp_range_count, sha1_hex_split,
    EphemeralReuseHasher, WEAK_PASSWORD_ENTROPY_THRESHOLD,
};
use crate::models::{FieldType, VaultItemPayload};
use super::error::DbError;

pub const STALE_PASSWORD_THRESHOLD_SECS: i64 = 180 * 24 * 60 * 60;
pub const HIBP_RANGE_BASE_URL: &str = "https://api.pwnedpasswords.com/range/";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct VaultHealthItem {
    pub entry_id: String,
    pub entry_title: String,
    pub entry_category: String,
    pub field_label: Option<String>,
    pub entropy: Option<u32>,
    pub reuse_group_size: Option<usize>,
    pub age_days: Option<u64>,
    pub breach_count: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct VaultHealthReport {
    pub score: u8,
    pub total_entries: usize,
    pub login_entries: usize,
    pub passwords_analyzed: usize,
    pub weak: Vec<VaultHealthItem>,
    pub reused: Vec<VaultHealthItem>,
    pub stale: Vec<VaultHealthItem>,
    pub missing_2fa: Vec<VaultHealthItem>,
    pub analyzed_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct BreachCheckReport {
    pub checked_passwords: usize,
    pub unique_prefixes_queried: usize,
    pub breached: Vec<VaultHealthItem>,
    pub checked_at: i64,
}

struct ReuseCandidate {
    entry_id: String,
    entry_title: String,
    entry_category: String,
    field_label: String,
}

#[derive(Zeroize, ZeroizeOnDrop)]
struct BreachCandidate {
    #[zeroize(skip)]
    entry_id: String,
    #[zeroize(skip)]
    entry_title: String,
    #[zeroize(skip)]
    entry_category: String,
    #[zeroize(skip)]
    field_label: String,
    suffix35: String,
}

fn current_unix_timestamp() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

fn base_health_item(
    entry_id: &str,
    entry_title: &str,
    entry_category: &str,
    field_label: Option<String>,
) -> VaultHealthItem {
    VaultHealthItem {
        entry_id: entry_id.to_string(),
        entry_title: entry_title.to_string(),
        entry_category: entry_category.to_string(),
        field_label,
        entropy: None,
        reuse_group_size: None,
        age_days: None,
        breach_count: None,
    }
}

// ----------------------------------------------------------------------------
// 1. analyze_vault_health
// - Streams active vault entries row by row, zeroizing decrypted payloads per
//   iteration, and evaluates weak, reused, stale, and missing-2FA risks.
//
// Args:
//   - conn: Open SQLite connection.
//   - master_key: Active 32-byte vault decryption key.
//
// Return:
//   - Result<VaultHealthReport, DbError>: Aggregated offline security report.
// ----------------------------------------------------------------------------
pub fn analyze_vault_health(
    conn: &Connection,
    master_key: &[u8; 32],
) -> Result<VaultHealthReport, DbError> {
    let now = current_unix_timestamp();
    let reuse_hasher = EphemeralReuseHasher::new();

    let mut stmt = conn.prepare(
        "SELECT id, title, category, encrypted_data, updated_at
         FROM entries
         WHERE deleted_at IS NULL
         ORDER BY updated_at DESC",
    )?;

    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, Vec<u8>>(3)?,
            row.get::<_, i64>(4)?,
        ))
    })?;

    let mut total_entries = 0usize;
    let mut login_entries = 0usize;
    let mut passwords_analyzed = 0usize;
    let mut weak = Vec::new();
    let mut stale = Vec::new();
    let mut missing_2fa = Vec::new();
    let mut reuse_buckets: HashMap<[u8; 32], Vec<ReuseCandidate>> = HashMap::new();

    for row in rows {
        let (entry_id, entry_title, entry_category, encrypted_data, updated_at) = row?;

        if entry_category.eq_ignore_ascii_case("totp") {
            continue;
        }

        total_entries += 1;
        let is_login = entry_category.eq_ignore_ascii_case("login");
        let is_card = entry_category.eq_ignore_ascii_case("card");

        // Step 1. Decrypt single row inside inner scope so plaintext drops immediately per iteration
        let decrypted_bytes: Zeroizing<Vec<u8>> = cipher::decrypt(master_key, &encrypted_data)?;
        let payload: VaultItemPayload = serde_json::from_slice(&decrypted_bytes)?;

        let mut has_concealed_password = false;
        let mut has_totp = false;

        for field in &payload.fields {
            if field.field_type == FieldType::Totp && !field.value.trim().is_empty() {
                has_totp = true;
            }
            if !is_card && field.field_type == FieldType::Concealed && !field.value.is_empty() {
                has_concealed_password = true;
                passwords_analyzed += 1;

                let entropy = calculate_password_entropy(&field.value);
                if entropy < WEAK_PASSWORD_ENTROPY_THRESHOLD {
                    let mut item = base_health_item(
                        &entry_id,
                        &entry_title,
                        &entry_category,
                        Some(field.label.clone()),
                    );
                    item.entropy = Some(entropy);
                    weak.push(item);
                }

                let tag = reuse_hasher.fingerprint(&field.value);
                reuse_buckets.entry(tag).or_default().push(ReuseCandidate {
                    entry_id: entry_id.clone(),
                    entry_title: entry_title.clone(),
                    entry_category: entry_category.clone(),
                    field_label: field.label.clone(),
                });
            }
        }

        if is_login {
            login_entries += 1;
            if !has_totp {
                missing_2fa.push(base_health_item(&entry_id, &entry_title, &entry_category, None));
            }
            if has_concealed_password {
                let pwd_ts = payload.password_updated_at.unwrap_or(updated_at);
                let age_secs = now.saturating_sub(pwd_ts);
                if age_secs >= STALE_PASSWORD_THRESHOLD_SECS {
                    let mut item =
                        base_health_item(&entry_id, &entry_title, &entry_category, None);
                    item.age_days = Some((age_secs / 86_400) as u64);
                    stale.push(item);
                }
            }
        }
    }

    // Step 2. Emit reused password findings from ephemeral HMAC buckets
    let mut reused = Vec::new();
    for (_tag, group) in reuse_buckets {
        if group.len() < 2 {
            continue;
        }
        let group_size = group.len();
        for cand in group {
            let mut item = base_health_item(
                &cand.entry_id,
                &cand.entry_title,
                &cand.entry_category,
                Some(cand.field_label),
            );
            item.reuse_group_size = Some(group_size);
            reused.push(item);
        }
    }
    reused.sort_by(|a, b| {
        a.entry_title
            .to_lowercase()
            .cmp(&b.entry_title.to_lowercase())
            .then_with(|| a.field_label.cmp(&b.field_label))
    });

    // Step 3. Compute overall vault health score (0..100)
    let score = if passwords_analyzed == 0 && login_entries == 0 {
        100
    } else {
        let weak_pen = (weak.len() * 12).min(40);
        let reused_pen = (reused.len() * 10).min(35);
        let stale_pen = (stale.len() * 4).min(15);
        let totp_pen = (missing_2fa.len() * 3).min(10);
        100usize.saturating_sub(weak_pen + reused_pen + stale_pen + totp_pen) as u8
    };

    Ok(VaultHealthReport {
        score,
        total_entries,
        login_entries,
        passwords_analyzed,
        weak,
        reused,
        stale,
        missing_2fa,
        analyzed_at: now,
    })
}

// ----------------------------------------------------------------------------
// 2. check_vault_breaches_with_fetcher
// - Performs k-Anonymity HIBP range lookup using an injected prefix fetcher,
//   transmitting only 5-character SHA-1 prefixes and matching suffixes locally.
//
// Args:
//   - conn: Open SQLite connection.
//   - master_key: Active 32-byte vault decryption key.
//   - fetch_range: Closure fetching `/range/{prefix5}` text for a 5-char prefix.
//
// Return:
//   - Result<BreachCheckReport, DbError>: Matched breached entries and query stats.
// ----------------------------------------------------------------------------
pub fn check_vault_breaches_with_fetcher<F>(
    conn: &Connection,
    master_key: &[u8; 32],
    mut fetch_range: F,
) -> Result<BreachCheckReport, DbError>
where
    F: FnMut(&str) -> Result<String, String>,
{
    let mut stmt = conn.prepare(
        "SELECT id, title, category, encrypted_data
         FROM entries
         WHERE deleted_at IS NULL
         ORDER BY updated_at DESC",
    )?;

    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, Vec<u8>>(3)?,
        ))
    })?;

    let mut checked_passwords = 0usize;
    let mut prefix_groups: BTreeMap<String, Vec<BreachCandidate>> = BTreeMap::new();

    for row in rows {
        let (entry_id, entry_title, entry_category, encrypted_data) = row?;
        if entry_category.eq_ignore_ascii_case("totp")
            || entry_category.eq_ignore_ascii_case("card")
        {
            continue;
        }

        let decrypted_bytes: Zeroizing<Vec<u8>> = cipher::decrypt(master_key, &encrypted_data)?;
        let payload: VaultItemPayload = serde_json::from_slice(&decrypted_bytes)?;

        for field in &payload.fields {
            if field.field_type == FieldType::Concealed && !field.value.is_empty() {
                checked_passwords += 1;
                let (prefix5, suffix35) = sha1_hex_split(&field.value);
                prefix_groups.entry(prefix5).or_default().push(BreachCandidate {
                    entry_id: entry_id.clone(),
                    entry_title: entry_title.clone(),
                    entry_category: entry_category.clone(),
                    field_label: field.label.clone(),
                    suffix35: (*suffix35).clone(),
                });
            }
        }
    }

    let unique_prefixes_queried = prefix_groups.len();
    let mut breached = Vec::new();

    for (prefix5, candidates) in prefix_groups {
        if prefix5.len() != 5 || !prefix5.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(DbError::InvalidOperation(
                "Invalid SHA-1 prefix generated during breach check.".to_string(),
            ));
        }

        let body = fetch_range(&prefix5)
            .map_err(|err| DbError::InvalidOperation(format!("NETWORK_ERROR: {}", err)))?;

        for cand in candidates {
            let count = parse_hibp_range_count(&body, &cand.suffix35);
            if count > 0 {
                let mut item = base_health_item(
                    &cand.entry_id,
                    &cand.entry_title,
                    &cand.entry_category,
                    Some(cand.field_label.clone()),
                );
                item.breach_count = Some(count);
                breached.push(item);
            }
        }
    }

    Ok(BreachCheckReport {
        checked_passwords,
        unique_prefixes_queried,
        breached,
        checked_at: current_unix_timestamp(),
    })
}

// ----------------------------------------------------------------------------
// 3. check_vault_breaches
// - Executes strict opt-in HaveIBeenPwned k-Anonymity check over TLS from Rust.
//
// Args:
//   - conn: Open SQLite connection.
//   - master_key: Active 32-byte vault decryption key.
//
// Return:
//   - Result<BreachCheckReport, DbError>: Matched breached entries or NETWORK_ERROR.
// ----------------------------------------------------------------------------
pub fn check_vault_breaches(
    conn: &Connection,
    master_key: &[u8; 32],
) -> Result<BreachCheckReport, DbError> {
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(10))
        .build();

    check_vault_breaches_with_fetcher(conn, master_key, |prefix5| {
        let url = format!("{}{}", HIBP_RANGE_BASE_URL, prefix5);
        let resp = agent
            .get(&url)
            .set("Add-Padding", "true")
            .set("User-Agent", "PassVisor-SecurityAudit")
            .call()
            .map_err(|e| e.to_string())?;
        resp.into_string().map_err(|e| e.to_string())
    })
}
