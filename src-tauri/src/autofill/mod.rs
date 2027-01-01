// ============================================================================
// File: mod.rs
// Description: Zero-knowledge Android Autofill matching engine enforcing strict
//              eTLD+1 domain isolation, anti-downgrade HTTPS checks, normalized
//              android_packages matching, and streaming single-row decryption.
// ============================================================================

#[cfg(target_os = "android")]
pub mod jni_bridge;

use std::net::IpAddr;
use std::time::Duration;

use rusqlite::{Connection, OptionalExtension};
use serde::Serialize;
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

use crate::biometric::key_alias_for_vault;
use crate::crypto::{cipher, kdf, totp, CryptoError};
use crate::db::{self, DbError};
use crate::models::{FieldType, VaultItemPayload};

/// Common multi-label public suffixes and multi-tenant hosting suffixes requiring eTLD+1 separation.
const MULTI_LABEL_PUBLIC_SUFFIXES: &[&str] = &[
    // Country-code 2nd-level TLDs
    "co.uk", "org.uk", "ac.uk", "gov.uk", "me.uk", "net.uk",
    "com.vn", "net.vn", "org.vn", "edu.vn", "gov.vn", "info.vn", "biz.vn",
    "com.au", "net.au", "org.au", "edu.au", "gov.au",
    "co.jp", "ne.jp", "or.jp", "ac.jp", "go.jp",
    "co.kr", "ne.kr", "or.kr",
    "com.cn", "net.cn", "org.cn", "gov.cn", "edu.cn",
    "com.hk", "org.hk", "edu.hk",
    "com.tw", "org.tw", "net.tw",
    "com.sg", "org.sg", "edu.sg",
    "com.br", "net.br", "org.br",
    "co.in", "net.in", "org.in", "firm.in",
    "co.id", "or.id", "web.id",
    "co.nz", "net.nz", "org.nz",
    "co.za", "org.za", "net.za",
    "com.mx", "com.tr", "com.my", "com.ph", "com.ar", "com.co", "com.pe", "com.ua",
    "com.pl", "com.es", "co.th", "in.th",
    // Multi-tenant hosting platforms (isolate tenant subdomains)
    "github.io", "gitlab.io", "pages.dev", "workers.dev", "vercel.app",
    "netlify.app", "herokuapp.com", "appspot.com", "firebaseapp.com", "web.app",
    "azurewebsites.net", "cloudfront.net", "s3.amazonaws.com", "onrender.com",
    "fly.dev", "railway.app", "glitch.me",
];

const KNOWN_BROWSER_PACKAGES: &[&str] = &[
    "com.android.chrome",
    "com.chrome.beta",
    "com.chrome.dev",
    "com.chrome.canary",
    "org.mozilla.firefox",
    "org.mozilla.fenix",
    "org.mozilla.focus",
    "com.brave.browser",
    "com.microsoft.emmx",
    "com.sec.android.app.sbrowser",
    "com.opera.browser",
    "com.opera.mini.native",
    "com.duckduckgo.mobile.android",
    "com.vivaldi.browser",
    "com.kiwibrowser.browser",
    "com.ucmobile.intl",
];

/// Parsed URL host and optional lowercase scheme.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedUrl {
    pub scheme: Option<String>,
    pub host: String,
}

/// Decrypted autofill credential candidate held only briefly in zeroizing memory.
#[derive(Clone, Serialize, Zeroize, ZeroizeOnDrop)]
pub struct AutofillCredential {
    #[zeroize(skip)]
    pub entry_id: String,

    pub title: String,
    pub username: String,
    pub password: String,
    pub totp_code: Option<String>,

    #[zeroize(skip)]
    pub match_reason: String,

    #[zeroize(skip)]
    pub is_favorite: bool,

    #[zeroize(skip)]
    pub updated_at: i64,
}

impl std::fmt::Debug for AutofillCredential {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AutofillCredential")
            .field("entry_id", &self.entry_id)
            .field("title", &self.title)
            .field("username", &self.username)
            .field("password", &"[REDACTED]")
            .field("has_totp", &self.totp_code.is_some())
            .field("match_reason", &self.match_reason)
            .finish()
    }
}

/// Errors produced when unlocking/querying the vault for Android Autofill.
#[derive(Debug, thiserror::Error)]
pub enum AutofillError {
    #[error("Vault is not initialized yet")]
    VaultUninitialized,

    #[error("Invalid master password")]
    InvalidPassword,

    #[error("Invalid master key")]
    InvalidKey,

    #[error("Database error: {0}")]
    Database(String),
}

impl From<DbError> for AutofillError {
    fn from(err: DbError) -> Self {
        match err {
            DbError::VaultUninitialized => Self::VaultUninitialized,
            DbError::InvalidMasterPassword => Self::InvalidPassword,
            DbError::CryptoError(CryptoError::DecryptionFailed) => Self::InvalidKey,
            other => Self::Database(other.to_string()),
        }
    }
}

