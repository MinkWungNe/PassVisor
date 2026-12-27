// ============================================================================
// File: DeleteLocalVaultModal.tsx
// Description: Confirmation modal requiring the current Master Password before
//              permanently erasing all local vault data on this device.
// ============================================================================

import React, { useEffect, useState } from "react";
import { AlertTriangle, Trash2 } from "lucide-react";
import { deleteLocalVault } from "../../services/tauriApi";
import { getErrorCode, getErrorMessage } from "../../utils/error";
import { useI18n } from "../../i18n";
import { Modal } from "../common/Modal";
import { Input } from "../common/Input";
import { Button } from "../common/Button";

export interface DeleteLocalVaultModalProps {
  isOpen: boolean;
  onClose: () => void;
  onDeleted?: () => Promise<void> | void;
}

// ----------------------------------------------------------------------------
// 1. DeleteLocalVaultModal
// - Renders a password-gated confirmation dialog to erase the local vault.
//
// Args:
//   - isOpen: Controls modal visibility and resets local form state.
//   - onClose: Callback invoked when dismissing the modal.
//   - onDeleted: Callback invoked after local vault erasure succeeds.
//
// Return:
//   - React.ReactElement: Rendered Delete Local Vault confirmation modal.
// ----------------------------------------------------------------------------
export const DeleteLocalVaultModal: React.FC<DeleteLocalVaultModalProps> = ({
  isOpen,
  onClose,
  onDeleted,
}) => {
  const { t } = useI18n();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      setPassword("");
      setError(null);
      setIsBusy(false);
    }
  }, [isOpen]);

  const handleClose = () => {
    if (isBusy) return;
    setPassword("");
    setError(null);
    onClose();
  };

  const handleSubmit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!password || isBusy) return;
    setError(null);
    setIsBusy(true);

    const pwd = password;
    setPassword("");
    try {
      await deleteLocalVault(pwd);
      onClose();
      await onDeleted?.();
    } catch (err: unknown) {
      const code = getErrorCode(err);
      if (code === "INVALID_MASTER_PASSWORD") {
        setError(t("settings.deleteVaultErrWrongPwd"));
      } else {
        setError(getErrorMessage(err, t("settings.deleteVaultErrGeneric")));
      }
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={t("settings.deleteVaultModalTitle")}
      maxWidth="md"
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-4 text-left">
        <div className="flex flex-col items-center text-center pt-1 pb-3.5 px-2 border-b border-zinc-200/80 dark:border-zinc-800/80">
          <AlertTriangle
            size={24}
            strokeWidth={1.75}
            className="text-rose-500 dark:text-rose-400 mb-2"
          />
          <p className="text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
            {t("settings.deleteVaultWarn")}
          </p>
        </div>

        <Input
          label={t("settings.deleteVaultPwdLabel")}
          isPassword
          spotlight
          autoFocus
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            if (error) setError(null);
          }}
          placeholder={t("settings.deleteVaultPwdPlaceholder")}
          disabled={isBusy}
        />

        {error && (
          <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2 pt-1">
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
            variant="danger"
            size="sm"
            isLoading={isBusy}
            disabled={!password}
            icon={<Trash2 size={13} />}
          >
            <span>{t("settings.deleteVaultConfirmBtn")}</span>
          </Button>
        </div>
      </form>
    </Modal>
  );
};
