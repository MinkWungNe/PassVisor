// ============================================================================
// File: LockScreen.tsx
// Description: Vault unlock login screen verifying candidate Master Password
//              with Zero-Retention form purging and Neutral Monochromatic styling.
// ============================================================================

import React, { useRef, useState } from "react";
import { Fingerprint, KeyRound, Unlock } from "lucide-react";
import { Button } from "../common/Button";
import { FormErrorSlot } from "../common/FormErrorSlot";
import { Input } from "../common/Input";
import { Modal } from "../common/Modal";
import { RecoveryUnlockModal } from "./RecoveryUnlockModal";
import { useFormError } from "../../hooks/useFormError";
import { useI18n } from "../../i18n";
import { BiometricPlatform, BiometricPromptOptions, BiometricUnlockResult } from "../../types";
import logoBlack from "../../../assets/brand/PassVisor_Logo-Detail-Black.svg";
import logoWhite from "../../../assets/brand/PassVisor_Logo-Detail-White.svg";

export interface LockScreenProps {
  onUnlock: (masterPassword: string) => Promise<boolean>;
  isLoading: boolean;
  onBiometricUnlock?: (prompts?: BiometricPromptOptions) => Promise<BiometricUnlockResult>;
  biometricAvailable?: boolean;
  biometricPlatform?: BiometricPlatform;
  hardwareKeyAvailable?: boolean;
  onHardwareKeyUnlock?: () => Promise<boolean>;
  recoveryKeyAvailable?: boolean;
  onRecovered?: () => Promise<void> | void;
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
export const LockScreen: React.FC<LockScreenProps> = ({
  onUnlock,
  isLoading,
  onBiometricUnlock,
  biometricAvailable = false,
  biometricPlatform = "unsupported",
  hardwareKeyAvailable = false,
  onHardwareKeyUnlock,
  recoveryKeyAvailable = false,
  onRecovered,
}) => {
  const { t } = useI18n();
  const [password, setPassword] = useState("");
  const { error, setError, isShaking, triggerError, clearError } = useFormError();
  const [isBioPending, setIsBioPending] = useState(false);
  const [isHwKeyPending, setIsHwKeyPending] = useState(false);
  const [isRecoveryOpen, setIsRecoveryOpen] = useState(false);
  const submittingRef = useRef(false);

  const biometricButtonLabel =
    biometricPlatform === "windows"
      ? t("lock.biometricBtnWindows")
      : biometricPlatform === "android"
      ? t("lock.biometricBtnAndroid")
      : t("lock.biometricBtnGeneric");

  // --------------------------------------------------------------------------
  // Handler: handleSubmit (Zero-Retention Security Enforced)
  // - Submits candidate password to IPC and cleans input field immediately.
  // --------------------------------------------------------------------------
  const handleSubmit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (submittingRef.current || isLoading || isBioPending || isHwKeyPending) return;
    clearError();

    if (!password) {
      triggerError(t("lock.errEmpty"));
      return;
    }

    const passwordToSubmit = password;
    // Immediately clear state to prevent hanging password in Virtual DOM
    setPassword("");

    submittingRef.current = true;
    try {
      const success = await onUnlock(passwordToSubmit);
      if (!success) {
        triggerError(t("lock.errInvalid"));
      }
    } finally {
      submittingRef.current = false;
    }
  };

  // --------------------------------------------------------------------------
  // Handler: handleBiometricUnlock
  // - Launches native OS biometric prompt and falls back gracefully on cancel
  //   or enrollment invalidation.
  // --------------------------------------------------------------------------
  const handleBiometricUnlock = async () => {
    if (!onBiometricUnlock || isBioPending || isHwKeyPending || isLoading) return;
    setError(null);
    setIsBioPending(true);
    try {
      const result = await onBiometricUnlock({
        promptTitle: t("lock.biometricPromptTitle"),
        promptSubtitle: t("lock.biometricPromptSubtitle"),
        promptCancel: t("lock.biometricPromptCancel"),
      });
      if (!result.ok) {
        if (result.code === "BIOMETRIC_CANCELLED") {
          return;
        }
        if (result.code === "BIOMETRIC_INVALIDATED") {
          setError(t("lock.biometricInvalidated"));
          return;
        }
        setError(t("lock.biometricFailed"));
      }
    } finally {
      setIsBioPending(false);
    }
  };

  const handleHardwareKeyUnlock = async () => {
    if (!onHardwareKeyUnlock || isHwKeyPending || isBioPending || isLoading) return;
    setError(null);
    setIsHwKeyPending(true);
    try {
      const ok = await onHardwareKeyUnlock();
      if (!ok) {
        setError(t("lock.hardwareKeyFailed"));
      }
    } finally {
      setIsHwKeyPending(false);
    }
  };

