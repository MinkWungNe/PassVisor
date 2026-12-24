// ============================================================================
// File: entry.rs
// Description: Dynamic vault item structures supporting custom ordered fields,
//              templates, memory zeroization on drop, and sanitized debug logging.
// ============================================================================

use serde::{Deserialize, Serialize};
use zeroize::{Zeroize, ZeroizeOnDrop};

pub const PAYLOAD_VERSION_V1: u32 = 1;

fn default_payload_version() -> u32 {
    PAYLOAD_VERSION_V1
}

/// Supported field types for customizable vault cards.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Zeroize)]
#[serde(rename_all = "lowercase")]
pub enum FieldType {
    Text,
    Concealed,
    Note,
    Url,
    Totp,
    Date,
}

/// An individual field within a vault item with custom label, order, and type.
#[derive(Clone, Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
pub struct CustomField {
    #[zeroize(skip)]
    pub id: String,

    #[zeroize(skip)]
    pub label: String,

    #[zeroize(skip)]
    pub field_type: FieldType,

    // Sensitive field value zeroized from RAM upon drop
    pub value: String,
}

impl std::fmt::Debug for CustomField {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let display_val = if matches!(self.field_type, FieldType::Concealed | FieldType::Totp) {
            "[REDACTED]"
        } else {
            &self.value
        };
        f.debug_struct("CustomField")
            .field("id", &self.id)
            .field("label", &self.label)
            .field("field_type", &self.field_type)
            .field("value", &display_val)
            .finish()
    }
}

/// Historical password snapshot stored inside the encrypted vault payload.
#[derive(Clone, Serialize, Deserialize, PartialEq, Eq, Zeroize, ZeroizeOnDrop)]
pub struct PasswordHistoryItem {
    #[zeroize(skip)]
    pub field_label: String,

    pub value: String,

    #[zeroize(skip)]
    pub changed_at: i64,
}

impl std::fmt::Debug for PasswordHistoryItem {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PasswordHistoryItem")
            .field("field_label", &self.field_label)
            .field("value", &"[REDACTED]")
            .field("changed_at", &self.changed_at)
            .finish()
    }
}

/// Encrypted payload containing all dynamic fields and notes of a card.
#[derive(Clone, Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
pub struct VaultItemPayload {
    #[zeroize(skip)]
    #[serde(default = "default_payload_version")]
    pub payload_version: u32,

    pub fields: Vec<CustomField>,
    pub notes: Option<String>,

    #[serde(default)]
    pub password_history: Vec<PasswordHistoryItem>,

    #[zeroize(skip)]
    #[serde(default)]
    pub password_updated_at: Option<i64>,

    #[zeroize(skip)]
    #[serde(default)]
    pub android_packages: Vec<String>,

    #[zeroize(skip)]
    #[serde(default)]
    pub categories: Vec<String>,

    #[zeroize(skip)]
    #[serde(default)]
    pub template: Option<String>,
}

impl Default for VaultItemPayload {
    fn default() -> Self {
        Self {
            payload_version: PAYLOAD_VERSION_V1,
            fields: Vec::new(),
            notes: None,
            password_history: Vec::new(),
            password_updated_at: None,
            android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
        }
    }
}

/// Built-in item template identifiers that define field structure and system behavior.
pub fn is_builtin_template(raw: &str) -> bool {
    matches!(
        raw.trim().to_lowercase().as_str(),
        "login" | "card" | "note" | "identity" | "wifi" | "ssh_key" | "bank" | "totp"
    )
}

/// Resolves an entry's effective item template, falling back to `category` for legacy v0.1–v0.6 records.
pub fn resolve_entry_template(template: Option<&str>, category: &str) -> String {
    if let Some(tpl) = template {
        let norm = tpl.trim().to_lowercase();
        if is_builtin_template(&norm) {
            return norm;
        }
    }
    let cat_norm = category.trim().to_lowercase();
    if is_builtin_template(&cat_norm) {
        cat_norm
    } else {
        "custom".to_string()
    }
}

/// In-memory representation of a decrypted vault entry.
#[derive(Clone, Default, Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
pub struct VaultEntry {
    #[zeroize(skip)]
    pub id: String,

    pub title: String,

    #[zeroize(skip)]
    pub category: String, // "login", "card", "note", "totp", or custom category display name

    #[zeroize(skip)]
    pub is_favorite: bool,

    // Dynamic list of custom fields in user-defined order
    pub fields: Vec<CustomField>,

    // Optional overall notes for the card
    pub notes: Option<String>,

    #[serde(default)]
    pub password_history: Vec<PasswordHistoryItem>,

    #[zeroize(skip)]
    #[serde(default)]
    pub password_updated_at: Option<i64>,

    #[zeroize(skip)]
    #[serde(default)]
    pub android_packages: Vec<String>,

    #[zeroize(skip)]
    #[serde(default)]
    pub categories: Vec<String>,

    #[zeroize(skip)]
    #[serde(default)]
    pub template: Option<String>,

    #[zeroize(skip)]
    pub created_at: i64, // UTC Unix timestamp in seconds

    #[zeroize(skip)]
    pub updated_at: i64, // UTC Unix timestamp in seconds
}

impl std::fmt::Debug for VaultEntry {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("VaultEntry")
            .field("id", &self.id)
            .field("title", &self.title)
            .field("category", &self.category)
            .field("is_favorite", &self.is_favorite)
            .field("fields_count", &self.fields.len())
            .field("has_notes", &self.notes.is_some())
            .field("password_history_count", &self.password_history.len())
            .field("password_updated_at", &self.password_updated_at)
            .field("android_packages_count", &self.android_packages.len())
            .field("categories_count", &self.categories.len())
            .field("created_at", &self.created_at)
            .field("updated_at", &self.updated_at)
            .finish()
    }
}

/// Lightweight summary header for dashboard list view (zero decryption overhead).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct VaultEntryHeader {
    pub id: String,
    pub title: String,
    pub category: String,
    pub is_favorite: bool,
    pub updated_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub deleted_at: Option<i64>,
    #[serde(default)]
    pub categories: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub template: Option<String>,
}

/// Application vault lifecycle and unlock state.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultStatus {
    pub is_initialized: bool,
    pub is_unlocked: bool,
}

/// User-defined vault category stored locally in SQLite.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CustomCategory {
    pub id: String,
    pub name: String,
    pub created_at: i64,
    #[serde(default)]
    pub updated_at: i64,
}