// ----------------------------------------------------------------------------
// 1. parse_url_host_and_scheme
// - Parses a raw URL or bare hostname into lowercase scheme and normalized host,
//   stripping userinfo, ports, paths, queries, fragments, and trailing dots.
// ----------------------------------------------------------------------------
pub fn parse_url_host_and_scheme(raw: &str) -> Option<ParsedUrl> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().any(char::is_whitespace) {
        return None;
    }

    let (scheme, after_scheme) = if let Some(idx) = trimmed.find("://") {
        let s = trimmed[..idx].to_ascii_lowercase();
        if s.is_empty() || !s.chars().all(|c| c.is_ascii_alphanumeric() || c == '+' || c == '-' || c == '.') {
            return None;
        }
        (Some(s), &trimmed[idx + 3..])
    } else {
        (None, trimmed)
    };

    // Strip path, query, and fragment
    let authority = after_scheme
        .split(['/', '?', '#'])
        .next()
        .unwrap_or("")
        .trim();
    if authority.is_empty() {
        return None;
    }

    // Strip optional userinfo (`user:pass@`)
    let host_port = authority.rsplit('@').next().unwrap_or("");
    if host_port.is_empty() {
        return None;
    }

    // Handle bracketed IPv6 literals `[::1]:8080`
    let host_raw = if let Some(rest) = host_port.strip_prefix('[') {
        let end_bracket = rest.find(']')?;
        &rest[..end_bracket]
    } else if host_port.matches(':').count() == 1 {
        host_port.split(':').next().unwrap_or("")
    } else {
        // Raw unbracketed IPv6 address (multiple colons) or bare host
        host_port
    };

    let host = host_raw.trim_end_matches('.').to_ascii_lowercase();
    if host.is_empty() {
        return None;
    }

    // Reject control characters or unexpected punctuation outside DNS / IP chars
    if host.parse::<IpAddr>().is_err()
        && !host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.')
    {
        return None;
    }

    Some(ParsedUrl { scheme, host })
}

// ----------------------------------------------------------------------------
// 2. is_loopback_host
// - Returns true for localhost and IPv4/IPv6 loopback addresses.
// ----------------------------------------------------------------------------
fn is_loopback_host(host: &str) -> bool {
    if host == "localhost" {
        return true;
    }
    match host.parse::<IpAddr>() {
        Ok(ip) => ip.is_loopback(),
        Err(_) => false,
    }
}

// ----------------------------------------------------------------------------
// 3. extract_etld_plus_one
// - Extracts the registrable domain (eTLD+1) for strict cross-site isolation.
//   IP addresses and `localhost` are returned verbatim as exact host identifiers.
// ----------------------------------------------------------------------------
pub fn extract_etld_plus_one(host: &str) -> Option<String> {
    let normalized = host.trim().trim_end_matches('.').to_ascii_lowercase();
    if normalized.is_empty() {
        return None;
    }

    if normalized == "localhost" || normalized.parse::<IpAddr>().is_ok() {
        return Some(normalized);
    }

    let labels: Vec<&str> = normalized.split('.').collect();
    if labels.len() < 2 || labels.iter().any(|l| l.is_empty()) {
        return None;
    }

    // Check known 2-label public suffixes (requires at least 3 labels to form eTLD+1)
    let tail2 = format!("{}.{}", labels[labels.len() - 2], labels[labels.len() - 1]);
    if MULTI_LABEL_PUBLIC_SUFFIXES.contains(&tail2.as_str()) {
        if labels.len() < 3 {
            return None;
        }
        return Some(format!(
            "{}.{}.{}",
            labels[labels.len() - 3],
            labels[labels.len() - 2],
            labels[labels.len() - 1]
        ));
    }

    Some(tail2)
}

// ----------------------------------------------------------------------------
// 4. domains_match
// - Compares a saved URL/domain against an Android Autofill request domain,
//   enforcing eTLD+1 equivalence and HTTPS anti-downgrade protection.
// ----------------------------------------------------------------------------
pub fn domains_match(saved_url: &str, request_domain: &str, request_scheme: Option<&str>) -> bool {
    let Some(saved) = parse_url_host_and_scheme(saved_url) else {
        return false;
    };
    let Some(req) = parse_url_host_and_scheme(request_domain) else {
        return false;
    };

    let effective_req_scheme = request_scheme
        .map(|s| s.trim().to_ascii_lowercase())
        .or_else(|| req.scheme.clone());

    // Anti-downgrade: never autofill an HTTPS or default-HTTPS saved credential onto plaintext HTTP,
    // except for explicit `http://` saved entries or loopback development hosts.
    if matches!(effective_req_scheme.as_deref(), Some("http"))
        && !is_loopback_host(&req.host)
        && saved.scheme.as_deref() != Some("http")
    {
        return false;
    }

    // If saved URL specifies a non-web scheme (e.g., ftp), ignore unless exact scheme matches
    if let Some(ref s_scheme) = saved.scheme {
        if s_scheme != "http" && s_scheme != "https" {
            return effective_req_scheme.as_deref() == Some(s_scheme.as_str())
                && saved.host == req.host;
        }
    }

    // Direct IP or localhost requires exact host equality
    if saved.host.parse::<IpAddr>().is_ok()
        || req.host.parse::<IpAddr>().is_ok()
        || saved.host == "localhost"
        || req.host == "localhost"
    {
        return saved.host == req.host;
    }

    match (
        extract_etld_plus_one(&saved.host),
        extract_etld_plus_one(&req.host),
    ) {
        (Some(a), Some(b)) => a == b,
        _ => false,
    }
}

