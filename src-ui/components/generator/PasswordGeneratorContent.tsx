// ============================================================================
// File: PasswordGeneratorContent.tsx
// Description: Shared CSPRNG password generator UI used by both desktop modal
//              and mobile full-screen generator view.
// ============================================================================

import React, { useEffect, useRef, useState } from "react";
import { Copy, Check, RefreshCw, KeyRound } from "lucide-react";
import { Button } from "../common/Button";
import {
  calculatePassphraseStrength,
  calculatePasswordStrength,
  generatePassphrase,
  generatePassword,
  GeneratorMode,
  GeneratorOptions,
  PassphraseOptions,
  PassphraseSeparator,
} from "../../services/passwordGen";
import { TranslationKey, useI18n } from "../../i18n";
import { Tooltip } from "../common/Tooltip";
import { SpotlightBorder } from "../common/SpotlightBorder";

export interface PasswordGeneratorContentProps {
  active?: boolean;
  variant?: "modal" | "mobile";
  onCopy: (text: string, fieldId?: string, isSensitive?: boolean) => void;
  onApply?: (password: string) => void;
  onClose?: () => void;
}

const CHAR_SET_FIELDS: Array<{
  key: keyof Pick<GeneratorOptions, "uppercase" | "lowercase" | "numbers" | "symbols">;
  modalKey: TranslationKey;
  mobileKey: TranslationKey;
}> = [
  { key: "uppercase", modalKey: "gen.upper", mobileKey: "gen.upperMobile" },
  { key: "lowercase", modalKey: "gen.lower", mobileKey: "gen.lowerMobile" },
  { key: "numbers", modalKey: "gen.numbers", mobileKey: "gen.numbers" },
  { key: "symbols", modalKey: "gen.symbols", mobileKey: "gen.symbolsMobile" },
];

const SEPARATOR_CHOICES: Array<{ value: PassphraseSeparator; labelKey: TranslationKey }> = [
  { value: "-", labelKey: "gen.sepHyphen" },
  { value: " ", labelKey: "gen.sepSpace" },
  { value: ".", labelKey: "gen.sepDot" },
  { value: "_", labelKey: "gen.sepUnderscore" },
];

