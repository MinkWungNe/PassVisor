// ============================================================================
// File: RecoveryUnlockModal.tsx
// Description: Emergency vault recovery modal letting users unlock and reset
//              their Master Password using a one-time offline Recovery Key.
// ============================================================================

import React, { useState } from "react";
import { KeyRound } from "lucide-react";
import { recoverVaultWithKey } from "../../services/tauriApi";
import { useFormError } from "../../hooks/useFormError";
import { useI18n } from "../../i18n";
import { Modal } from "../common/Modal";
import { Input } from "../common/Input";
import { Button } from "../common/Button";
import { FormErrorSlot } from "../common/FormErrorSlot";

export interface RecoveryUnlockModalProps {
  isOpen: boolean;
  onClose: () => void;
  onRecovered: () => Promise<void> | void;
}

// ----------------------------------------------------------------------------
// 1. RecoveryUnlockModal
// - Emergency recovery modal unlocking the vault and resetting Master Password.
//
// Args:
//   - isOpen: Controls modal visibility.
//   - onClose: Callback closing the recovery modal.
//   - onRecovered: Async callback invoked after vault recovery succeeds.
//
// Return:
//   - JSX.Element: Rendered recovery unlock modal dialog.
// ----------------------------------------------------------------------------
export const RecoveryUnlockModal: React.FC<RecoveryUnlockModalProps> = ({
  isOpen,
  onClose,
  onRecovered,
}) => {
  const { t } = useI18n();
  const [recoveryKey, setRecoveryKey] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { error, isShaking, triggerError, clearError } = useFormError();

  // --------------------------------------------------------------------------
  // Handler: handleClose
  // - Clears sensitive recovery inputs and errors before closing the modal.
  // --------------------------------------------------------------------------
  const handleClose = () => {
    setRecoveryKey("");
    setNewPassword("");
    setConfirmPassword("");
    clearError();
    onClose();
  };

  // --------------------------------------------------------------------------
  // Handler: handleSubmit
  // - Validates recovery key and new password, then executes vault recovery.
  // --------------------------------------------------------------------------
  const handleSubmit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    clearError();

    if (!recoveryKey.trim()) {
      triggerError(t("recovery.errEmptyKey"));
      return;
    }
    if (Array.from(newPassword).length < 8) {
      triggerError(t("recovery.errPwdShort"));
      return;
    }
    if (newPassword !== confirmPassword) {
      triggerError(t("recovery.errPwdMismatch"));
      return;
    }

    setIsSubmitting(true);
    try {
      await recoverVaultWithKey(recoveryKey.trim(), newPassword);
      setRecoveryKey("");
      setNewPassword("");
      setConfirmPassword("");
      await onRecovered();
      onClose();
    } catch {
      triggerError(t("recovery.errInvalidKey"));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={handleClose} title={t("recovery.unlockTitle")} maxWidth="md">
      <form onSubmit={handleSubmit} className="flex flex-col gap-3">
        <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
          {t("recovery.unlockDesc")}
        </p>

        <Input
          label={t("recovery.keyLabel")}
          value={recoveryKey}
          onChange={(e) => {
            setRecoveryKey(e.target.value);
            if (error) clearError();
          }}
          placeholder={t("recovery.keyPlaceholder")}
          disabled={isSubmitting}
          spotlight
          autoFocus
        />

        <Input
          label={t("recovery.newPwdLabel")}
          isPassword
          spotlight
          value={newPassword}
          onChange={(e) => {
            setNewPassword(e.target.value);
            if (error) clearError();
          }}
          placeholder="••••••••••••"
          disabled={isSubmitting}
        />

        <Input
          label={t("recovery.confirmPwdLabel")}
          isPassword
          spotlight
          value={confirmPassword}
          onChange={(e) => {
            setConfirmPassword(e.target.value);
            if (error) clearError();
          }}
          placeholder="••••••••••••"
          disabled={isSubmitting}
        />

        <FormErrorSlot error={error} align="center" />

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" onClick={handleClose} disabled={isSubmitting}>
            {t("common.cancel")}
          </Button>
          <Button
            type="submit"
            variant="primary"
            isLoading={isSubmitting}
            shake={isShaking}
            icon={<KeyRound size={15} />}
          >
            {t("recovery.submitBtn")}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
