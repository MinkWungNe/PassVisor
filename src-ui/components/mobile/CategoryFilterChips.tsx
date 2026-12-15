// ============================================================================
// File: CategoryFilterChips.tsx
// Description: Horizontal touch-scrolling filter chips for mobile category selection
//              supporting built-in and custom user categories.
// ============================================================================

import React from "react";
import { KeyRound, FileText, CreditCard, Star, Layers, Tag, Plus, X, Trash2 } from "lucide-react";
import { CustomCategory } from "../../types";
import { useI18n } from "../../i18n";
import { useRubberBand } from "../../hooks/useRubberBand";
import { RubberBandGlowBars } from "../common/RubberBandGlowBars";

export interface CategoryFilterChipsProps {
  selectedCategory: string;
  onSelectCategory: (category: string) => void;
  customCategories: CustomCategory[];
  onOpenCreateCategory: () => void;
  onDeleteCategory: (cat: CustomCategory) => void;
  counts?: Record<string, number>;
}

export const CategoryFilterChips: React.FC<CategoryFilterChipsProps> = ({
  selectedCategory,
  onSelectCategory,
  customCategories,
  onOpenCreateCategory,
  onDeleteCategory,
  counts,
}) => {
  const { t } = useI18n();
  const { scrollRef, innerRef, startGlowRef, endGlowRef, handlers } = useRubberBand({
    axis: "x",
    enableWheel: true,
    enableTouch: true,
    maxTouchPull: 36,
  });

  const categories = [
    { id: "all", label: t("cat.all"), icon: Layers },
    { id: "favorites", label: t("cat.favorites"), icon: Star },
    { id: "login", label: t("cat.login"), icon: KeyRound },
    { id: "card", label: t("cat.cardShort"), icon: CreditCard },
    { id: "note", label: t("cat.note"), icon: FileText },
  ];

  return (
    <div className="relative w-full shrink-0 overflow-hidden border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 select-none">
      <RubberBandGlowBars
        axis="x"
        startRef={startGlowRef}
        endRef={endGlowRef}
        zIndexClass="z-20"
      />

      <div
        ref={scrollRef}
        {...handlers}
        className="w-full overflow-x-auto overscroll-x-contain scrollbar-none py-2 px-3"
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
            onClick={() => onSelectCategory(cat.id)}
            className={`flex items-center gap-1.5 px-3 py-2 rounded-full text-xs font-medium whitespace-nowrap transition-all duration-150 cursor-pointer active:scale-95 border ${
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
                className={`text-[10px] font-mono font-semibold px-1.5 py-0.2 rounded-full ${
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
          <div
            key={cat.id}
            className={`flex items-center gap-1 pl-3 pr-1 py-1 rounded-full text-xs font-medium whitespace-nowrap transition-all duration-150 border ${
              isActive
                ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white border-zinc-300 dark:border-zinc-700 shadow-xs"
                : "bg-zinc-200 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 border-zinc-300 dark:border-zinc-800"
            }`}
          >
            <button
              type="button"
              onClick={() => onSelectCategory(cat.name)}
              className="flex items-center gap-1.5 py-1 cursor-pointer"
            >
              <Tag size={12} />
              <span>{cat.name}</span>
              <span
                className={`text-[10px] font-mono font-semibold px-1.5 py-0.2 rounded-full ${
                  isActive
                    ? "bg-zinc-100 dark:bg-zinc-700 text-zinc-800 dark:text-zinc-200"
                    : "bg-zinc-300 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400"
                }`}
              >
                {count}
              </span>
            </button>
            <button
              type="button"
              onClick={() => onDeleteCategory(cat)}
              aria-label={`${t("cat.deleteTitle")}: ${cat.name}`}
              className="w-7 h-7 flex items-center justify-center rounded-full text-zinc-400 hover:text-rose-500 active:bg-rose-500/10 cursor-pointer"
            >
              <X size={13} />
            </button>
          </div>
        );
      })}

      <button
        type="button"
        onClick={() => onSelectCategory("trash")}
        className={`flex items-center gap-1.5 px-3 py-2 rounded-full text-xs font-medium whitespace-nowrap transition-all duration-150 cursor-pointer active:scale-95 border ${
          selectedCategory === "trash"
            ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white border-zinc-300 dark:border-zinc-700 shadow-xs"
            : "bg-zinc-200 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 border-zinc-300 dark:border-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-200"
        }`}
      >
        <Trash2
          size={13}
          className={
            selectedCategory === "trash"
              ? "text-zinc-950 dark:text-white"
              : "text-zinc-500 dark:text-zinc-400"
          }
        />
        <span>{t("cat.trash")}</span>
        <span
          className={`text-[10px] font-mono font-semibold px-1.5 py-0.2 rounded-full ${
            selectedCategory === "trash"
              ? "bg-zinc-100 dark:bg-zinc-700 text-zinc-800 dark:text-zinc-200"
              : "bg-zinc-300 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400"
          }`}
        >
          {counts?.trash ?? 0}
        </span>
      </button>

      <button
        type="button"
        onClick={onOpenCreateCategory}
        aria-label={t("cat.newButton")}
        className="flex items-center gap-1 px-3 py-2 rounded-full text-xs font-medium whitespace-nowrap border border-dashed border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-white cursor-pointer"
      >
        <Plus size={13} />
        <span>{t("cat.newButton")}</span>
      </button>
        </div>
      </div>
    </div>
  );
};
