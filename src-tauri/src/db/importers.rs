// ============================================================================
// File: importers.rs
// Description: Zero-allocation-conscious parsers for Bitwarden JSON/CSV and
//              Chrome/Edge password manager CSV exports into PassVisor entries.
// ============================================================================

use std::collections::HashMap;
use std::io::Read;

use flate2::read::DeflateDecoder;
use quick_xml::events::Event;
use quick_xml::Reader as XmlReader;
use serde::{Deserialize, Serialize};

use crate::models::{CustomCategory, CustomField, FieldType, VaultEntry};
use crate::util::{unix_now_secs as current_unix_timestamp, uuid_v4 as generate_uuid_v4};
use super::categories::validate_category_name;
use super::error::DbError;

pub const MAX_IMPORT_ENTRIES: usize = 50_000;
pub const MAX_FIELDS_PER_ENTRY: usize = 256;
pub const MAX_XML_DEPTH: usize = 64;
const MAX_1PUX_UNCOMPRESSED: usize = 64 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ThirdPartyFormat {
    BitwardenJson,
    BitwardenCsv,
    ChromeCsv,
    FirefoxCsv,
    OnePasswordCsv,
    KeepassXml,
    #[serde(rename = "one_password_1pux")]
    OnePassword1Pux,
    GoogleCsv,
    AppleCsv,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ThirdPartyPreview {
    pub format: ThirdPartyFormat,
    pub total_entries: usize,
    pub new_entries: usize,
    pub conflicts: usize,
    pub skipped_rows: usize,
}

#[derive(Debug)]
pub struct ParsedImportBatch {
    pub categories: Vec<CustomCategory>,
    pub entries: Vec<VaultEntry>,
    pub skipped_rows: usize,
}

#[derive(Deserialize)]
struct BitwardenExport {
    #[serde(default)]
    encrypted: bool,
    #[serde(default)]
    folders: Vec<BitwardenFolder>,
    #[serde(default)]
    items: Vec<BitwardenItem>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BitwardenFolder {
    id: Option<String>,
    name: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BitwardenItem {
    #[serde(rename = "type")]
    item_type: u8,
    folder_id: Option<String>,
    name: Option<String>,
    notes: Option<String>,
    #[serde(default)]
    favorite: bool,
    login: Option<BitwardenLogin>,
    card: Option<BitwardenCard>,
    #[serde(default)]
    fields: Vec<BitwardenCustomField>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BitwardenLogin {
    username: Option<String>,
    password: Option<String>,
    totp: Option<String>,
    #[serde(default)]
    uris: Vec<BitwardenUri>,
}

#[derive(Deserialize)]
struct BitwardenUri {
    uri: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BitwardenCard {
    cardholder_name: Option<String>,
    brand: Option<String>,
    number: Option<String>,
    exp_month: Option<String>,
    exp_year: Option<String>,
    code: Option<String>,
}

#[derive(Deserialize)]
struct BitwardenCustomField {
    name: Option<String>,
    value: Option<String>,
    #[serde(rename = "type")]
    field_type: Option<u8>,
}

fn push_non_empty_field(
    fields: &mut Vec<CustomField>,
    label: &str,
    field_type: FieldType,
    value: Option<&str>,
) {
    if fields.len() >= MAX_FIELDS_PER_ENTRY {
        return;
    }
    if let Some(val) = value {
        let trimmed = val.trim();
        if !trimmed.is_empty() {
            fields.push(CustomField {
                id: generate_uuid_v4(),
                label: label.to_string(),
                field_type,
                value: trimmed.to_string(),
            });
        }
    }
}

fn ensure_entry_capacity(count: usize) -> Result<(), DbError> {
    if count >= MAX_IMPORT_ENTRIES {
        return Err(DbError::InvalidBackupFormat(format!(
            "Import exceeds maximum limit of {} entries.",
            MAX_IMPORT_ENTRIES
        )));
    }
    Ok(())
}

fn register_folder_category(
    folder_name: Option<&str>,
    default_category: &str,
    now: i64,
    seen_cats: &mut HashMap<String, CustomCategory>,
) -> String {
    if let Some(raw_name) = folder_name {
        if let Ok((clean_name, norm_id)) = validate_category_name(raw_name) {
            seen_cats.entry(norm_id.clone()).or_insert_with(|| CustomCategory {
                id: generate_uuid_v4(),
                name: clean_name,
                created_at: now,
                updated_at: now,
            });
            return norm_id;
        }
    }
    default_category.to_string()
}

fn hostname_from_url(raw_url: &str) -> Option<String> {
    crate::autofill::parse_url_host_and_scheme(raw_url).map(|parsed| parsed.host)
}

// ----------------------------------------------------------------------------
// Bitwarden Importers (JSON & CSV)
// ----------------------------------------------------------------------------

// ----------------------------------------------------------------------------
// 1. parse_bitwarden_json
// - Parses an unencrypted Bitwarden JSON export into custom categories and
//   PassVisor `VaultEntry` items.
//
// Args:
//   - raw: UTF-8 JSON export content.
//
// Return:
//   - Result<ParsedImportBatch, DbError>: Parsed categories, entries, and
//     skipped-row count.
// ----------------------------------------------------------------------------
pub fn parse_bitwarden_json(raw: &str) -> Result<ParsedImportBatch, DbError> {
    let export: BitwardenExport = serde_json::from_str(raw).map_err(|e| {
        DbError::InvalidBackupFormat(format!("Invalid Bitwarden JSON file: {}", e))
    })?;

    if export.encrypted {
        return Err(DbError::InvalidBackupFormat(
            "Encrypted Bitwarden JSON exports are not supported. Export unencrypted JSON or CSV instead.".to_string(),
        ));
    }
    if export.items.len() > MAX_IMPORT_ENTRIES {
        return Err(DbError::InvalidBackupFormat(format!(
            "Import exceeds maximum limit of {} entries.",
            MAX_IMPORT_ENTRIES
        )));
    }

    let now = current_unix_timestamp();
    let folder_lookup: HashMap<&str, &str> = export
        .folders
        .iter()
        .filter_map(|f| Some((f.id.as_deref()?, f.name.as_deref()?)))
        .collect();

    let mut seen_cats: HashMap<String, CustomCategory> = HashMap::new();
    let mut entries = Vec::with_capacity(export.items.len());
    let mut skipped_rows = 0usize;

    for item in export.items {
        let default_cat = match item.item_type {
            1 => "login",
            2 => "note",
            3 => "card",
            4 => "login",
            _ => {
                skipped_rows += 1;
                continue;
            }
        };

        let folder_name = item
            .folder_id
            .as_deref()
            .and_then(|fid| folder_lookup.get(fid).copied());
        let category = register_folder_category(folder_name, default_cat, now, &mut seen_cats);

        let mut fields = Vec::new();
        if let Some(login) = item.login.as_ref() {
            push_non_empty_field(&mut fields, "Username", FieldType::Text, login.username.as_deref());
            push_non_empty_field(&mut fields, "Password", FieldType::Concealed, login.password.as_deref());
            for (idx, uri) in login.uris.iter().enumerate() {
                let label = if idx == 0 {
                    "Website".to_string()
                } else {
                    format!("Website {}", idx + 1)
                };
                push_non_empty_field(&mut fields, &label, FieldType::Url, uri.uri.as_deref());
            }
            push_non_empty_field(&mut fields, "TOTP", FieldType::Totp, login.totp.as_deref());
        }

        if let Some(card) = item.card.as_ref() {
            push_non_empty_field(&mut fields, "Cardholder", FieldType::Text, card.cardholder_name.as_deref());
            push_non_empty_field(&mut fields, "Brand", FieldType::Text, card.brand.as_deref());
            push_non_empty_field(&mut fields, "Card Number", FieldType::Concealed, card.number.as_deref());
            let expiry = match (
                card.exp_month.as_deref().map(str::trim).filter(|s| !s.is_empty()),
                card.exp_year.as_deref().map(str::trim).filter(|s| !s.is_empty()),
            ) {
                (Some(m), Some(y)) => Some(format!("{}/{}", m, y)),
                (Some(m), None) => Some(m.to_string()),
                (None, Some(y)) => Some(y.to_string()),
                (None, None) => None,
            };
            push_non_empty_field(&mut fields, "Expiry", FieldType::Text, expiry.as_deref());
            push_non_empty_field(&mut fields, "CVV", FieldType::Concealed, card.code.as_deref());
        }

        for cf in &item.fields {
            let label = cf
                .name
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("Field");
            let ft = match cf.field_type {
                Some(1) => FieldType::Concealed,
                _ => FieldType::Text,
            };
            push_non_empty_field(&mut fields, label, ft, cf.value.as_deref());
        }

        let title = item
            .name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("Untitled")
            .to_string();
        let notes = item
            .notes
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string());

        entries.push(VaultEntry {
            id: generate_uuid_v4(),
            title,
            category,
            is_favorite: item.favorite,
            fields,
            notes,
            password_history: Vec::new(),
            password_updated_at: None,
            android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
            created_at: now,
            updated_at: now,
        });
    }

    Ok(ParsedImportBatch {
        categories: seen_cats.into_values().collect(),
        entries,
        skipped_rows,
    })
}

fn open_csv_reader<'a>(raw: &'a str, label: &str) -> Result<(csv::Reader<&'a [u8]>, csv::StringRecord), DbError> {
    let mut reader = csv::ReaderBuilder::new()
        .flexible(true)
        .from_reader(raw.as_bytes());
    let headers = reader
        .headers()
        .map_err(|e| DbError::InvalidBackupFormat(format!("Invalid {} CSV header: {}", label, e)))?
        .clone();
    Ok((reader, headers))
}

fn build_imported_entry(
    title: String,
    category: String,
    is_favorite: bool,
    fields: Vec<CustomField>,
    notes: Option<String>,
    now: i64,
) -> VaultEntry {
    VaultEntry {
        id: generate_uuid_v4(),
        title,
        category,
        is_favorite,
        fields,
        notes,
        password_history: Vec::new(),
        password_updated_at: None,
        android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
        created_at: now,
        updated_at: now,
    }
}

// ----------------------------------------------------------------------------
// 2. parse_bitwarden_csv
// - Parses a Bitwarden CSV export into custom categories and `VaultEntry` items.
//
// Args:
//   - raw: UTF-8 CSV export content.
//
// Return:
//   - Result<ParsedImportBatch, DbError>: Parsed categories, entries, and
//     skipped-row count.
// ----------------------------------------------------------------------------
pub fn parse_bitwarden_csv(raw: &str) -> Result<ParsedImportBatch, DbError> {
    let (mut reader, headers) = open_csv_reader(raw, "Bitwarden")?;

    let col = |name: &str| headers.iter().position(|h| h.trim().eq_ignore_ascii_case(name));
    let idx_type = col("type");
    let idx_name = col("name");
    if idx_type.is_none() && idx_name.is_none() {
        return Err(DbError::InvalidBackupFormat(
            "CSV does not contain Bitwarden 'type' or 'name' columns.".to_string(),
        ));
    }

    let idx_folder = col("folder");
    let idx_fav = col("favorite");
    let idx_notes = col("notes");
    let idx_fields = col("fields");
    let idx_uri = col("login_uri");
    let idx_user = col("login_username");
    let idx_pwd = col("login_password");
    let idx_totp = col("login_totp");

    let now = current_unix_timestamp();
    let mut seen_cats: HashMap<String, CustomCategory> = HashMap::new();
    let mut entries = Vec::new();
    let mut skipped_rows = 0usize;

    for record_res in reader.records() {
        let record = match record_res {
            Ok(r) => r,
            Err(_) => {
                skipped_rows += 1;
                continue;
            }
        };

        let get_col = |idx: Option<usize>| idx.and_then(|i| record.get(i));
        let item_type = get_col(idx_type).unwrap_or("login").trim().to_lowercase();
        let default_cat = match item_type.as_str() {
            "note" => "note",
            "card" => "card",
            _ => "login",
        };

        let category = register_folder_category(get_col(idx_folder), default_cat, now, &mut seen_cats);

        let mut fields = Vec::new();
        push_non_empty_field(&mut fields, "Username", FieldType::Text, get_col(idx_user));
        push_non_empty_field(&mut fields, "Password", FieldType::Concealed, get_col(idx_pwd));
        push_non_empty_field(&mut fields, "Website", FieldType::Url, get_col(idx_uri));
        push_non_empty_field(&mut fields, "TOTP", FieldType::Totp, get_col(idx_totp));

        if let Some(extra) = get_col(idx_fields) {
            for line in extra.lines() {
                if let Some((k, v)) = line.split_once(':') {
                    push_non_empty_field(&mut fields, k.trim(), FieldType::Text, Some(v));
                }
            }
        }

        let notes = get_col(idx_notes)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string());
        let title = get_col(idx_name)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("Untitled")
            .to_string();

        if title == "Untitled" && fields.is_empty() && notes.is_none() {
            skipped_rows += 1;
            continue;
        }

        let is_favorite = get_col(idx_fav)
            .map(|v| matches!(v.trim().to_lowercase().as_str(), "1" | "true" | "yes"))
            .unwrap_or(false);

        ensure_entry_capacity(entries.len())?;
        entries.push(build_imported_entry(title, category, is_favorite, fields, notes, now));
    }

    Ok(ParsedImportBatch {
        categories: seen_cats.into_values().collect(),
        entries,
        skipped_rows,
    })
}

// ----------------------------------------------------------------------------
// Browser & Password Manager CSV Importers
// ----------------------------------------------------------------------------

// ----------------------------------------------------------------------------
// 3. parse_chrome_csv
// - Parses a Chrome or Edge Password Manager CSV export into login entries.
//
// Args:
//   - raw: UTF-8 CSV export content (`name,url,username,password,note`).
//
// Return:
//   - Result<ParsedImportBatch, DbError>: Parsed login entries and skipped count.
// ----------------------------------------------------------------------------
pub fn parse_chrome_csv(raw: &str) -> Result<ParsedImportBatch, DbError> {
    let (mut reader, headers) = open_csv_reader(raw, "Chrome/Edge")?;

    let col = |name: &str| headers.iter().position(|h| h.trim().eq_ignore_ascii_case(name));
    let idx_name = col("name");
    let idx_url = col("url");
    let idx_user = col("username");
    let idx_pwd = col("password");
    let idx_note = col("note").or_else(|| col("notes"));

    if idx_url.is_none() || (idx_user.is_none() && idx_pwd.is_none()) {
        return Err(DbError::InvalidBackupFormat(
            "CSV does not match Chrome/Edge password format (expected url, username, password).".to_string(),
        ));
    }

    let now = current_unix_timestamp();
    let mut entries = Vec::new();
    let mut skipped_rows = 0usize;

    for record_res in reader.records() {
        let record = match record_res {
            Ok(r) => r,
            Err(_) => {
                skipped_rows += 1;
                continue;
            }
        };
        let get_col = |idx: Option<usize>| idx.and_then(|i| record.get(i));

        let raw_url = get_col(idx_url).map(str::trim).unwrap_or("");
        let raw_name = get_col(idx_name).map(str::trim).unwrap_or("");
        let mut fields = Vec::new();
        push_non_empty_field(&mut fields, "Username", FieldType::Text, get_col(idx_user));
        push_non_empty_field(&mut fields, "Password", FieldType::Concealed, get_col(idx_pwd));
        push_non_empty_field(&mut fields, "Website", FieldType::Url, Some(raw_url));

        let notes = get_col(idx_note)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string());

        if fields.is_empty() && notes.is_none() {
            skipped_rows += 1;
            continue;
        }

        let title = if !raw_name.is_empty() {
            raw_name.to_string()
        } else {
            hostname_from_url(raw_url).unwrap_or_else(|| "Untitled".to_string())
        };

        ensure_entry_capacity(entries.len())?;
        entries.push(build_imported_entry(title, "login".to_string(), false, fields, notes, now));
    }

    Ok(ParsedImportBatch {
        categories: Vec::new(),
        entries,
        skipped_rows,
    })
}

// ----------------------------------------------------------------------------
// 4. parse_firefox_csv
// - Parses a Mozilla Firefox Password Manager CSV export into login entries,
//   skipping internal `chrome://` and `about:` rows.
//
// Args:
//   - raw: UTF-8 CSV export content (`url,username,password,httpRealm,...`).
//
// Return:
//   - Result<ParsedImportBatch, DbError>: Parsed login entries and skipped count.
// ----------------------------------------------------------------------------
pub fn parse_firefox_csv(raw: &str) -> Result<ParsedImportBatch, DbError> {
    let (mut reader, headers) = open_csv_reader(raw, "Firefox")?;

    let col = |name: &str| headers.iter().position(|h| h.trim().eq_ignore_ascii_case(name));
    let idx_url = col("url");
    let idx_user = col("username");
    let idx_pwd = col("password");
    let idx_realm = col("httpRealm");
    let idx_origin = col("formActionOrigin");

    if idx_url.is_none() || (idx_user.is_none() && idx_pwd.is_none()) {
        return Err(DbError::InvalidBackupFormat(
            "CSV does not match Firefox password format (expected url, username, password).".to_string(),
        ));
    }

    let now = current_unix_timestamp();
    let mut entries = Vec::new();
    let mut skipped_rows = 0usize;

    for record_res in reader.records() {
        let record = match record_res {
            Ok(r) => r,
            Err(_) => {
                skipped_rows += 1;
                continue;
            }
        };
        let get_col = |idx: Option<usize>| idx.and_then(|i| record.get(i));

        let raw_url = get_col(idx_url).map(str::trim).unwrap_or("");
        // Skip Firefox's internal chrome:// sync metadata entries
        if raw_url.starts_with("chrome://") || raw_url.starts_with("about:") {
            skipped_rows += 1;
            continue;
        }

        let mut fields = Vec::new();
        push_non_empty_field(&mut fields, "Username", FieldType::Text, get_col(idx_user));
        push_non_empty_field(&mut fields, "Password", FieldType::Concealed, get_col(idx_pwd));
        push_non_empty_field(&mut fields, "Website", FieldType::Url, Some(raw_url));

        if fields.is_empty() {
            skipped_rows += 1;
            continue;
        }

        let notes = get_col(idx_realm)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|r| format!("Realm: {}", r))
            .or_else(|| {
                get_col(idx_origin)
                    .map(str::trim)
                    .filter(|s| !s.is_empty() && *s != raw_url)
                    .map(|o| format!("Origin: {}", o))
            });

        let title = hostname_from_url(raw_url).unwrap_or_else(|| "Untitled".to_string());
        ensure_entry_capacity(entries.len())?;
        entries.push(build_imported_entry(title, "login".to_string(), false, fields, notes, now));
    }

    Ok(ParsedImportBatch {
        categories: Vec::new(),
        entries,
        skipped_rows,
    })
}