// ----------------------------------------------------------------------------
// 1. PasswordGeneratorContent
// - Shared CSPRNG password and passphrase generator body for modal and mobile.
//
// Args:
//   - active: Triggers fresh generation when the container becomes active.
//   - variant: Layout presentation mode ("modal" or "mobile").
//   - onCopy: Callback copying the generated secret to clipboard securely.
//   - onApply: Optional callback applying the generated secret to a form field.
//   - onClose: Optional callback closing the enclosing modal dialog.
//
// Return:
//   - JSX.Element: Rendered generator controls, output box, and entropy gauge.
// ----------------------------------------------------------------------------
export const PasswordGeneratorContent: React.FC<PasswordGeneratorContentProps> = ({
  active = true,
  variant = "modal",
  onCopy,
  onApply,
  onClose,
}) => {
  const { t } = useI18n();
  const [mode, setMode] = useState<GeneratorMode>("password");
  const [options, setOptions] = useState<GeneratorOptions>({
    length: 16,
    uppercase: true,
    lowercase: true,
    numbers: true,
    symbols: true,
  });
  const [passphraseOptions, setPassphraseOptions] = useState<PassphraseOptions>({
    wordCount: 5,
    separator: "-",
    capitalize: true,
    includeNumber: true,
  });
  const [password, setPassword] = useState("");
  const [copied, setCopied] = useState(false);
  const copiedTimerRef = useRef<number | null>(null);

  const isMobile = variant === "mobile";

  // --------------------------------------------------------------------------
  // Handler: handleRegenerate
  // - Generates a fresh CSPRNG password or passphrase using current options.
  // --------------------------------------------------------------------------
  const handleRegenerate = () => {
    setPassword(
      mode === "passphrase" ? generatePassphrase(passphraseOptions) : generatePassword(options)
    );
    setCopied(false);
  };

  useEffect(() => {
    if (active) {
      setPassword(
        mode === "passphrase" ? generatePassphrase(passphraseOptions) : generatePassword(options)
      );
      setCopied(false);
    }
  }, [active, mode, options, passphraseOptions]);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  const strength =
    mode === "passphrase"
      ? calculatePassphraseStrength(passphraseOptions)
      : calculatePasswordStrength(password);

  const strengthLabel = (() => {
    switch (strength.label) {
      case "Very Weak":
        return t("strength.veryWeak");
      case "Weak":
        return t("strength.weak");
      case "Fair":
        return t("strength.fair");
      case "Strong":
        return t("strength.strong");
      case "Very Strong":
        return t("strength.veryStrong");
      default:
        return t("strength.empty");
    }
  })();

  // --------------------------------------------------------------------------
  // Handler: handleCopyPassword
  // - Copies the generated secret to clipboard and flashes copied feedback.
  // --------------------------------------------------------------------------
  const handleCopyPassword = () => {
    if (!password) return;
    onCopy(password, isMobile ? "mobile_generator_field" : "generator_pass", true);
    setCopied(true);
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
    }
    copiedTimerRef.current = window.setTimeout(() => setCopied(false), 2000);
  };

  // --------------------------------------------------------------------------
  // Handler: handleApplyPassword
  // - Passes the generated password to the caller field and closes the modal.
  // --------------------------------------------------------------------------
  const handleApplyPassword = () => {
    if (onApply) {
      onApply(password);
      onClose?.();
    }
  };

  return (
    <div className="flex flex-col gap-5 text-left">
      {/* Mode Switcher: Password vs Passphrase */}
      <div
        role="tablist"
        aria-label={t("gen.title")}
        className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 select-none"
      >
        {(["password", "passphrase"] as const).map((tabMode) => {
          const isSelected = mode === tabMode;
          return (
            <button
              key={tabMode}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => setMode(tabMode)}
              className={`${isMobile ? "h-11" : "h-8"} rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                isSelected
                  ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white shadow-xs"
                  : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
              }`}
            >
              {tabMode === "password" ? t("gen.modePassword") : t("gen.modePassphrase")}
            </button>
          );
        })}
      </div>

      {/* Output Display Box */}
      <div className="bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-2xl p-4 flex flex-col gap-2">
        <div className="flex items-center justify-between gap-3">
          <span className="font-mono text-base font-semibold text-zinc-900 dark:text-white tracking-wider break-all select-all">
            {password}
          </span>
          <div className="flex items-center gap-1.5 shrink-0 select-none">
            <Tooltip content={t("gen.regenerate")} placement="top">
              <button
                type="button"
                onClick={handleRegenerate}
                aria-label={t("gen.regenerate")}
                className={`${isMobile ? "w-11 h-11 flex items-center justify-center" : "p-2"} rounded-xl border border-transparent text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200/60 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer`}
              >
                <RefreshCw size={isMobile ? 18 : 15} />
              </button>
            </Tooltip>
            {!isMobile && (
              <Tooltip content={t("gen.copyBtn")} placement="top">
                <button
                  type="button"
                  onClick={handleCopyPassword}
                  aria-label={t("gen.copyBtn")}
                  className="p-2 rounded-xl border border-transparent text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200/60 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                >
                  {copied ? <Check size={15} className="text-emerald-600 dark:text-emerald-400" /> : <Copy size={15} />}
                </button>
              </Tooltip>
            )}
          </div>
        </div>

        {/* Entropy Gauge */}
        <div className="flex flex-col gap-1.5 mt-1">
          <div className="flex justify-between text-[11px]">
            <span className="text-zinc-500 dark:text-zinc-400 font-medium">
              {t("strength.label", { label: strengthLabel })}
            </span>
            <span className="text-zinc-400 dark:text-zinc-500 font-mono tabular-nums">
              {t("strength.entropyBits", { entropy: strength.entropy })}
            </span>
          </div>
          <div className="w-full h-1.5 bg-zinc-200 dark:bg-zinc-800 rounded-full overflow-hidden flex gap-1">
            {[1, 2, 3, 4].map((tier) => (
              <div
                key={tier}
                className={`h-full flex-1 rounded-full transition-all duration-300 ${
                  tier <= strength.score ? strength.colorClass : "bg-transparent"
                }`}
              />
            ))}
          </div>
        </div>
      </div>

      {isMobile && (
        <button
          type="button"
          onClick={handleCopyPassword}
          className="w-full py-3.5 px-4 rounded-2xl bg-zinc-950 dark:bg-white text-white dark:text-zinc-950 font-semibold text-sm flex items-center justify-center gap-2 active:scale-98 transition-all cursor-pointer shadow-md"
        >
          {copied ? (
            <>
              <Check size={18} />
              <span>{t("gen.copiedBtn")}</span>
            </>
          ) : (
            <>
              <Copy size={18} />
              <span>{t("gen.copyBtn")}</span>
            </>
          )}
        </button>
      )}

      {/* Configuration Sliders & Toggles */}
      {mode === "password" ? (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <div className="flex justify-between text-xs font-medium text-zinc-700 dark:text-zinc-300">
              <span>{isMobile ? t("gen.lengthMobile") : t("gen.length")}</span>
              <span className="font-mono tabular-nums text-zinc-900 dark:text-white font-semibold">
                {t("gen.chars", { count: options.length })}
              </span>
            </div>
            <div className={isMobile ? "min-h-[44px] flex items-center" : ""}>
              <input
                type="range"
                min="8"
                max="64"
                value={options.length}
                aria-label={isMobile ? t("gen.lengthMobile") : t("gen.length")}
                aria-valuetext={t("gen.chars", { count: options.length })}
                onChange={(e) => setOptions({ ...options, length: Number(e.target.value) })}
                className="w-full h-1.5 bg-zinc-200 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-zinc-800 dark:accent-zinc-200"
              />
            </div>
            {isMobile && (
              <div className="grid grid-cols-4 gap-2 select-none">
                {[12, 16, 24, 32].map((preset) => {
                  const isPresetActive = options.length === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setOptions({ ...options, length: preset })}
                      className={`min-h-[44px] rounded-xl text-xs font-mono font-semibold border transition-colors cursor-pointer ${
                        isPresetActive
                          ? "bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 border-zinc-900 dark:border-white"
                          : "bg-zinc-50 dark:bg-zinc-950 text-zinc-600 dark:text-zinc-300 border-zinc-200 dark:border-zinc-800"
                      }`}
                    >
                      {preset}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Character Set Checkboxes */}
          <div className={`grid ${isMobile ? "grid-cols-1" : "grid-cols-2"} gap-2.5 select-none`}>
            {CHAR_SET_FIELDS.map(({ key, modalKey, mobileKey }) => {
              const checked = options[key];
              return (
                <label
                  key={key}
                  className={`spotlight-card relative flex items-center justify-between gap-2.5 ${isMobile ? "min-h-[44px] px-3.5 py-2.5" : "p-2.5"} rounded-2xl bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-700 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer transition-colors`}
                >
                  <SpotlightBorder radius={16} glowSize={140} />
                  <span className="font-medium">{t(isMobile ? mobileKey : modalKey)}</span>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => setOptions({ ...options, [key]: e.target.checked })}
                    className="w-5 h-5 sm:w-4 sm:h-4 rounded text-zinc-900 bg-white dark:bg-zinc-900 border-zinc-300 dark:border-zinc-700 cursor-pointer"
                  />
                </label>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <div className="flex justify-between text-xs font-medium text-zinc-700 dark:text-zinc-300">
              <span>{t("gen.wordCount")}</span>
              <span className="font-mono tabular-nums text-zinc-900 dark:text-white font-semibold">
                {passphraseOptions.wordCount}
              </span>
            </div>
            <div className={isMobile ? "min-h-[44px] flex items-center" : ""}>
              <input
                type="range"
                min="4"
                max="10"
                value={passphraseOptions.wordCount}
                aria-label={t("gen.wordCount")}
                aria-valuetext={`${passphraseOptions.wordCount}`}
                onChange={(e) =>
                  setPassphraseOptions({ ...passphraseOptions, wordCount: Number(e.target.value) })
                }
                className="w-full h-1.5 bg-zinc-200 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-zinc-800 dark:accent-zinc-200"
              />
            </div>
            {isMobile && (
              <div className="grid grid-cols-4 gap-2 select-none">
                {[4, 5, 6, 8].map((preset) => {
                  const isPresetActive = passphraseOptions.wordCount === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() =>
                        setPassphraseOptions({ ...passphraseOptions, wordCount: preset })
                      }
                      className={`min-h-[44px] rounded-xl text-xs font-mono font-semibold border transition-colors cursor-pointer ${
                        isPresetActive
                          ? "bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 border-zinc-900 dark:border-white"
                          : "bg-zinc-50 dark:bg-zinc-950 text-zinc-600 dark:text-zinc-300 border-zinc-200 dark:border-zinc-800"
                      }`}
                    >
                      {preset}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Separator Selector */}
          <div className="flex flex-col gap-2">
            <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
              {t("gen.separator")}
            </span>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 select-none">
              {SEPARATOR_CHOICES.map(({ value, labelKey }) => {
                const activeSep = passphraseOptions.separator === value;
                return (
                  <button
                    key={labelKey}
                    type="button"
                    onClick={() => setPassphraseOptions({ ...passphraseOptions, separator: value })}
                    className={`spotlight-card relative px-2.5 ${isMobile ? "min-h-[44px]" : "py-2"} rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
                      activeSep
                        ? "bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 border-zinc-900 dark:border-white"
                        : "bg-zinc-50 dark:bg-zinc-950 text-zinc-600 dark:text-zinc-300 border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-700"
                    }`}
                  >
                    <SpotlightBorder radius={12} glowSize={110} />
                    {t(labelKey)}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Passphrase Toggles */}
          <div className={`grid ${isMobile ? "grid-cols-1" : "grid-cols-2"} gap-2.5 select-none`}>
            <label className={`spotlight-card relative flex items-center justify-between gap-2.5 ${isMobile ? "min-h-[44px] px-3.5 py-2.5" : "p-2.5"} rounded-2xl bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-700 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer transition-colors`}>
              <SpotlightBorder radius={16} glowSize={140} />
              <span className="font-medium">{t("gen.capitalize")}</span>
              <input
                type="checkbox"
                checked={passphraseOptions.capitalize}
                onChange={(e) =>
                  setPassphraseOptions({ ...passphraseOptions, capitalize: e.target.checked })
                }
                className="w-5 h-5 sm:w-4 sm:h-4 rounded text-zinc-900 bg-white dark:bg-zinc-900 border-zinc-300 dark:border-zinc-700 cursor-pointer"
              />
            </label>
            <label className={`spotlight-card relative flex items-center justify-between gap-2.5 ${isMobile ? "min-h-[44px] px-3.5 py-2.5" : "p-2.5"} rounded-2xl bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-700 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer transition-colors`}>
              <SpotlightBorder radius={16} glowSize={140} />
              <span className="font-medium">{t("gen.includeNumber")}</span>
              <input
                type="checkbox"
                checked={passphraseOptions.includeNumber}
                onChange={(e) =>
                  setPassphraseOptions({ ...passphraseOptions, includeNumber: e.target.checked })
                }
                className="w-5 h-5 sm:w-4 sm:h-4 rounded text-zinc-900 bg-white dark:bg-zinc-900 border-zinc-300 dark:border-zinc-700 cursor-pointer"
              />
            </label>
          </div>
        </div>
      )}

      {/* Modal Actions */}
      {!isMobile && onClose && (
        <div className="flex justify-end gap-2.5 pt-2 border-t border-zinc-200 dark:border-zinc-800">
          <Button variant="secondary" size="sm" onClick={onClose}>
            {t("common.close")}
          </Button>
          {onApply ? (
            <Button variant="primary" size="sm" onClick={handleApplyPassword}>
              <KeyRound size={14} />
              <span>{t("gen.usePassword")}</span>
            </Button>
          ) : (
            <Button variant="primary" size="sm" onClick={handleCopyPassword}>
              {copied ? <Check size={14} /> : <Copy size={14} />}
              <span>{copied ? t("gen.copiedBtn") : t("gen.copyBtn")}</span>
            </Button>
          )}
        </div>
      )}
    </div>
  );
};
