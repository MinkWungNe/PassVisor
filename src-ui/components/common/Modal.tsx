// ============================================================================
// File: Modal.tsx
// Description: Accessible modal dialog overlay with LIFO Escape stack handling,
//              backdrop dismissal, and neutral monochromatic styling.
// ============================================================================

import React, { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useI18n } from "../../i18n";
import { useAnimatedPresence } from "../../hooks/useAnimatedPresence";
import { Tooltip } from "./Tooltip";

export interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  maxWidth?: "sm" | "md" | "lg" | "xl";
}

// Tracks open modal order so Escape only closes the topmost modal (LIFO).
const modalStack: symbol[] = [];

// ----------------------------------------------------------------------------
// 1. Modal
// - Portaled dialog overlay with LIFO Escape stack handling and backdrop dismiss.
//
// Args:
//   - isOpen: Controls modal visibility and presence animation.
//   - onClose: Callback invoked on backdrop click, close button, or Escape key.
//   - title: Header title and accessible dialog label.
//   - children: Dialog body content.
//   - maxWidth: Optional dialog max-width preset ("sm" | "md" | "lg" | "xl").
//
// Return:
//   - React.ReactPortal | JSX.Element | null: Rendered modal overlay or null.
// ----------------------------------------------------------------------------
export const Modal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  title,
  children,
  maxWidth = "md",
}) => {
  const { t } = useI18n();
  const { shouldRender } = useAnimatedPresence(isOpen, 150);
  const idRef = useRef<symbol>(Symbol("modal"));
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;

    const id = idRef.current;
    modalStack.push(id);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && modalStack[modalStack.length - 1] === id) {
        e.stopPropagation();
        onCloseRef.current();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      const idx = modalStack.lastIndexOf(id);
      if (idx !== -1) {
        modalStack.splice(idx, 1);
      }
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  if (!shouldRender) return null;

  const maxWidthClasses = {
    sm: "max-w-sm",
    md: "max-w-md",
    lg: "max-w-lg",
    xl: "max-w-xl",
  }[maxWidth];

  const modalContent = (
    <div
      onClick={isOpen ? onClose : undefined}
      className={`fixed inset-0 z-40 flex items-center justify-center p-4 bg-black/40 ${
        isOpen ? "animate-fade-in" : "animate-fade-out pointer-events-none"
      }`}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`w-full ${maxWidthClasses} bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90%] text-left ${
          isOpen ? "animate-pop-in" : "animate-pop-out"
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900">
          <h3 className="text-sm font-semibold tracking-wide text-zinc-900 dark:text-zinc-100">
            {title}
          </h3>
          <Tooltip content={t("common.closeDialog")} placement="left">
            <button
              type="button"
              onClick={onClose}
              aria-label={t("common.closeDialog")}
              className="p-1.5 rounded-xl border border-transparent text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200/60 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
            >
              <X size={16} />
            </button>
          </Tooltip>
        </div>
        <div className="p-6 overflow-y-auto">{children}</div>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modalContent, document.body) : modalContent;
};
