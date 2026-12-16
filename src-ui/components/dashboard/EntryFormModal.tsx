// ============================================================================
// File: EntryFormModal.tsx
// Description: Desktop modal dialog wrapper around EntryForm.
// ============================================================================

import React from "react";
import { CustomCategory, VaultEntry } from "../../types";
import { Modal } from "../common/Modal";
import { EntryForm } from "./EntryForm";
import { useI18n } from "../../i18n";

export interface EntryFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (entry: VaultEntry, isNew: boolean) => Promise<boolean>;
  initialEntry?: VaultEntry | null;
  initialCategory?: string;
  customCategories?: CustomCategory[];
  onOpenGeneratorForField: (fieldId: string) => void;
  generatedPassword?: { fieldId: string; value: string } | null;
  onConsumeGeneratedPassword?: () => void;
  isPromotingFromTotp?: boolean;
}

export const EntryFormModal: React.FC<EntryFormModalProps> = ({
  isOpen,
  onClose,
  onSave,
  initialEntry,
  initialCategory,
  customCategories,
  onOpenGeneratorForField,
  generatedPassword,
  onConsumeGeneratedPassword,
  isPromotingFromTotp = false,
}) => {
  const { t } = useI18n();

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={initialEntry && !isPromotingFromTotp ? t("form.editTitle") : t("form.newTitle")}
      maxWidth="lg"
    >
      <EntryForm
        initialEntry={initialEntry}
        initialCategory={initialCategory}
        customCategories={customCategories}
        onSave={onSave}
        onCancel={onClose}
        onOpenGeneratorForField={onOpenGeneratorForField}
        generatedPassword={generatedPassword}
        onConsumeGeneratedPassword={onConsumeGeneratedPassword}
        isMobilePage={false}
        isPromotingFromTotp={isPromotingFromTotp}
      />
    </Modal>
  );
};
