// ============================================================================
// File: DeleteVaultModals.tsx
// Description: Master-Password-verified destructive confirmation modals for
//              erasing the local vault or remote cloud sync data.
// ============================================================================

import React, { useEffect, useId, useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import { deleteLocalVault, deleteRemoteSyncData } from "../../services/tauriApi";
import { clearAllLabelStyles } from "../../services/labelStyles";
import { SyncProviderType, SyncStatus } from "../../types";
import { getErrorCode } from "../../utils/error";
import { useFormError } from "../../hooks/useFormError";
import { useI18n } from "../../i18n";
import { Modal } from "../common/Modal";
import { Input } from "../common/Input";
import { Button } from "../common/Button";
import { FormErrorSlot } from "../common/FormErrorSlot";
import { SyncProviderIcon } from "../common/SyncProviderIcon";

interface PasswordConfirmDeleteModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  warning: string;
  confirmLabel: string;
  headerSlot?: React.ReactNode;
  onConfirm: (password: string) => Promise<void>;
  mapError: (code: string | undefined) => string;
}

const PasswordConfirmDeleteModal: React.FC<PasswordConfirmDeleteModalProps> = ({
  isOpen,
  onClose,
  title,
  warning,
  confirmLabel,
  headerSlot,
  onConfirm,
  mapError,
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
      await onConfirm(pwd);
    } catch (err: unknown) {
      triggerError(mapError(getErrorCode(err)));
    } finally {
      busyRef.current = false;
      setIsBusy(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={title}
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
            <span>{confirmLabel}</span>
          </Button>
        </div>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className="flex flex-col gap-3.5 text-left">
        {headerSlot}

        <p
          id={warnId}
          className="text-xs font-semibold leading-relaxed text-red-600 dark:text-red-400 text-pretty"
        >
          {warning}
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
  return (
    <PasswordConfirmDeleteModal
      isOpen={isOpen}
      onClose={onClose}
      title={t("settings.deleteVaultModalTitle")}
      warning={t("settings.deleteVaultWarn")}
      confirmLabel={t("settings.deleteVaultConfirmBtn")}
      onConfirm={async (pwd) => {
        await deleteLocalVault(pwd);
        clearAllLabelStyles();
        onClose();
        await onDeleted?.();
      }}
      mapError={(code) =>
        code === "INVALID_MASTER_PASSWORD"
          ? t("settings.deleteVaultErrWrongPwd")
          : t("settings.deleteVaultErrGeneric")
      }
    />
  );
};

export interface DeleteCloudVaultModalProps {
  isOpen: boolean;
  onClose: () => void;
  providerType?: SyncProviderType;
  providerName: string;
  providerLabel?: string | null;
  onDeleted: (nextStatus: SyncStatus) => Promise<void> | void;
}

export const DeleteCloudVaultModal: React.FC<DeleteCloudVaultModalProps> = ({
  isOpen,
  onClose,
  providerType,
  providerName,
  providerLabel,
  onDeleted,
}) => {
  const { t } = useI18n();
  return (
    <PasswordConfirmDeleteModal
      isOpen={isOpen}
      onClose={onClose}
      title={t("sync.deleteCloudModalTitle")}
      warning={t("sync.deleteCloudWarn")}
      confirmLabel={t("sync.deleteCloudConfirmBtn")}
      headerSlot={
        <div className="flex items-center gap-2.5 p-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-950/70 border border-zinc-200/80 dark:border-zinc-800">
          <div className="w-8 h-8 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-700/70 flex items-center justify-center shrink-0">
            <SyncProviderIcon providerType={providerType} size={17} />
          </div>
          <div className="flex flex-col min-w-0">
            <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
              {providerName}
            </span>
            {providerLabel && (
              <span className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 truncate">
                {providerLabel}
              </span>
            )}
          </div>
        </div>
      }
      onConfirm={async (pwd) => {
        const next = await deleteRemoteSyncData(pwd);
        onClose();
        await onDeleted(next);
      }}
      mapError={(code) => {
        if (code === "INVALID_MASTER_PASSWORD") return t("settings.deleteVaultErrWrongPwd");
        if (code === "RATE_LIMITED") return t("sync.errRateLimited");
        if (code === "SYNC_AUTH_EXPIRED") return t("sync.errAuthExpired");
        return t("sync.deleteCloudErrGeneric");
      }}
    />
  );
};
