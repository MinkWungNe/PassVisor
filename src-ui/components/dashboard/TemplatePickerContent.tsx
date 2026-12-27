// ============================================================================
// File: TemplatePickerContent.tsx
// Description: Visual card-template selector displayed before creating a new
//              entry (1-to-1 system Category / Template).
// ============================================================================

import React from "react";
import { BuiltinTemplate } from "../../types";
import { getCategoryIcon } from "../common/categoryIcon";
import { SpotlightBorder } from "../common/SpotlightBorder";
import { TranslationKey, useI18n } from "../../i18n";

export interface TemplateOption {
  id: BuiltinTemplate;
  labelKey: TranslationKey;
}

export const TEMPLATE_OPTIONS: TemplateOption[] = [
  { id: "login", labelKey: "cat.login" },
  { id: "card", labelKey: "cat.card" },
  { id: "note", labelKey: "cat.note" },
  { id: "identity", labelKey: "tpl.identity" },
  { id: "wifi", labelKey: "tpl.wifi" },
  { id: "ssh_key", labelKey: "tpl.sshKey" },
  { id: "bank", labelKey: "tpl.bank" },
];

export interface TemplatePickerContentProps {
  onSelectTemplate: (template: BuiltinTemplate) => void;
  isMobilePage?: boolean;
}

// ----------------------------------------------------------------------------
// 1. TemplatePickerContent
// - Renders a grid of built-in vault entry templates to choose before creating a new card.
//
// Args:
//   - onSelectTemplate: Callback invoked with the chosen BuiltinTemplate ID.
//   - isMobilePage: Adds full-page padding when rendered as a standalone mobile screen.
//
// Return:
//   - React.ReactElement: Rendered template selector grid.
// ----------------------------------------------------------------------------
export const TemplatePickerContent: React.FC<TemplatePickerContentProps> = ({
  onSelectTemplate,
  isMobilePage = false,
}) => {
  const { t } = useI18n();

  return (
    <div className={`flex flex-col gap-3 text-left ${isMobilePage ? "p-4 pb-20" : ""}`}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 p-0.5">
        {TEMPLATE_OPTIONS.map((opt) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => onSelectTemplate(opt.id)}
            className="spotlight-card relative group rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-zinc-400 dark:hover:border-zinc-600 hover:bg-zinc-50 dark:hover:bg-zinc-800/50 transition-all shadow-2xs flex items-center gap-3 p-3.5 text-left w-full cursor-pointer active:scale-[0.99]"
          >
            <SpotlightBorder radius={16} glowSize={150} />
            <div className="w-9 h-9 rounded-xl bg-zinc-100 dark:bg-zinc-800 border border-zinc-200/80 dark:border-zinc-700/80 flex items-center justify-center text-zinc-700 dark:text-zinc-200 shrink-0 group-hover:bg-zinc-900 group-hover:text-white dark:group-hover:bg-zinc-100 dark:group-hover:text-zinc-950 transition-colors">
              {getCategoryIcon(opt.id, 17)}
            </div>
            <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
              {t(opt.labelKey)}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
};
