// ============================================================================
// File: DesktopGeneratorView.tsx
// Description: Full-canvas desktop password generator with Hero output card,
//              quick length presets, live entropy/pool/crack-time analysis,
//              and offline CSPRNG reassurance. No rubber-band scroll wrapper.
// ============================================================================

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, HelpCircle, RefreshCw, ShieldCheck } from "lucide-react";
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
import { PASSPHRASE_WORDLIST } from "../../services/effWordlist";
import { TranslationKey, useI18n } from "../../i18n";
import { Button } from "../common/Button";
import { Tooltip } from "../common/Tooltip";
import { SpotlightBorder } from "../common/SpotlightBorder";
import { SegmentedControl } from "../common/SegmentedControl";

export interface DesktopGeneratorViewProps {
  onCopy: (text: string, fieldId?: string, isSensitive?: boolean) => void;
}

const LENGTH_PRESETS = [12, 16, 20, 32, 48];
const WORD_PRESETS = [4, 5, 6, 8, 10];

const SEPARATOR_CHOICES: Array<{ value: PassphraseSeparator; labelKey: TranslationKey }> = [
  { value: "-", labelKey: "gen.sepHyphen" },
  { value: " ", labelKey: "gen.sepSpace" },
  { value: ".", labelKey: "gen.sepDot" },
  { value: "_", labelKey: "gen.sepUnderscore" },
];

const CHAR_SETS: Array<{
  key: keyof Pick<GeneratorOptions, "uppercase" | "lowercase" | "numbers" | "symbols">;
  labelKey: TranslationKey;
  poolSize: number;
}> = [
  { key: "uppercase", labelKey: "gen.upper", poolSize: 26 },
  { key: "lowercase", labelKey: "gen.lower", poolSize: 26 },
  { key: "numbers", labelKey: "gen.numbers", poolSize: 10 },
  { key: "symbols", labelKey: "gen.symbols", poolSize: 26 },
];

// ----------------------------------------------------------------------------
// 1. formatCrackTime
// - Estimates offline brute-force crack duration at 10^11 guesses per second.
//
// Args:
//   - entropyBits: Calculated password or passphrase entropy in bits.
//   - t: Localization lookup function supporting interpolation variables.
//
// Return:
//   - string: Localized human-readable crack time estimate.
// ----------------------------------------------------------------------------
function formatCrackTime(
  entropyBits: number,
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string
): string {
  if (entropyBits <= 0) return t("gen.crackInstant");
  const seconds = Math.pow(2, entropyBits) / 1e11;
  if (seconds < 1) return t("gen.crackInstant");
  if (seconds < 60) return t("gen.crackSeconds");
  const minutes = seconds / 60;
  if (minutes < 60) return t("gen.crackMinutes", { count: Math.round(minutes) });
  const hours = minutes / 60;
  if (hours < 24) return t("gen.crackHours", { count: Math.round(hours) });
  const days = hours / 24;
  if (days < 365) return t("gen.crackDays", { count: Math.round(days) });
  const years = days / 365;
  if (years >= 1000) return t("gen.crackCenturies");
  return t("gen.crackYears", { count: Math.round(years) });
}