// ----------------------------------------------------------------------------
// 5. normalize_android_package / is_known_browser_package / packages_match
// - Validates and matches Android application package identifiers.
// ----------------------------------------------------------------------------
pub fn normalize_android_package(raw: &str) -> Option<String> {
    let trimmed = raw.trim().to_ascii_lowercase();
    if trimmed.is_empty() || trimmed.len() > 255 {
        return None;
    }
    let segments: Vec<&str> = trimmed.split('.').collect();
    if segments.len() < 2 {
        return None;
    }
    for seg in segments {
        let mut chars = seg.chars();
        let first = chars.next()?;
        if !first.is_ascii_alphabetic() {
            return None;
        }
        if !chars.all(|c| c.is_ascii_alphanumeric() || c == '_') {
            return None;
        }
    }
    Some(trimmed)
}

pub fn is_known_browser_package(pkg: &str) -> bool {
    let lower = pkg.trim().to_ascii_lowercase();
    KNOWN_BROWSER_PACKAGES.contains(&lower.as_str())
}

pub fn packages_match(saved_packages: &[String], request_package: &str) -> bool {
    let Some(req_norm) = normalize_android_package(request_package) else {
        return false;
    };
    saved_packages.iter().any(|p| {
        normalize_android_package(p)
            .map(|norm| norm == req_norm)
            .unwrap_or(false)
    })
}

fn is_username_label(label: &str) -> bool {
    let lower = label.to_ascii_lowercase();
    lower.contains("user")
        || lower.contains("email")
        || lower.contains("mail")
        || lower.contains("login")
        || lower.contains("account")
        || lower.contains("phone")
        || lower.contains("tài khoản")
        || lower.contains("đăng nhập")
}

fn build_credential_from_payload(
    entry_id: String,
    title: String,
    is_favorite: bool,
    updated_at: i64,
    payload: &VaultItemPayload,
    match_reason: &str,
) -> Option<AutofillCredential> {
    let password = payload
        .fields
        .iter()
        .find(|f| f.field_type == FieldType::Concealed && !f.value.is_empty())
        .map(|f| f.value.clone())
        .unwrap_or_default();

    let username = payload
        .fields
        .iter()
        .find(|f| {
            f.field_type == FieldType::Text && !f.value.is_empty() && is_username_label(&f.label)
        })
        .or_else(|| {
            payload
                .fields
                .iter()
                .find(|f| f.field_type == FieldType::Text && !f.value.is_empty())
        })
        .map(|f| f.value.clone())
        .unwrap_or_default();

    if username.is_empty() && password.is_empty() {
        return None;
    }

    let totp_code = payload
        .fields
        .iter()
        .find(|f| f.field_type == FieldType::Totp && !f.value.trim().is_empty())
        .and_then(|f| totp::parse_totp_input(&f.value).and_then(|cfg| totp::generate_totp_now(&cfg)).ok())
        .map(|res| res.code);

    Some(AutofillCredential {
        entry_id,
        title,
        username,
        password,
        totp_code,
        match_reason: match_reason.to_string(),
        is_favorite,
        updated_at,
    })
}

// ----------------------------------------------------------------------------
// 6. find_autofill_matches
// - Streams non-trashed vault entries, decrypts each row transiently, and collects
//   entries matching `web_domain` (eTLD+1 + anti-downgrade) or `package_name`.
// ----------------------------------------------------------------------------
pub fn find_autofill_matches(
    conn: &Connection,
    master_key: &[u8; 32],
    web_domain: Option<&str>,
    web_scheme: Option<&str>,
    package_name: Option<&str>,
) -> Result<Vec<AutofillCredential>, DbError> {
    let req_domain = web_domain.map(str::trim).filter(|s| !s.is_empty());
    let req_pkg = package_name.map(str::trim).filter(|s| !s.is_empty());
    if req_domain.is_none() && req_pkg.is_none() {
        return Ok(Vec::new());
    }

    // Never match a browser's own package name when web domain is provided (prevents cross-site leak)
    let allow_pkg_match = match (req_pkg, req_domain) {
        (Some(pkg), Some(_)) => !is_known_browser_package(pkg),
        (Some(_), None) => true,
        _ => false,
    };

    let mut stmt = conn.prepare(
        "SELECT id, title, is_favorite, encrypted_data, updated_at
         FROM entries
         WHERE deleted_at IS NULL
           AND purged_at IS NULL
           AND LOWER(category) NOT IN ('card', 'totp')
         ORDER BY is_favorite DESC, updated_at DESC",
    )?;

    let mut rows = stmt.query([])?;
    let mut matches: Vec<AutofillCredential> = Vec::new();

    while let Some(row) = rows.next()? {
        let id: String = row.get(0)?;
        let title: String = row.get(1)?;
        let is_favorite = row.get::<_, i64>(2)? == 1;
        let encrypted_data: Vec<u8> = row.get(3)?;
        let updated_at: i64 = row.get(4)?;

        let decrypted = cipher::decrypt(master_key, &encrypted_data)?;
        let payload: VaultItemPayload = serde_json::from_slice(&decrypted)?;

        let domain_hit = req_domain
            .map(|domain| {
                payload.fields.iter().any(|f| {
                    f.field_type == FieldType::Url
                        && !f.value.trim().is_empty()
                        && domains_match(&f.value, domain, web_scheme)
                })
            })
            .unwrap_or(false);

        let pkg_hit = if allow_pkg_match {
            req_pkg
                .map(|pkg| packages_match(&payload.android_packages, pkg))
                .unwrap_or(false)
        } else {
            false
        };

        if !domain_hit && !pkg_hit {
            continue;
        }

        let reason = if pkg_hit { "package" } else { "domain" };
        if let Some(cred) =
            build_credential_from_payload(id, title, is_favorite, updated_at, &payload, reason)
        {
            matches.push(cred);
        }
    }

    Ok(matches)
}