// ----------------------------------------------------------------------------
// 5. parse_onepassword_csv
// - Parses a 1Password CSV export into custom categories and `VaultEntry` items.
//
// Args:
//   - raw: UTF-8 CSV export content (`Title,Url,Username,Password,OTPAuth,...`).
//
// Return:
//   - Result<ParsedImportBatch, DbError>: Parsed categories, entries, and
//     skipped-row count.
// ----------------------------------------------------------------------------
pub fn parse_onepassword_csv(raw: &str) -> Result<ParsedImportBatch, DbError> {
    let (mut reader, headers) = open_csv_reader(raw, "1Password")?;

    let col = |name: &str| headers.iter().position(|h| h.trim().eq_ignore_ascii_case(name));
    let idx_title = col("title");
    let idx_url = col("url").or_else(|| col("website"));
    let idx_user = col("username");
    let idx_pwd = col("password");
    let idx_totp = col("otpauth").or_else(|| col("one-time password"));
    let idx_notes = col("notes").or_else(|| col("note"));
    let idx_type = col("type");
    let idx_tags = col("tags");

    if idx_title.is_none() || (idx_user.is_none() && idx_pwd.is_none() && idx_url.is_none()) {
        return Err(DbError::InvalidBackupFormat(
            "CSV does not match 1Password format (expected Title and Url/Username/Password).".to_string(),
        ));
    }

    let now = current_unix_timestamp();
    let mut seen_cats: HashMap<String, CustomCategory> = HashMap::new();
    let mut entries = Vec::new();
    let mut skipped_rows = 0usize;

    for record_res in reader.records() {
        let record = match record_res {
            Ok(r) => r,
            Err(_) => {
                skipped_rows += 1;
                continue;
            }
        };
        let get_col = |idx: Option<usize>| idx.and_then(|i| record.get(i));

        let item_type = get_col(idx_type).unwrap_or("Login").trim().to_lowercase();
        let default_cat = match item_type.as_str() {
            "secure note" | "note" => "note",
            "credit card" | "card" => "card",
            _ => "login",
        };

        let first_tag = get_col(idx_tags)
            .and_then(|t| t.split(',').next())
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let category = register_folder_category(first_tag, default_cat, now, &mut seen_cats);

        let raw_url = get_col(idx_url).map(str::trim).unwrap_or("");
        let mut fields = Vec::new();
        push_non_empty_field(&mut fields, "Username", FieldType::Text, get_col(idx_user));
        push_non_empty_field(&mut fields, "Password", FieldType::Concealed, get_col(idx_pwd));
        push_non_empty_field(&mut fields, "Website", FieldType::Url, Some(raw_url));
        push_non_empty_field(&mut fields, "TOTP", FieldType::Totp, get_col(idx_totp));

        let notes = get_col(idx_notes)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string());
        let raw_title = get_col(idx_title).map(str::trim).unwrap_or("");

        if raw_title.is_empty() && fields.is_empty() && notes.is_none() {
            skipped_rows += 1;
            continue;
        }

        let title = if !raw_title.is_empty() {
            raw_title.to_string()
        } else {
            hostname_from_url(raw_url).unwrap_or_else(|| "Untitled".to_string())
        };

        ensure_entry_capacity(entries.len())?;
        entries.push(build_imported_entry(title, category, false, fields, notes, now));
    }

    Ok(ParsedImportBatch {
        categories: seen_cats.into_values().collect(),
        entries,
        skipped_rows,
    })
}

