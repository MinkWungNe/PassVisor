// ============================================================================
// File: LabelBar.tsx
// Description: Single-row Label chip strip for EntryForm with a `+<N>` overflow
//              popover for hidden labels and a trigger for LabelPickerModal.
// ============================================================================

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Plus, X } from "lucide-react";
import { CustomCategory } from "../../types";
import { getLabelStyle, LABEL_COLOR_TOKENS, useLabelStylesVersion } from "../../services/labelStyles";
import { LabelIcon } from "../common/LabelIcon";
import { SpotlightBorder } from "../common/SpotlightBorder";
import { LabelPickerModal } from "./LabelPickerModal";
import { useI18n } from "../../i18n";

const MAX_INLINE_LABELS = 3;

export interface LabelBarProps {
  selectedLabels: string[];
  availableLabels: CustomCategory[];
  onToggleLabel: (labelName: string) => void;
}

// ----------------------------------------------------------------------------
// 1. LabelBar
// - Single-row label chip bar with an overflow popover and LabelPickerModal trigger.
//
// Args:
//   - selectedLabels: Custom label names currently assigned to the entry.
//   - availableLabels: Full list of custom categories available for assignment.
//   - onToggleLabel: Adds or removes a label from the entry's selection.
//
// Return:
//   - React.ReactElement: Rendered label strip with overflow popover and picker modal.
// ----------------------------------------------------------------------------
export const LabelBar: React.FC<LabelBarProps> = ({
  selectedLabels,
  availableLabels,
  onToggleLabel,
}) => {
  const { t } = useI18n();
  useLabelStylesVersion();
  const [isOverflowOpen, setIsOverflowOpen] = useState(false);
  const [overflowPos, setOverflowPos] = useState<{ top: number; right: number } | null>(null);
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const overflowBtnRef = useRef<HTMLButtonElement>(null);
  const overflowPopoverRef = useRef<HTMLDivElement>(null);

  const visibleLabels = selectedLabels.slice(0, MAX_INLINE_LABELS);
  const hiddenLabels = selectedLabels.slice(MAX_INLINE_LABELS);

  useEffect(() => {
    if (hiddenLabels.length === 0) setIsOverflowOpen(false);
  }, [hiddenLabels.length]);

  useEffect(() => {
    if (!isOverflowOpen) return;
    const handleOutside = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        overflowBtnRef.current?.contains(target) ||
        overflowPopoverRef.current?.contains(target)
      ) {
        return;
      }
      setIsOverflowOpen(false);
    };
    const handleViewportChange = () => {
      setIsOverflowOpen(false);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setIsOverflowOpen(false);
        overflowBtnRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", handleOutside);
    document.addEventListener("keydown", handleKey, true);
    window.addEventListener("resize", handleViewportChange);
    window.addEventListener("scroll", handleViewportChange, true);
    return () => {
      document.removeEventListener("pointerdown", handleOutside);
      document.removeEventListener("keydown", handleKey, true);
      window.removeEventListener("resize", handleViewportChange);
      window.removeEventListener("scroll", handleViewportChange, true);
    };
  }, [isOverflowOpen]);

  const toggleOverflow = () => {
    if (isOverflowOpen) {
      setIsOverflowOpen(false);
      return;
    }
    const rect = overflowBtnRef.current?.getBoundingClientRect();
    if (rect) {
      setOverflowPos({
        top: rect.bottom + 6,
        right: Math.max(8, window.innerWidth - rect.right),
      });
    }
    setIsOverflowOpen(true);
  };

  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
        {t("labels.heading")}
      </label>

      {/* Strictly single-row container */}
      <div className="relative spotlight-card flex items-center gap-1.5 h-10 px-2.5 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-800 transition-colors duration-150 min-w-0">
        <SpotlightBorder radius={12} glowSize={200} />
        <div className="flex items-center gap-1.5 flex-1 min-w-0 overflow-hidden">
          {selectedLabels.length === 0 ? (
            <span className="text-xs text-zinc-400 dark:text-zinc-500 truncate">
              {t("labels.noneAssigned")}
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
                    onClick={() => onToggleLabel(name)}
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

        {/* Overflow +N pill with portaled popover */}
        {hiddenLabels.length > 0 && (
          <div className="relative shrink-0 flex items-center">
            <button
              ref={overflowBtnRef}
              type="button"
              aria-expanded={isOverflowOpen}
              aria-label={t("labels.moreCount", { count: hiddenLabels.length })}
              onClick={toggleOverflow}
              className="inline-flex items-center justify-center h-6 px-2 rounded-lg text-xs font-semibold font-mono leading-none bg-zinc-200/80 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-300/80 dark:hover:bg-zinc-700 transition-colors cursor-pointer"
            >
              +{hiddenLabels.length}
            </button>

            {isOverflowOpen &&
              overflowPos &&
              createPortal(
                <div
                  ref={overflowPopoverRef}
                  role="region"
                  aria-label={t("labels.heading")}
                  style={{ top: overflowPos.top, right: overflowPos.right }}
                  className="fixed z-[85] w-max max-w-[260px] p-2 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 shadow-lg flex flex-wrap gap-1.5"
                >
                  {hiddenLabels.map((name) => {
                    const st = getLabelStyle(name);
                    const tokens = LABEL_COLOR_TOKENS[st.color];
                    return (
                      <span
                        key={name}
                        className={`inline-flex items-center gap-1 h-6 pl-2 pr-1 rounded-lg border text-xs font-medium leading-none max-w-[230px] ${tokens.chip}`}
                      >
                        <LabelIcon labelName={name} size={11} />
                        <span className="truncate">{name}</span>
                        <button
                          type="button"
                          onClick={() => onToggleLabel(name)}
                          aria-label={`Remove ${name}`}
                          className="p-0.5 rounded hover:opacity-70 cursor-pointer shrink-0"
                        >
                          <X size={10} />
                        </button>
                      </span>
                    );
                  })}
                </div>,
                document.body
              )}
          </div>
        )}

        {/* Open Checklist Modal Trigger */}
        <button
          type="button"
          onClick={() => setIsPickerOpen(true)}
          aria-label={t("labels.editBtn")}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer shrink-0"
        >
          <Plus size={13} />
          <span>{t("labels.editBtn")}</span>
        </button>
      </div>

      <LabelPickerModal
        isOpen={isPickerOpen}
        onClose={() => setIsPickerOpen(false)}
        availableLabels={availableLabels}
        selectedLabels={selectedLabels}
        onToggleLabel={onToggleLabel}
      />
    </div>
  );
};
