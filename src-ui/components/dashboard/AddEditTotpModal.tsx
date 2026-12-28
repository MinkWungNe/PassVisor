// ============================================================================
// File: AddEditTotpModal.tsx
// Description: Desktop modal wrapper around TotpForm for adding/editing 2FA
//              codes and linking/promoting standalone 2FA entries.
// ============================================================================

import React, { useId, useState } from "react";
import { KeyRound } from "lucide-react";
import { VaultEntry, VaultEntryHeader } from "../../types";
import { useI18n } from "../../i18n";
import { Modal } from "../common/Modal";
import { Button } from "../common/Button";
import { TotpForm } from "./TotpForm";

export interface AddEditTotpModalProps {
  isOpen: boolean;
  onClose: () => void;
  editingEntry: VaultEntry | null;
  initialSecret?: string;
  vaultHeaders: VaultEntryHeader[];
  onSaveEntry: (entry: VaultEntry, isNew: boolean) => Promise<boolean>;
  onPromoteToCard: (entry: VaultEntry) => void;
  onVaultChanged: () => Promise<void> | void;
  onNotify: (message: string, type?: "info" | "error") => void;
}

export const AddEditTotpModal: React.FC<AddEditTotpModalProps> = ({
  isOpen,
  onClose,
  editingEntry,
  initialSecret,
  vaultHeaders,
  onSaveEntry,
  onPromoteToCard,
  onVaultChanged,
  onNotify,
}) => {
  const { t } = useI18n();
  const totpFormId = useId();
  const [isBusy, setIsBusy] = useState(false);
  const isEditing = Boolean(editingEntry);

  const handleClose = () => {
    if (isBusy) return;
    onClose();
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={isEditing ? t("auth2fa.editTitle") : t("auth2fa.addTitle")}
      maxWidth="md"
      dismissible={!isBusy}
      footer={
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={handleClose} disabled={isBusy}>
            {t("common.cancel")}
          </Button>
          <Button
            type="submit"
            form={totpFormId}
            variant="primary"
            size="sm"
            isLoading={isBusy}
            icon={<KeyRound size={14} />}
          >
            <span>{t("auth2fa.saveBtn")}</span>
          </Button>
        </div>
      }
    >
      <TotpForm
        formId={totpFormId}
        hideFooterActions
        editingEntry={editingEntry}
        initialSecret={initialSecret}
        vaultHeaders={vaultHeaders}
        onSaveEntry={onSaveEntry}
        onPromoteToCard={onPromoteToCard}
        onVaultChanged={onVaultChanged}
        onNotify={onNotify}
        onCancel={handleClose}
        onSaved={onClose}
        onBusyChange={setIsBusy}
        isMobilePage={false}
      />
    </Modal>
  );
};
