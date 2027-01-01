// ============================================================================
// File: LabelPickerModal.tsx
// Description: Dedicated SafeInCloud-style checklist modal for assigning
//              multiple Labels to a vault card with instant search filtering.
// ============================================================================

import React, { useEffect, useMemo, useState } from "react";
import { Check, Plus, Search, X } from "lucide-react";
import { CustomCategory } from "../../types";
import { Modal } from "../common/Modal";
import { Button } from "../common/Button";
import { LabelIcon } from "../common/LabelIcon";
import { CreateCategoryModal } from "./CreateCategoryModal";
import { useI18n } from "../../i18n";

export interface LabelPickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  availableLabels: CustomCategory[];
  selectedLabels: string[];
  onToggleLabel: (labelName: string) => void;
  onCreateLabel?: (name: string) => Promise<CustomCategory>;
  onRequestCreateLabel?: () => void;
}

// ----------------------------------------------------------------------------
// 1. LabelPickerModal
// - Searchable multi-select checklist modal for assigning and creating custom labels.
//
// Args:
//   - isOpen: Controls modal visibility and resets search query on close.
//   - onClose: Callback invoked when closing the modal.
//   - availableLabels: Complete list of custom label categories.
//   - selectedLabels: Currently assigned label names.
//   - onToggleLabel: Toggles assignment of a single label by name.
//   - onCreateLabel: Optional callback creating a new label via CreateCategoryModal.
//
// Return:
//   - React.ReactElement: Rendered label checklist modal dialog.
// ----------------------------------------------------------------------------
export const LabelPickerModal: React.FC<LabelPickerModalProps> = ({
  isOpen,
  onClose,
  availableLabels,
  selectedLabels,
  onToggleLabel,
  onCreateLabel,
  onRequestCreateLabel,
}) => {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      setQuery("");
      setIsCreateModalOpen(false);
    }
  }, [isOpen]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return availableLabels;
    return availableLabels.filter((l) => l.name.toLowerCase().includes(q));
  }, [availableLabels, query]);

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        title={t("labels.pickerTitle")}
        maxWidth="sm"
        footer={
          <div className="flex items-center justify-between gap-2">
            {onRequestCreateLabel || onCreateLabel ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  if (onRequestCreateLabel) {
                    onRequestCreateLabel();
                  } else {
                    setIsCreateModalOpen(true);
                  }
                }}
              >
                <Plus size={13} />
                <span>{t("cat.modalTitle")}</span>
              </Button>
            ) : (
              <span />
            )}
            <Button type="button" variant="primary" size="sm" onClick={onClose}>
              {selectedLabels.length > 0
                ? t("common.doneCount", { count: selectedLabels.length })
                : t("common.done")}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-3 text-left">
          {/* Search Input */}
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 focus-within:border-zinc-800 dark:focus-within:border-zinc-400">
            <Search size={14} aria-hidden="true" className="text-zinc-400 shrink-0" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("labels.searchPlaceholder")}
              aria-label={t("labels.searchPlaceholder")}
              autoFocus
              className="flex-1 min-w-0 bg-transparent text-xs text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-500 focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label={t("common.clearSearch")}
                className="min-h-[32px] min-w-[32px] sm:min-h-0 sm:min-w-0 flex items-center justify-center p-1 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 cursor-pointer"
              >
                <X size={13} />
              </button>
            )}
          </div>

          {/* Checklist */}
          <div
            role="listbox"
            aria-multiselectable="true"
            aria-label={t("labels.pickerTitle")}
            className="max-h-64 overflow-y-auto flex flex-col gap-1 pr-0.5"
          >
            {availableLabels.length === 0 ? (
              <p className="py-8 text-center text-xs text-zinc-400 dark:text-zinc-500">
                {t("labels.emptyList")}
              </p>
            ) : filtered.length === 0 ? (
              <p className="py-6 text-center text-xs text-zinc-400 dark:text-zinc-500">
                {t("labels.noMatch")}
              </p>
            ) : (
              filtered.map((label) => {
                const isSelected = selectedLabels.includes(label.name);
                return (
                  <button
                    key={label.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => onToggleLabel(label.name)}
                    className={`w-full h-10 sm:h-auto flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
                      isSelected
                        ? "bg-zinc-100 dark:bg-zinc-800 border-zinc-300 dark:border-zinc-600 text-zinc-950 dark:text-white"
                        : "bg-white dark:bg-zinc-900 border-zinc-200/70 dark:border-zinc-800/70 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <LabelIcon labelName={label.name} size={14} />
                      <span className="truncate">{label.name}</span>
                    </div>
                    <span
                      className={`w-4 h-4 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                        isSelected
                          ? "bg-zinc-900 border-zinc-900 text-white dark:bg-zinc-100 dark:border-zinc-100 dark:text-zinc-950"
                          : "border-zinc-300 dark:border-zinc-600"
                      }`}
                    >
                      {isSelected && <Check size={11} />}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      </Modal>

      {onCreateLabel && (
        <CreateCategoryModal
          isOpen={isCreateModalOpen}
          onClose={() => setIsCreateModalOpen(false)}
          existingNames={availableLabels.map((l) => l.name)}
          onCreateCategory={onCreateLabel}
          onCreated={(created) => {
            if (!selectedLabels.includes(created.name)) {
              onToggleLabel(created.name);
            }
          }}
        />
      )}
    </>
  );
};
