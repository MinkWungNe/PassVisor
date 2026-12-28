// ============================================================================
// File: RecoveryUnlockModal.tsx
// Description: Emergency vault recovery modal letting users unlock and reset
//              their Master Password using a one-time offline Recovery Key.
// ============================================================================

import React, { useEffect, useId, useRef, useState } from "react";
import { KeyRound } from "lucide-react";
import { recoverVaultWithKey } from "../../services/tauriApi";
import { useFormError } from "../../hooks/useFormError";
import { useI18n } from "../../i18n";
import { Modal } from "../common/Modal";
import { Input } from "../common/Input";
import { Button } from "../common/Button";
import { FormErrorSlot } from "../common/FormErrorSlot";
import { PasswordStrengthMeter } from "../common/PasswordStrengthMeter";

export interface RecoveryUnlockModalProps {
  isOpen: boolean;
  onClose: () => void;
  onRecovered: () => Promise<void> | void;
}

export const RecoveryUnlockModal: React.FC<RecoveryUnlockModalProps> = ({
  isOpen,
  onClose,
  onRecovered,
}) => {
  const { t } = useI18n();
  const formId = useId();
  const descId = useId();
  const [recoveryKey, setRecoveryKey] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const { error, isShaking, triggerError, clearError } = useFormError();

  useEffect(() => {
    if (!isOpen) {
      setRecoveryKey("");
      setNewPassword("");
      setConfirmPassword("");
      clearError();
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  }, [isOpen, clearError]);

  const handleClose = () => {
    if (submittingRef.current || isSubmitting) return;
    setRecoveryKey("");
    setNewPassword("");
    setConfirmPassword("");
    clearError();
    onClose();
  };

  const handleSubmit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (submittingRef.current || isSubmitting) return;
    clearError();

    if (!recoveryKey.trim()) {
      triggerError(t("recovery.errEmptyKey"));
      return;
    }
    if (!newPassword.trim() || Array.from(newPassword).length < 8) {
      triggerError(t("recovery.errPwdShort"));
      return;
    }
    if (newPassword !== confirmPassword) {
      triggerError(t("recovery.errPwdMismatch"));
      return;
    }

    submittingRef.current = true;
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
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={t("recovery.unlockTitle")}
      maxWidth="md"
      variant="security"
      dismissible={!isSubmitting}
      ariaDescribedBy={descId}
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
            icon={<KeyRound size={14} />}
          >
            {t("recovery.submitBtn")}
          </Button>
        </div>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className="flex flex-col gap-3.5">
        <p id={descId} className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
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
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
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

        <PasswordStrengthMeter password={newPassword} className="-mt-1" />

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
      </form>
    </Modal>
  );
};