  return (
    <div className="min-h-full w-full flex px-4 py-3 sm:p-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:pb-[calc(1rem+env(safe-area-inset-bottom))] bg-zinc-100 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 transition-colors duration-150">
      <div className="m-auto w-full max-w-sm bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 shadow-xl rounded-2xl sm:rounded-3xl p-5 sm:p-8 flex flex-col gap-4 sm:gap-6 text-left">
        {/* Lock Screen Logo */}
        <div className="flex flex-col items-center text-center gap-2 sm:gap-3">
          <img
            src={logoBlack}
            alt="PassVisor"
            draggable={false}
            className="w-14 h-14 sm:w-20 sm:h-20 block dark:hidden object-contain translate-x-1 select-none pointer-events-none"
          />
          <img
            src={logoWhite}
            alt="PassVisor"
            draggable={false}
            className="w-14 h-14 sm:w-20 sm:h-20 hidden dark:block object-contain translate-x-1 select-none pointer-events-none"
          />
          <div>
            <h1 className="text-lg sm:text-xl font-bold tracking-tight text-zinc-900 dark:text-white">
              {t("lock.title")}
            </h1>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 sm:mt-1">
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
            disabled={isLoading || isBioPending || isHwKeyPending}
          />

          {/* Reserved Error Slot - Keeps Height Stable */}
          <FormErrorSlot error={error} align="center" reserveSpace className="my-1 sm:my-1.5 px-1" />

          <Button
            type="submit"
            variant="primary"
            size="lg"
            isLoading={isLoading && !isBioPending && !isHwKeyPending}
            disabled={isBioPending || isHwKeyPending}
            shake={isShaking}
            icon={<Unlock size={16} />}
            className="w-full"
          >
            <span>{t("lock.submit")}</span>
          </Button>

          {((biometricAvailable && onBiometricUnlock) ||
            (hardwareKeyAvailable && onHardwareKeyUnlock)) && (
            <div className="mt-3 sm:mt-4 flex flex-col gap-2 sm:gap-2.5">
              <div className="flex items-center gap-3">
                <div className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
                <span className="text-[11px] uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
                  {t("lock.orDivider")}
                </span>
                <div className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
              </div>
              {biometricAvailable && onBiometricUnlock && (
                <Button
                  type="button"
                  variant="secondary"
                  size="lg"
                  isLoading={isBioPending}
                  disabled={(isLoading && !isBioPending) || isHwKeyPending}
                  onClick={() => void handleBiometricUnlock()}
                  icon={<Fingerprint size={16} />}
                  className="w-full"
                >
                  <span>{biometricButtonLabel}</span>
                </Button>
              )}
              {hardwareKeyAvailable && onHardwareKeyUnlock && (
                <Button
                  type="button"
                  variant="secondary"
                  size="lg"
                  isLoading={isHwKeyPending}
                  disabled={(isLoading && !isHwKeyPending) || isBioPending}
                  onClick={() => void handleHardwareKeyUnlock()}
                  icon={<KeyRound size={16} />}
                  className="w-full"
                >
                  <span>{t("lock.hardwareKeyBtn")}</span>
                </Button>
              )}
            </div>
          )}

          <div className="mt-1 sm:mt-2 flex justify-end">
            <button
              type="button"
              onClick={() => setIsRecoveryOpen(true)}
              className="min-h-[36px] sm:min-h-0 inline-flex items-center px-1 text-xs font-medium text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors cursor-pointer"
            >
              {t("recovery.forgotLink")}
            </button>
          </div>
        </form>
      </div>

      {recoveryKeyAvailable && onRecovered ? (
        <RecoveryUnlockModal
          isOpen={isRecoveryOpen}
          onClose={() => setIsRecoveryOpen(false)}
          onRecovered={onRecovered}
        />
      ) : (
        <Modal
          isOpen={isRecoveryOpen}
          onClose={() => setIsRecoveryOpen(false)}
          title={t("recovery.notSetTitle")}
          maxWidth="sm"
          variant="security"
          footer={
            <div className="flex justify-end">
              <Button
                type="button"
                variant="primary"
                size="sm"
                className="w-full sm:w-auto"
                onClick={() => setIsRecoveryOpen(false)}
              >
                {t("recovery.notSetCloseBtn")}
              </Button>
            </div>
          }
        >
          <div className="flex flex-col gap-3 text-left">
            <div className="flex flex-col gap-1.5">
              <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {t("recovery.notSetHeadline")}
              </p>
              <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed whitespace-pre-line">
                {t("recovery.notSetDesc")}
              </p>
            </div>

            <div className="w-full border-t border-zinc-200/80 dark:border-zinc-800/80 pt-3 flex flex-col gap-1">
              <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                {t("recovery.notSetTipLabel")}
              </span>
              <span className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                {t("recovery.notSetTipPath")}
              </span>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
};
