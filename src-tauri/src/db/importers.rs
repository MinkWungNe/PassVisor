// ============================================================================
// File: importers.rs
// Description: Zero-allocation-conscious parsers for Bitwarden JSON/CSV and
//              Chrome/Edge password manager CSV exports into PassVisor entries.
// ============================================================================

use std::collections::HashMap;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::models::{CustomCategory, CustomField, FieldType, VaultEntry};
use super::backup::generate_uuid_v4;
use super::categories::validate_category_name;
use super::error::DbError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ThirdPartyFormat {
    BitwardenJson,
    BitwardenCsv,
    ChromeCsv,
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

fn current_unix_timestamp() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

fn push_non_empty_field(
    fields: &mut Vec<CustomField>,
    label: &str,
    field_type: FieldType,
    value: Option<&str>,
) {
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
    let without_scheme = raw_url
        .split_once("://")
        .map(|(_, rest)| rest)
        .unwrap_or(raw_url);
    let host = without_scheme
        .split(&['/', '?', '#'][..])
        .next()
        .unwrap_or("")
        .split(':')
        .next()
        .unwrap_or("")
        .trim();
    if host.is_empty() {
        None
    } else {
        Some(host.to_string())
    }
}

/// Parses an unencrypted Bitwarden JSON export into categories and VaultEntry items.
pub fn parse_bitwarden_json(raw: &str) -> Result<ParsedImportBatch, DbError> {
    let export: BitwardenExport = serde_json::from_str(raw).map_err(|e| {
        DbError::InvalidBackupFormat(format!("Invalid Bitwarden JSON file: {}", e))
    })?;

    if export.encrypted {
        return Err(DbError::InvalidBackupFormat(
            "Encrypted Bitwarden JSON exports are not supported. Export unencrypted JSON or CSV instead.".to_string(),
        ));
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

/// Parses a Bitwarden CSV export into categories and VaultEntry items.
pub fn parse_bitwarden_csv(raw: &str) -> Result<ParsedImportBatch, DbError> {
    let mut reader = csv::ReaderBuilder::new()
        .flexible(true)
        .from_reader(raw.as_bytes());
    let headers = reader
        .headers()
        .map_err(|e| DbError::InvalidBackupFormat(format!("Invalid Bitwarden CSV header: {}", e)))?
        .clone();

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

        entries.push(VaultEntry {
            id: generate_uuid_v4(),
            title,
            category,
            is_favorite,
            fields,
            notes,
            password_history: Vec::new(),
            password_updated_at: None,
            android_packages: Vec::new(),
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

/// Parses a Chrome or Edge Password Manager CSV export (`name,url,username,password,note`).
pub fn parse_chrome_csv(raw: &str) -> Result<ParsedImportBatch, DbError> {
    let mut reader = csv::ReaderBuilder::new()
        .flexible(true)
        .from_reader(raw.as_bytes());
    let headers = reader
        .headers()
        .map_err(|e| DbError::InvalidBackupFormat(format!("Invalid CSV header: {}", e)))?
        .clone();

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

        entries.push(VaultEntry {
            id: generate_uuid_v4(),
            title,
            category: "login".to_string(),
            is_favorite: false,
            fields,
            notes,
            password_history: Vec::new(),
            password_updated_at: None,
            android_packages: Vec::new(),
            created_at: now,
            updated_at: now,
        });
    }

    Ok(ParsedImportBatch {
        categories: Vec::new(),
        entries,
        skipped_rows,
    })
}

/// Dispatches third-party file parsing by requested format.
pub fn parse_third_party_import(
    raw: &str,
    format: ThirdPartyFormat,
) -> Result<ParsedImportBatch, DbError> {
    match format {
        ThirdPartyFormat::BitwardenJson => parse_bitwarden_json(raw),
        ThirdPartyFormat::BitwardenCsv => parse_bitwarden_csv(raw),
        ThirdPartyFormat::ChromeCsv => parse_chrome_csv(raw),
    }
}
