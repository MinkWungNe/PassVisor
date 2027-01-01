// ============================================================================
// File: PasswordGeneratorModal.tsx
// Description: Modal dialog wrapper for the shared CSPRNG password generator.
// ============================================================================

import React, { useEffect, useRef, useState } from "react";
import { Check, Copy, KeyRound } from "lucide-react";
import { Modal } from "../common/Modal";
import { Button } from "../common/Button";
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
// - Modal wrapper hosting PasswordGeneratorContent with a pinned Modal footer.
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
  const [currentPassword, setCurrentPassword] = useState("");
  const [copied, setCopied] = useState(false);
  const copiedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isOpen) setCopied(false);
  }, [isOpen]);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  const handleCopy = () => {
    if (!currentPassword) return;
    onCopy(currentPassword, "generator_pass", true);
    setCopied(true);
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
    }
    copiedTimerRef.current = window.setTimeout(() => setCopied(false), 2000);
  };

  const handleApply = () => {
    if (!onApply) return;
    onApply(currentPassword);
    onClose();
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={t("gen.title")}
      maxWidth="md"
      footer={
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          {onApply ? (
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={handleApply}
              icon={<KeyRound size={14} />}
            >
              <span>{t("gen.usePassword")}</span>
            </Button>
          ) : (
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={handleCopy}
              icon={copied ? <Check size={14} /> : <Copy size={14} />}
            >
              <span>{copied ? t("gen.copiedBtn") : t("gen.copyBtn")}</span>
            </Button>
          )}
        </div>
      }
    >
      <PasswordGeneratorContent
        active={isOpen}
        variant="modal"
        hideModalActions
        onPasswordChange={(pw) => {
          setCurrentPassword(pw);
          setCopied(false);
        }}
        onCopy={onCopy}
        onApply={onApply}
        onClose={onClose}
      />
    </Modal>
  );
};