// ----------------------------------------------------------------------------
// 2. DesktopGeneratorView
// - Full-canvas desktop password and passphrase generator with live metrics.
//
// Args:
//   - onCopy: Callback copying the generated secret to clipboard securely.
//
// Return:
//   - JSX.Element: Rendered desktop password generator workspace.
// ----------------------------------------------------------------------------
export const DesktopGeneratorView: React.FC<DesktopGeneratorViewProps> = ({
  onCopy,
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
  const [isSecurityInfoOpen, setIsSecurityInfoOpen] = useState(false);
  const copiedTimerRef = useRef<number | null>(null);
  const securityInfoRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isSecurityInfoOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (securityInfoRef.current && !securityInfoRef.current.contains(e.target as Node)) {
        setIsSecurityInfoOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsSecurityInfoOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isSecurityInfoOpen]);

  useEffect(() => {
    setPassword(
      mode === "passphrase" ? generatePassphrase(passphraseOptions) : generatePassword(options)
    );
    setCopied(false);
  }, [mode, options, passphraseOptions]);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  const strength = useMemo(
    () =>
      mode === "passphrase"
        ? calculatePassphraseStrength(passphraseOptions)
        : calculatePasswordStrength(password),
    [mode, passphraseOptions, password]
  );

  const activePoolSize = useMemo(() => {
    if (mode === "passphrase") return PASSPHRASE_WORDLIST.length;
    const sum = CHAR_SETS.reduce((acc, s) => acc + (options[s.key] ? s.poolSize : 0), 0);
    return sum > 0 ? sum : 36; // matches generatePassword fallback (lower + numbers)
  }, [mode, options]);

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
  // Handler: handleRegenerate
  // - Generates a fresh CSPRNG password or passphrase using current options.
  // --------------------------------------------------------------------------
  const handleRegenerate = () => {
    setPassword(
      mode === "passphrase" ? generatePassphrase(passphraseOptions) : generatePassword(options)
    );
    setCopied(false);
  };

  // --------------------------------------------------------------------------
  // Handler: handleCopyPassword
  // - Copies current generated secret and shows temporary copied feedback.
  // --------------------------------------------------------------------------
  const handleCopyPassword = () => {
    if (!password) return;
    onCopy(password, "desktop_generator_field", true);
    setCopied(true);
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
    }
    copiedTimerRef.current = window.setTimeout(() => setCopied(false), 2000);
  };

  const metricRows = [
    ...(mode === "passphrase"
      ? [{ label: t("gen.lengthLabel"), value: t("gen.chars", { count: password.length }) }]
      : []),
    mode === "passphrase"
      ? { label: t("gen.wordlistLabel"), value: t("gen.wordlistWords", { count: activePoolSize }) }
      : { label: t("gen.poolLabel"), value: t("gen.poolChars", { count: activePoolSize }) },
    { label: t("gen.entropyLabel"), value: t("strength.entropyBits", { entropy: strength.entropy }) },
    { label: t("gen.crackTimeLabel"), value: formatCrackTime(strength.entropy, t) },
  ];

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-zinc-50 dark:bg-zinc-950 text-left transition-colors duration-150 select-none">
      {/* Fixed Desktop Header */}
      <header className="relative z-30 h-[60px] shrink-0 px-6 border-b border-zinc-200 dark:border-zinc-800 bg-white/70 dark:bg-zinc-900/60 flex items-center">
        <div className="max-w-4xl w-full mx-auto flex items-center justify-between gap-4">
          <div className="flex items-center gap-1.5 min-w-0">
            <h1 className="text-base font-bold tracking-tight text-zinc-900 dark:text-white truncate">
              {t("gen.title")}
            </h1>

            <div ref={securityInfoRef} className="relative shrink-0">
              <Tooltip
                content={t("gen.securityInfoTooltip")}
                placement="bottom"
                disabled={isSecurityInfoOpen}
              >
                <button
                  type="button"
                  onClick={() => setIsSecurityInfoOpen((prev) => !prev)}
                  aria-expanded={isSecurityInfoOpen}
                  aria-haspopup="dialog"
                  aria-label={t("gen.securityInfoTooltip")}
                  className={`touch-target-compact p-1.5 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                    isSecurityInfoOpen
                      ? "text-zinc-950 dark:text-white bg-zinc-200/70 dark:bg-zinc-800"
                      : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800/70"
                  }`}
                >
                  <HelpCircle size={16} strokeWidth={2} />
                </button>
              </Tooltip>

              {isSecurityInfoOpen && (
                <div
                  role="dialog"
                  aria-label={t("gen.securityInfoTooltip")}
                  className="absolute left-0 top-[calc(100%+8px)] z-50 w-72 sm:w-80 p-3.5 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 shadow-2xl flex flex-col gap-2 text-left animate-pop-in"
                >
                  <div className="flex items-center gap-2 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                    <ShieldCheck
                      size={14}
                      className="shrink-0 text-emerald-600 dark:text-emerald-400"
                    />
                    <span>{t("gen.securityInfoTitle")}</span>
                  </div>
                  <p className="text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
                    {t("gen.securityNote")}
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Mode Switcher: Password vs Passphrase */}
          <SegmentedControl
            role="tablist"
            ariaLabel={t("gen.title")}
            value={mode}
            onChange={setMode}
            fullWidth={false}
            className="shrink-0"
            spotlightGlowSize={110}
            options={[
              { value: "password", label: t("gen.modePassword") },
              { value: "passphrase", label: t("gen.modePassphrase") },
            ]}
          />
        </div>
      </header>

      {/* Main Content (no rubber-band since view fits comfortably without scrolling) */}
      <div className="flex-1 overflow-y-auto p-6 pb-10">
        <div className="max-w-4xl mx-auto flex flex-col gap-5">
          {/* Hero Output Card */}
          <section className="p-5 sm:p-6 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 shadow-xs flex flex-col gap-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="min-w-0 flex-1 bg-zinc-50 dark:bg-zinc-950 border border-zinc-200/80 dark:border-zinc-800 rounded-xl px-4 py-3.5">
                <span className="font-mono text-xl sm:text-2xl font-semibold text-zinc-950 dark:text-white tracking-wider break-all select-all">
                  {password}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Tooltip content={t("gen.regenerate")} placement="top">
                  <Button
                    type="button"
                    variant="secondary"
                    size="md"
                    onClick={handleRegenerate}
                    aria-label={t("gen.regenerate")}
                    icon={<RefreshCw size={15} />}
                    className="spotlight-card relative h-9"
                  >
                    <SpotlightBorder radius={12} glowSize={110} />
                    <span className="sr-only sm:not-sr-only">{t("gen.regenerate")}</span>
                  </Button>
                </Tooltip>
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  onClick={handleCopyPassword}
                  icon={copied ? <Check size={15} /> : <Copy size={15} />}
                  className="h-9"
                >
                  <span>{copied ? t("gen.copiedBtn") : t("gen.copyBtn")}</span>
                </Button>
              </div>
            </div>

            {/* 4-tier Strength Gauge */}
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-zinc-600 dark:text-zinc-300">
                  {t("strength.label", { label: strengthLabel })}
                </span>
              </div>
              <div className="w-full h-2 bg-zinc-200 dark:bg-zinc-800 rounded-full overflow-hidden flex gap-1">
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
          </section>

          {/* 2-Column Workspace: Left Controls (~60%) / Right Analysis (~40%) */}
          <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
            {/* Left Column: Configuration */}
            <section className="lg:col-span-3 p-5 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 shadow-xs flex flex-col gap-5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                {t("gen.configHeading")}
              </h3>

              {mode === "password" ? (
                <>
                  {/* Length Slider */}
                  <div className="flex flex-col gap-2.5">
                    <div className="flex items-center justify-between text-xs font-medium text-zinc-700 dark:text-zinc-300">
                      <span>{t("gen.length")}</span>
                      <span className="font-mono tabular-nums text-sm font-semibold text-zinc-950 dark:text-white">
                        {t("gen.chars", { count: options.length })}
                      </span>
                    </div>
                    <input
                      type="range"
                      min="8"
                      max="64"
                      value={options.length}
                      aria-label={t("gen.length")}
                      aria-valuetext={t("gen.chars", { count: options.length })}
                      onChange={(e) => setOptions({ ...options, length: Number(e.target.value) })}
                      className="w-full h-1.5 bg-zinc-200 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-zinc-900 dark:accent-zinc-100"
                    />
                  </div>

                  {/* Quick Length Presets */}
                  <div className="flex flex-col gap-2">
                    <span className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                      {t("gen.presetsLabel")}
                    </span>
                    <SegmentedControl
                      ariaLabel={t("gen.presetsLabel")}
                      value={options.length}
                      onChange={(len) => setOptions({ ...options, length: len })}
                      mono
                      options={LENGTH_PRESETS.map((len) => ({ value: len, label: len }))}
                    />
                  </div>

                  {/* 2x2 Character Set Checkboxes */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {CHAR_SETS.map(({ key, labelKey }) => (
                      <label
                        key={key}
                        className="spotlight-card relative flex items-center justify-between gap-2.5 p-3 rounded-xl bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-700 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer transition-colors"
                      >
                        <SpotlightBorder radius={12} glowSize={140} />
                        <span className="font-medium truncate">{t(labelKey)}</span>
                        <input
                          type="checkbox"
                          checked={options[key]}
                          onChange={(e) => setOptions({ ...options, [key]: e.target.checked })}
                          className="w-4 h-4 shrink-0 rounded text-zinc-900 bg-white dark:bg-zinc-900 border-zinc-300 dark:border-zinc-700 cursor-pointer"
                        />
                      </label>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  {/* Word Count Slider */}
                  <div className="flex flex-col gap-2.5">
                    <div className="flex items-center justify-between text-xs font-medium text-zinc-700 dark:text-zinc-300">
                      <span>{t("gen.wordCount")}</span>
                      <span className="font-mono tabular-nums text-sm font-semibold text-zinc-950 dark:text-white">
                        {passphraseOptions.wordCount}
                      </span>
                    </div>
                    <input
                      type="range"
                      min="4"
                      max="10"
                      value={passphraseOptions.wordCount}
                      aria-label={t("gen.wordCount")}
                      aria-valuetext={`${passphraseOptions.wordCount}`}
                      onChange={(e) =>
                        setPassphraseOptions({
                          ...passphraseOptions,
                          wordCount: Number(e.target.value),
                        })
                      }
                      className="w-full h-1.5 bg-zinc-200 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-zinc-900 dark:accent-zinc-100"
                    />
                  </div>

                  {/* Quick Word Count Presets */}
                  <div className="flex flex-col gap-2">
                    <span className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                      {t("gen.presetsLabel")}
                    </span>
                    <SegmentedControl
                      ariaLabel={t("gen.presetsLabel")}
                      value={passphraseOptions.wordCount}
                      onChange={(cnt) =>
                        setPassphraseOptions({ ...passphraseOptions, wordCount: cnt })
                      }
                      mono
                      options={WORD_PRESETS.map((cnt) => ({ value: cnt, label: cnt }))}
                    />
                  </div>

                  {/* Separator Selector */}
                  <div className="flex flex-col gap-2">
                    <span className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                      {t("gen.separator")}
                    </span>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {SEPARATOR_CHOICES.map(({ value, labelKey }) => {
                        const activeSep = passphraseOptions.separator === value;
                        return (
                          <button
                            key={labelKey}
                            type="button"
                            onClick={() =>
                              setPassphraseOptions({ ...passphraseOptions, separator: value })
                            }
                            className={`spotlight-card relative px-2.5 py-2 rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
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
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <label className="spotlight-card relative flex items-center justify-between gap-2.5 p-3 rounded-xl bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-700 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer transition-colors">
                      <SpotlightBorder radius={12} glowSize={140} />
                      <span className="font-medium truncate">{t("gen.capitalize")}</span>
                      <input
                        type="checkbox"
                        checked={passphraseOptions.capitalize}
                        onChange={(e) =>
                          setPassphraseOptions({
                            ...passphraseOptions,
                            capitalize: e.target.checked,
                          })
                        }
                        className="w-4 h-4 shrink-0 rounded text-zinc-900 bg-white dark:bg-zinc-900 border-zinc-300 dark:border-zinc-700 cursor-pointer"
                      />
                    </label>
                    <label className="spotlight-card relative flex items-center justify-between gap-2.5 p-3 rounded-xl bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-700 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer transition-colors">
                      <SpotlightBorder radius={12} glowSize={140} />
                      <span className="font-medium truncate">{t("gen.includeNumber")}</span>
                      <input
                        type="checkbox"
                        checked={passphraseOptions.includeNumber}
                        onChange={(e) =>
                          setPassphraseOptions({
                            ...passphraseOptions,
                            includeNumber: e.target.checked,
                          })
                        }
                        className="w-4 h-4 shrink-0 rounded text-zinc-900 bg-white dark:bg-zinc-900 border-zinc-300 dark:border-zinc-700 cursor-pointer"
                      />
                    </label>
                  </div>
                </>
              )}
            </section>

            {/* Right Column: Live Strength Metrics */}
            <section className="lg:col-span-2 p-5 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 shadow-xs flex flex-col gap-4 self-start">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                {t("gen.metricsHeading")}
              </h3>

              <dl className="flex flex-col divide-y divide-zinc-200/80 dark:divide-zinc-800/80">
                {metricRows.map((row) => (
                  <div
                    key={row.label}
                    className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3 text-xs"
                  >
                    <dt className="text-zinc-500 dark:text-zinc-400">{row.label}</dt>
                    <dd className="font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100 text-right">
                      {row.value}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
};