// ----------------------------------------------------------------------------
// 7. search_autofill_entries
// - Streaming manual search across active entries (title, non-concealed fields,
//   URLs, android_packages, notes) used when users pick a login manually.
// ----------------------------------------------------------------------------
pub fn search_autofill_entries(
    conn: &Connection,
    master_key: &[u8; 32],
    query: &str,
) -> Result<Vec<AutofillCredential>, DbError> {
    let needle = query.trim().to_lowercase();

    let mut stmt = conn.prepare(
        "SELECT id, title, is_favorite, encrypted_data, updated_at
         FROM entries
         WHERE deleted_at IS NULL
           AND purged_at IS NULL
           AND LOWER(category) NOT IN ('card', 'totp')
         ORDER BY is_favorite DESC, updated_at DESC",
    )?;

    let mut rows = stmt.query([])?;
    let mut results: Vec<AutofillCredential> = Vec::new();

    while let Some(row) = rows.next()? {
        let id: String = row.get(0)?;
        let title: String = row.get(1)?;
        let is_favorite = row.get::<_, i64>(2)? == 1;
        let encrypted_data: Vec<u8> = row.get(3)?;
        let updated_at: i64 = row.get(4)?;

        let decrypted = cipher::decrypt(master_key, &encrypted_data)?;
        let payload: VaultItemPayload = serde_json::from_slice(&decrypted)?;

        if !needle.is_empty() {
            let title_match = title.to_lowercase().contains(&needle);
            let pkg_match = payload
                .android_packages
                .iter()
                .any(|p| p.to_lowercase().contains(&needle));
            let field_match = payload.fields.iter().any(|f| {
                !matches!(
                    f.field_type,
                    FieldType::Concealed | FieldType::Pin | FieldType::Totp
                ) && f.value.to_lowercase().contains(&needle)
            });
            let notes_match = payload
                .notes
                .as_deref()
                .map(|n| n.to_lowercase().contains(&needle))
                .unwrap_or(false);

            if !title_match && !pkg_match && !field_match && !notes_match {
                continue;
            }
        }

        if let Some(cred) =
            build_credential_from_payload(id, title, is_favorite, updated_at, &payload, "manual")
        {
            results.push(cred);
            if results.len() >= 30 {
                break;
            }
        }
    }

    Ok(results)
}

fn open_autofill_db(db_path: &str) -> Result<Connection, AutofillError> {
    let conn = Connection::open(db_path).map_err(|e| AutofillError::Database(e.to_string()))?;
    conn.busy_timeout(Duration::from_secs(5))
        .map_err(|e| AutofillError::Database(e.to_string()))?;
    Ok(conn)
}

// ----------------------------------------------------------------------------
// 8. get_android_biometric_slot_info
// - Reads `vault_id` and valid `"android_biometric"` `wrapped_key` directly
//   from the vault SQLite file for AutofillAuthActivity hardware unlock.
// ----------------------------------------------------------------------------
pub fn get_android_biometric_slot_info(
    db_path: &str,
) -> Result<Option<(String, Vec<u8>)>, AutofillError> {
    let conn = open_autofill_db(db_path)?;
    if !db::is_vault_initialized(&conn)? {
        return Err(AutofillError::VaultUninitialized);
    }

    let vault_id: Option<String> = conn
        .query_row("SELECT vault_id FROM vault_meta WHERE id = 1", [], |r| r.get(0))
        .optional()
        .map_err(|e| AutofillError::Database(e.to_string()))?;
    let Some(vault_id) = vault_id else {
        return Err(AutofillError::VaultUninitialized);
    };

    let Some(slot) = db::get_valid_key_slot(&conn, "android_biometric")? else {
        return Ok(None);
    };

    Ok(Some((key_alias_for_vault(&vault_id), slot.wrapped_key)))
}

// ----------------------------------------------------------------------------
// 9. query_autofill_with_raw_key / query_autofill_with_password
// - Headless vault verification and matching entry lookup for Android Autofill.
// ----------------------------------------------------------------------------
pub fn query_autofill_with_raw_key(
    db_path: &str,
    master_key: &[u8; 32],
    web_domain: Option<&str>,
    web_scheme: Option<&str>,
    package_name: Option<&str>,
    manual_query: Option<&str>,
) -> Result<Vec<AutofillCredential>, AutofillError> {
    let conn = open_autofill_db(db_path)?;
    if !db::is_vault_initialized(&conn)? {
        return Err(AutofillError::VaultUninitialized);
    }
    if !db::verify_master_key(&conn, master_key)? {
        return Err(AutofillError::InvalidKey);
    }

    if let Some(q) = manual_query {
        Ok(search_autofill_entries(&conn, master_key, q)?)
    } else {
        Ok(find_autofill_matches(
            &conn,
            master_key,
            web_domain,
            web_scheme,
            package_name,
        )?)
    }
}

