// ============================================================================
// File: TotpFieldView.tsx
// Description: Live RFC 6238 TOTP code display with shared circular countdown ring,
//              grouped digits formatting, sleep/wake resync, and sensitive copy.
// ============================================================================

import React, { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, Copy } from "lucide-react";
import { CustomField, TotpCodeResult } from "../../types";
import { generateTotpCode } from "../../services/tauriApi";
import { useI18n } from "../../i18n";

export interface TotpFieldViewProps {
  field: CustomField;
  isCopied: boolean;
  onCopy: (text: string, fieldId?: string, isSensitive?: boolean) => void;
}

// ----------------------------------------------------------------------------
// 1. formatTotpDigits
// - Groups 6-digit or 8-digit TOTP codes with a center space for readability.
//
// Args:
//   - code: Raw numeric TOTP code string.
//
// Return:
//   - string: Space-grouped code string, or original code for other lengths.
// ----------------------------------------------------------------------------
export function formatTotpDigits(code: string): string {
  if (code.length === 6) return `${code.slice(0, 3)} ${code.slice(3)}`;
  if (code.length === 8) return `${code.slice(0, 4)} ${code.slice(4)}`;
  return code;
}

export interface TotpCountdownRingProps {
  remaining: number;
  period: number;
  ariaLabel: string;
}

// ----------------------------------------------------------------------------
// 2. TotpCountdownRing
// - Circular SVG countdown indicator displaying remaining seconds for a TOTP period.
//
// Args:
//   - remaining: Seconds left before the current TOTP code expires.
//   - period: Total TOTP window duration in seconds (defaults to 30 if non-positive).
//   - ariaLabel: Accessible label announcing remaining time.
//
// Return:
//   - React.ReactElement: Rendered SVG countdown ring with numeric label.
// ----------------------------------------------------------------------------
export const TotpCountdownRing: React.FC<TotpCountdownRingProps> = ({
  remaining,
  period,
  ariaLabel,
}) => {
  const safePeriod = period > 0 ? period : 30;
  const progress = Math.max(0, Math.min(1, remaining / safePeriod));
  const radius = 10;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - progress);
  const isExpiringSoon = remaining <= 5;

  return (
    <div
      className="relative flex items-center justify-center w-7 h-7 shrink-0"
      aria-label={ariaLabel}
    >
      <svg className="w-7 h-7 -rotate-90" viewBox="0 0 26 26">
        <circle
          cx="13"
          cy="13"
          r={radius}
          fill="none"
          strokeWidth="2.5"
          className="stroke-zinc-200 dark:stroke-zinc-800"
        />
        <circle
          cx="13"
          cy="13"
          r={radius}
          fill="none"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          className={`transition-[stroke-dashoffset] duration-300 ${
            isExpiringSoon
              ? "stroke-rose-500"
              : "stroke-emerald-500 dark:stroke-emerald-400"
          }`}
        />
      </svg>
      <span
        className={`absolute text-[9px] font-mono font-bold tabular-nums ${
          isExpiringSoon ? "text-rose-500" : "text-zinc-600 dark:text-zinc-300"
        }`}
      >
        {remaining}
      </span>
    </div>
  );
};

// ----------------------------------------------------------------------------
// 3. TotpFieldView
// - Displays a live TOTP code with countdown ring, wake resync, and sensitive copy button.
//
// Args:
//   - field: CustomField containing a Base32 secret or otpauth URI.
//   - isCopied: Highlights the copy button when this field was just copied.
//   - onCopy: Copies the raw TOTP code to the clipboard with sensitive handling.
//
// Return:
//   - React.ReactElement: Rendered live TOTP field box or error/empty fallback.
// ----------------------------------------------------------------------------
export const TotpFieldView: React.FC<TotpFieldViewProps> = ({
  field,
  isCopied,
  onCopy,
}) => {
  const { t } = useI18n();
  const [totp, setTotp] = useState<TotpCodeResult | null>(null);
  const [remaining, setRemaining] = useState<number>(0);
  const [hasError, setHasError] = useState(false);
  const remainingRef = useRef<number>(remaining);
  remainingRef.current = remaining;

  const refreshCode = useCallback(async () => {
    const trimmed = field.value.trim();
    if (!trimmed) {
      setTotp(null);
      setHasError(false);
      return;
    }
    try {
      const res = await generateTotpCode(trimmed);
      setTotp(res);
      setRemaining(res.remaining_seconds);
      setHasError(false);
    } catch {
      setTotp(null);
      setHasError(true);
    }
  }, [field.value]);

  useEffect(() => {
    void refreshCode();
  }, [refreshCode]);

  // Immediately re-sync code after device sleep or background tab switch
  useEffect(() => {
    const handleResume = () => {
      if (document.visibilityState === "visible") {
        void refreshCode();
      }
    };
    document.addEventListener("visibilitychange", handleResume);
    window.addEventListener("focus", handleResume);
    return () => {
      document.removeEventListener("visibilitychange", handleResume);
      window.removeEventListener("focus", handleResume);
    };
  }, [refreshCode]);

  useEffect(() => {
    if (!totp || hasError) return;
    const timer = window.setInterval(() => {
      if (remainingRef.current <= 1) {
        setRemaining(totp.period);
        void refreshCode();
      } else {
        setRemaining((prev) => (prev <= 1 ? totp.period : prev - 1));
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [totp, hasError, refreshCode]);

  if (!field.value.trim()) {
    return (
      <div className="p-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-950/80 border border-zinc-200/60 dark:border-zinc-800/60 text-xs text-zinc-400 dark:text-zinc-500">
        <em>{t("detail.none")}</em>
      </div>
    );
  }

  if (hasError) {
    return (
      <div
        role="alert"
        className="py-2 border-y border-zinc-200/80 dark:border-zinc-800/80 flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300"
      >
        <AlertTriangle size={14} className="shrink-0 text-rose-500 dark:text-rose-400" />
        <span>{t("detail.totpInvalid")}</span>
      </div>
    );
  }

  const period = totp?.period ?? 30;
  const isExpiringSoon = remaining <= 5;

  return (
    <div className="p-2.5 sm:px-3 rounded-xl bg-zinc-50 dark:bg-zinc-950/80 border border-zinc-200/60 dark:border-zinc-800/60 flex items-center justify-between gap-3">
      <div className="flex items-center gap-3 min-w-0">
        <TotpCountdownRing
          remaining={remaining}
          period={period}
          ariaLabel={t("detail.totpExpiresIn", { seconds: remaining })}
        />

        <span
          className={`font-mono text-lg sm:text-xl font-bold tracking-wider tabular-nums select-all ${
            isExpiringSoon
              ? "text-rose-600 dark:text-rose-400"
              : "text-zinc-950 dark:text-white"
          }`}
        >
          {totp ? formatTotpDigits(totp.code) : "--- ---"}
        </span>
      </div>

      {totp && (
        <button
          type="button"
          onClick={() => onCopy(totp.code, field.id, true)}
          aria-label={`${t("detail.copy")} ${field.label}`}
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-all cursor-pointer shrink-0 ${
            isCopied
              ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400"
              : "bg-white dark:bg-zinc-900 border-zinc-200/80 dark:border-zinc-700/60 text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white"
          }`}
        >
          {isCopied ? (
            <>
              <Check size={12} className="text-emerald-600 dark:text-emerald-400" />
              <span className="text-[11px]">{t("detail.copied")}</span>
            </>
          ) : (
            <>
              <Copy size={12} />
              <span className="text-[11px]">{t("detail.copy")}</span>
            </>
          )}
        </button>
      )}
    </div>
  );
};
