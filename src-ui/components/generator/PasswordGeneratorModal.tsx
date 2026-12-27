// ============================================================================
// File: PasswordGeneratorModal.tsx
// Description: Modal dialog wrapper for the shared CSPRNG password generator.
// ============================================================================

import React from "react";
import { Modal } from "../common/Modal";
import { PasswordGeneratorContent } from "./PasswordGeneratorContent";
import { useI18n } from "../../i18n";

export interface PasswordGeneratorModalProps {
  isOpen: boolean;
  onClose: () => void;
  onApply?: (password: string) => void;
  onCopy: (text: string, fieldId?: string, isSensitive?: boolean) => void;
}

// ----------------------------------------------------------------------------
// 1. PasswordGeneratorModal
// - Modal wrapper hosting PasswordGeneratorContent for desktop form workflows.
//
// Args:
//   - isOpen: Controls modal visibility and triggers fresh password generation.
//   - onClose: Callback closing the modal dialog.
//   - onApply: Optional callback applying the generated password to a form field.
//   - onCopy: Callback copying the generated password to clipboard securely.
//
// Return:
//   - JSX.Element: Rendered password generator modal dialog.
// ----------------------------------------------------------------------------
export const PasswordGeneratorModal: React.FC<PasswordGeneratorModalProps> = ({
  isOpen,
  onClose,
  onApply,
  onCopy,
}) => {
  const { t } = useI18n();

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={t("gen.title")} maxWidth="md">
      <PasswordGeneratorContent
        active={isOpen}
        variant="modal"
        onCopy={onCopy}
        onApply={onApply}
        onClose={onClose}
      />
    </Modal>
  );
};