// ----------------------------------------------------------------------------
// 6. parse_google_csv
// - Parses a Google Passwords CSV export by delegating to the Chrome CSV parser.
//
// Args:
//   - raw: UTF-8 CSV export content (`name,url,username,password,note`).
//
// Return:
//   - Result<ParsedImportBatch, DbError>: Parsed login entries and skipped count.
// ----------------------------------------------------------------------------
pub fn parse_google_csv(raw: &str) -> Result<ParsedImportBatch, DbError> {
    parse_chrome_csv(raw)
}

// ----------------------------------------------------------------------------
// 7. parse_apple_csv
// - Parses an Apple Passwords / Safari CSV export into login entries with
//   optional TOTP fields.
//
// Args:
//   - raw: UTF-8 CSV export content (`Title,URL,Username,Password,Notes,OTPAuth`).
//
// Return:
//   - Result<ParsedImportBatch, DbError>: Parsed login entries and skipped count.
// ----------------------------------------------------------------------------
pub fn parse_apple_csv(raw: &str) -> Result<ParsedImportBatch, DbError> {
    let (mut reader, headers) = open_csv_reader(raw, "Apple Passwords")?;

    let col = |name: &str| headers.iter().position(|h| h.trim().eq_ignore_ascii_case(name));
    let idx_title = col("title").or_else(|| col("name"));
    let idx_url = col("url").or_else(|| col("website"));
    let idx_user = col("username");
    let idx_pwd = col("password");
    let idx_notes = col("notes").or_else(|| col("note"));
    let idx_totp = col("otpauth").or_else(|| col("totp"));

    if idx_url.is_none() && idx_user.is_none() && idx_pwd.is_none() {
        return Err(DbError::InvalidBackupFormat(
            "CSV does not match Apple Passwords format (expected Title/URL/Username/Password).".to_string(),
        ));
    }

    let now = current_unix_timestamp();
    let mut entries = Vec::new();
    let mut skipped_rows = 0usize;

    for record_res in reader.records() {
        let record = match record_res {
            Ok(r) => r,
            Err(_) => {
                skipped_rows += 1;
                continue;
            }
        };
        let get_col = |idx: Option<usize>| idx.and_then(|i| record.get(i));
        let raw_url = get_col(idx_url).map(str::trim).unwrap_or("");
        let mut fields = Vec::new();
        push_non_empty_field(&mut fields, "Username", FieldType::Text, get_col(idx_user));
        push_non_empty_field(&mut fields, "Password", FieldType::Concealed, get_col(idx_pwd));
        push_non_empty_field(&mut fields, "Website", FieldType::Url, Some(raw_url));
        push_non_empty_field(&mut fields, "TOTP", FieldType::Totp, get_col(idx_totp));

        let notes = get_col(idx_notes)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from);
        let raw_title = get_col(idx_title).map(str::trim).unwrap_or("");

        if raw_title.is_empty() && fields.is_empty() && notes.is_none() {
            skipped_rows += 1;
            continue;
        }
        let title = if !raw_title.is_empty() {
            raw_title.to_string()
        } else {
            hostname_from_url(raw_url).unwrap_or_else(|| "Untitled".to_string())
        };
        ensure_entry_capacity(entries.len())?;
        entries.push(build_imported_entry(title, "login".to_string(), false, fields, notes, now));
    }

    Ok(ParsedImportBatch {
        categories: Vec::new(),
        entries,
        skipped_rows,
    })
}

