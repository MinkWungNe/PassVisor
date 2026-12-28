// ============================================================================
// File: ChangePasswordModal.tsx
// Description: Modal dialog for changing the vault's Master Password atomically
//              with Zero-Retention input clearing and password strength meter.
// ============================================================================

import React, { useEffect, useId, useRef, useState } from "react";
import { Info, KeyRound } from "lucide-react";
import { changeMasterPassword } from "../../services/tauriApi";
import { useFormError } from "../../hooks/useFormError";
import { useI18n } from "../../i18n";
import { Modal } from "../common/Modal";
import { Input } from "../common/Input";
import { Button } from "../common/Button";
import { FormErrorSlot } from "../common/FormErrorSlot";
import { PasswordStrengthMeter } from "../common/PasswordStrengthMeter";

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
  const formId = useId();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const { error, isShaking, triggerError, clearError } = useFormError();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittingRef = useRef(false);

  const clearSecrets = () => {
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
  };

  useEffect(() => {
    if (!isOpen) {
      clearSecrets();
      clearError();
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  }, [isOpen, clearError]);

  const handleClose = () => {
    if (submittingRef.current || isSubmitting) return;
    clearSecrets();
    onClose();
  };

  // --------------------------------------------------------------------------
  // Handler: handleSubmit
  // - Validates password rules, invokes atomic master password rotation, and clears secrets.
  // --------------------------------------------------------------------------
  const handleSubmit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (submittingRef.current || isSubmitting) return;
    clearError();

    if (!currentPassword) {
      triggerError(t("settings.changePwdErrWrongCurrent"));
      return;
    }
    if (!newPassword.trim() || Array.from(newPassword).length < 8) {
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
    submittingRef.current = true;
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
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={t("settings.changePwdModalTitle")}
      maxWidth="sm"
      variant="security"
      dismissible={!isSubmitting}
      footer={
        <div className="flex justify-end gap-2">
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
            form={formId}
            variant="primary"
            size="sm"
            isLoading={isSubmitting}
            shake={isShaking}
            icon={<KeyRound size={13} />}
          >
            <span>{t("settings.changePwdSubmit")}</span>
          </Button>
        </div>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className="flex flex-col gap-4 text-left">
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

        <PasswordStrengthMeter password={newPassword} className="-mt-1" />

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

        <div className="flex items-center gap-2 text-xs font-medium text-amber-700 dark:text-amber-400 leading-relaxed">
          <Info size={15} aria-hidden="true" className="shrink-0" />
          <p className="text-pretty">
            <strong className="font-bold">{t("backup.warningPrefix")}</strong>{" "}
            <span>{t("settings.changePwdBioNotice")}</span>
          </p>
        </div>

        {/* Reserved Error Slot preventing modal height jump */}
        <FormErrorSlot error={error} />
      </form>
    </Modal>
  );
};
