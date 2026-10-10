// ============================================================================
// File: SettingsView.tsx
// Description: Full-height settings view with theme selection, display language
//              switcher, auto-lock info, and accurate GPL-3.0 metadata.
// ============================================================================

import React, { useEffect, useState } from "react";
import { Shield, Moon, Sun, ArrowLeft, Clock, Info, Languages } from "lucide-react";
import { ThemeMode } from "../../hooks/useTheme";
import { Language, TranslationKey, useI18n } from "../../i18n";
import { getAutoLockTimeout, setAutoLockTimeout } from "../../services/tauriApi";
import { Tooltip } from "../common/Tooltip";

const AUTO_LOCK_PRESETS: Array<{ secs: number; labelKey: TranslationKey }> = [
  { secs: 60, labelKey: "settings.timeout1m" },
  { secs: 300, labelKey: "settings.timeout5m" },
  { secs: 900, labelKey: "settings.timeout15m" },
  { secs: 1800, labelKey: "settings.timeout30m" },
];

export interface SettingsViewProps {
  theme: ThemeMode;
  onThemeChange: (theme: ThemeMode) => void;
  onClose: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  theme,
  onThemeChange,
  onClose,
}) => {
  const { lang, setLang, t } = useI18n();
  const [timeoutSecs, setTimeoutSecs] = useState<number>(300);

  useEffect(() => {
    let active = true;
    getAutoLockTimeout()
      .then((secs) => {
        if (active) setTimeoutSecs(secs);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleSelectTimeout = async (secs: number) => {
    setTimeoutSecs(secs);
    try {
      await setAutoLockTimeout(secs);
    } catch (err) {
      console.error("Failed to update auto-lock timeout:", err);
    }
  };

  return (
    <div className="flex-1 bg-zinc-50 dark:bg-zinc-950 flex flex-col h-full overflow-y-auto text-left transition-colors duration-150">
      {/* Top Header */}
      <div className="p-6 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Tooltip content={t("common.backToItems")} placement="right">
            <button
              type="button"
              onClick={onClose}
              aria-label={t("common.backToItems")}
              className="p-2 rounded-xl border border-transparent text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200/60 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-900 transition-all duration-150 cursor-pointer"
            >
              <ArrowLeft size={18} />
            </button>
          </Tooltip>
          <div>
            <h2 className="text-xl font-bold tracking-tight text-zinc-900 dark:text-white">
              {t("settings.title")}
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
              {t("settings.subtitle")}
            </p>
          </div>
        </div>
      </div>

      {/* Main Settings Sections */}
      <div className="p-6 flex flex-col gap-8 max-w-2xl">
        {/* Section 1: Appearance Theme */}
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
            <Moon size={14} />
            <span>{t("settings.themeHeading")}</span>
          </div>

          <div className="p-1 rounded-2xl bg-zinc-200 dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-800 grid grid-cols-3 gap-1 relative shadow-inner">
            <button
              type="button"
              onClick={() => onThemeChange("light")}
              className={`flex items-center justify-center gap-2 py-2 px-3 rounded-xl text-xs font-semibold transition-colors duration-150 cursor-pointer ${
                theme === "light"
                  ? "bg-white text-zinc-950 shadow-xs"
                  : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              }`}
            >
              <Sun size={15} />
              <span>{t("settings.themeLight")}</span>
            </button>

            <button
              type="button"
              onClick={() => onThemeChange("dark")}
              className={`flex items-center justify-center gap-2 py-2 px-3 rounded-xl text-xs font-semibold transition-colors duration-150 cursor-pointer ${
                theme === "dark"
                  ? "bg-zinc-800 text-white shadow-xs"
                  : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              }`}
            >
              <Moon size={15} />
              <span>{t("settings.themeDark")}</span>
            </button>

            <button
              type="button"
              onClick={() => onThemeChange("system")}
              className={`flex items-center justify-center gap-2 py-2 px-3 rounded-xl text-xs font-semibold transition-colors duration-150 cursor-pointer ${
                theme === "system"
                  ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white shadow-xs"
                  : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              }`}
            >
              <span className="w-3.5 h-3.5 rounded-full border border-current flex items-center justify-center text-[9px] font-bold">
                A
              </span>
              <span>{t("settings.themeSystem")}</span>
            </button>
          </div>
          <p className="text-[11px] text-zinc-500 px-1">
            {theme === "system"
              ? t("settings.themeHintSystem")
              : theme === "light"
              ? t("settings.themeHintLight")
              : t("settings.themeHintDark")}
          </p>
        </div>

        {/* Section 2: Display Language */}
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
            <Languages size={14} />
            <span>{t("settings.langHeading")}</span>
          </div>

          <div className="p-1 rounded-2xl bg-zinc-200 dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-800 grid grid-cols-2 gap-1 shadow-inner">
            {(
              [
                { id: "en" as Language, label: "English" },
                { id: "vi" as Language, label: "Tiếng Việt" },
              ]
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setLang(opt.id)}
                className={`flex items-center justify-center py-2 px-3 rounded-xl text-xs font-semibold transition-colors duration-150 cursor-pointer ${
                  lang === opt.id
                    ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white shadow-xs"
                    : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <p className="text-[11px] text-zinc-500 px-1">{t("settings.langHint")}</p>
        </div>

        {/* Section 3: Security & Auto-Lock */}
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
            <Clock size={14} />
            <span>{t("settings.securityHeading")}</span>
          </div>

          <div className="p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex flex-col gap-3 shadow-xs">
            <div className="flex flex-col gap-1">
              <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {t("settings.timeoutTitle")}
              </span>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                {t("settings.timeoutDesc")}
              </p>
            </div>
            <div className="p-1 rounded-2xl bg-zinc-200 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-800 grid grid-cols-4 gap-1 shadow-inner">
              {AUTO_LOCK_PRESETS.map((preset) => (
                <button
                  key={preset.secs}
                  type="button"
                  onClick={() => void handleSelectTimeout(preset.secs)}
                  className={`py-2 px-2 rounded-xl text-xs font-semibold transition-colors duration-150 cursor-pointer ${
                    timeoutSecs === preset.secs
                      ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white shadow-xs"
                      : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-900"
                  }`}
                >
                  {t(preset.labelKey)}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-zinc-500 italic">{t("settings.timeoutNote")}</p>
          </div>
        </div>

        {/* Section 4: Studio & App Metadata */}
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
            <Info size={14} />
            <span>{t("settings.aboutHeading")}</span>
          </div>

          <div className="p-5 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex flex-col gap-4 shadow-xs">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-zinc-100 dark:bg-zinc-800 border border-zinc-300 dark:border-zinc-700 flex items-center justify-center text-zinc-800 dark:text-zinc-200">
                <Shield size={22} />
              </div>
              <div>
                <h4 className="text-sm font-bold text-zinc-950 dark:text-zinc-100">
                  {t("settings.appName")}
                </h4>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  {t("settings.version")}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 border-t border-zinc-200 dark:border-zinc-800 text-xs">
              <div>
                <span className="text-zinc-500 dark:text-zinc-400 block">{t("settings.devBy")}</span>
                <span className="font-medium text-zinc-800 dark:text-zinc-200 break-words">
                  MinkWungNe Studio
                </span>
              </div>
              <div>
                <span className="text-zinc-500 dark:text-zinc-400 block">{t("settings.licenseLabel")}</span>
                <span className="font-medium text-zinc-700 dark:text-zinc-300 break-words">
                  {t("settings.licenseValue")}
                </span>
              </div>
              <div>
                <span className="text-zinc-500 dark:text-zinc-400 block">{t("settings.cryptoLabel")}</span>
                <span className="font-mono text-zinc-700 dark:text-zinc-300 break-words">
                  XChaCha20-Poly1305 + Argon2id
                </span>
              </div>
              <div>
                <span className="text-zinc-500 dark:text-zinc-400 block">{t("settings.archLabel")}</span>
                <span className="text-zinc-700 dark:text-zinc-300 break-words">
                  {t("settings.archValue")}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
