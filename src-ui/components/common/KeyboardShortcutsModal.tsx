// ============================================================================
// File: KeyboardShortcutsModal.tsx
// Description: Desktop keyboard shortcuts reference dialog grouped by
//              Navigation, Vault & Actions, and General controls.
// ============================================================================

import React from "react";
import { Modal } from "./Modal";
import { TranslationKey, useI18n } from "../../i18n";

export interface KeyboardShortcutsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface ShortcutItem {
  keys: readonly string[];
  labelKey: TranslationKey;
}

interface ShortcutGroup {
  titleKey: TranslationKey;
  items: readonly ShortcutItem[];
}

const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  {
    titleKey: "shortcuts.groupNavigation",
    items: [
      { keys: ["Ctrl", "K"], labelKey: "shortcuts.search" },
      { keys: ["Ctrl", "F"], labelKey: "shortcuts.searchAlt" },
      { keys: ["Ctrl", "G"], labelKey: "shortcuts.generator" },
      { keys: ["Ctrl", ","], labelKey: "shortcuts.settings" },
    ],
  },
  {
    titleKey: "shortcuts.groupVault",
    items: [
      { keys: ["Ctrl", "N"], labelKey: "shortcuts.newItem" },
      { keys: ["Ctrl", "Shift", "C"], labelKey: "shortcuts.copyPassword" },
      { keys: ["Ctrl", "Shift", "U"], labelKey: "shortcuts.copyUsername" },
      { keys: ["Ctrl", "L"], labelKey: "shortcuts.lockVault" },
    ],
  },
  {
    titleKey: "shortcuts.groupGeneral",
    items: [
      { keys: ["Ctrl", "/"], labelKey: "shortcuts.toggleModal" },
      { keys: ["Esc"], labelKey: "shortcuts.closeModal" },
    ],
  },
];

// ----------------------------------------------------------------------------
// 1. KeyboardShortcutsModal
// - Displays all available desktop keyboard shortcuts in a categorized modal.
//
// Args:
//   - isOpen: Controls modal visibility.
//   - onClose: Callback fired when the modal closes.
//
// Return:
//   - React.ReactElement: Categorized keyboard shortcuts modal dialog.
// ----------------------------------------------------------------------------
export const KeyboardShortcutsModal: React.FC<KeyboardShortcutsModalProps> = ({
  isOpen,
  onClose,
}) => {
  const { t } = useI18n();

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={t("shortcuts.title")} maxWidth="md">
      <div className="flex flex-col gap-5 text-left">
        {SHORTCUT_GROUPS.map((group) => (
          <div key={group.titleKey} className="flex flex-col gap-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              {t(group.titleKey)}
            </h3>
            <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 divide-y divide-zinc-200/80 dark:divide-zinc-800/80 overflow-hidden">
              {group.items.map((item) => (
                <div
                  key={item.labelKey}
                  className="flex items-center justify-between gap-4 px-3.5 py-2.5 bg-zinc-50/70 dark:bg-zinc-950/70"
                >
                  <span className="text-xs text-zinc-700 dark:text-zinc-200">
                    {t(item.labelKey)}
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    {item.keys.map((key, idx) => (
                      <React.Fragment key={`${item.labelKey}-${key}`}>
                        {idx > 0 && (
                          <span className="text-[10px] text-zinc-400 dark:text-zinc-500">+</span>
                        )}
                        <kbd className="min-w-[24px] px-1.5 py-0.5 text-center text-[11px] font-mono font-medium rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 shadow-2xs">
                          {key}
                        </kbd>
                      </React.Fragment>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Modal>
  );
};
