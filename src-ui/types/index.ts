// ============================================================================
// File: index.ts
// Description: Frontend TypeScript type definitions for vault entities and state.
// ============================================================================

export type FieldType = "text" | "concealed" | "note" | "url" | "totp";

export interface CustomField {
  id: string;
  label: string;
  field_type: FieldType;
  value: string;
}

export interface VaultEntry {
  id: string;
  title: string;
  category: "login" | "card" | "note" | string;
  is_favorite: boolean;
  fields: CustomField[];
  notes?: string;
  created_at: number; // UTC Unix timestamp in seconds
  updated_at: number; // UTC Unix timestamp in seconds
}

export interface VaultEntryHeader {
  id: string;
  title: string;
  category: "login" | "card" | "note" | string;
  is_favorite: boolean;
  updated_at: number; // UTC Unix timestamp in seconds
}

export interface VaultStatus {
  is_initialized: boolean;
  is_unlocked: boolean;
}

export interface CustomCategory {
  id: string;
  name: string;
  created_at: number;
}

export type ConflictMode = "skip" | "overwrite" | "keep_both";

export type ThirdPartyFormat = "bitwarden_json" | "bitwarden_csv" | "chrome_csv";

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
