// ============================================================================
// File: index.ts
// Description: Frontend TypeScript type definitions for vault entities and state.
// ============================================================================

export type FieldType = "text" | "concealed" | "note" | "url" | "totp" | "date";

export type EntrySortBy = "updated_desc" | "title_asc" | "title_desc" | "favorites_first";

export type ExportFormat = "pv_backup" | "encrypted_json" | "plaintext_csv";

export interface AttachmentMeta {
  id: string;
  entry_id: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  created_at: number;
  updated_at: number;
}

export interface CustomField {
  id: string;
  label: string;
  field_type: FieldType;
  value: string;
}

export interface PasswordHistoryItem {
  field_label: string;
  value: string;
  changed_at: number; // UTC Unix timestamp in seconds
}

export const BUILTIN_TEMPLATES = [
  "login",
  "card",
  "note",
  "identity",
  "wifi",
  "ssh_key",
  "bank",
] as const;

export type BuiltinTemplate = (typeof BUILTIN_TEMPLATES)[number];

export function isBuiltinTemplate(raw?: string | null): boolean {
  if (!raw) return false;
  const norm = raw.trim().toLowerCase();
  return (BUILTIN_TEMPLATES as readonly string[]).includes(norm) || norm === "totp";
}

export function getEntryTemplate(item: { template?: string | null; category: string }): string {
  if (item.template && isBuiltinTemplate(item.template)) {
    return item.template.trim().toLowerCase();
  }
  const catNorm = item.category.trim().toLowerCase();
  if (isBuiltinTemplate(catNorm)) {
    return catNorm;
  }
  return "custom";
}

export function getEntryCategories(item: { category: string; categories?: string[] }): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (raw?: string) => {
    const trimmed = raw?.trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(trimmed);
    }
  };
  add(item.category);
  for (const c of item.categories ?? []) {
    add(c);
  }
  return out;
}

export interface VaultEntry {
  id: string;
  title: string;
  category: "login" | "card" | "note" | "identity" | "wifi" | "ssh_key" | "bank" | string;
  categories?: string[];
  template?: string | null;
  is_favorite: boolean;
  fields: CustomField[];
  notes?: string;
  password_history?: PasswordHistoryItem[];
  password_updated_at?: number | null;
  android_packages?: string[];
  created_at: number; // UTC Unix timestamp in seconds
  updated_at: number; // UTC Unix timestamp in seconds
}

export interface VaultEntryHeader {
  id: string;
  title: string;
  category: "login" | "card" | "note" | "identity" | "wifi" | "ssh_key" | "bank" | string;
  categories?: string[];
  template?: string | null;
  is_favorite: boolean;
  updated_at: number; // UTC Unix timestamp in seconds
  deleted_at?: number | null;
}

export interface VaultStatus {
  is_initialized: boolean;
  is_unlocked: boolean;
}

export interface CustomCategory {
  id: string;
  name: string;
  created_at: number;
  updated_at?: number;
}

export type ConflictMode = "skip" | "overwrite" | "keep_both";

export type ThirdPartyFormat =
  | "bitwarden_json"
  | "bitwarden_csv"
  | "chrome_csv"
  | "firefox_csv"
  | "one_password_csv"
  | "keepass_xml"
  | "one_password_1pux"
  | "google_csv"
  | "apple_csv";

export interface BackupPreview {
  format: string;
  total_entries: number;
  new_entries: number;
  conflicts: number;
  categories_count: number;
  exported_at: number;
}

export interface ThirdPartyPreview {
  format: ThirdPartyFormat;
  total_entries: number;
  new_entries: number;
  conflicts: number;
  skipped_rows: number;
}

export interface ImportResult {
  imported: number;
  overwritten: number;
  skipped: number;
  categories_added: number;
}

export type TotpAlgorithm = "SHA1" | "SHA256" | "SHA512";

export interface ParsedTotpUri {
  secret: string;
  issuer: string | null;
  account: string | null;
  algorithm: TotpAlgorithm;
  digits: number;
  period: number;
}

export interface TotpCodeResult {
  code: string;
  digits: number;
  period: number;
  remaining_seconds: number;
  algorithm: TotpAlgorithm;
  issuer: string | null;
  account: string | null;
}

export interface TotpItemSummary {
  entry_id: string;
  entry_title: string;
  entry_category: string;
  is_standalone: boolean;
  is_favorite: boolean;
  field_id: string;
  field_label: string;
  account_hint: string | null;
  issuer: string | null;
  code: string | null;
  digits: number;
  period: number;
  remaining_seconds: number;
  is_invalid: boolean;
}

export interface VaultHealthItem {
  entry_id: string;
  entry_title: string;
  entry_category: string;
  field_label: string | null;
  entropy: number | null;
  reuse_group_size: number | null;
  age_days: number | null;
  breach_count: number | null;
  days_until_expiry?: number | null;
  expiry_date?: string | null;
}

export interface VaultHealthReport {
  score: number;
  total_entries: number;
  login_entries: number;
  passwords_analyzed: number;
  weak: VaultHealthItem[];
  reused: VaultHealthItem[];
  stale: VaultHealthItem[];
  missing_2fa: VaultHealthItem[];
  expiring_soon?: VaultHealthItem[];
  expired?: VaultHealthItem[];
  analyzed_at: number;
}

export interface BreachCheckReport {
  checked_passwords: number;
  unique_prefixes_queried: number;
  breached: VaultHealthItem[];
  checked_at: number;
}

export type BiometricPlatform = "windows" | "android" | "unsupported";

export interface BiometricStatus {
  available: boolean;
  enabled: boolean;
  blocked_by_portable: boolean;
  platform: BiometricPlatform;
  reason: string | null;
}

export interface BiometricPromptOptions {
  promptTitle?: string;
  promptSubtitle?: string;
  promptCancel?: string;
}

export interface BiometricUnlockResult {
  ok: boolean;
  code?: string;
  message?: string;
}

export interface AndroidAutofillStatus {
  supported: boolean;
  enabled: boolean;
}

export interface InstalledAndroidApp {
  package_name: string;
  label: string;
  icon_data_url: string | null;
}

export interface QrScanResponse {
  status: "OK" | "CANCELLED" | "DENIED" | "ERROR" | "UNAVAILABLE";
  content: string | null;
  error_message: string | null;
}

export type SyncProviderType = "none" | "local_folder" | "web_dav" | "g_drive";

export interface SyncStatus {
  configured: boolean;
  provider_type: SyncProviderType;
  provider_label: string | null;
  last_synced_at: number | null;
  last_error: string | null;
  is_syncing: boolean;
  pending_changes: number;
}

export interface SyncCycleReport {
  applied_deltas: number;
  pushed_items: number;
  conflicts_preserved: number;
  compacted: boolean;
  synced_at: number;
}

export type RemoteProviderInput =
  | { type: "local_folder"; folder_path: string }
  | { type: "web_dav"; url: string; username: string; password: string }
  | { type: "g_drive_pending" };

export interface RemoteVaultInspectResult {
  vault_id: string;
  key_version: number;
  updated_at: number;
  has_checkpoint: boolean;
  delta_count: number;
}

export interface JoinSyncResult {
  vault_id: string;
  imported_entries: number;
  imported_categories: number;
  synced_at: number;
}

export interface RecoveryKeyStatus {
  enabled: boolean;
  hint: string | null;
  created_at: number | null;
}

export interface GeneratedRecoveryKey {
  recovery_key: string;
  hint: string;
  created_at: number;
}

export interface BrowserExtensionStatus {
  supported: boolean;
  registered: boolean;
  extension_id: string | null;
  manifest_path: string | null;
  is_portable: boolean;
}
