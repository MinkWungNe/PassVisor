// ============================================================================
// File: EntryFormModal.tsx
// Description: Desktop modal dialog wrapper managing Template Picker -> EntryForm
//              creation flow and direct EntryForm editing.
// ============================================================================

import React, { useEffect, useState } from "react";
import { BuiltinTemplate, CustomCategory, VaultEntry } from "../../types";
import { Modal } from "../common/Modal";
import { EntryForm } from "./EntryForm";
import { TemplatePickerContent } from "./TemplatePickerContent";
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
  customCategories = [],
  onOpenGeneratorForField,
  generatedPassword,
  onConsumeGeneratedPassword,
  isPromotingFromTotp = false,
}) => {
  const { t } = useI18n();
  const [pickedTemplate, setPickedTemplate] = useState<BuiltinTemplate | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setPickedTemplate(null);
    }
  }, [isOpen]);

  const isCreating = !initialEntry && !isPromotingFromTotp;
  const showTemplatePicker = isCreating && pickedTemplate === null;

  const modalTitle = showTemplatePicker
    ? t("tpl.pickerTitle")
    : initialEntry && !isPromotingFromTotp
      ? t("form.editTitle")
      : t("form.newTitle");

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={modalTitle} maxWidth="lg">
      {showTemplatePicker ? (
        <TemplatePickerContent
          onSelectTemplate={(template) => setPickedTemplate(template)}
        />
      ) : (
        <EntryForm
          key={pickedTemplate ?? initialEntry?.id ?? "form"}
          initialEntry={initialEntry}
          initialTemplate={pickedTemplate}
          initialCategory={pickedTemplate ?? initialCategory}
          onChangeTemplate={isCreating ? () => setPickedTemplate(null) : undefined}
          customCategories={customCategories}
          onSave={onSave}
          onCancel={onClose}
          onOpenGeneratorForField={onOpenGeneratorForField}
          generatedPassword={generatedPassword}
          onConsumeGeneratedPassword={onConsumeGeneratedPassword}
          isMobilePage={false}
          isPromotingFromTotp={isPromotingFromTotp}
        />
      )}
    </Modal>
  );
};
