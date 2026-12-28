// ============================================================================
// File: RenameCategoryModal.tsx
// Description: Modal dialog for renaming an existing custom category while
//              reusing shared category validation and error-shake feedback.
// ============================================================================

import React, { useEffect, useId, useRef, useState } from "react";
import { Pencil } from "lucide-react";
import { CustomCategory } from "../../types";
import { validateCategoryName } from "../../services/categoryValidation";
import { useFormError } from "../../hooks/useFormError";
import { useI18n } from "../../i18n";
import { Modal } from "../common/Modal";
import { Input } from "../common/Input";
import { Button } from "../common/Button";
import { FormErrorSlot } from "../common/FormErrorSlot";
import { LabelStyleControls } from "./LabelStyleControls";
import {
  DEFAULT_LABEL_STYLE,
  getLabelStyle,
  LabelStyle,
  renameLabelStyle,
} from "../../services/labelStyles";

export interface RenameCategoryModalProps {
  category: CustomCategory | null;
  existingCategories: CustomCategory[];
  onClose: () => void;
  onRename: (id: string, newName: string) => Promise<boolean>;
}

// ----------------------------------------------------------------------------
// 1. RenameCategoryModal
// - Modal dialog for renaming a custom category and updating its visual label style.
//
// Args:
//   - category: CustomCategory currently being renamed, or null when closed.
//   - existingCategories: All custom categories used for duplicate-name validation.
//   - onClose: Callback invoked when closing the modal.
//   - onRename: Persists the renamed category and returns whether it succeeded.
//
// Return:
//   - React.ReactElement: Rendered rename-category modal dialog.
// ----------------------------------------------------------------------------
export const RenameCategoryModal: React.FC<RenameCategoryModalProps> = ({
  category,
  existingCategories,
  onClose,
  onRename,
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
    if (category) {
      setName(category.name);
      setLabelStyle(getLabelStyle(category.name));
      clearError();
      savingRef.current = false;
      setIsSaving(false);
    }
  }, [category, clearError]);

  const handleClose = () => {
    if (savingRef.current || isSaving) return;
    onClose();
  };

  // --------------------------------------------------------------------------
  // Handler: handleSubmit
  // - Validates the new name, commits the rename if changed, and migrates the label style.
  // --------------------------------------------------------------------------
  const handleSubmit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!category || savingRef.current || isSaving) return;
    clearError();

    const otherNames = existingCategories
      .filter((c) => c.id !== category.id)
      .map((c) => c.name);
    const validation = validateCategoryName(name, otherNames);
    if (!validation.ok) {
      triggerError(t(validation.errorKey, validation.params));
      return;
    }

    savingRef.current = true;
    setIsSaving(true);
    try {
      const ok =
        validation.name === category.name
          ? true
          : await onRename(category.id, validation.name);
      if (!isMountedRef.current) return;
      if (ok) {
        renameLabelStyle(category.name, validation.name, labelStyle);
        onClose();
      } else {
        triggerError(t("cat.errDuplicate", { name: validation.name }));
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
      isOpen={Boolean(category)}
      onClose={handleClose}
      title={t("cat.renameTitle")}
      maxWidth="sm"
      dismissible={!isSaving}
      footer={
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={handleClose} disabled={isSaving}>
            {t("common.cancel")}
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            size="sm"
            isLoading={isSaving}
            shake={isShaking}
            icon={<Pencil size={14} />}
          >
            {t("cat.renameSave")}
          </Button>
        </div>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className="flex flex-col gap-3">
        <Input
          label={t("cat.renameLabel")}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (error) clearError();
          }}
          maxLength={32}
          spotlight
          autoFocus
          disabled={isSaving}
        />
        <LabelStyleControls style={labelStyle} onChange={setLabelStyle} disabled={isSaving} />
        <FormErrorSlot error={error} />
      </form>
    </Modal>
  );
};
