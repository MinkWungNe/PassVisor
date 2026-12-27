// ============================================================================
// File: EntryFormModal.tsx
// Description: Desktop modal dialog wrapper managing Template Picker -> EntryForm
//              creation flow and direct EntryForm editing.
// ============================================================================

import React, { useEffect, useId, useRef, useState } from "react";
import { Check } from "lucide-react";
import { BuiltinTemplate, CustomCategory, VaultEntry } from "../../types";
import { Modal } from "../common/Modal";
import { Button } from "../common/Button";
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
  const entryFormId = useId();
  const discardDescId = useId();
  const keepEditingRef = useRef<HTMLButtonElement | null>(null);
  const [pickedTemplate, setPickedTemplate] = useState<BuiltinTemplate | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDiscardConfirmOpen, setIsDiscardConfirmOpen] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      setPickedTemplate(null);
      setIsDirty(false);
      setIsSaving(false);
      setIsDiscardConfirmOpen(false);
    }
  }, [isOpen]);

  const isCreating = !initialEntry && !isPromotingFromTotp;
  const showTemplatePicker = isCreating && pickedTemplate === null;

  const modalTitle = showTemplatePicker
    ? t("tpl.pickerTitle")
    : initialEntry && !isPromotingFromTotp
      ? t("form.editTitle")
      : t("form.newTitle");

  const handleRequestClose = () => {
    if (isSaving) return;
    if (!showTemplatePicker && isDirty) {
      setIsDiscardConfirmOpen(true);
      return;
    }
    onClose();
  };

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={handleRequestClose}
        title={modalTitle}
        maxWidth="lg"
        dismissible={!isSaving}
        closeOnBackdrop={showTemplatePicker || !isDirty}
        footer={
          showTemplatePicker ? undefined : (
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleRequestClose}
                disabled={isSaving}
              >
                {t("common.cancel")}
              </Button>
              <Button
                type="submit"
                form={entryFormId}
                variant="primary"
                size="sm"
                isLoading={isSaving}
                icon={<Check size={15} />}
              >
                <span>
                  {initialEntry && !isPromotingFromTotp ? t("form.saveChanges") : t("form.createItem")}
                </span>
              </Button>
            </div>
          )
        }
      >
        {showTemplatePicker ? (
          <TemplatePickerContent
            onSelectTemplate={(template) => setPickedTemplate(template)}
          />
        ) : (
          <EntryForm
            key={pickedTemplate ?? initialEntry?.id ?? "form"}
            formId={entryFormId}
            hideFooterActions
            initialEntry={initialEntry}
            initialTemplate={pickedTemplate}
            initialCategory={pickedTemplate ?? initialCategory}
            onChangeTemplate={isCreating ? () => setPickedTemplate(null) : undefined}
            customCategories={customCategories}
            onSave={onSave}
            onSaved={() => {
              setIsDirty(false);
              onClose();
            }}
            onCancel={handleRequestClose}
            onOpenGeneratorForField={onOpenGeneratorForField}
            generatedPassword={generatedPassword}
            onConsumeGeneratedPassword={onConsumeGeneratedPassword}
            isMobilePage={false}
            isPromotingFromTotp={isPromotingFromTotp}
            onDirtyChange={setIsDirty}
            onSavingChange={setIsSaving}
          />
        )}
      </Modal>

      <Modal
        isOpen={isDiscardConfirmOpen}
        onClose={() => setIsDiscardConfirmOpen(false)}
        title={t("common.discardTitle")}
        maxWidth="sm"
        variant="danger"
        ariaDescribedBy={discardDescId}
        initialFocusRef={keepEditingRef}
        footer={
          <div className="flex justify-end gap-2">
            <Button
              ref={keepEditingRef}
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setIsDiscardConfirmOpen(false)}
            >
              {t("common.keepEditing")}
            </Button>
            <Button
              type="button"
              variant="danger"
              size="sm"
              onClick={() => {
                setIsDiscardConfirmOpen(false);
                setIsDirty(false);
                onClose();
              }}
            >
              {t("common.discardBtn")}
            </Button>
          </div>
        }
      >
        <p id={discardDescId} className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
          {t("common.discardBody")}
        </p>
      </Modal>
    </>
  );
};
