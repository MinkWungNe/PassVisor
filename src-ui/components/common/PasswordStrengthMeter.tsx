// ============================================================================
// File: PasswordStrengthMeter.tsx
// Description: Shared password entropy & strength meter used across Master
//              Password creation, rotation, recovery, and fresh-vault flows.
// ============================================================================

import React from "react";
import { calculatePasswordStrength, StrengthResult } from "../../services/passwordGen";
import { useI18n } from "../../i18n";

export interface PasswordStrengthMeterProps {
  password?: string;
  strength?: StrengthResult;
  className?: string;
}

export const PasswordStrengthMeter: React.FC<PasswordStrengthMeterProps> = ({
  password = "",
  strength: providedStrength,
  className = "",
}) => {
  const { t } = useI18n();
  if (!providedStrength && !password) return null;

  const strength = providedStrength ?? calculatePasswordStrength(password);
  const localizedLabel = (() => {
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

  return (
    <div className={`flex flex-col gap-1.5 ${className}`} aria-live="polite">
      <div className="flex items-center justify-between text-xs">
        <span className="text-zinc-500 dark:text-zinc-400">
          {t("strength.label", { label: localizedLabel })}
        </span>
        <span className="text-zinc-500 dark:text-zinc-400 font-mono">
          {t("strength.entropyBits", { entropy: strength.entropy })}
        </span>
      </div>
      <div className="h-1.5 w-full bg-zinc-200 dark:bg-zinc-800 rounded-full overflow-hidden flex gap-1 p-0.5">
        {[1, 2, 3, 4].map((level) => (
          <div
            key={level}
            className={`h-full flex-1 rounded-full transition-all duration-300 motion-reduce:transition-none ${
              strength.score >= level ? strength.colorClass : "bg-transparent"
            }`}
          />
        ))}
      </div>
    </div>
  );
};
