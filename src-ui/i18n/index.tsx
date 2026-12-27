// ============================================================================
// File: index.tsx
// Description: Internationalization provider, translation helper, and React
//              hook managing English and Vietnamese dictionaries.
// ============================================================================

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { en, TranslationKey } from "./en";
import { vi } from "./vi";

export type Language = "en" | "vi";
export type { TranslationKey };

const STORAGE_KEY = "passvisor_language";
const DICTIONARIES: Record<Language, Record<TranslationKey, string>> = { en, vi };

// ----------------------------------------------------------------------------
// 1. translate
// - Resolves a localized string by key and interpolates `{token}` placeholders.
//
// Args:
//   - lang: Active language code ("en" | "vi").
//   - key: Translation dictionary key.
//   - params: Optional map of placeholder values to interpolate.
//
// Return:
//   - string: Formatted localized string with fallback to English.
// ----------------------------------------------------------------------------
export function translate(
  lang: Language,
  key: TranslationKey,
  params?: Record<string, string | number>
): string {
  const template = DICTIONARIES[lang][key] ?? en[key];
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (_, token: string) =>
    token in params ? String(params[token]) : `{${token}}`
  );
}

interface I18nContextValue {
  lang: Language;
  setLang: (lang: Language) => void;
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
}

const I18nContext = createContext<I18nContextValue>({
  lang: "en",
  setLang: () => {},
  t: (key, params) => translate("en", key, params),
});

function detectInitialLanguage(): Language {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "en" || saved === "vi") return saved;
  } catch {
    // Ignore storage errors in restricted environments
  }
  if (typeof navigator !== "undefined" && navigator.language.toLowerCase().startsWith("vi")) {
    return "vi";
  }
  return "en";
}

// ----------------------------------------------------------------------------
// 2. I18nProvider
// - React context provider persisting language preference and syncing across tabs.
//
// Args:
//   - children: Descendant React elements receiving localization context.
//
// Return:
//   - JSX.Element: Context provider wrapping the application tree.
// ----------------------------------------------------------------------------
export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<Language>(detectInitialLanguage);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, lang);
    } catch {
      // Ignore storage errors
    }
    if (typeof document !== "undefined") {
      document.documentElement.lang = lang;
    }
  }, [lang]);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY && (e.newValue === "en" || e.newValue === "vi")) {
        setLangState(e.newValue);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const setLang = useCallback((next: Language) => {
    setLangState(next);
  }, []);

  const t = useCallback(
    (key: TranslationKey, params?: Record<string, string | number>) => translate(lang, key, params),
    [lang]
  );

  const value = useMemo(() => ({ lang, setLang, t }), [lang, setLang, t]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
};

// ----------------------------------------------------------------------------
// 3. useI18n
// - Accesses the active language, language setter, and `t` translation helper.
//
// Return:
//   - I18nContextValue: Current localization context state and helpers.
// ----------------------------------------------------------------------------
export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
