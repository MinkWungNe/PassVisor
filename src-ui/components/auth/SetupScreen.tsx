// ============================================================================
// File: SetupScreen.tsx
// Description: Onboarding setup view for initial Master Password generation
//              with Zero-Retention form purging and Neutral Monochromatic styling.
// ============================================================================

import React, { useRef, useState } from "react";
import { CloudDownload, Sparkles } from "lucide-react";
import { Button } from "../common/Button";
import { FormErrorSlot } from "../common/FormErrorSlot";
import { Input } from "../common/Input";
import { JoinSyncModal } from "./JoinSyncModal";
import { calculatePasswordStrength } from "../../services/passwordGen";
import { useFormError } from "../../hooks/useFormError";
import { useI18n } from "../../i18n";
import logoBlack from "../../../assets/brand/PassVisor_Logo-Detail-Black.svg";
import logoWhite from "../../../assets/brand/PassVisor_Logo-Detail-White.svg";

export interface SetupScreenProps {
  onInitialize: (masterPassword: string) => Promise<boolean>;
  isLoading: boolean;
  onJoinSuccess?: () => Promise<void> | void;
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
export const SetupScreen: React.FC<SetupScreenProps> = ({
  onInitialize,
  isLoading,
  onJoinSuccess,
}) => {
  const { t } = useI18n();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const { error, isShaking, triggerError, clearError } = useFormError();
  const [isJoinModalOpen, setIsJoinModalOpen] = useState(false);
  const submittingRef = useRef(false);

  const strength = calculatePasswordStrength(password);
  const localizedStrengthLabel = (() => {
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
  // Handler: handleSubmit (Zero-Retention Security Enforced)
  // - Validates requirements, dispatches IPC, and immediately clears local state.
  // --------------------------------------------------------------------------
  const handleSubmit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (submittingRef.current || isLoading) return;
    clearError();

    // Step 1. Validate password equality and minimal criteria (Unicode scalar count, non-whitespace)
    if (!password.trim() || Array.from(password).length < 8) {
      triggerError(t("setup.errMinLength"));
      return;
    }
    if (password !== confirmPassword) {
      triggerError(t("setup.errMismatch"));
      return;
    }

    // Step 2. Cache sensitive string reference and immediately purge state
    const passwordToSubmit = password;
    setPassword("");
    setConfirmPassword("");

    // Step 3. Dispatch initialization request to Tauri IPC backend
    submittingRef.current = true;
    try {
      const success = await onInitialize(passwordToSubmit);
      if (!success) {
        triggerError(t("setup.errFailed"));
      }
    } finally {
      submittingRef.current = false;
    }
  };

  return (
    <div className="min-h-full w-full flex px-4 py-2.5 sm:p-4 pb-[calc(0.625rem+env(safe-area-inset-bottom))] sm:pb-[calc(1rem+env(safe-area-inset-bottom))] bg-zinc-100 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 transition-colors duration-150">
      <div className="m-auto w-full max-w-sm bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 shadow-xl rounded-2xl sm:rounded-3xl p-5 sm:p-8 flex flex-col gap-3.5 sm:gap-6 text-left">
        {/* Brand Header */}
        <div className="flex flex-col items-center text-center gap-2 sm:gap-3">
          <img
            src={logoBlack}
            alt="PassVisor"
            draggable={false}
            className="w-12 h-12 sm:w-20 sm:h-20 block dark:hidden object-contain translate-x-1 select-none pointer-events-none"
          />
          <img
            src={logoWhite}
            alt="PassVisor"
            draggable={false}
            className="w-12 h-12 sm:w-20 sm:h-20 hidden dark:block object-contain translate-x-1 select-none pointer-events-none"
          />
          <div>
            <h1 className="text-lg sm:text-xl font-bold tracking-tight text-zinc-900 dark:text-white">
              {t("setup.title")}
            </h1>
            <p className="hidden sm:block text-xs text-zinc-500 dark:text-zinc-400 mt-1.5 leading-relaxed text-pretty">
              {t("setup.subtitle")}
            </p>
          </div>
        </div>

        {/* Setup Form */}
        <form onSubmit={handleSubmit} className="flex flex-col gap-2.5 sm:gap-4">
          <Input
            label={t("setup.createLabel")}
            isPassword
            spotlight
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (error) clearError();
            }}
            placeholder={t("setup.createPlaceholder")}
            autoFocus
            disabled={isLoading}
          />

          {/* Password Strength Indicator (always reserved to prevent layout shift) */}
          <div className="flex flex-col gap-1.5 -mt-1">
            <div className="flex justify-between text-xs min-h-[16px]">
              <span className="text-zinc-500 dark:text-zinc-400">
                {password.length > 0
                  ? t("strength.label", { label: localizedStrengthLabel })
                  : t("setup.createPlaceholder")}
              </span>
              <span className="text-zinc-400 dark:text-zinc-500 font-mono tabular-nums">
                {password.length > 0
                  ? t("strength.entropyBits", { entropy: strength.entropy })
                  : ""}
              </span>
            </div>
            <div className="w-full h-1.5 bg-zinc-200 dark:bg-zinc-800 rounded-full overflow-hidden flex gap-1">
              {[1, 2, 3, 4].map((tier) => (
                <div
                  key={tier}
                  className={`h-full flex-1 rounded-full transition-all duration-300 ${
                    password.length > 0 && tier <= strength.score
                      ? strength.colorClass
                      : "bg-transparent"
                  }`}
                />
              ))}
            </div>
          </div>

          <Input
            label={t("setup.confirmLabel")}
            isPassword
            spotlight
            value={confirmPassword}
            onChange={(e) => {
              setConfirmPassword(e.target.value);
              if (error) clearError();
            }}
            placeholder={t("setup.confirmPlaceholder")}
            disabled={isLoading}
          />

          {/* Reserved Error Slot - Keeps Height Completely Stable */}
          <FormErrorSlot error={error} align="center" reserveSpace className="-my-1" />

          <Button
            type="submit"
            variant="primary"
            size="lg"
            isLoading={isLoading}
            shake={isShaking}
            icon={<Sparkles size={16} />}
            className="w-full"
          >
            <span>{t("setup.submit")}</span>
          </Button>
        </form>

        <div className="pt-3 sm:pt-4 border-t border-zinc-200/80 dark:border-zinc-800/80 flex flex-col gap-1.5 sm:gap-2.5 text-center">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            {t("sync.setupJoinPrompt")}
          </p>
          <Button
            type="button"
            variant="secondary"
            size="md"
            disabled={isLoading}
            onClick={() => setIsJoinModalOpen(true)}
            icon={<CloudDownload size={15} />}
            className="w-full min-h-[40px] sm:min-h-0"
          >
            <span>{t("sync.setupJoinBtn")}</span>
          </Button>
        </div>
      </div>

      <JoinSyncModal
        isOpen={isJoinModalOpen}
        onClose={() => setIsJoinModalOpen(false)}
        onJoinSuccess={async () => {
          await onJoinSuccess?.();
        }}
      />
    </div>
  );
};