pub fn query_autofill_with_password(
    db_path: &str,
    master_password: Zeroizing<String>,
    web_domain: Option<&str>,
    web_scheme: Option<&str>,
    package_name: Option<&str>,
    manual_query: Option<&str>,
) -> Result<Vec<AutofillCredential>, AutofillError> {
    let conn = open_autofill_db(db_path)?;
    if !db::is_vault_initialized(&conn)? {
        return Err(AutofillError::VaultUninitialized);
    }

    let salt = db::get_vault_salt(&conn)?;
    let params = db::get_vault_kdf_params(&conn)?;
    let candidate_key = kdf::derive_key_with_params(master_password, &salt, &params)
        .map_err(|e| AutofillError::Database(e.to_string()))?;

    if !db::verify_master_key(&conn, &candidate_key)? {
        return Err(AutofillError::InvalidPassword);
    }

    if let Some(q) = manual_query {
        Ok(search_autofill_entries(&conn, &candidate_key, q)?)
    } else {
        Ok(find_autofill_matches(
            &conn,
            &candidate_key,
            web_domain,
            web_scheme,
            package_name,
        )?)
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct AutofillSaveOutcome {
    pub entry_id: String,
    pub updated: bool,
}

#[allow(clippy::too_many_arguments)]
fn save_autofill_credential_inner(
    conn: &Connection,
    master_key: &[u8; 32],
    title: &str,
    username: &str,
    password: Zeroizing<String>,
    web_domain: Option<&str>,
    web_scheme: Option<&str>,
    package_name: Option<&str>,
) -> Result<AutofillSaveOutcome, AutofillError> {
    let clean_user = username.trim();
    let clean_title = title.trim();
    let effective_title = if !clean_title.is_empty() {
        clean_title.to_string()
    } else if let Some(domain) = web_domain.map(str::trim).filter(|s| !s.is_empty()) {
        domain.to_string()
    } else if let Some(pkg) = package_name.map(str::trim).filter(|s| !s.is_empty()) {
        pkg.to_string()
    } else {
        "Login".to_string()
    };

    let norm_pkg = package_name
        .and_then(normalize_android_package)
        .filter(|p| !is_known_browser_package(p));

    let formatted_url = web_domain
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|d| {
            if d.contains("://") {
                d.to_string()
            } else {
                let scheme = web_scheme
                    .map(|s| s.trim().to_ascii_lowercase())
                    .filter(|s| s == "http" || s == "https")
                    .unwrap_or_else(|| "https".to_string());
                format!("{}://{}", scheme, d)
            }
        });

    // Check if an existing matching credential has the same username -> update in place
    let existing_matches = find_autofill_matches(conn, master_key, web_domain, web_scheme, package_name)?;
    if let Some(matched) = existing_matches.iter().find(|m| {
        if clean_user.is_empty() {
            existing_matches.len() == 1
        } else {
            m.username.trim().eq_ignore_ascii_case(clean_user)
        }
    }) {
        if let Some(mut entry) = db::get_entry_by_id(conn, master_key, &matched.entry_id)? {
            if let Some(pwd_field) = entry
                .fields
                .iter_mut()
                .find(|f| f.field_type == FieldType::Concealed)
            {
                pwd_field.value = (*password).clone();
            } else {
                entry.fields.push(crate::models::CustomField {
                    id: crate::util::uuid_v4(),
                    label: "Password".to_string(),
                    field_type: FieldType::Concealed,
                    value: (*password).clone(),
                });
            }
            if let Some(ref pkg) = norm_pkg {
                if !entry.android_packages.iter().any(|p| p.eq_ignore_ascii_case(pkg)) {
                    entry.android_packages.push(pkg.clone());
                }
            }
            db::update_entry(conn, master_key, &entry)?;
            return Ok(AutofillSaveOutcome {
                entry_id: entry.id.clone(),
                updated: true,
            });
        }
    }

    let mut fields = Vec::new();
    if !clean_user.is_empty() {
        fields.push(crate::models::CustomField {
            id: crate::util::uuid_v4(),
            label: "Username".to_string(),
            field_type: FieldType::Text,
            value: clean_user.to_string(),
        });
    }
    fields.push(crate::models::CustomField {
        id: crate::util::uuid_v4(),
        label: "Password".to_string(),
        field_type: FieldType::Concealed,
        value: (*password).clone(),
    });
    if let Some(url) = formatted_url {
        fields.push(crate::models::CustomField {
            id: crate::util::uuid_v4(),
            label: "Website".to_string(),
            field_type: FieldType::Url,
            value: url,
        });
    }

    let now = crate::util::unix_now_secs();
    let id = crate::util::uuid_v4();
    let entry = crate::models::VaultEntry {
        id: id.clone(),
        title: effective_title,
        category: "login".to_string(),
        is_favorite: false,
        fields,
        notes: None,
        password_history: Vec::new(),
        password_updated_at: Some(now),
        android_packages: norm_pkg.into_iter().collect(),
        categories: Vec::new(),
        template: Some("login".to_string()),
        icon: None,
        created_at: now,
        updated_at: now,
    };
    db::create_entry(conn, master_key, &entry)?;

    Ok(AutofillSaveOutcome {
        entry_id: id,
        updated: false,
    })
}

// ----------------------------------------------------------------------------
// 10. save_autofill_credential_with_raw_key / save_autofill_credential_with_password
// - Headless vault credential create/update invoked by Android Autofill onSaveRequest.
// ----------------------------------------------------------------------------
#[allow(clippy::too_many_arguments)]
pub fn save_autofill_credential_with_raw_key(
    db_path: &str,
    master_key: &[u8; 32],
    title: &str,
    username: &str,
    password: Zeroizing<String>,
    web_domain: Option<&str>,
    web_scheme: Option<&str>,
    package_name: Option<&str>,
) -> Result<AutofillSaveOutcome, AutofillError> {
    let conn = open_autofill_db(db_path)?;
    if !db::is_vault_initialized(&conn)? {
        return Err(AutofillError::VaultUninitialized);
    }
    if !db::verify_master_key(&conn, master_key)? {
        return Err(AutofillError::InvalidKey);
    }
    save_autofill_credential_inner(
        &conn,
        master_key,
        title,
        username,
        password,
        web_domain,
        web_scheme,
        package_name,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn save_autofill_credential_with_password(
    db_path: &str,
    master_password: Zeroizing<String>,
    title: &str,
    username: &str,
    password: Zeroizing<String>,
    web_domain: Option<&str>,
    web_scheme: Option<&str>,
    package_name: Option<&str>,
) -> Result<AutofillSaveOutcome, AutofillError> {
    let conn = open_autofill_db(db_path)?;
    if !db::is_vault_initialized(&conn)? {
        return Err(AutofillError::VaultUninitialized);
    }
    let salt = db::get_vault_salt(&conn)?;
    let params = db::get_vault_kdf_params(&conn)?;
    let candidate_key = kdf::derive_key_with_params(master_password, &salt, &params)
        .map_err(|e| AutofillError::Database(e.to_string()))?;

    if !db::verify_master_key(&conn, &candidate_key)? {
        return Err(AutofillError::InvalidPassword);
    }
    save_autofill_credential_inner(
        &conn,
        &candidate_key,
        title,
        username,
        password,
        web_domain,
        web_scheme,
        package_name,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn create_passkey_with_raw_key(
    db_path: &str,
    master_key: &[u8; 32],
    rp_id: &str,
    rp_name: &str,
    user_handle: &str,
    user_name: &str,
    user_display_name: &str,
    origin_url: Option<&str>,
) -> Result<crate::crypto::passkey::PasskeyCreateResponse, AutofillError> {
    let conn = open_autofill_db(db_path)?;
    if !db::is_vault_initialized(&conn)? {
        return Err(AutofillError::VaultUninitialized);
    }
    if !db::verify_master_key(&conn, master_key)? {
        return Err(AutofillError::InvalidKey);
    }
    let (cred, resp) = crate::crypto::passkey::create_passkey_credential(
        rp_id,
        rp_name,
        user_handle,
        user_name,
        user_display_name,
    )
    .map_err(AutofillError::Database)?;
    db::save_passkey_to_vault(&conn, master_key, cred, origin_url)?;
    Ok(resp)
}

#[allow(clippy::too_many_arguments)]
pub fn create_passkey_with_password(
    db_path: &str,
    master_password: Zeroizing<String>,
    rp_id: &str,
    rp_name: &str,
    user_handle: &str,
    user_name: &str,
    user_display_name: &str,
    origin_url: Option<&str>,
) -> Result<crate::crypto::passkey::PasskeyCreateResponse, AutofillError> {
    let conn = open_autofill_db(db_path)?;
    if !db::is_vault_initialized(&conn)? {
        return Err(AutofillError::VaultUninitialized);
    }
    let salt = db::get_vault_salt(&conn)?;
    let params = db::get_vault_kdf_params(&conn)?;
    let candidate_key = kdf::derive_key_with_params(master_password, &salt, &params)
        .map_err(|e| AutofillError::Database(e.to_string()))?;
    if !db::verify_master_key(&conn, &candidate_key)? {
        return Err(AutofillError::InvalidPassword);
    }
    let (cred, resp) = crate::crypto::passkey::create_passkey_credential(
        rp_id,
        rp_name,
        user_handle,
        user_name,
        user_display_name,
    )
    .map_err(AutofillError::Database)?;
    db::save_passkey_to_vault(&conn, &candidate_key, cred, origin_url)?;
    Ok(resp)
}

pub fn assert_passkey_with_raw_key(
    db_path: &str,
    master_key: &[u8; 32],
    rp_id: &str,
    client_data_json: &str,
    allow_credentials: &[String],
) -> Result<crate::crypto::passkey::PasskeyAssertionResponse, AutofillError> {
    let conn = open_autofill_db(db_path)?;
    if !db::is_vault_initialized(&conn)? {
        return Err(AutofillError::VaultUninitialized);
    }
    if !db::verify_master_key(&conn, master_key)? {
        return Err(AutofillError::InvalidKey);
    }
    let matches = db::find_passkeys_for_rp(&conn, master_key, rp_id, allow_credentials)?;
    let Some((entry_id, _title, cred)) = matches.into_iter().next() else {
        return Err(AutofillError::Database("PASSKEY_NOT_FOUND".to_string()));
    };
    let assertion = crate::crypto::passkey::sign_passkey_assertion(&cred, client_data_json.as_bytes())
        .map_err(AutofillError::Database)?;
    let _ = db::touch_passkey_last_used(&conn, master_key, &entry_id, &cred.credential_id);
    Ok(assertion)
}

pub fn assert_passkey_with_password(
    db_path: &str,
    master_password: Zeroizing<String>,
    rp_id: &str,
    client_data_json: &str,
    allow_credentials: &[String],
) -> Result<crate::crypto::passkey::PasskeyAssertionResponse, AutofillError> {
    let conn = open_autofill_db(db_path)?;
    if !db::is_vault_initialized(&conn)? {
        return Err(AutofillError::VaultUninitialized);
    }
    let salt = db::get_vault_salt(&conn)?;
    let params = db::get_vault_kdf_params(&conn)?;
    let candidate_key = kdf::derive_key_with_params(master_password, &salt, &params)
        .map_err(|e| AutofillError::Database(e.to_string()))?;
    if !db::verify_master_key(&conn, &candidate_key)? {
        return Err(AutofillError::InvalidPassword);
    }
    let matches = db::find_passkeys_for_rp(&conn, &candidate_key, rp_id, allow_credentials)?;
    let Some((entry_id, _title, cred)) = matches.into_iter().next() else {
        return Err(AutofillError::Database("PASSKEY_NOT_FOUND".to_string()));
    };
    let assertion = crate::crypto::passkey::sign_passkey_assertion(&cred, client_data_json.as_bytes())
        .map_err(AutofillError::Database)?;
    let _ = db::touch_passkey_last_used(&conn, &candidate_key, &entry_id, &cred.credential_id);
    Ok(assertion)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::crypto::KdfParams;
    use crate::db::{create_entry, init_schema, initialize_vault, soft_delete_entry};
    use crate::models::{CustomField, VaultEntry};

    #[allow(clippy::too_many_arguments)]
    fn make_login_entry(
        id: &str,
        title: &str,
        url: &str,
        username: &str,
        password: &str,
        totp: Option<&str>,
        android_packages: Vec<&str>,
        is_favorite: bool,
    ) -> VaultEntry {
        let mut fields = vec![
            CustomField {
                id: "u".to_string(),
                label: "Username".to_string(),
                field_type: FieldType::Text,
                value: username.to_string(),
            },
            CustomField {
                id: "p".to_string(),
                label: "Password".to_string(),
                field_type: FieldType::Concealed,
                value: password.to_string(),
            },
            CustomField {
                id: "w".to_string(),
                label: "Website".to_string(),
                field_type: FieldType::Url,
                value: url.to_string(),
            },
        ];
        if let Some(secret) = totp {
            fields.push(CustomField {
                id: "t".to_string(),
                label: "2FA".to_string(),
                field_type: FieldType::Totp,
                value: secret.to_string(),
            });
        }
        VaultEntry {
            id: id.to_string(),
            title: title.to_string(),
            category: "login".to_string(),
            is_favorite,
            fields,
            notes: Some("Account note".to_string()),
            password_history: Vec::new(),
            password_updated_at: None,
            android_packages: android_packages.into_iter().map(String::from).collect(),
            categories: Vec::new(),
        template: Some("login".to_string()),
        icon: None,
            created_at: 1000,
            updated_at: 2000,
        }
    }

    #[test]
    fn test_etld_plus_one_and_phishing_isolation() {
        assert_eq!(
            extract_etld_plus_one("accounts.google.com").as_deref(),
            Some("google.com")
        );
        assert_eq!(
            extract_etld_plus_one("portal.vietcombank.com.vn").as_deref(),
            Some("vietcombank.com.vn")
        );
        assert_eq!(
            extract_etld_plus_one("news.bbc.co.uk").as_deref(),
            Some("bbc.co.uk")
        );
        // Multi-tenant isolation
        assert!(domains_match(
            "https://alice.github.io/app",
            "alice.github.io",
            Some("https")
        ));
        assert!(!domains_match(
            "https://alice.github.io",
            "bob.github.io",
            Some("https")
        ));
        assert!(!domains_match(
            "https://my-app.vercel.app",
            "evil.vercel.app",
            Some("https")
        ));

        // Subdomain phishing & prefix tricks rejected
        assert!(domains_match(
            "https://accounts.google.com",
            "mail.google.com",
            Some("https")
        ));
        assert!(!domains_match(
            "https://google.com",
            "evil-google.com",
            Some("https")
        ));
        assert!(!domains_match(
            "https://google.com",
            "google.com.attacker.net",
            Some("https")
        ));
    }

    #[test]
    fn test_http_downgrade_protection_and_loopback_exception() {
        // HTTPS or schemeless URLs MUST NOT fill into HTTP requests
        assert!(!domains_match("https://bank.com", "bank.com", Some("http")));
        assert!(!domains_match("bank.com", "bank.com", Some("http")));

        // Explicit HTTP entry matches HTTP, and loopback IP/localhost permits HTTP dev testing
        assert!(domains_match(
            "http://intranet.local/login",
            "intranet.local",
            Some("http")
        ));
        assert!(domains_match(
            "https://localhost:3000",
            "localhost",
            Some("http")
        ));
        assert!(domains_match(
            "http://127.0.0.1:8080",
            "127.0.0.1",
            Some("http")
        ));
        // IP equality does not bleed across different hosts
        assert!(!domains_match(
            "http://192.168.1.10",
            "192.168.1.11",
            Some("http")
        ));
    }

    #[test]
    fn test_android_package_normalization_and_browser_guard() {
        assert_eq!(
            normalize_android_package("  Com.Example.MyApp_1  ").as_deref(),
            Some("com.example.myapp_1")
        );
        assert!(normalize_android_package("singlelabel").is_none());
        assert!(normalize_android_package("com..bad").is_none());
        assert!(normalize_android_package("com.123bad.app").is_none());
        assert!(is_known_browser_package("com.android.chrome"));
        assert!(!is_known_browser_package("com.github.android"));
        assert!(packages_match(
            &["com.github.android".to_string()],
            "COM.GITHUB.ANDROID"
        ));
    }

    #[test]
    fn test_streaming_autofill_lookup_and_manual_search_isolation() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let key = [0x33u8; 32];
        initialize_vault(&conn, &key, &[0x11u8; 16], &KdfParams::default()).unwrap();

        create_entry(
            &conn,
            &key,
            &make_login_entry(
                "e-gh",
                "GitHub Work",
                "https://github.com/login",
                "dev@work.io",
                "SuperSecretGH!99",
                Some("JBSWY3DPEHPK3PXP"),
                vec!["com.github.android"],
                true,
            ),
        )
        .unwrap();

        // Trashed entry must NEVER match autofill or manual search
        create_entry(
            &conn,
            &key,
            &make_login_entry(
                "e-trash",
                "Trashed GitHub",
                "https://github.com",
                "old@work.io",
                "OldSecret!1",
                None,
                vec!["com.github.android"],
                false,
            ),
        )
        .unwrap();
        soft_delete_entry(&conn, "e-trash").unwrap();

        // 1. Browser request matches by domain and computes TOTP code
        let hits = find_autofill_matches(
            &conn,
            &key,
            Some("gist.github.com"),
            Some("https"),
            Some("com.android.chrome"),
        )
        .unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].entry_id, "e-gh");
        assert_eq!(hits[0].username, "dev@work.io");
        assert_eq!(hits[0].password, "SuperSecretGH!99");
        assert_eq!(hits[0].match_reason, "domain");
        assert_eq!(hits[0].totp_code.as_ref().map(|s| s.len()), Some(6));

        // 2. Native app package match
        let pkg_hits = find_autofill_matches(
            &conn,
            &key,
            None,
            None,
            Some("com.github.android"),
        )
        .unwrap();
        assert_eq!(pkg_hits.len(), 1);
        assert_eq!(pkg_hits[0].match_reason, "package");

        // 3. Manual search matches title/username/package but NEVER searches concealed password
        let title_hits = search_autofill_entries(&conn, &key, "GitHub").unwrap();
        assert_eq!(title_hits.len(), 1);
        let secret_hits = search_autofill_entries(&conn, &key, "SuperSecretGH").unwrap();
        assert!(secret_hits.is_empty());
    }

    #[test]
    fn test_save_autofill_credential_creates_and_updates_with_history() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let key = [0x66u8; 32];
        initialize_vault(&conn, &key, &[0x33u8; 16], &KdfParams::default()).unwrap();

        // 1. Create new web + native app login
        let created = save_autofill_credential_inner(
            &conn,
            &key,
            "Example",
            "alice@example.com",
            Zeroizing::new("FirstPass!123".to_string()),
            Some("login.example.com"),
            Some("https"),
            Some("com.example.app"),
        )
        .unwrap();
        assert!(!created.updated);

        let stored = db::get_entry_by_id(&conn, &key, &created.entry_id).unwrap().unwrap();
        assert_eq!(stored.title, "Example");
        assert_eq!(stored.android_packages, vec!["com.example.app"]);
        assert!(stored.fields.iter().any(|f| f.field_type == FieldType::Url && f.value == "https://login.example.com"));

        // 2. Saving again for same domain + username updates password and preserves password_history
        let updated = save_autofill_credential_inner(
            &conn,
            &key,
            "Example",
            "ALICE@EXAMPLE.COM",
            Zeroizing::new("SecondPass!456".to_string()),
            Some("app.example.com"),
            Some("https"),
            Some("com.android.chrome"),
        )
        .unwrap();
        assert!(updated.updated);
        assert_eq!(updated.entry_id, created.entry_id);

        let after = db::get_entry_by_id(&conn, &key, &created.entry_id).unwrap().unwrap();
        let pwd = after.fields.iter().find(|f| f.field_type == FieldType::Concealed).unwrap();
        assert_eq!(pwd.value, "SecondPass!456");
        assert_eq!(after.password_history.len(), 1);
        assert_eq!(after.password_history[0].value, "FirstPass!123");
        // Browser package should NOT be added to android_packages
        assert_eq!(after.android_packages, vec!["com.example.app"]);
    }
}
