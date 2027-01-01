// ============================================================================
// File: LabelBar.tsx
// Description: Single-row Label chip strip for EntryForm with a desktop
//              multi-select dropdown popover, mobile sheet picker, and
//              CreateCategoryModal integration.
// ============================================================================

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Plus, Search, Tag, X } from "lucide-react";
import { CustomCategory } from "../../types";
import { getLabelStyle, LABEL_COLOR_TOKENS, useLabelStylesVersion } from "../../services/labelStyles";
import { LabelIcon } from "../common/LabelIcon";
import { SpotlightBorder } from "../common/SpotlightBorder";
import { LabelPickerModal } from "./LabelPickerModal";
import { CreateCategoryModal } from "./CreateCategoryModal";
import { useI18n } from "../../i18n";

const MAX_INLINE_LABELS = 3;
const DROPDOWN_ESTIMATED_HEIGHT = 270;

export interface LabelBarProps {
  selectedLabels: string[];
  availableLabels: CustomCategory[];
  onToggleLabel: (labelName: string) => void;
  onCreateLabel?: (name: string) => Promise<CustomCategory>;
  isMobile?: boolean;
  variant?: "default" | "compact";
}

// ----------------------------------------------------------------------------
// 1. LabelBar
// - Single-row label chip bar with an honest multi-select dropdown on desktop
//   and a bottom-sheet picker on mobile.
//
// Args:
//   - selectedLabels: Custom label names currently assigned to the entry.
//   - availableLabels: Full list of custom categories available for assignment.
//   - onToggleLabel: Adds or removes a label from the entry's selection.
//   - onCreateLabel: Optional callback to create a new custom label.
//   - isMobile: Uses a mobile bottom sheet instead of a desktop dropdown.
//
// Return:
//   - React.ReactElement: Rendered label strip with dropdown/sheet and create modal.
// ----------------------------------------------------------------------------
export const LabelBar: React.FC<LabelBarProps> = ({
  selectedLabels,
  availableLabels,
  onToggleLabel,
  onCreateLabel,
  isMobile = false,
  variant = "default",
}) => {
  const { t } = useI18n();
  useLabelStylesVersion();
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [dropdownPos, setDropdownPos] = useState<{
    top?: number;
    bottom?: number;
    left: number;
    width: number;
  } | null>(null);
  const triggerRef = useRef<HTMLElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const visibleLabels = selectedLabels.slice(0, MAX_INLINE_LABELS);
  const hiddenLabels = selectedLabels.slice(MAX_INLINE_LABELS);

  const sortedFilteredLabels = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matched = q
      ? availableLabels.filter((l) => l.name.toLowerCase().includes(q))
      : availableLabels;
    return [...matched].sort((a, b) => {
      const aSel = selectedLabels.includes(a.name) ? 0 : 1;
      const bSel = selectedLabels.includes(b.name) ? 0 : 1;
      return aSel - bSel;
    });
  }, [availableLabels, query, selectedLabels]);

  const computeDropdownPosition = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const width = variant === "compact" ? Math.max(220, rect.width) : rect.width;
    const maxLeft = Math.max(8, window.innerWidth - width - 8);
    const left = Math.min(rect.left, maxLeft);
    const spaceBelow = window.innerHeight - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const openUpward = spaceBelow < DROPDOWN_ESTIMATED_HEIGHT && spaceAbove > spaceBelow;
    return openUpward
      ? {
          bottom: window.innerHeight - rect.top + 6,
          left,
          width,
        }
      : {
          top: rect.bottom + 6,
          left,
          width,
        };
  };

  const toggleOpen = () => {
    if (isOpen) {
      setIsOpen(false);
      return;
    }
    if (!isMobile) {
      setDropdownPos(computeDropdownPosition());
    }
    setIsOpen(true);
  };

  useEffect(() => {
    if (!isOpen) {
      setQuery("");
      return;
    }
    if (isMobile) return;

    const handleOutside = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        dropdownRef.current?.contains(target)
      ) {
        return;
      }
      setIsOpen(false);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    };
    const handleReposition = () => {
      setDropdownPos(computeDropdownPosition());
    };

    document.addEventListener("pointerdown", handleOutside);
    document.addEventListener("keydown", handleKey, true);
    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);
    return () => {
      document.removeEventListener("pointerdown", handleOutside);
      document.removeEventListener("keydown", handleKey, true);
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
    };
  }, [isOpen, isMobile]);

  const handleOpenCreateModal = () => {
    setIsOpen(false);
    setIsCreateModalOpen(true);
  };

  return variant === "compact" ? (
    <>
      <div className="inline-flex items-center flex-wrap gap-1.5 min-w-0">
        {visibleLabels.map((name) => {
          const st = getLabelStyle(name);
          const tokens = LABEL_COLOR_TOKENS[st.color];
          return (
            <span
              key={name}
              className={`inline-flex items-center gap-1 h-6 pl-2 pr-1 rounded-lg border text-[11px] font-medium leading-none shrink-0 max-w-[120px] ${tokens.chip}`}
            >
              <LabelIcon labelName={name} size={11} />
              <span className="truncate">{name}</span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleLabel(name);
                }}
                aria-label={`Remove ${name}`}
                className="p-0.5 rounded hover:opacity-70 cursor-pointer shrink-0"
              >
                <X size={10} />
              </button>
            </span>
          );
        })}

        {hiddenLabels.length > 0 && (
          <button
            type="button"
            onClick={toggleOpen}
            aria-label={t("labels.moreCount", { count: hiddenLabels.length })}
            className="inline-flex items-center justify-center h-6 px-1.5 rounded-lg text-[11px] font-semibold font-mono leading-none bg-zinc-200/80 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-300/80 dark:hover:bg-zinc-700 transition-colors cursor-pointer shrink-0"
          >
            +{hiddenLabels.length}
          </button>
        )}

        <button
          ref={triggerRef as React.RefObject<HTMLButtonElement>}
          type="button"
          onClick={toggleOpen}
          aria-label={t("labels.editBtn")}
          aria-haspopup="listbox"
          aria-expanded={isOpen}
          className={`inline-flex items-center gap-1 h-6 px-2 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer shrink-0 ${
            isOpen
              ? "bg-zinc-900 text-white border-zinc-900 dark:bg-zinc-100 dark:text-zinc-950 dark:border-zinc-100"
              : "border-dashed border-zinc-300 dark:border-zinc-700 bg-transparent text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:border-zinc-400 dark:hover:border-zinc-500 hover:bg-zinc-200/50 dark:hover:bg-zinc-800/70"
          }`}
        >
          <Tag size={11} aria-hidden="true" className="shrink-0" />
          {selectedLabels.length === 0 && <span>{t("labels.heading")}</span>}
          <ChevronDown
            size={11}
            aria-hidden="true"
            className={`shrink-0 transition-transform duration-150 ${isOpen ? "rotate-180" : ""}`}
          />
        </button>
      </div>

      {/* Desktop Multi-Select Dropdown Popover */}
      {!isMobile &&
        isOpen &&
        dropdownPos &&
        createPortal(
          <div
            ref={dropdownRef}
            style={{
              top: dropdownPos.top,
              bottom: dropdownPos.bottom,
              left: dropdownPos.left,
              width: dropdownPos.width,
            }}
            className="fixed z-[90] rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700/90 shadow-2xl overflow-hidden flex flex-col animate-pop-in"
          >
            {/* Search input */}
            <div className="p-2 border-b border-zinc-200/80 dark:border-zinc-800">
              <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 focus-within:border-zinc-500 dark:focus-within:border-zinc-500">
                <Search size={13} aria-hidden="true" className="text-zinc-400 shrink-0" />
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
                    className="p-0.5 rounded-md text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            </div>

            {/* Multi-select checklist */}
            <div
              role="listbox"
              aria-multiselectable="true"
              aria-label={t("labels.pickerTitle")}
              className="max-h-52 overflow-y-auto p-1.5 flex flex-col gap-0.5"
            >
              {availableLabels.length === 0 ? (
                <p className="py-5 text-center text-xs text-zinc-400 dark:text-zinc-500">
                  {t("labels.emptyList")}
                </p>
              ) : sortedFilteredLabels.length === 0 ? (
                <p className="py-4 text-center text-xs text-zinc-400 dark:text-zinc-500">
                  {t("labels.noMatch")}
                </p>
              ) : (
                sortedFilteredLabels.map((label) => {
                  const isSelected = selectedLabels.includes(label.name);
                  return (
                    <button
                      key={label.id}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onClick={() => onToggleLabel(label.name)}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                        isSelected
                          ? "bg-zinc-100 dark:bg-zinc-800 text-zinc-950 dark:text-white"
                          : "text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/60"
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <LabelIcon labelName={label.name} size={13} />
                        <span className="truncate">{label.name}</span>
                      </div>
                      <span
                        className={`w-4 h-4 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                          isSelected
                            ? "bg-zinc-900 border-zinc-900 text-white dark:bg-zinc-100 dark:border-zinc-100 dark:text-zinc-950"
                            : "border-zinc-300 dark:border-zinc-600"
                        }`}
                      >
                        {isSelected && <Check size={10} />}
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            {/* Create new label footer */}
            {onCreateLabel && (
              <div className="p-1.5 border-t border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-950/50">
                <button
                  type="button"
                  onClick={handleOpenCreateModal}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-xs font-semibold text-zinc-700 dark:text-zinc-200 hover:text-zinc-950 dark:hover:text-white hover:bg-zinc-200/60 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                >
                  <Plus size={13} className="shrink-0" />
                  <span>{t("cat.modalTitle")}</span>
                </button>
              </div>
            )}
          </div>,
          document.body
        )}

      {/* Shared CreateCategoryModal */}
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
  ) : (
    <div className="flex flex-col gap-1.5">
      <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
        {t("labels.heading")}
      </label>

      {/* Single-row multi-select trigger */}
      <div
        ref={triggerRef as React.RefObject<HTMLDivElement>}
        role="button"
        tabIndex={0}
        aria-label={t("labels.editBtn")}
        aria-haspopup={isMobile ? "dialog" : "listbox"}
        aria-expanded={isOpen}
        onClick={toggleOpen}
        onKeyDown={(e) => {
          if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            toggleOpen();
          }
        }}
        className={`relative spotlight-card flex items-center gap-1.5 h-10 px-2.5 rounded-xl bg-white dark:bg-zinc-900 border transition-colors duration-150 min-w-0 cursor-pointer ${
          isOpen
            ? "border-zinc-500 dark:border-zinc-500 shadow-[0_0_0_3px_rgba(113,113,122,0.14)] dark:shadow-[0_0_0_3px_rgba(161,161,170,0.16)]"
            : "border-zinc-300 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-700"
        }`}
      >
        <SpotlightBorder radius={12} glowSize={200} />
        <div className="flex items-center gap-1.5 flex-1 min-w-0 overflow-hidden">
          {selectedLabels.length === 0 ? (
            <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400 dark:text-zinc-500 truncate">
              <Tag size={12} aria-hidden="true" className="shrink-0 opacity-75" />
              <span className="truncate">{t("labels.noneAssigned")}</span>
            </span>
          ) : (
            visibleLabels.map((name) => {
              const st = getLabelStyle(name);
              const tokens = LABEL_COLOR_TOKENS[st.color];
              return (
                <span
                  key={name}
                  className={`inline-flex items-center gap-1 h-6 pl-2 pr-1 rounded-lg border text-xs font-medium leading-none shrink-0 max-w-[120px] ${tokens.chip}`}
                >
                  <LabelIcon labelName={name} size={11} />
                  <span className="truncate">{name}</span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleLabel(name);
                    }}
                    aria-label={`Remove ${name}`}
                    className="p-0.5 rounded hover:opacity-70 cursor-pointer shrink-0"
                  >
                    <X size={10} />
                  </button>
                </span>
              );
            })
          )}
        </div>

        {/* Hidden count indicator (clicking anywhere on bar opens the single dropdown/sheet) */}
        {hiddenLabels.length > 0 && (
          <span
            aria-label={t("labels.moreCount", { count: hiddenLabels.length })}
            className="inline-flex items-center justify-center h-6 px-2 rounded-lg text-xs font-semibold font-mono leading-none bg-zinc-200/80 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 shrink-0"
          >
            +{hiddenLabels.length}
          </span>
        )}

        {/* Dropdown chevron affordance */}
        <ChevronDown
          size={14}
          aria-hidden="true"
          className={`shrink-0 text-zinc-400 dark:text-zinc-500 transition-transform duration-150 ${
            isOpen ? "rotate-180" : ""
          }`}
        />
      </div>

      {/* Desktop Multi-Select Dropdown Popover */}
      {!isMobile &&
        isOpen &&
        dropdownPos &&
        createPortal(
          <div
            ref={dropdownRef}
            style={{
              top: dropdownPos.top,
              bottom: dropdownPos.bottom,
              left: dropdownPos.left,
              width: dropdownPos.width,
            }}
            className="fixed z-[90] rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700/90 shadow-2xl overflow-hidden flex flex-col animate-pop-in"
          >
            {/* Search input */}
            <div className="p-2 border-b border-zinc-200/80 dark:border-zinc-800">
              <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 focus-within:border-zinc-500 dark:focus-within:border-zinc-500">
                <Search size={13} aria-hidden="true" className="text-zinc-400 shrink-0" />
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
                    className="p-0.5 rounded-md text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            </div>

            {/* Multi-select checklist */}
            <div
              role="listbox"
              aria-multiselectable="true"
              aria-label={t("labels.pickerTitle")}
              className="max-h-52 overflow-y-auto p-1.5 flex flex-col gap-0.5"
            >
              {availableLabels.length === 0 ? (
                <p className="py-5 text-center text-xs text-zinc-400 dark:text-zinc-500">
                  {t("labels.emptyList")}
                </p>
              ) : sortedFilteredLabels.length === 0 ? (
                <p className="py-4 text-center text-xs text-zinc-400 dark:text-zinc-500">
                  {t("labels.noMatch")}
                </p>
              ) : (
                sortedFilteredLabels.map((label) => {
                  const isSelected = selectedLabels.includes(label.name);
                  return (
                    <button
                      key={label.id}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onClick={() => onToggleLabel(label.name)}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                        isSelected
                          ? "bg-zinc-100 dark:bg-zinc-800 text-zinc-950 dark:text-white"
                          : "text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/60"
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <LabelIcon labelName={label.name} size={13} />
                        <span className="truncate">{label.name}</span>
                      </div>
                      <span
                        className={`w-4 h-4 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                          isSelected
                            ? "bg-zinc-900 border-zinc-900 text-white dark:bg-zinc-100 dark:border-zinc-100 dark:text-zinc-950"
                            : "border-zinc-300 dark:border-zinc-600"
                        }`}
                      >
                        {isSelected && <Check size={10} />}
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            {/* Create new label footer */}
            {onCreateLabel && (
              <div className="p-1.5 border-t border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-950/50">
                <button
                  type="button"
                  onClick={handleOpenCreateModal}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-xs font-semibold text-zinc-700 dark:text-zinc-200 hover:text-zinc-950 dark:hover:text-white hover:bg-zinc-200/60 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                >
                  <Plus size={13} className="shrink-0" />
                  <span>{t("cat.modalTitle")}</span>
                </button>
              </div>
            )}
          </div>,
          document.body
        )}

      {/* Mobile Bottom-Sheet Picker */}
      {isMobile && (
        <LabelPickerModal
          isOpen={isOpen}
          onClose={() => setIsOpen(false)}
          availableLabels={availableLabels}
          selectedLabels={selectedLabels}
          onToggleLabel={onToggleLabel}
          onRequestCreateLabel={onCreateLabel ? handleOpenCreateModal : undefined}
        />
      )}

      {/* Shared CreateCategoryModal (max 2 modal layers on desktop) */}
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
    </div>
  );
};
