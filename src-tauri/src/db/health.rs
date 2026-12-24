// ============================================================================
// File: health.rs
// Description: Streaming zero-plaintext-retention Vault Health audit engine and
//              strict opt-in HaveIBeenPwned k-Anonymity breach checker.
// ============================================================================

use std::collections::{BTreeMap, HashMap};
use std::time::Duration;

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

use crate::crypto::{
    calculate_password_entropy, cipher, parse_hibp_range_count, sha1_hex_split,
    EphemeralReuseHasher, WEAK_PASSWORD_ENTROPY_THRESHOLD,
};
use crate::models::{FieldType, VaultItemPayload};
use crate::util::unix_now_secs as current_unix_timestamp;
use super::error::DbError;

pub const STALE_PASSWORD_THRESHOLD_SECS: i64 = 180 * 24 * 60 * 60;
pub const EXPIRING_SOON_DAYS: i64 = 30;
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub days_until_expiry: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expiry_date: Option<String>,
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
    #[serde(default)]
    pub expiring_soon: Vec<VaultHealthItem>,
    #[serde(default)]
    pub expired: Vec<VaultHealthItem>,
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
        days_until_expiry: None,
        expiry_date: None,
    }
}

fn is_leap_year(year: i64) -> bool {
    (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0)
}

fn days_in_month(year: i64, month: u32) -> u32 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => if is_leap_year(year) { 29 } else { 28 },
        _ => 0,
    }
}

/// Converts a proleptic Gregorian civil date to Unix days since 1970-01-01 (Howard Hinnant algorithm).
fn days_from_civil(year: i64, month: u32, day: u32) -> i64 {
    let y = year - if month <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = (y - era * 400) as u64;
    let m = month as u64;
    let d = day as u64;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe as i64 - 719_468
}

/// Parses `YYYY-MM-DD`, or (when `allow_month_year` is true) `MM/YY` / `MM/YYYY` / `YYYY-MM`,
/// returning end-of-day UTC Unix seconds.
pub fn parse_expiry_timestamp(raw: &str, allow_month_year: bool) -> Option<i64> {
    let s = raw.trim();
    if s.is_empty() {
        return None;
    }

    // YYYY-MM-DD
    let dash_parts: Vec<&str> = s.split('-').collect();
    if dash_parts.len() == 3 {
        let y: i64 = dash_parts[0].parse().ok()?;
        let m: u32 = dash_parts[1].parse().ok()?;
        let d: u32 = dash_parts[2].parse().ok()?;
        if (1970..=2999).contains(&y) && (1..=12).contains(&m) && d >= 1 && d <= days_in_month(y, m) {
            return Some(days_from_civil(y, m, d) * 86_400 + 86_399);
        }
        return None;
    }

    if allow_month_year {
        // MM/YY or MM/YYYY
        let slash_parts: Vec<&str> = s.split('/').collect();
        if slash_parts.len() == 2 {
            let m: u32 = slash_parts[0].trim().parse().ok()?;
            let raw_y = slash_parts[1].trim();
            let y: i64 = if raw_y.len() == 2 {
                2000 + raw_y.parse::<i64>().ok()?
            } else if raw_y.len() == 4 {
                raw_y.parse::<i64>().ok()?
            } else {
                return None;
            };
            if (1970..=2999).contains(&y) && (1..=12).contains(&m) {
                let last_day = days_in_month(y, m);
                return Some(days_from_civil(y, m, last_day) * 86_400 + 86_399);
            }
        }
        // YYYY-MM
        if dash_parts.len() == 2 {
            let y: i64 = dash_parts[0].parse().ok()?;
            let m: u32 = dash_parts[1].parse().ok()?;
            if (1970..=2999).contains(&y) && (1..=12).contains(&m) {
                let last_day = days_in_month(y, m);
                return Some(days_from_civil(y, m, last_day) * 86_400 + 86_399);
            }
        }
    }

    None
}

