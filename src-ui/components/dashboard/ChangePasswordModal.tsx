// ============================================================================
// File: ChangePasswordModal.tsx
// Description: Modal dialog for changing the vault's Master Password atomically
//              with Zero-Retention input clearing and password strength meter.
// ============================================================================

import React, { useEffect, useState } from "react";
import { KeyRound } from "lucide-react";
import { changeMasterPassword } from "../../services/tauriApi";
import { calculatePasswordStrength } from "../../services/passwordGen";
import { useFormError } from "../../hooks/useFormError";
import { useI18n } from "../../i18n";
import { Modal } from "../common/Modal";
import { Input } from "../common/Input";
import { Button } from "../common/Button";
import { FormErrorSlot } from "../common/FormErrorSlot";

export interface ChangePasswordModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

// ----------------------------------------------------------------------------
// 1. isWrongCurrentPasswordError
// - Checks whether a backend error represents an invalid current master password.
//
// Args:
//   - err: Unknown error thrown by changeMasterPassword.
//
// Return:
//   - boolean: True when the error code is INVALID_MASTER_PASSWORD.
// ----------------------------------------------------------------------------
function isWrongCurrentPasswordError(err: unknown): boolean {
  if (typeof err === "object" && err !== null && "code" in err) {
    return (err as { code?: unknown }).code === "INVALID_MASTER_PASSWORD";
  }
  return false;
}

// ----------------------------------------------------------------------------
// 2. ChangePasswordModal
// - Modal dialog for atomically rotating the vault Master Password with strength feedback.
//
// Args:
//   - isOpen: Controls modal visibility and clears secret fields on close.
//   - onClose: Callback invoked when dismissing the modal.
//   - onSuccess: Callback invoked after the master password is updated.
//
// Return:
//   - React.ReactElement: Rendered change-password modal form.
// ----------------------------------------------------------------------------
export const ChangePasswordModal: React.FC<ChangePasswordModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
}) => {
  const { t } = useI18n();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const { error, isShaking, triggerError, clearError } = useFormError();
  const [isSubmitting, setIsSubmitting] = useState(false);

  const strength = calculatePasswordStrength(newPassword);

  const clearSecrets = () => {
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
  };

  useEffect(() => {
    if (!isOpen) {
      clearSecrets();
      clearError();
      setIsSubmitting(false);
    }
  }, [isOpen, clearError]);

  const handleClose = () => {
    if (isSubmitting) return;
    clearSecrets();
    onClose();
  };

  // --------------------------------------------------------------------------
  // Handler: handleSubmit
  // - Validates password rules, invokes atomic master password rotation, and clears secrets.
  // --------------------------------------------------------------------------
  const handleSubmit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    clearError();

    if (!currentPassword) {
      triggerError(t("settings.changePwdErrWrongCurrent"));
      return;
    }
    if (newPassword.length < 8) {
      triggerError(t("setup.errMinLength"));
      return;
    }
    if (newPassword === currentPassword) {
      triggerError(t("settings.changePwdErrSame"));
      return;
    }
    if (newPassword !== confirmPassword) {
      triggerError(t("setup.errMismatch"));
      return;
    }

    const cur = currentPassword;
    const next = newPassword;
    setIsSubmitting(true);

    try {
      await changeMasterPassword(cur, next);
      clearSecrets();
      onSuccess();
      onClose();
    } catch (err: unknown) {
      setCurrentPassword("");
      triggerError(
        isWrongCurrentPasswordError(err)
          ? t("settings.changePwdErrWrongCurrent")
          : t("settings.changePwdErrFailed")
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const localizedStrengthLabel = () => {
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
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={t("settings.changePwdModalTitle")}
      maxWidth="sm"
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-4 text-left">
        <Input
          label={t("settings.changePwdCurrentLabel")}
          isPassword
          spotlight
          value={currentPassword}
          onChange={(e) => {
            setCurrentPassword(e.target.value);
            if (error) clearError();
          }}
          placeholder={t("settings.changePwdCurrentPlaceholder")}
          autoFocus
          disabled={isSubmitting}
        />

        <Input
          label={t("settings.changePwdNewLabel")}
          isPassword
          spotlight
          value={newPassword}
          onChange={(e) => {
            setNewPassword(e.target.value);
            if (error) clearError();
          }}
          placeholder={t("settings.changePwdNewPlaceholder")}
          disabled={isSubmitting}
        />

        {newPassword.length > 0 && (
          <div className="flex flex-col gap-1.5 -mt-1">
            <div className="flex items-center justify-between text-xs">
              <span className="text-zinc-500 dark:text-zinc-400">
                {t("strength.label", { label: localizedStrengthLabel() })}
              </span>
              <span className="text-zinc-500 dark:text-zinc-400 font-mono">
                {t("strength.entropyBits", { entropy: strength.entropy })}
              </span>
            </div>
            <div className="h-1.5 w-full bg-zinc-200 dark:bg-zinc-800 rounded-full overflow-hidden flex gap-1 p-0.5">
              {[1, 2, 3, 4].map((level) => (
                <div
                  key={level}
                  className={`h-full flex-1 rounded-full transition-all duration-300 ${
                    strength.score >= level ? strength.colorClass : "bg-transparent"
                  }`}
                />
              ))}
            </div>
          </div>
        )}

        <Input
          label={t("settings.changePwdConfirmLabel")}
          isPassword
          spotlight
          value={confirmPassword}
          onChange={(e) => {
            setConfirmPassword(e.target.value);
            if (error) clearError();
          }}
          placeholder={t("settings.changePwdConfirmPlaceholder")}
          disabled={isSubmitting}
        />

        {/* Reserved Error Slot preventing modal height jump */}
        <FormErrorSlot error={error} />

        <div className="flex justify-end gap-2 pt-1">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={handleClose}
            disabled={isSubmitting}
          >
            {t("common.cancel")}
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="sm"
            isLoading={isSubmitting}
            shake={isShaking}
            icon={<KeyRound size={13} />}
          >
            <span>{t("settings.changePwdSubmit")}</span>
          </Button>
        </div>
      </form>
    </Modal>
  );
};
