// ============================================================================
// File: MobileGeneratorView.tsx
// Description: Fullscreen mobile wrapper for the shared CSPRNG password generator.
// ============================================================================

import React from "react";
import { PasswordGeneratorContent } from "../generator/PasswordGeneratorContent";

export interface MobileGeneratorViewProps {
  onCopy: (text: string, fieldId?: string, isSensitive?: boolean) => void;
}

// ----------------------------------------------------------------------------
// 1. MobileGeneratorView
// - Fullscreen mobile wrapper hosting PasswordGeneratorContent in mobile mode.
//
// Args:
//   - onCopy: Callback copying the generated password to clipboard securely.
//
// Return:
//   - JSX.Element: Scrollable mobile password generator view.
// ----------------------------------------------------------------------------
export const MobileGeneratorView: React.FC<MobileGeneratorViewProps> = ({
  onCopy,
}) => {
  return (
    <div className="flex-1 flex flex-col p-4 pb-24 overflow-y-auto select-none max-w-lg mx-auto w-full">
      <PasswordGeneratorContent variant="mobile" onCopy={onCopy} />
    </div>
  );
};
