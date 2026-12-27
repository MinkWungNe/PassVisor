// ============================================================================
// File: VaultFabSpeedDial.tsx
// Description: Expandable Speed-Dial Floating Action Button for Vault item
//              creation on mobile, capping pills at 4-5 with an overflow sheet
//              when 3+ custom categories exist.
// ============================================================================

import React, { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { CreditCard, FileText, KeyRound, Plus, Tag } from "lucide-react";
import { CustomCategory } from "../../types";
import { useI18n } from "../../i18n";
import {
  getFabExitDurationMs,
  getStaggeredFabPillMotion,
  useAnimatedPresence,
} from "../../hooks/useAnimatedPresence";
import { Modal } from "../common/Modal";
import { SearchBar } from "../common/SearchBar";

export interface VaultFabSpeedDialProps {
  customCategories: CustomCategory[];
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  isSheetOpen: boolean;
  onSheetOpenChange: (open: boolean) => void;
  onSelectCategory: (category: string) => void;
}

// ----------------------------------------------------------------------------
// 1. VaultFabSpeedDial
// - Portaled speed-dial FAB for creating vault entries by built-in or custom type.
//
// Args:
//   - customCategories: User-defined custom categories shown inline or in sheet.
//   - isOpen: Controls expanded speed-dial menu visibility.
//   - onOpenChange: Callback toggling the speed-dial open state.
//   - isSheetOpen: Controls overflow custom category picker modal visibility.
//   - onSheetOpenChange: Callback toggling the overflow category modal.
//   - onSelectCategory: Callback invoked when a category is chosen for creation.
//
// Return:
//   - JSX.Element: Portaled speed-dial FAB overlay and overflow category modal.
// ----------------------------------------------------------------------------
export const VaultFabSpeedDial: React.FC<VaultFabSpeedDialProps> = ({
  customCategories,
  isOpen,
  onOpenChange,
  isSheetOpen,
  onSheetOpenChange,
  onSelectCategory,
}) => {
  const { t } = useI18n();
  const [catQuery, setCatQuery] = useState("");

  const builtInOptions = [
    { id: "login", label: t("cat.login"), icon: KeyRound },
    { id: "card", label: t("cat.card"), icon: CreditCard },
    { id: "note", label: t("cat.note"), icon: FileText },
  ];

  const hasOverflowCustom = customCategories.length >= 3;
  const directCustomOptions = hasOverflowCustom ? [] : customCategories;
  const pillCount =
    (hasOverflowCustom ? 1 : directCustomOptions.length) + builtInOptions.length;
  const exitDurationMs = getFabExitDurationMs(pillCount);
  const { shouldRender } = useAnimatedPresence(isOpen, exitDurationMs);
  const showDialOverlay = shouldRender && !isSheetOpen;

  const pillMotionClass = (indexOffset: number) =>
    getStaggeredFabPillMotion(isOpen, indexOffset, pillCount);

  const filteredCustom = useMemo(() => {
    const q = catQuery.trim().toLowerCase();
    if (!q) return customCategories;
    return customCategories.filter((c) => c.name.toLowerCase().includes(q));
  }, [customCategories, catQuery]);

  // --------------------------------------------------------------------------
  // Handler: handlePickCategory
  // - Closes speed-dial/sheet overlays, resets search, and triggers item creation.
  // --------------------------------------------------------------------------
  const handlePickCategory = (category: string) => {
    onOpenChange(false);
    onSheetOpenChange(false);
    setCatQuery("");
    onSelectCategory(category);
  };

  const directCustomOffset = hasOverflowCustom ? 1 : 0;
  const builtInOffset = hasOverflowCustom ? 1 : directCustomOptions.length;

  const fabLayer = (
    <>
      {showDialOverlay && (
        <div
          aria-hidden="true"
          data-testid="vault-fab-backdrop"
          onClick={() => onOpenChange(false)}
          style={
            !isOpen
              ? { animationDuration: `${Math.max(180, exitDurationMs - 40)}ms` }
              : undefined
          }
          className={`fixed inset-0 z-[52] bg-black/35 ${
            isOpen ? "fab-backdrop-enter" : "fab-backdrop-exit"
          }`}
        />
      )}

      <div
        className={`fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] right-4 ${
          showDialOverlay ? "z-[55]" : "z-30"
        } flex flex-col items-end gap-2.5`}
      >
        {showDialOverlay && (
          <div
            role="menu"
            aria-label={t("fab.chooseCategoryTitle")}
            className="flex flex-col items-end gap-3 mb-2"
          >
            {hasOverflowCustom && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onOpenChange(false);
                  setCatQuery("");
                  onSheetOpenChange(true);
                }}
                {...pillMotionClass(0)}
              >
                <span>{t("fab.otherCategories")}</span>
                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-zinc-200 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300">
                  {customCategories.length}
                </span>
                <span className="w-7 h-7 rounded-full bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center text-zinc-700 dark:text-zinc-200">
                  <Tag size={14} />
                </span>
              </button>
            )}

            {directCustomOptions.map((cat, idx) => (
              <button
                key={cat.id}
                type="button"
                role="menuitem"
                onClick={() => handlePickCategory(cat.name)}
                {...pillMotionClass(directCustomOffset + idx)}
              >
                <span>{cat.name}</span>
                <span className="w-7 h-7 rounded-full bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center text-zinc-700 dark:text-zinc-200">
                  <Tag size={14} />
                </span>
              </button>
            ))}

            {builtInOptions.map((opt, idx) => {
              const Icon = opt.icon;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="menuitem"
                  onClick={() => handlePickCategory(opt.id)}
                  {...pillMotionClass(builtInOffset + idx)}
                >
                  <span>{opt.label}</span>
                  <span className="w-7 h-7 rounded-full bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center text-zinc-700 dark:text-zinc-200">
                    <Icon size={14} />
                  </span>
                </button>
              );
            })}
          </div>
        )}

        <button
          type="button"
          onClick={() => onOpenChange(!isOpen)}
          aria-expanded={isOpen}
          aria-label={isOpen ? t("common.close") : t("list.newItem")}
          className="w-14 h-14 rounded-full bg-zinc-950 dark:bg-white text-white dark:text-zinc-950 shadow-xl hover:shadow-2xl flex items-center justify-center transition-all duration-200 active:scale-90 hover:scale-105 cursor-pointer border border-zinc-800 dark:border-zinc-200/40"
        >
          <Plus
            size={26}
            strokeWidth={2.5}
            className={`transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
              isOpen ? "rotate-45" : "rotate-0"
            }`}
          />
        </button>
      </div>
    </>
  );

  return (
    <>
      {typeof document !== "undefined" ? createPortal(fabLayer, document.body) : fabLayer}

      <Modal
        isOpen={isSheetOpen}
        onClose={() => {
          onSheetOpenChange(false);
          setCatQuery("");
        }}
        title={t("fab.chooseCategoryTitle")}
        maxWidth="sm"
      >
        <div className="flex flex-col gap-3 text-left">
          {customCategories.length > 5 && (
            <SearchBar
              value={catQuery}
              onChange={setCatQuery}
              placeholder={t("fab.searchCategoryPlaceholder")}
              clearAriaLabel={t("list.clearSearch")}
              isMobile={true}
            />
          )}

          <div className="max-h-72 overflow-y-auto flex flex-col gap-1.5 pr-0.5">
            {filteredCustom.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => handlePickCategory(cat.name)}
                className="flex items-center gap-3 p-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950/60 hover:border-zinc-300 dark:hover:border-zinc-700 text-left text-xs font-semibold text-zinc-900 dark:text-zinc-100 active:scale-[0.99] transition-all cursor-pointer"
              >
                <span className="w-8 h-8 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex items-center justify-center text-zinc-600 dark:text-zinc-300 shrink-0">
                  <Tag size={14} />
                </span>
                <span className="truncate">{cat.name}</span>
              </button>
            ))}
          </div>
        </div>
      </Modal>
    </>
  );
};
