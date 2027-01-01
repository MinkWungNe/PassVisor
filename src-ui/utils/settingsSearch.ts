// ============================================================================
// File: settingsSearch.ts
// Description: Hardened client-side search normalizer and multi-token matcher
//              for SettingsView. Uses pure substring matching (zero RegExp /
//              zero ReDoS / zero raw HTML) with Vietnamese diacritic folding.
// ============================================================================

export const MAX_SETTINGS_SEARCH_CHARS = 100;

export type SettingsSearchSection =
  | "appearance"
  | "security"
  | "desktop"
  | "autofill"
  | "sync"
  | "data"
  | "about";

export interface SettingsSearchItem {
  id: string;
  section: SettingsSearchSection;
  sectionLabel: string;
  title: string;
  description: string;
  keywords: readonly string[];
}

const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/g;
const DIACRITICS_RE = /[\u0300-\u036f]/g;
const WHITESPACE_RE = /\s+/g;

// ----------------------------------------------------------------------------
// 1. normalizeSettingsSearchText
// - Caps length, strips control chars, folds Vietnamese diacritics, and
//   normalizes whitespace for safe, case/accent-insensitive substring search.
// ----------------------------------------------------------------------------
export function normalizeSettingsSearchText(raw: string): string {
  if (!raw) return "";
  const capped = raw.length > MAX_SETTINGS_SEARCH_CHARS ? raw.slice(0, MAX_SETTINGS_SEARCH_CHARS) : raw;
  return capped
    .replace(CONTROL_CHARS_RE, " ")
    .replace(/[đĐ]/g, "d")
    .normalize("NFD")
    .replace(DIACRITICS_RE, "")
    .toLowerCase()
    .replace(WHITESPACE_RE, " ")
    .trim();
}

// ----------------------------------------------------------------------------
// 2. filterSettingsSearchItems
// - Matches all whitespace-delimited query tokens using pure String.includes()
//   and ranks matches by title prefix -> title -> keywords/section -> description.
// ----------------------------------------------------------------------------
export function filterSettingsSearchItems(
  items: readonly SettingsSearchItem[],
  rawQuery: string
): SettingsSearchItem[] {
  const normalizedQuery = normalizeSettingsSearchText(rawQuery);
  if (!normalizedQuery) return [];

  const tokens = normalizedQuery.split(" ").filter(Boolean);
  if (tokens.length === 0) return [];

  const scored: Array<{ item: SettingsSearchItem; score: number; order: number }> = [];

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const normTitle = normalizeSettingsSearchText(item.title);
    const normDesc = normalizeSettingsSearchText(item.description);
    const normSection = normalizeSettingsSearchText(item.sectionLabel);
    const normKeywords = item.keywords.map((k) => normalizeSettingsSearchText(k)).join(" ");
    const combined = `${normTitle} ${normSection} ${normKeywords} ${normDesc}`;

    let allMatch = true;
    for (const tok of tokens) {
      if (!combined.includes(tok)) {
        allMatch = false;
        break;
      }
    }
    if (!allMatch) continue;

    let score = 1;
    if (normTitle.startsWith(normalizedQuery)) {
      score = 4;
    } else if (normTitle.includes(normalizedQuery) || tokens.every((t) => normTitle.includes(t))) {
      score = 3;
    } else if (tokens.every((t) => normKeywords.includes(t) || normSection.includes(t))) {
      score = 2;
    }

    scored.push({ item, score, order: i });
  }

  scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.order - b.order));
  return scored.map((entry) => entry.item);
}