fn is_non_expiry_date_label(label: &str) -> bool {
    let l = label.to_lowercase();
    let mentions_expiry = l.contains("exp") || l.contains("hết hạn") || l.contains("renew") || l.contains("gia hạn");
    if mentions_expiry {
        return false;
    }
    l.contains("birth")
        || l.contains("dob")
        || l.contains("ngày sinh")
        || l.contains("issue")
        || l.contains("ngày cấp")
        || l.contains("created")
        || l.contains("start")
}

fn is_card_expiry_label(label: &str) -> bool {
    let l = label.to_lowercase();
    l.contains("exp") || l.contains("hết hạn")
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
    let mut expiring_soon = Vec::new();
    let mut expired = Vec::new();
    let mut reuse_buckets: HashMap<[u8; 32], Vec<ReuseCandidate>> = HashMap::new();

    for row in rows {
        let (entry_id, entry_title, entry_category, encrypted_data, updated_at) = row?;

        if entry_category.eq_ignore_ascii_case("totp") {
            continue;
        }

        total_entries += 1;

        // Step 1. Decrypt single row inside inner scope so plaintext drops immediately per iteration
        let decrypted_bytes: Zeroizing<Vec<u8>> = cipher::decrypt(master_key, &encrypted_data)?;
        let payload: VaultItemPayload = serde_json::from_slice(&decrypted_bytes)?;

        let effective_tpl = crate::models::entry::resolve_entry_template(
            payload.template.as_deref(),
            &entry_category,
        );
        let is_login = effective_tpl == "login";
        let is_card = effective_tpl == "card";

        let mut has_concealed_password = false;
        let mut has_totp = false;

        for field in &payload.fields {
            if field.field_type == FieldType::Totp && !field.value.trim().is_empty() {
                has_totp = true;
            }
            let check_expiry = (field.field_type == FieldType::Date && !is_non_expiry_date_label(&field.label))
                || (is_card && field.field_type == FieldType::Text && is_card_expiry_label(&field.label));
            if check_expiry && !field.value.trim().is_empty() {
                if let Some(expiry_ts) = parse_expiry_timestamp(&field.value, is_card || field.field_type == FieldType::Date) {
                    let delta_secs = expiry_ts - now;
                    let days_left = if delta_secs < 0 {
                        // Negative floor division so even 1 second past expiry is <= -1 day or 0
                        (delta_secs - 86_399) / 86_400
                    } else {
                        delta_secs / 86_400
                    };
                    if delta_secs < 0 {
                        let mut item = base_health_item(
                            &entry_id,
                            &entry_title,
                            &entry_category,
                            Some(field.label.clone()),
                        );
                        item.days_until_expiry = Some(days_left);
                        item.expiry_date = Some(field.value.trim().to_string());
                        expired.push(item);
                    } else if days_left <= EXPIRING_SOON_DAYS {
                        let mut item = base_health_item(
                            &entry_id,
                            &entry_title,
                            &entry_category,
                            Some(field.label.clone()),
                        );
                        item.days_until_expiry = Some(days_left);
                        item.expiry_date = Some(field.value.trim().to_string());
                        expiring_soon.push(item);
                    }
                }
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

    // Step 3. Sort expiration findings by urgency (most overdue / soonest first)
    expired.sort_by_key(|i| i.days_until_expiry.unwrap_or(0));
    expiring_soon.sort_by_key(|i| i.days_until_expiry.unwrap_or(i64::MAX));

    // Step 4. Compute overall vault health score (0..100)
    let score = if passwords_analyzed == 0
        && login_entries == 0
        && expired.is_empty()
        && expiring_soon.is_empty()
    {
        100
    } else {
        let weak_pen = (weak.len() * 12).min(40);
        let reused_pen = (reused.len() * 10).min(35);
        let stale_pen = (stale.len() * 4).min(15);
        let totp_pen = (missing_2fa.len() * 3).min(10);
        let expired_pen = (expired.len() * 6).min(15);
        let expiring_pen = (expiring_soon.len() * 3).min(10);
        100usize.saturating_sub(weak_pen + reused_pen + stale_pen + totp_pen + expired_pen + expiring_pen) as u8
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
        expiring_soon,
        expired,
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
