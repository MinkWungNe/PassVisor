// ============================================================================
// File: categoryValidation.ts
// Description: Shared validation & sanitization for custom vault categories,
//              matching Rust backend rules (Unicode letters/numbers, _, -, +).
// ============================================================================

import type { TranslationKey } from "../i18n";

export const MAX_CATEGORY_NAME_LEN = 32;
export const RESERVED_CATEGORIES = [
  "all",
  "favorites",
  "login",
  "card",
  "note",
  "identity",
  "wifi",
  "ssh_key",
  "bank",
  "totp",
  "trash",
] as const;

export type CategoryValidationResult =
  | { ok: true; name: string; normalized: string }
  | { ok: false; errorKey: TranslationKey; params?: Record<string, string | number> };

const ALLOWED_CHARS_RE = /^[\p{L}\p{N} _\-+]+$/u;
const CONTROL_OR_OTHER_WS_RE = /[\p{Cc}\p{Cf}\t\n\r\v\f]/u;

// ----------------------------------------------------------------------------
// 1. validateCategoryName
// - Sanitizes and validates a custom category name against length, charset,
//   reserved-name, and duplicate constraints.
//
// Args:
//   - raw: User-entered category name string.
//   - existingNames: Existing custom category names to check for duplicates.
//
// Return:
//   - CategoryValidationResult: Validated/normalized name or i18n error payload.
// ----------------------------------------------------------------------------
export function validateCategoryName(
  raw: string,
  existingNames: string[] = []
): CategoryValidationResult {
  if (CONTROL_OR_OTHER_WS_RE.test(raw)) {
    return { ok: false, errorKey: "cat.errControl" };
  }

  // Collapse multiple ASCII spaces into one and trim edges
  const clean = raw
    .trim()
    .split(" ")
    .filter((part) => part.length > 0)
    .join(" ");

  const chars = Array.from(clean);
  if (chars.length === 0 || chars.length > MAX_CATEGORY_NAME_LEN) {
    return { ok: false, errorKey: "cat.errLength" };
  }

  if (!ALLOWED_CHARS_RE.test(clean)) {
    return { ok: false, errorKey: "cat.errCharset" };
  }

  const normalized = clean.toLocaleLowerCase();
  if ((RESERVED_CATEGORIES as readonly string[]).includes(normalized)) {
    return { ok: false, errorKey: "cat.errReserved", params: { name: clean } };
  }

  const isDuplicate = existingNames.some((n) => n.toLocaleLowerCase() === normalized);
  if (isDuplicate) {
    return { ok: false, errorKey: "cat.errDuplicate", params: { name: clean } };
  }

  return { ok: true, name: clean, normalized };
}
