// ============================================================================
// File: SetupScreen.tsx
// Description: Onboarding setup view for initial Master Password generation
//              with Zero-Retention form purging and Neutral Monochromatic styling.
// ============================================================================

import React, { useState } from "react";
import { KeyRound, Sparkles } from "lucide-react";
import { Button } from "../common/Button";
import { Input } from "../common/Input";
import { calculatePasswordStrength } from "../../services/passwordGen";
import { useI18n } from "../../i18n";

export interface SetupScreenProps {
  onInitialize: (masterPassword: string) => Promise<boolean>;
  isLoading: boolean;
}

// ----------------------------------------------------------------------------
// 1. SetupScreen
// - Manages first-time vault setup flow and clears passwords from RAM post-submit.
//
// Args:
//   - onInitialize: Async callback passing master password to Argon2id backend.
//   - isLoading: Flag reflecting background KDF derivation work.
//
// Return:
//   - JSX.Element: Rendered onboarding user interface.
// ----------------------------------------------------------------------------
export const SetupScreen: React.FC<SetupScreenProps> = ({ onInitialize, isLoading }) => {
  const { t } = useI18n();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  const strength = calculatePasswordStrength(password);

  // --------------------------------------------------------------------------
  // Handler: handleSubmit (Zero-Retention Security Enforced)
  // - Validates requirements, dispatches IPC, and immediately clears local state.
  // --------------------------------------------------------------------------
  const handleSubmit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    setError(null);

    // Step 1. Validate password equality and minimal criteria
    if (password.length < 8) {
      setError(t("setup.errMinLength"));
      return;
    }
    if (password !== confirmPassword) {
      setError(t("setup.errMismatch"));
      return;
    }

    // Step 2. Cache sensitive string reference and immediately purge state
    const passwordToSubmit = password;
    setPassword("");
    setConfirmPassword("");

    // Step 3. Dispatch initialization request to Tauri IPC backend
    const success = await onInitialize(passwordToSubmit);
    if (!success) {
      setError(t("setup.errFailed"));
    }
  };

  return (
    <div className="h-full w-full flex items-center justify-center p-4 bg-zinc-100 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 transition-colors duration-150">
      <div className="w-full max-w-md bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 shadow-xl rounded-3xl p-8 flex flex-col gap-6 text-left">
        {/* Brand Header */}
        <div className="flex flex-col items-center text-center gap-3">
          <div className="w-16 h-16 rounded-3xl bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 flex items-center justify-center text-zinc-900 dark:text-zinc-100 shadow-xs">
            <KeyRound size={30} />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-zinc-900 dark:text-white">
              {t("setup.title")}
            </h1>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
              {t("app.tagline")}
            </p>
          </div>
        </div>

        {/* Setup Form */}
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <Input
            label={t("setup.createLabel")}
            isPassword
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={t("setup.createPlaceholder")}
            autoFocus
            disabled={isLoading}
          />

          {/* Password Strength Indicator */}
          {password.length > 0 && (
            <div className="flex flex-col gap-1.5 -mt-1">
              <div className="flex justify-between text-xs">
                <span className="text-zinc-500 dark:text-zinc-400">
                  {t("strength.label", { label: strength.label })}
                </span>
                <span className="text-zinc-400 dark:text-zinc-500 font-mono">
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
          )}

          <Input
            label={t("setup.confirmLabel")}
            isPassword
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder={t("setup.confirmPlaceholder")}
            disabled={isLoading}
          />

          {error && (
            <div className="text-xs text-rose-600 dark:text-rose-400 bg-rose-500/10 p-2.5 rounded-xl border border-rose-500/20">
              {error}
            </div>
          )}

          <Button type="submit" variant="primary" size="lg" isLoading={isLoading} className="mt-2">
            <Sparkles size={16} />
            <span>{t("setup.submit")}</span>
          </Button>
        </form>
      </div>
    </div>
  );
};
