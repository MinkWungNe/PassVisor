// ============================================================================
// File: CategoryFilterChips.tsx
// Description: Horizontal touch-scrolling filter chips for mobile category selection
//              supporting built-in and custom user categories.
// ============================================================================

import React, { useRef, useState } from "react";
import {
  KeyRound,
  FileText,
  CreditCard,
  Star,
  Layers,
  Plus,
  Contact,
  Wifi,
  Terminal,
  Landmark,
  Pencil,
  Trash2,
} from "lucide-react";
import { CustomCategory } from "../../types";
import { useI18n } from "../../i18n";
import { useRubberBand } from "../../hooks/useRubberBand";
import { RubberBandGlowBars } from "../common/RubberBandGlowBars";
import { LabelIcon } from "../common/LabelIcon";
import { Modal } from "../common/Modal";

export interface CategoryFilterChipsProps {
  selectedCategory: string;
  onSelectCategory: (category: string) => void;
  customCategories: CustomCategory[];
  onOpenCreateCategory: () => void;
  onRenameCategory?: (cat: CustomCategory) => void;
  onDeleteCategory: (cat: CustomCategory) => void;
  counts?: Record<string, number>;
}

// ----------------------------------------------------------------------------
// 1. CategoryFilterChips
// - Horizontal rubber-band scrollable category filter chips for mobile vault.
//
// Args:
//   - selectedCategory: Currently active built-in or custom category filter.
//   - onSelectCategory: Callback updating the selected category filter.
//   - customCategories: User-defined custom category labels.
//   - onOpenCreateCategory: Callback opening the new category creation modal.
//   - onDeleteCategory: Callback prompting deletion of a custom category (via long-press).
//   - counts: Optional map of entry counts per category key.
//
// Return:
//   - JSX.Element: Horizontally scrollable category filter bar.
// ----------------------------------------------------------------------------
export const CategoryFilterChips: React.FC<CategoryFilterChipsProps> = ({
  selectedCategory,
  onSelectCategory,
  customCategories,
  onOpenCreateCategory,
  onRenameCategory,
  onDeleteCategory,
  counts,
}) => {
  const { t } = useI18n();
  const [actionTarget, setActionTarget] = useState<CustomCategory | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressTriggeredRef = useRef(false);
  const { scrollRef, innerRef, startGlowRef, endGlowRef, handlers } = useRubberBand({
    axis: "x",
    enableWheel: true,
    enableTouch: true,
    maxTouchPull: 36,
  });

  const cancelLongPress = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const openCategoryActions = (cat: CustomCategory) => {
    if (onRenameCategory) {
      setActionTarget(cat);
    } else {
      onDeleteCategory(cat);
    }
  };

  const startLongPress = (cat: CustomCategory) => {
    cancelLongPress();
    longPressTriggeredRef.current = false;
    longPressTimerRef.current = setTimeout(() => {
      longPressTriggeredRef.current = true;
      openCategoryActions(cat);
    }, 550);
  };

  const categories = [
    { id: "all", label: t("cat.all"), icon: Layers },
    { id: "favorites", label: t("cat.favorites"), icon: Star },
    { id: "login", label: t("cat.login"), icon: KeyRound },
    { id: "card", label: t("cat.cardShort"), icon: CreditCard },
    { id: "note", label: t("cat.note"), icon: FileText },
    ...((counts?.identity ?? 0) > 0 || selectedCategory === "identity"
      ? [{ id: "identity", label: t("tpl.identity"), icon: Contact }]
      : []),
    ...((counts?.wifi ?? 0) > 0 || selectedCategory === "wifi"
      ? [{ id: "wifi", label: t("tpl.wifi"), icon: Wifi }]
      : []),
    ...((counts?.ssh_key ?? 0) > 0 || selectedCategory === "ssh_key"
      ? [{ id: "ssh_key", label: t("tpl.sshKey"), icon: Terminal }]
      : []),
    ...((counts?.bank ?? 0) > 0 || selectedCategory === "bank"
      ? [{ id: "bank", label: t("tpl.bank"), icon: Landmark }]
      : []),
  ];

  return (
    <div className="relative w-full shrink-0 overflow-hidden border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 select-none">
      <RubberBandGlowBars
        axis="x"
        startRef={startGlowRef}
        endRef={endGlowRef}
        zIndexClass="z-20"
      />

      {/* Right-edge scroll affordance fade */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 right-0 w-8 z-10 bg-gradient-to-l from-zinc-50 dark:from-zinc-950 to-transparent"
      />

      <div
        ref={scrollRef}
        {...handlers}
        className="w-full overflow-x-auto overscroll-x-contain scrollbar-none py-1.5 px-3 pr-8"
      >
        <div
          ref={innerRef}
          className="flex items-center gap-2 transition-transform duration-150 ease-out will-change-transform w-max"
        >
      {categories.map((cat) => {
        const Icon = cat.icon;
        const isActive = selectedCategory === cat.id;
        const count = counts?.[cat.id];

        return (
          <button
            key={cat.id}
            type="button"
            aria-pressed={isActive}
            onClick={() => onSelectCategory(cat.id)}
            className={`touch-target h-8 flex items-center gap-1.5 px-3 rounded-full text-xs font-medium whitespace-nowrap transition-all duration-150 cursor-pointer active:scale-95 border ${
              isActive
                ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white border-zinc-300 dark:border-zinc-700 shadow-xs"
                : "bg-zinc-200 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 border-zinc-300 dark:border-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-200"
            }`}
          >
            <Icon
              size={13}
              className={isActive ? "text-zinc-950 dark:text-white" : "text-zinc-500 dark:text-zinc-400"}
            />
            <span>{cat.label}</span>
            {typeof count === "number" && (
              <span
                className={`text-[10px] font-mono font-semibold px-1.5 py-0.2 rounded-full tabular-nums ${
                  isActive
                    ? "bg-zinc-100 dark:bg-zinc-700 text-zinc-800 dark:text-zinc-200"
                    : "bg-zinc-300 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400"
                }`}
              >
                {count}
              </span>
            )}
          </button>
        );
      })}

      {customCategories.map((cat) => {
        const isActive = selectedCategory === cat.name;
        const count = counts?.[cat.name] ?? 0;

        return (
          <button
            key={cat.id}
            type="button"
            aria-pressed={isActive}
            onTouchStart={() => startLongPress(cat)}
            onTouchEnd={cancelLongPress}
            onTouchMove={cancelLongPress}
            onTouchCancel={cancelLongPress}
            onContextMenu={(e) => {
              e.preventDefault();
              openCategoryActions(cat);
            }}
            onClick={() => {
              if (longPressTriggeredRef.current) {
                longPressTriggeredRef.current = false;
                return;
              }
              onSelectCategory(cat.name);
            }}
            className={`touch-target h-8 flex items-center gap-1.5 px-3 rounded-full text-xs font-medium whitespace-nowrap transition-all duration-150 cursor-pointer active:scale-95 border ${
              isActive
                ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white border-zinc-300 dark:border-zinc-700 shadow-xs"
                : "bg-zinc-200 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 border-zinc-300 dark:border-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-200"
            }`}
          >
            <LabelIcon labelName={cat.name} size={12} />
            <span>{cat.name}</span>
            <span
              className={`text-[10px] font-mono font-semibold px-1.5 py-0.2 rounded-full tabular-nums ${
                isActive
                  ? "bg-zinc-100 dark:bg-zinc-700 text-zinc-800 dark:text-zinc-200"
                  : "bg-zinc-300 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400"
              }`}
            >
              {count}
            </span>
          </button>
        );
      })}

      <button
        type="button"
        onClick={onOpenCreateCategory}
        aria-label={t("cat.newButton")}
        className="touch-target h-8 flex items-center gap-1 px-3 rounded-full text-xs font-medium whitespace-nowrap border border-dashed border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-white cursor-pointer"
      >
        <Plus size={13} />
        <span>{t("cat.newButton")}</span>
      </button>
        </div>
      </div>

      <Modal
        isOpen={actionTarget !== null}
        onClose={() => setActionTarget(null)}
        title={actionTarget?.name ?? t("labels.heading")}
        maxWidth="sm"
      >
        <div className="flex flex-col gap-2">
          {onRenameCategory && actionTarget && (
            <button
              type="button"
              onClick={() => {
                const target = actionTarget;
                setActionTarget(null);
                onRenameCategory(target);
              }}
              className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium text-zinc-800 dark:text-zinc-200 bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
            >
              <Pencil size={15} className="text-zinc-500 dark:text-zinc-400 shrink-0" />
              <span>{t("cat.renameTitle")}</span>
            </button>
          )}
          {actionTarget && (
            <button
              type="button"
              onClick={() => {
                const target = actionTarget;
                setActionTarget(null);
                onDeleteCategory(target);
              }}
              className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium text-rose-600 dark:text-rose-400 bg-rose-500/10 border border-rose-500/20 hover:bg-rose-500/15 transition-colors cursor-pointer"
            >
              <Trash2 size={15} className="shrink-0" />
              <span>{t("cat.deleteTitle")}</span>
            </button>
          )}
        </div>
      </Modal>
    </div>
  );
};
