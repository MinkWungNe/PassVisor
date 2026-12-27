// ============================================================================
// File: Input.tsx
// Description: Secure input field supporting conceal/reveal toggling and
//              Neutral Monochromatic Glassmorphism styling.
// ============================================================================

import React, { useId, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Tooltip } from "./Tooltip";
import { SpotlightBorder } from "./SpotlightBorder";
import { useI18n } from "../../i18n";

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  isPassword?: boolean;
  spotlight?: boolean;
}

// ----------------------------------------------------------------------------
// 1. Input
// - Text input element with optional password reveal toggle and glass hairline styling.
//
// Args:
//   - label: Field title placed above the input box.
//   - error: Optional error string triggering red outline.
//   - isPassword: Flag enabling visibility toggle eye button.
//
// Return:
//   - JSX.Element: Styled input container.
// ----------------------------------------------------------------------------
export const Input: React.FC<InputProps> = ({
  label,
  error,
  isPassword = false,
  spotlight = false,
  type = "text",
  className = "",
  id,
  "aria-describedby": ariaDescribedBy,
  ...props
}) => {
  const { t } = useI18n();
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const errorId = `${inputId}-error`;
  const [showPassword, setShowPassword] = useState(false);

  const effectiveType = isPassword ? (showPassword ? "text" : "password") : type;
  const sensitiveInputAttrs = isPassword
    ? {
        autoComplete: "off",
        autoCorrect: "off",
        autoCapitalize: "none",
        spellCheck: false,
      }
    : {};

  const describedBy = [ariaDescribedBy, error ? errorId : undefined].filter(Boolean).join(" ") || undefined;

  return (
    <div className="flex flex-col gap-1.5 w-full text-left">
      {label && (
        <label
          htmlFor={inputId}
          className="text-xs font-medium text-zinc-600 dark:text-zinc-400 select-none tracking-wide"
        >
          {label}
        </label>
      )}
      <div
        className={`relative flex items-center rounded-xl ${
          spotlight
            ? `spotlight-card border bg-white dark:bg-zinc-900 transition-colors duration-150 ${
                error
                  ? "border-rose-500 focus-within:border-rose-400"
                  : "border-zinc-300 dark:border-zinc-800 focus-within:border-zinc-500 dark:focus-within:border-zinc-600"
              }`
            : ""
        }`}
      >
        {spotlight && <SpotlightBorder radius={12} glowSize={200} />}
        <input
          id={inputId}
          type={effectiveType}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={
            spotlight
              ? `w-full bg-transparent border-0 rounded-xl px-3.5 py-2 text-sm text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-500 focus:outline-none ${
                  isPassword ? "pr-11" : ""
                } ${className}`
              : `w-full bg-white dark:bg-zinc-900 border ${
                  error
                    ? "border-rose-500 focus:border-rose-400"
                    : "border-zinc-300 dark:border-zinc-800 focus:border-zinc-500 dark:focus:border-zinc-700"
                } rounded-xl px-3.5 py-2 text-sm text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-500 focus:outline-none focus:ring-1 ${
                  error ? "focus:ring-rose-500" : "focus:ring-zinc-400 dark:focus:ring-zinc-700"
                } transition-all duration-150 ${isPassword ? "pr-11" : ""} ${className}`
          }
          {...sensitiveInputAttrs}
          {...props}
        />
        {isPassword && (
          <Tooltip content={showPassword ? t("input.hidePassword") : t("input.showPassword")} placement="top">
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? t("input.hidePassword") : t("input.showPassword")}
              className="absolute right-1 p-2 rounded-lg text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 cursor-pointer transition-colors"
            >
              {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </Tooltip>
        )}
      </div>
      {error && (
        <span id={errorId} role="alert" className="text-xs text-rose-600 dark:text-rose-400 select-none">
          {error}
        </span>
      )}
    </div>
  );
};
