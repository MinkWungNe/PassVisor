// ============================================================================
// File: CreateCategoryModal.tsx
// Description: Modal dialog for validating and creating custom vault categories
//              with isolated input state to prevent root App re-renders on typing.
// ============================================================================

import React, { useEffect, useId, useRef, useState } from "react";
import { CustomCategory } from "../../types";
import { validateCategoryName } from "../../services/categoryValidation";
import { useFormError } from "../../hooks/useFormError";
import { useI18n } from "../../i18n";
import { Modal } from "../common/Modal";
import { Input } from "../common/Input";
import { Button } from "../common/Button";
import { FormErrorSlot } from "../common/FormErrorSlot";
import { LabelStyleControls } from "./LabelStyleControls";
import { DEFAULT_LABEL_STYLE, LabelStyle, saveLabelStyle } from "../../services/labelStyles";

export interface CreateCategoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  existingNames: string[];
  onCreateCategory: (name: string) => Promise<CustomCategory>;
  onCreated: (created: CustomCategory) => void;
}

// ----------------------------------------------------------------------------
// 1. CreateCategoryModal
// - Modal dialog for creating a custom vault label with validation and icon/color styling.
//
// Args:
//   - isOpen: Controls modal visibility and resets form state on open.
//   - onClose: Callback invoked when closing the modal.
//   - existingNames: Existing category names used to prevent duplicates.
//   - onCreateCategory: Persists the new custom category in the backend.
//   - onCreated: Callback invoked with the newly created category record.
//
// Return:
//   - React.ReactElement: Rendered create-category modal dialog.
// ----------------------------------------------------------------------------
export const CreateCategoryModal: React.FC<CreateCategoryModalProps> = ({
  isOpen,
  onClose,
  existingNames,
  onCreateCategory,
  onCreated,
}) => {
  const { t } = useI18n();
  const formId = useId();
  const [name, setName] = useState("");
  const [labelStyle, setLabelStyle] = useState<LabelStyle>(DEFAULT_LABEL_STYLE);
  const [isSaving, setIsSaving] = useState(false);
  const savingRef = useRef(false);
  const isMountedRef = useRef(true);
  const { error, isShaking, triggerError, clearError } = useFormError();

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (isOpen) {
      setName("");
      setLabelStyle(DEFAULT_LABEL_STYLE);
      clearError();
      savingRef.current = false;
      setIsSaving(false);
    }
  }, [isOpen, clearError]);

  const handleClose = () => {
    if (savingRef.current || isSaving) return;
    onClose();
  };

  // --------------------------------------------------------------------------
  // Handler: handleSubmit
  // - Validates the category name, creates the category, and persists its visual style.
  // --------------------------------------------------------------------------
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingRef.current || isSaving) return;
    const check = validateCategoryName(name, existingNames);
    if (!check.ok) {
      triggerError(t(check.errorKey, check.params));
      return;
    }

    savingRef.current = true;
    setIsSaving(true);
    clearError();
    try {
      const created = await onCreateCategory(check.name);
      if (!isMountedRef.current) return;
      saveLabelStyle(created.name, labelStyle);
      onClose();
      setName("");
      onCreated(created);
    } catch {
      if (isMountedRef.current) {
        triggerError(t("cat.errSave"));
      }
    } finally {
      savingRef.current = false;
      if (isMountedRef.current) {
        setIsSaving(false);
      }
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={t("cat.modalTitle")}
      maxWidth="sm"
      dismissible={!isSaving}
      footer={
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={handleClose}
            disabled={isSaving}
          >
            {t("common.cancel")}
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            size="sm"
            isLoading={isSaving}
            shake={isShaking}
          >
            {t("cat.create")}
          </Button>
        </div>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className="flex flex-col gap-3 text-left">
        <Input
          label={t("cat.nameLabel")}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (error) clearError();
          }}
          placeholder={t("cat.namePlaceholder")}
          maxLength={32}
          spotlight
          autoFocus
          disabled={isSaving}
        />
        <p className="text-[11px] text-zinc-500 dark:text-zinc-400 -mt-1">
          {t("cat.nameHint")}
        </p>
        <LabelStyleControls style={labelStyle} onChange={setLabelStyle} disabled={isSaving} />
        <FormErrorSlot error={error} />
      </form>
    </Modal>
  );
};