// ----------------------------------------------------------------------------
// KeePass XML & 1Password 1PUX Archive Importers
// ----------------------------------------------------------------------------

// ----------------------------------------------------------------------------
// 8. parse_keepass_xml
// - Parses a KeePass 2.x / KeePassXC XML export into custom categories and
//   `VaultEntry` items, skipping history and Recycle Bin entries.
//   shortcut: binary .kdbx decryption is deferred; KeePass 2.x XML covers KeePass & KeePassXC exports offline.
//
// Args:
//   - raw: UTF-8 XML export content (`<KeePassFile>...</KeePassFile>`).
//
// Return:
//   - Result<ParsedImportBatch, DbError>: Parsed categories, entries, and
//     skipped-row count.
// ----------------------------------------------------------------------------
pub fn parse_keepass_xml(raw: &str) -> Result<ParsedImportBatch, DbError> {
    if !raw.contains("<KeePassFile") && !raw.contains("<Entry") {
        return Err(DbError::InvalidBackupFormat(
            "XML does not appear to be a KeePass 2.x export.".to_string(),
        ));
    }

    let mut reader = XmlReader::from_str(raw);

    let now = current_unix_timestamp();
    let mut seen_cats: HashMap<String, CustomCategory> = HashMap::new();
    let mut entries = Vec::new();
    let mut skipped_rows = 0usize;

    let mut group_stack: Vec<String> = Vec::new();
    let mut in_group_name = false;
    let mut in_history = false;
    let mut in_entry = false;
    let mut in_string = false;
    let mut in_key = false;
    let mut in_value = false;
    let mut in_tags = false;
    let mut current_key = String::new();
    let mut current_value_protected = false;
    let mut current_value = String::new();
    let mut entry_strings: Vec<(String, String, bool)> = Vec::new();
    let mut entry_tags: Vec<String> = Vec::new();

    loop {
        match reader.read_event() {
            Ok(Event::Start(ref e)) => {
                let qname = e.name();
                let name = qname.as_ref();
                match name {
                    "Group" => {
                        if group_stack.len() >= MAX_XML_DEPTH {
                            return Err(DbError::InvalidBackupFormat(format!(
                                "KeePass XML exceeds maximum nesting depth of {}.",
                                MAX_XML_DEPTH
                            )));
                        }
                        group_stack.push(String::new());
                    }
                    "Name" if !in_entry && !group_stack.is_empty() => in_group_name = true,
                    "History" if in_entry => in_history = true,
                    "Entry" if !in_history => {
                        in_entry = true;
                        entry_strings.clear();
                        entry_tags.clear();
                    }
                    "String" if in_entry && !in_history => {
                        in_string = true;
                        current_key.clear();
                        current_value.clear();
                        current_value_protected = false;
                    }
                    "Key" if in_string => in_key = true,
                    "Value" if in_string => {
                        in_value = true;
                        current_value_protected = e.attributes().flatten().any(|attr| {
                            attr.key.as_ref() == "Protected"
                                && attr
                                    .normalized_value(Default::default())
                                    .map(|v| v.eq_ignore_ascii_case("true"))
                                    .unwrap_or(false)
                        });
                    }
                    "Tags" if in_entry && !in_history => in_tags = true,
                    _ => {}
                }
            }
            Ok(Event::Text(e)) => {
                let raw_txt = e.xml_content(Default::default());
                let owned = quick_xml::escape::unescape(raw_txt.as_ref())
                    .map(|c| c.into_owned())
                    .unwrap_or_else(|_| raw_txt.into_owned());
                let txt = owned.as_str();
                if in_group_name {
                    if let Some(last) = group_stack.last_mut() {
                        last.push_str(txt);
                    }
                } else if in_key {
                    current_key.push_str(txt);
                } else if in_value {
                    current_value.push_str(txt);
                } else if in_tags {
                    for part in txt.split([',', ';']) {
                        let t = part.trim();
                        if !t.is_empty() {
                            entry_tags.push(t.to_string());
                        }
                    }
                }
            }
            Ok(Event::GeneralRef(e)) => {
                let raw_ref = e.xml_content(Default::default());
                let resolved = match raw_ref.as_ref() {
                    "amp" => "&".to_string(),
                    "lt" => "<".to_string(),
                    "gt" => ">".to_string(),
                    "quot" => "\"".to_string(),
                    "apos" => "'".to_string(),
                    other => e
                        .resolve_char_ref()
                        .ok()
                        .flatten()
                        .map(|c| c.to_string())
                        .unwrap_or_else(|| format!("&{};", other)),
                };
                if in_group_name {
                    if let Some(last) = group_stack.last_mut() {
                        last.push_str(&resolved);
                    }
                } else if in_key {
                    current_key.push_str(&resolved);
                } else if in_value {
                    current_value.push_str(&resolved);
                }
            }
            Ok(Event::End(ref e)) => {
                let qname = e.name();
                let name = qname.as_ref();
                match name {
                    "Group" => {
                        group_stack.pop();
                    }
                    "Name" => in_group_name = false,
                    "History" => in_history = false,
                    "Key" => in_key = false,
                    "Value" => in_value = false,
                    "Tags" => in_tags = false,
                    "String" if in_string => {
                        in_string = false;
                        if !current_key.is_empty() && !current_value.is_empty() {
                            entry_strings.push((
                                current_key.clone(),
                                current_value.clone(),
                                current_value_protected,
                            ));
                        }
                    }
                    "Entry" if in_entry && !in_history => {
                        in_entry = false;
                        let group_name = group_stack
                            .iter()
                            .rev()
                            .find(|g| !g.trim().is_empty() && !g.eq_ignore_ascii_case("Root") && !g.eq_ignore_ascii_case("Recycle Bin"))
                            .map(String::as_str);
                        if group_stack.iter().any(|g| g.eq_ignore_ascii_case("Recycle Bin")) {
                            skipped_rows += 1;
                            continue;
                        }

                        let mut title = String::new();
                        let mut notes: Option<String> = None;
                        let mut fields = Vec::new();
                        for (k, v, is_prot) in &entry_strings {
                            match k.as_str() {
                                "Title" => title = v.trim().to_string(),
                                "UserName" => push_non_empty_field(&mut fields, "Username", FieldType::Text, Some(v)),
                                "Password" => push_non_empty_field(&mut fields, "Password", FieldType::Concealed, Some(v)),
                                "URL" => push_non_empty_field(&mut fields, "Website", FieldType::Url, Some(v)),
                                "Notes" => {
                                    let trimmed = v.trim();
                                    if !trimmed.is_empty() {
                                        notes = Some(trimmed.to_string());
                                    }
                                }
                                "otp" | "TOTP" | "TimeOtp-Secret-Base32" => {
                                    push_non_empty_field(&mut fields, "TOTP", FieldType::Totp, Some(v));
                                }
                                other => {
                                    let ft = if *is_prot { FieldType::Concealed } else { FieldType::Text };
                                    push_non_empty_field(&mut fields, other, ft, Some(v));
                                }
                            }
                        }

                        if title.is_empty() && fields.is_empty() && notes.is_none() {
                            skipped_rows += 1;
                            continue;
                        }
                        if title.is_empty() {
                            title = "Untitled".to_string();
                        }
                        let category = register_folder_category(group_name, "login", now, &mut seen_cats);
                        ensure_entry_capacity(entries.len())?;
                        let mut entry = build_imported_entry(title, category, false, fields, notes, now);
                        entry.categories = super::entries::sanitize_entry_categories(&entry.category, &[]);
                        entries.push(entry);
                    }
                    _ => {}
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(DbError::InvalidBackupFormat(format!("Malformed KeePass XML: {}", e)));
            }
            _ => {}
        }
    }

    Ok(ParsedImportBatch {
        categories: seen_cats.into_values().collect(),
        entries,
        skipped_rows,
    })
}

/// Extracts `export.data` from a `.1pux` ZIP archive (supports Stored=0 and Deflate=8, capped at 64 MiB).
fn extract_1pux_export_data(zip_bytes: &[u8]) -> Result<Vec<u8>, DbError> {
    let mut pos = 0usize;
    while pos + 30 <= zip_bytes.len() {
        let sig = u32::from_le_bytes([
            zip_bytes[pos],
            zip_bytes[pos + 1],
            zip_bytes[pos + 2],
            zip_bytes[pos + 3],
        ]);
        if sig != 0x0403_4b50 {
            break;
        }
        let flags = u16::from_le_bytes([zip_bytes[pos + 6], zip_bytes[pos + 7]]);
        let method = u16::from_le_bytes([zip_bytes[pos + 8], zip_bytes[pos + 9]]);
        let comp_size = u32::from_le_bytes([
            zip_bytes[pos + 18],
            zip_bytes[pos + 19],
            zip_bytes[pos + 20],
            zip_bytes[pos + 21],
        ]) as usize;
        let name_len = u16::from_le_bytes([zip_bytes[pos + 26], zip_bytes[pos + 27]]) as usize;
        let extra_len = u16::from_le_bytes([zip_bytes[pos + 28], zip_bytes[pos + 29]]) as usize;

        let name_start = pos + 30;
        let data_start = name_start + name_len + extra_len;
        if data_start > zip_bytes.len() {
            return Err(DbError::InvalidBackupFormat("Truncated .1pux ZIP header.".to_string()));
        }
        let entry_name = std::str::from_utf8(&zip_bytes[name_start..name_start + name_len]).unwrap_or("");

        // Handle data descriptor (bit 3) by locating next PK signature if comp_size == 0
        let actual_comp_size = if comp_size == 0 && (flags & 0x0008) != 0 {
            zip_bytes[data_start..]
                .windows(4)
                .position(|w| w == [0x50, 0x4b, 0x07, 0x08] || w == [0x50, 0x4b, 0x03, 0x04] || w == [0x50, 0x4b, 0x01, 0x02])
                .ok_or_else(|| DbError::InvalidBackupFormat("Invalid .1pux ZIP stream.".to_string()))?
        } else {
            comp_size
        };

        let data_end = data_start.saturating_add(actual_comp_size);
        if data_end > zip_bytes.len() {
            return Err(DbError::InvalidBackupFormat("Truncated .1pux ZIP entry.".to_string()));
        }

        if entry_name == "export.data" || entry_name.ends_with("/export.data") {
            let slice = &zip_bytes[data_start..data_end];
            return match method {
                0 => {
                    if slice.len() > MAX_1PUX_UNCOMPRESSED {
                        return Err(DbError::InvalidBackupFormat(".1pux export.data exceeds size limit.".to_string()));
                    }
                    Ok(slice.to_vec())
                }
                8 => {
                    let mut decoder = DeflateDecoder::new(slice).take((MAX_1PUX_UNCOMPRESSED + 1) as u64);
                    let mut out = Vec::new();
                    decoder
                        .read_to_end(&mut out)
                        .map_err(|e| DbError::InvalidBackupFormat(format!("Failed to deflate .1pux: {}", e)))?;
                    if out.len() > MAX_1PUX_UNCOMPRESSED {
                        return Err(DbError::InvalidBackupFormat(".1pux export.data exceeds size limit.".to_string()));
                    }
                    Ok(out)
                }
                _ => Err(DbError::InvalidBackupFormat(format!(
                    "Unsupported .1pux ZIP compression method {}.",
                    method
                ))),
            };
        }

        pos = data_end;
        if (flags & 0x0008) != 0 && pos + 12 <= zip_bytes.len() {
            if &zip_bytes[pos..pos + 4] == b"PK\x07\x08" {
                pos += 16;
            } else {
                pos += 12;
            }
        }
    }

    Err(DbError::InvalidBackupFormat(
        "Could not find export.data inside .1pux archive.".to_string(),
    ))
}

#[derive(Deserialize)]
struct OnePuxRoot {
    #[serde(default)]
    accounts: Vec<OnePuxAccount>,
}

#[derive(Deserialize)]
struct OnePuxAccount {
    #[serde(default)]
    vaults: Vec<OnePuxVault>,
}

#[derive(Deserialize)]
struct OnePuxVault {
    #[serde(default)]
    attrs: OnePuxVaultAttrs,
    #[serde(default)]
    items: Vec<OnePuxItem>,
}

#[derive(Default, Deserialize)]
struct OnePuxVaultAttrs {
    #[serde(default)]
    name: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OnePuxItem {
    #[serde(default)]
    category_uuid: String,
    #[serde(default)]
    fav_index: i64,
    #[serde(default)]
    state: String,
    #[serde(default)]
    overview: OnePuxOverview,
    #[serde(default)]
    details: OnePuxDetails,
}

#[derive(Default, Deserialize)]
struct OnePuxOverview {
    #[serde(default)]
    title: String,
    #[serde(default)]
    url: String,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OnePuxDetails {
    #[serde(default)]
    login_fields: Vec<OnePuxLoginField>,
    #[serde(default)]
    notes_plain: String,
    #[serde(default)]
    sections: Vec<OnePuxSection>,
}

#[derive(Deserialize)]
struct OnePuxLoginField {
    #[serde(default)]
    value: String,
    #[serde(default)]
    designation: String,
    #[serde(default)]
    name: String,
    #[serde(rename = "fieldType", default)]
    field_type: String,
}

#[derive(Deserialize)]
struct OnePuxSection {
    #[serde(default)]
    fields: Vec<OnePuxSectionField>,
}

#[derive(Deserialize)]
struct OnePuxSectionField {
    #[serde(default)]
    title: String,
    #[serde(default)]
    value: serde_json::Value,
}

// ----------------------------------------------------------------------------
// 9. parse_onepassword_1pux
// - Parses a 1Password `.1pux` ZIP archive (or raw `export.data` JSON) into
//   custom categories and `VaultEntry` items.
//
// Args:
//   - raw_bytes: Raw bytes of a `.1pux` ZIP archive or uncompressed JSON.
//
// Return:
//   - Result<ParsedImportBatch, DbError>: Parsed categories, entries, and
//     skipped-row count.
// ----------------------------------------------------------------------------
pub fn parse_onepassword_1pux(raw_bytes: &[u8]) -> Result<ParsedImportBatch, DbError> {
    let json_bytes = if raw_bytes.starts_with(b"PK\x03\x04") {
        extract_1pux_export_data(raw_bytes)?
    } else {
        if raw_bytes.len() > MAX_1PUX_UNCOMPRESSED {
            return Err(DbError::InvalidBackupFormat(
                ".1pux payload exceeds size limit.".to_string(),
            ));
        }
        raw_bytes.to_vec()
    };

    let root: OnePuxRoot = serde_json::from_slice(&json_bytes)
        .map_err(|e| DbError::InvalidBackupFormat(format!("Invalid 1Password .1pux JSON: {}", e)))?;

    let now = current_unix_timestamp();
    let mut seen_cats: HashMap<String, CustomCategory> = HashMap::new();
    let mut entries = Vec::new();
    let mut skipped_rows = 0usize;

    for account in root.accounts {
        for vault in account.vaults {
            let vault_name = vault.attrs.name.trim();
            let folder_opt = if vault_name.is_empty() || vault_name.eq_ignore_ascii_case("Private") || vault_name.eq_ignore_ascii_case("Personal") {
                None
            } else {
                Some(vault_name)
            };

            for item in vault.items {
                if item.state.eq_ignore_ascii_case("archived") || item.state.eq_ignore_ascii_case("trashed") {
                    skipped_rows += 1;
                    continue;
                }

                let default_cat = match item.category_uuid.as_str() {
                    "002" => "card",
                    "003" => "note",
                    "004" => "identity",
                    "006" => "bank",
                    "109" => "wifi",
                    "114" => "ssh_key",
                    _ => "login",
                };
                let category = register_folder_category(folder_opt, default_cat, now, &mut seen_cats);

                let mut fields = Vec::new();
                for lf in &item.details.login_fields {
                    let val = lf.value.trim();
                    if val.is_empty() {
                        continue;
                    }
                    if lf.designation.eq_ignore_ascii_case("username") {
                        push_non_empty_field(&mut fields, "Username", FieldType::Text, Some(val));
                    } else if lf.designation.eq_ignore_ascii_case("password") || lf.field_type.eq_ignore_ascii_case("P") {
                        push_non_empty_field(&mut fields, "Password", FieldType::Concealed, Some(val));
                    } else {
                        let lbl = if !lf.name.trim().is_empty() { lf.name.trim() } else { "Field" };
                        push_non_empty_field(&mut fields, lbl, FieldType::Text, Some(val));
                    }
                }

                if !item.overview.url.trim().is_empty() {
                    push_non_empty_field(&mut fields, "Website", FieldType::Url, Some(&item.overview.url));
                }

                for sec in &item.details.sections {
                    for sf in &sec.fields {
                        let lbl = if sf.title.trim().is_empty() { "Field" } else { sf.title.trim() };
                        if let Some(obj) = sf.value.as_object() {
                            if let Some(totp) = obj.get("totp").and_then(|v| v.as_str()) {
                                push_non_empty_field(&mut fields, lbl, FieldType::Totp, Some(totp));
                            } else if let Some(concealed) = obj.get("concealed").and_then(|v| v.as_str()) {
                                push_non_empty_field(&mut fields, lbl, FieldType::Concealed, Some(concealed));
                            } else if let Some(s) = obj.get("string").and_then(|v| v.as_str()) {
                                push_non_empty_field(&mut fields, lbl, FieldType::Text, Some(s));
                            } else if let Some(u) = obj.get("url").and_then(|v| v.as_str()) {
                                push_non_empty_field(&mut fields, lbl, FieldType::Url, Some(u));
                            } else if let Some(e) = obj.get("email").and_then(|v| v.get("email_address")).and_then(|v| v.as_str()) {
                                push_non_empty_field(&mut fields, lbl, FieldType::Text, Some(e));
                            }
                        }
                    }
                }

                let notes = {
                    let trimmed = item.details.notes_plain.trim();
                    if trimmed.is_empty() { None } else { Some(trimmed.to_string()) }
                };
                let title = if !item.overview.title.trim().is_empty() {
                    item.overview.title.trim().to_string()
                } else {
                    hostname_from_url(&item.overview.url).unwrap_or_else(|| "Untitled".to_string())
                };

                if title == "Untitled" && fields.is_empty() && notes.is_none() {
                    skipped_rows += 1;
                    continue;
                }

                ensure_entry_capacity(entries.len())?;
                let mut entry = build_imported_entry(title, category, item.fav_index > 0, fields, notes, now);
                entry.categories = super::entries::sanitize_entry_categories(&entry.category, &[]);
                entries.push(entry);
            }
        }
    }

    Ok(ParsedImportBatch {
        categories: seen_cats.into_values().collect(),
        entries,
        skipped_rows,
    })
}

// ----------------------------------------------------------------------------
// Unified Third-Party Import Dispatchers
// ----------------------------------------------------------------------------

// ----------------------------------------------------------------------------
// 10. parse_third_party_import
// - Dispatches UTF-8 third-party export parsing by requested `ThirdPartyFormat`.
//
// Args:
//   - raw: UTF-8 export text content.
//   - format: Third-party source format selector.
//
// Return:
//   - Result<ParsedImportBatch, DbError>: Parsed import batch for the format.
// ----------------------------------------------------------------------------
pub fn parse_third_party_import(
    raw: &str,
    format: ThirdPartyFormat,
) -> Result<ParsedImportBatch, DbError> {
    match format {
        ThirdPartyFormat::BitwardenJson => parse_bitwarden_json(raw),
        ThirdPartyFormat::BitwardenCsv => parse_bitwarden_csv(raw),
        ThirdPartyFormat::ChromeCsv => parse_chrome_csv(raw),
        ThirdPartyFormat::FirefoxCsv => parse_firefox_csv(raw),
        ThirdPartyFormat::OnePasswordCsv => parse_onepassword_csv(raw),
        ThirdPartyFormat::KeepassXml => parse_keepass_xml(raw),
        ThirdPartyFormat::OnePassword1Pux => parse_onepassword_1pux(raw.as_bytes()),
        ThirdPartyFormat::GoogleCsv => parse_google_csv(raw),
        ThirdPartyFormat::AppleCsv => parse_apple_csv(raw),
    }
}

// ----------------------------------------------------------------------------
// 11. parse_third_party_import_bytes
// - Dispatches third-party export parsing from raw bytes, supporting both
//   binary `.1pux` ZIP archives and UTF-8 text formats.
//
// Args:
//   - raw: Raw file byte slice.
//   - format: Third-party source format selector.
//
// Return:
//   - Result<ParsedImportBatch, DbError>: Parsed import batch for the format.
// ----------------------------------------------------------------------------
pub fn parse_third_party_import_bytes(
    raw: &[u8],
    format: ThirdPartyFormat,
) -> Result<ParsedImportBatch, DbError> {
    if format == ThirdPartyFormat::OnePassword1Pux {
        return parse_onepassword_1pux(raw);
    }
    let text = std::str::from_utf8(raw)
        .map_err(|_| DbError::InvalidBackupFormat("Import file must be valid UTF-8.".to_string()))?;
    parse_third_party_import(text, format)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_importers_reject_excessive_xml_depth_and_oversized_1pux() {
        // 1. KeePass XML exceeding MAX_XML_DEPTH nested <Group> tags must be rejected
        let mut deep_xml = String::from("<KeePassFile><Root>");
        for _ in 0..=MAX_XML_DEPTH {
            deep_xml.push_str("<Group>");
        }
        for _ in 0..=MAX_XML_DEPTH {
            deep_xml.push_str("</Group>");
        }
        deep_xml.push_str("</Root></KeePassFile>");
        assert!(matches!(
            parse_keepass_xml(&deep_xml),
            Err(DbError::InvalidBackupFormat(_))
        ));

        // 2. Non-ZIP raw 1PUX payload exceeding MAX_1PUX_UNCOMPRESSED must be rejected before JSON parse
        let oversized = vec![b' '; MAX_1PUX_UNCOMPRESSED + 1];
        assert!(matches!(
            parse_onepassword_1pux(&oversized),
            Err(DbError::InvalidBackupFormat(_))
        ));
    }
}
