// ============================================================================
// File: BulkLabelPicker.tsx
// Description: Tri-state bulk label popover allowing users to add, remove, or
//              leave existing custom labels untouched across multi-selected cards.
// ============================================================================

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Minus, Plus, Tag } from "lucide-react";
import { CustomCategory, getEntryCategories, VaultEntryHeader } from "../../types";
import { LabelIcon } from "../common/LabelIcon";
import { useI18n } from "../../i18n";

type TriState = "checked" | "unchecked" | "indeterminate";

export interface BulkLabelPickerProps {
  selectedHeaders: VaultEntryHeader[];
  customCategories: CustomCategory[];
  disabled?: boolean;
  isMobile?: boolean;
  onApply: (addLabels: string[], removeLabels: string[]) => Promise<void>;
  onOpenCreateCategory?: () => void;
}

// ----------------------------------------------------------------------------
// 1. BulkLabelPicker
// - Portaled tri-state custom label picker for multi-selected vault entries.
// ----------------------------------------------------------------------------
export const BulkLabelPicker: React.FC<BulkLabelPickerProps> = ({
  selectedHeaders,
  customCategories,
  disabled = false,
  isMobile = false,
  onApply,
  onOpenCreateCategory,
}) => {
  const { t } = useI18n();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const applyingRef = useRef(false);
  const [isOpen, setIsOpen] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const [staged, setStaged] = useState<Record<string, TriState>>({});

  const initialStates = useMemo<Record<string, TriState>>(() => {
    const total = selectedHeaders.length;
    const map: Record<string, TriState> = {};
    if (total === 0) return map;
    for (const cat of customCategories) {
      const lower = cat.name.toLowerCase();
      let count = 0;
      for (const h of selectedHeaders) {
        if (getEntryCategories(h).some((c) => c.toLowerCase() === lower)) {
          count += 1;
        }
      }
      map[cat.name] = count === 0 ? "unchecked" : count === total ? "checked" : "indeterminate";
    }
    return map;
  }, [selectedHeaders, customCategories]);

  useEffect(() => {
    if (isOpen) {
      setStaged(initialStates);
    }
  }, [isOpen, initialStates]);

  useEffect(() => {
    if (!isOpen) return;
    const updatePos = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const menuWidth = 216;
      const left = Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8));
      const top = Math.min(rect.bottom + 6, window.innerHeight - 160);
      setMenuPos({ top, left });
    };
    updatePos();

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setIsOpen(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("resize", updatePos);
    window.addEventListener("scroll", updatePos, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("resize", updatePos);
      window.removeEventListener("scroll", updatePos, true);
    };
  }, [isOpen]);

  const cycleLabel = (name: string) => {
    const initial = initialStates[name] ?? "unchecked";
    setStaged((prev) => {
      const cur = prev[name] ?? initial;
      let next: TriState;
      if (cur === "indeterminate") {
        next = "checked";
      } else if (cur === "unchecked") {
        next = initial === "indeterminate" ? "indeterminate" : "checked";
      } else {
        next = "unchecked";
      }
      return { ...prev, [name]: next };
    });
  };

  const { addLabels, removeLabels } = useMemo(() => {
    const adds: string[] = [];
    const removes: string[] = [];
    for (const cat of customCategories) {
      const init = initialStates[cat.name] ?? "unchecked";
      const cur = staged[cat.name] ?? init;
      if (cur === "checked" && init !== "checked") {
        adds.push(cat.name);
      } else if (cur === "unchecked" && init !== "unchecked") {
        removes.push(cat.name);
      }
    }
    return { addLabels: adds, removeLabels: removes };
  }, [customCategories, initialStates, staged]);

  const hasChanges = addLabels.length > 0 || removeLabels.length > 0;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((v) => !v)}
        className={`flex items-center gap-1 rounded-lg text-[10px] font-semibold border transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
          isOpen
            ? "bg-zinc-900 text-white border-zinc-900 dark:bg-zinc-100 dark:text-zinc-950 dark:border-zinc-100"
            : "bg-zinc-100 dark:bg-zinc-800 text-zinc-800 dark:text-zinc-200 border-zinc-200 dark:border-zinc-700 hover:bg-zinc-200 dark:hover:bg-zinc-700"
        } ${isMobile ? "h-8 px-2.5" : "px-2 py-1"}`}
      >
        <Tag size={11} className="shrink-0" />
        <span>{t("bulk.labels")}</span>
      </button>

      {isOpen &&
        menuPos &&
        createPortal(
          <div
            ref={menuRef}
            role="dialog"
            aria-label={t("bulk.labels")}
            style={{ top: menuPos.top, left: menuPos.left }}
            className="fixed z-[90] w-[216px] rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700/90 shadow-2xl overflow-hidden flex flex-col animate-pop-in"
          >
            <div className="px-3 py-2 border-b border-zinc-100 dark:border-zinc-800 flex items-center justify-between">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                {t("bulk.labels")}
              </span>
              {onOpenCreateCategory && (
                <button
                  type="button"
                  onClick={() => {
                    setIsOpen(false);
                    onOpenCreateCategory();
                  }}
                  className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white cursor-pointer"
                >
                  <Plus size={11} />
                  <span>{t("bulk.labelsCreate")}</span>
                </button>
              )}
            </div>

            {customCategories.length === 0 ? (
              <div className="px-3 py-4 text-center text-[11px] text-zinc-500 dark:text-zinc-400">
                {t("bulk.labelsEmpty")}
              </div>
            ) : (
              <div className="max-h-52 overflow-y-auto p-1 flex flex-col gap-0.5">
                {customCategories.map((cat) => {
                  const state = staged[cat.name] ?? initialStates[cat.name] ?? "unchecked";
                  const ariaChecked =
                    state === "checked" ? true : state === "indeterminate" ? "mixed" : false;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      role="checkbox"
                      aria-checked={ariaChecked}
                      onClick={() => cycleLabel(cat.name)}
                      className="w-full px-2 py-1.5 rounded-lg flex items-center gap-2 text-left text-xs text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                    >
                      <span
                        aria-hidden="true"
                        className={`w-4 h-4 rounded-[5px] border flex items-center justify-center shrink-0 transition-colors ${
                          state === "checked"
                            ? "bg-zinc-900 border-zinc-900 text-white dark:bg-zinc-100 dark:border-zinc-100 dark:text-zinc-950"
                            : state === "indeterminate"
                              ? "bg-zinc-200 border-zinc-400 text-zinc-800 dark:bg-zinc-700 dark:border-zinc-500 dark:text-zinc-100"
                              : "border-zinc-300 dark:border-zinc-600 bg-transparent"
                        }`}
                      >
                        {state === "checked" && <Check size={11} strokeWidth={2.75} />}
                        {state === "indeterminate" && <Minus size={11} strokeWidth={2.75} />}
                      </span>
                      <LabelIcon labelName={cat.name} size={12} />
                      <span className="truncate flex-1 min-w-0 font-medium">{cat.name}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {customCategories.length > 0 && (
              <div className="p-2 border-t border-zinc-100 dark:border-zinc-800 flex justify-end">
                <button
                  type="button"
                  disabled={!hasChanges || disabled || isApplying}
                  onClick={async () => {
                    if (!hasChanges || disabled || applyingRef.current) return;
                    applyingRef.current = true;
                    setIsApplying(true);
                    setIsOpen(false);
                    try {
                      await onApply(addLabels, removeLabels);
                    } finally {
                      applyingRef.current = false;
                      setIsApplying(false);
                    }
                  }}
                  className="w-full h-7 rounded-lg text-xs font-semibold bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {t("bulk.labelsApply")}
                </button>
              </div>
            )}
          </div>,
          document.body
        )}
    </>
  );
};
