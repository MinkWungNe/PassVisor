// ============================================================================
// File: MobileGeneratorView.tsx
// Description: Fullscreen mobile wrapper for the shared CSPRNG password generator.
// ============================================================================

import React from "react";
import { Sparkles } from "lucide-react";
import { PasswordGeneratorContent } from "../generator/PasswordGeneratorContent";
import { useI18n } from "../../i18n";

export interface MobileGeneratorViewProps {
  onCopy: (text: string, fieldId?: string, isSensitive?: boolean) => void;
}

export const MobileGeneratorView: React.FC<MobileGeneratorViewProps> = ({
  onCopy,
}) => {
  const { t } = useI18n();

  return (
    <div className="flex-1 flex flex-col p-4 pb-24 overflow-y-auto select-none max-w-lg mx-auto w-full">
      <div className="flex items-center gap-2 mb-4">
        <Sparkles size={18} className="text-zinc-700 dark:text-zinc-200" />
        <h2 className="text-base font-bold text-zinc-950 dark:text-white">
          {t("gen.title")}
        </h2>
      </div>
      <PasswordGeneratorContent variant="mobile" onCopy={onCopy} />
    </div>
  );
};
