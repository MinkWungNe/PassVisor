// ============================================================================
// File: AddEditTotpModal.tsx
// Description: Desktop modal wrapper around TotpForm for adding/editing 2FA
//              codes and linking/promoting standalone 2FA entries.
// ============================================================================

import React from "react";
import { VaultEntry, VaultEntryHeader } from "../../types";
import { useI18n } from "../../i18n";
import { Modal } from "../common/Modal";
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

// ----------------------------------------------------------------------------
// 1. AddEditTotpModal
// - Desktop modal wrapper around TotpForm for adding, editing, and promoting 2FA entries.
//
// Args:
//   - isOpen: Controls modal visibility.
//   - onClose: Callback invoked when closing the modal.
//   - editingEntry: Existing TOTP entry to edit, or null when creating new.
//   - initialSecret: Optional prefilled secret or otpauth URI.
//   - vaultHeaders: Available vault entry headers for linking standalone 2FA codes.
//   - onSaveEntry: Persists a new or updated vault entry.
//   - onPromoteToCard: Converts a standalone TOTP entry into a full vault card.
//   - onVaultChanged: Notifies parent to refresh vault state after mutations.
//   - onNotify: Displays status or error toast notifications.
//
// Return:
//   - React.ReactElement: Rendered modal dialog containing TotpForm.
// ----------------------------------------------------------------------------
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
  const isEditing = Boolean(editingEntry);

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={isEditing ? t("auth2fa.editTitle") : t("auth2fa.addTitle")}
      maxWidth="md"
    >
      <TotpForm
        editingEntry={editingEntry}
        initialSecret={initialSecret}
        vaultHeaders={vaultHeaders}
        onSaveEntry={onSaveEntry}
        onPromoteToCard={onPromoteToCard}
        onVaultChanged={onVaultChanged}
        onNotify={onNotify}
        onCancel={onClose}
        isMobilePage={false}
      />
    </Modal>
  );
};
