// ============================================================================
// File: DeleteLocalVaultModal.tsx
// Description: Confirmation modal requiring the current Master Password before
//              permanently erasing all local vault data on this device.
// ============================================================================

import React, { useEffect, useId, useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import { deleteLocalVault } from "../../services/tauriApi";
import { clearAllLabelStyles } from "../../services/labelStyles";
import { getErrorCode } from "../../utils/error";
import { useFormError } from "../../hooks/useFormError";
import { useI18n } from "../../i18n";
import { Modal } from "../common/Modal";
import { Input } from "../common/Input";
import { Button } from "../common/Button";
import { FormErrorSlot } from "../common/FormErrorSlot";

export interface DeleteLocalVaultModalProps {
  isOpen: boolean;
  onClose: () => void;
  onDeleted?: () => Promise<void> | void;
}

export const DeleteLocalVaultModal: React.FC<DeleteLocalVaultModalProps> = ({
  isOpen,
  onClose,
  onDeleted,
}) => {
  const { t } = useI18n();
  const warnId = useId();
  const formId = useId();
  const [password, setPassword] = useState("");
  const { error, isShaking, triggerError, clearError } = useFormError();
  const [isBusy, setIsBusy] = useState(false);
  const busyRef = useRef(false);

  useEffect(() => {
    if (!isOpen) {
      setPassword("");
      clearError();
      busyRef.current = false;
      setIsBusy(false);
    }
  }, [isOpen, clearError]);

  const handleClose = () => {
    if (busyRef.current || isBusy) return;
    setPassword("");
    clearError();
    onClose();
  };

  const handleSubmit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!password || busyRef.current || isBusy) return;
    clearError();
    busyRef.current = true;
    setIsBusy(true);

    const pwd = password;
    setPassword("");
    try {
      await deleteLocalVault(pwd);
      clearAllLabelStyles();
      onClose();
      await onDeleted?.();
    } catch (err: unknown) {
      const code = getErrorCode(err);
      if (code === "INVALID_MASTER_PASSWORD") {
        triggerError(t("settings.deleteVaultErrWrongPwd"));
      } else {
        triggerError(t("settings.deleteVaultErrGeneric"));
      }
    } finally {
      busyRef.current = false;
      setIsBusy(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={t("settings.deleteVaultModalTitle")}
      maxWidth="md"
      variant="danger"
      dismissible={!isBusy}
      ariaDescribedBy={warnId}
      footer={
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={handleClose}
            disabled={isBusy}
          >
            {t("common.cancel")}
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="danger"
            size="sm"
            isLoading={isBusy}
            disabled={!password}
            shake={isShaking}
            icon={<Trash2 size={13} />}
          >
            <span>{t("settings.deleteVaultConfirmBtn")}</span>
          </Button>
        </div>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className="flex flex-col gap-3.5 text-left">
        <p id={warnId} className="text-xs font-semibold leading-relaxed text-rose-600 dark:text-rose-400 text-pretty">
          {t("settings.deleteVaultWarn")}
        </p>

        <Input
          label={t("settings.deleteVaultPwdLabel")}
          isPassword
          spotlight
          autoFocus
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            if (error) clearError();
          }}
          placeholder={t("settings.deleteVaultPwdPlaceholder")}
          disabled={isBusy}
        />

        <FormErrorSlot error={error} />
      </form>
    </Modal>
  );
};
