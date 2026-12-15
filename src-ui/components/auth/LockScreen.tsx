// ============================================================================
// File: LockScreen.tsx
// Description: Vault unlock login screen verifying candidate Master Password
//              with Zero-Retention form purging and Neutral Monochromatic styling.
// ============================================================================

import React, { useState } from "react";
import { Unlock } from "lucide-react";
import { Button } from "../common/Button";
import { Input } from "../common/Input";
import { useI18n } from "../../i18n";
import logoBlack from "../../../assets/brand/PassVisor_Logo-Detail-Black.svg";
import logoWhite from "../../../assets/brand/PassVisor_Logo-Detail-White.svg";

export interface LockScreenProps {
  onUnlock: (masterPassword: string) => Promise<boolean>;
  isLoading: boolean;
}

// ----------------------------------------------------------------------------
// 1. LockScreen
// - Handles master password input, invokes argon2id unlock, and clears RAM state.
//
// Args:
//   - onUnlock: Async callback invoking unlock IPC command.
//   - isLoading: Flag tracking Argon2id CPU derivation on worker thread.
//
// Return:
//   - JSX.Element: Rendered unlock view.
// ----------------------------------------------------------------------------
export const LockScreen: React.FC<LockScreenProps> = ({ onUnlock, isLoading }) => {
  const { t } = useI18n();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  const [isShaking, setIsShaking] = useState(false);

  // --------------------------------------------------------------------------
  // Handler: handleSubmit (Zero-Retention Security Enforced)
  // - Submits candidate password to IPC and cleans input field immediately.
  // --------------------------------------------------------------------------
  const handleSubmit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    setError(null);
    setIsShaking(false);

    if (!password) {
      setError(t("lock.errEmpty"));
      setIsShaking(true);
      setTimeout(() => setIsShaking(false), 500);
      return;
    }

    const passwordToSubmit = password;
    // Immediately clear state to prevent hanging password in Virtual DOM
    setPassword("");

    const success = await onUnlock(passwordToSubmit);
    if (!success) {
      setError(t("lock.errInvalid"));
      setIsShaking(true);
      setTimeout(() => setIsShaking(false), 500);
    }
  };

  return (
    <div className="min-h-full w-full flex p-4 bg-zinc-100 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 transition-colors duration-150">
      <div className="m-auto w-full max-w-sm bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 shadow-xl rounded-3xl p-8 flex flex-col gap-6 text-left">
        {/* Lock Screen Logo */}
        <div className="flex flex-col items-center text-center gap-3">
          <img
            src={logoBlack}
            alt="PassVisor"
            draggable={false}
            className="w-20 h-20 block dark:hidden object-contain translate-x-1 select-none pointer-events-none"
          />
          <img
            src={logoWhite}
            alt="PassVisor"
            draggable={false}
            className="w-20 h-20 hidden dark:block object-contain translate-x-1 select-none pointer-events-none"
          />
          <div>
            <h1 className="text-xl font-bold tracking-tight text-zinc-900 dark:text-white">
              {t("lock.title")}
            </h1>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
              {t("lock.subtitle")}
            </p>
          </div>
        </div>

        {/* Unlock Form */}
        <form onSubmit={handleSubmit} className="flex flex-col">
          <Input
            label={t("lock.label")}
            isPassword
            spotlight
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (error) setError(null);
            }}
            placeholder="••••••••••••"
            autoFocus
            disabled={isLoading}
          />

          {/* Reserved Error Slot - Keeps Height Completely Stable */}
          <div className="h-6 flex items-center justify-center text-center my-1 select-none">
            {error && (
              <span className="text-xs font-medium text-rose-600 dark:text-rose-400 animate-in fade-in duration-150">
                {error}
              </span>
            )}
          </div>

          <Button
            type="submit"
            variant="primary"
            size="lg"
            isLoading={isLoading}
            className={`w-full transition-all duration-200 ${
              isShaking
                ? "animate-shake !bg-rose-600 !text-white !border-rose-500 shadow-rose-900/50"
                : ""
            }`}
          >
            <Unlock size={16} />
            <span>{t("lock.submit")}</span>
          </Button>
        </form>
      </div>
    </div>
  );
};
