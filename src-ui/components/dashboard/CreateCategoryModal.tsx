// ============================================================================
// File: CreateCategoryModal.tsx
// Description: Modal dialog for validating and creating custom vault categories
//              with isolated input state to prevent root App re-renders on typing.
// ============================================================================

import React, { useEffect, useState } from "react";
import { CustomCategory } from "../../types";
import { validateCategoryName } from "../../services/categoryValidation";
import { getErrorMessage } from "../../utils/error";
import { useI18n } from "../../i18n";
import { Modal } from "../common/Modal";
import { Input } from "../common/Input";
import { Button } from "../common/Button";

export interface CreateCategoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  existingNames: string[];
  onCreateCategory: (name: string) => Promise<CustomCategory>;
  onCreated: (created: CustomCategory) => void;
}

export const CreateCategoryModal: React.FC<CreateCategoryModalProps> = ({
  isOpen,
  onClose,
  existingNames,
  onCreateCategory,
  onCreated,
}) => {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setName("");
      setError(null);
      setIsSaving(false);
    }
  }, [isOpen]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateCategoryName(name, existingNames);
    if (!check.ok) {
      setError(t(check.errorKey, check.params));
      return;
    }

    setIsSaving(true);
    setError(null);
    try {
      const created = await onCreateCategory(check.name);
      onClose();
      setName("");
      onCreated(created);
    } catch (err: unknown) {
      setError(getErrorMessage(err, t("cat.errSave")));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={t("cat.modalTitle")} maxWidth="sm">
      <form onSubmit={handleSubmit} className="flex flex-col gap-4 text-left">
        <Input
          label={t("cat.nameLabel")}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (error) setError(null);
          }}
          placeholder={t("cat.namePlaceholder")}
          error={error ?? undefined}
          maxLength={32}
          autoFocus
          disabled={isSaving}
        />
        <p className="text-[11px] text-zinc-500 dark:text-zinc-400 -mt-2">
          {t("cat.nameHint")}
        </p>
        <div className="flex justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onClose}
            disabled={isSaving}
          >
            {t("common.cancel")}
          </Button>
          <Button type="submit" variant="primary" size="sm" isLoading={isSaving}>
            {t("cat.create")}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
