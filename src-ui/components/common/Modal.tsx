// ============================================================================
// File: Modal.tsx
// Description: Accessible modal dialog overlay with LIFO Escape stack handling,
//              focus trapping & restoration, semantic variants, sticky footer,
//              mobile bottom-sheet adaptation, and neutral monochromatic styling.
// ============================================================================

import React, { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, X } from "lucide-react";
import { useI18n } from "../../i18n";
import { useAnimatedPresence } from "../../hooks/useAnimatedPresence";
import { Tooltip } from "./Tooltip";

export type ModalVariant = "default" | "danger" | "security";

export interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  headerContent?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxWidth?: "sm" | "md" | "lg" | "xl";
  variant?: ModalVariant;
  role?: "dialog" | "alertdialog";
  ariaDescribedBy?: string;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  dismissible?: boolean;
  mobilePresentation?: "sheet" | "center";
  initialFocusRef?: React.RefObject<HTMLElement | null>;
}

// Tracks open modal order so Escape & Tab focus trapping only apply to the topmost modal (LIFO).
const modalStack: symbol[] = [];

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'textarea:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

export function hasOpenModal(): boolean {
  return modalStack.length > 0;
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((el) => {
    if (el.hasAttribute("disabled")) return false;
    if (el.getAttribute("aria-hidden") === "true") return false;
    if (el.closest('[aria-hidden="true"]')) return false;
    return el.tabIndex >= 0;
  });
}

let inertTargets: HTMLElement[] = [];

function setBackgroundInert(inert: boolean): void {
  if (typeof document === "undefined") return;
  if (inert) {
    const titleBar = document.querySelector<HTMLElement>('[data-titlebar="true"]');
    if (titleBar && titleBar.parentElement) {
      // Desktop: keep TitleBar interactive (window drag/min/max/close), inert only sibling content below it.
      inertTargets = Array.from(titleBar.parentElement.children).filter(
        (el): el is HTMLElement => el instanceof HTMLElement && el !== titleBar
      );
    } else {
      // Mobile: cover and inert the entire #root (including MobileAppBar & BottomNav per Material 3).
      const root = document.getElementById("root");
      inertTargets = root ? [root] : [];
    }
    for (const el of inertTargets) {
      el.setAttribute("aria-hidden", "true");
      el.setAttribute("inert", "");
    }
  } else {
    for (const el of inertTargets) {
      el.removeAttribute("aria-hidden");
      el.removeAttribute("inert");
    }
    inertTargets = [];
  }
}

function hasDesktopTitleBar(): boolean {
  if (typeof document === "undefined") return false;
  return Boolean(document.querySelector('[data-titlebar="true"]'));
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// ----------------------------------------------------------------------------
// 1. Modal
// - Portaled dialog overlay with LIFO Escape & focus-trap stack handling,
//   semantic variants, sticky footer, and responsive mobile bottom-sheet mode.
// ----------------------------------------------------------------------------
export const Modal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  title,
  headerContent,
  children,
  footer,
  maxWidth = "md",
  variant = "default",
  role,
  ariaDescribedBy,
  closeOnBackdrop,
  closeOnEscape = true,
  dismissible = true,
  mobilePresentation = "sheet",
  initialFocusRef,
}) => {
  const { t } = useI18n();
  const titleId = useId();
  const exitMs = prefersReducedMotion() ? 0 : 150;
  const { shouldRender } = useAnimatedPresence(isOpen, exitMs);
  const idRef = useRef<symbol>(Symbol("modal"));
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const [stackDepth, setStackDepth] = useState(0);
  const [belowTitleBar, setBelowTitleBar] = useState(false);

  const effectiveRole = role ?? (variant === "default" ? "dialog" : "alertdialog");
  const allowBackdropClose = dismissible && (closeOnBackdrop ?? true);
  const allowEscapeClose = dismissible && closeOnEscape;

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const allowEscapeRef = useRef(allowEscapeClose);
  allowEscapeRef.current = allowEscapeClose;
  const initialFocusPropRef = useRef(initialFocusRef);
  initialFocusPropRef.current = initialFocusRef;

  useEffect(() => {
    if (!isOpen) return;

    const id = idRef.current;
    previousFocusRef.current =
      typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;

    const existingIdx = modalStack.lastIndexOf(id);
    if (existingIdx === -1) {
      modalStack.push(id);
    }
    const depth = Math.max(0, modalStack.lastIndexOf(id));
    setStackDepth(depth);
    setBelowTitleBar(hasDesktopTitleBar());
    if (modalStack.length === 1) {
      setBackgroundInert(true);
    }

    // Move focus into the dialog if nothing inside it already grabbed focus (e.g. via autoFocus).
    const focusTimer = window.requestAnimationFrame(() => {
      const dialog = dialogRef.current;
      if (!dialog) return;
      if (initialFocusPropRef.current?.current) {
        initialFocusPropRef.current.current.focus();
        return;
      }
      if (document.activeElement && dialog.contains(document.activeElement)) {
        return;
      }
      const bodyFocusables = bodyRef.current ? getFocusableElements(bodyRef.current) : [];
      if (bodyFocusables.length > 0) {
        bodyFocusables[0].focus();
        return;
      }
      // Avoid focusing the header close button (which would trigger its hover/focus Tooltip
      // on read-only modals like KeyboardShortcutsModal); focus the dialog container instead.
      dialog.focus();
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      if (modalStack[modalStack.length - 1] !== id) return;

      if (e.key === "Escape") {
        if (!allowEscapeRef.current) return;
        e.stopPropagation();
        onCloseRef.current();
        return;
      }

      if (e.key === "Tab") {
        const dialog = dialogRef.current;
        if (!dialog) return;
        const focusables = getFocusableElements(dialog);
        if (focusables.length === 0) {
          e.preventDefault();
          dialog.focus();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (e.shiftKey) {
          if (!active || active === first || !dialog.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (!active || active === last || !dialog.contains(active)) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.cancelAnimationFrame(focusTimer);
      const idx = modalStack.lastIndexOf(id);
      if (idx !== -1) {
        modalStack.splice(idx, 1);
      }
      if (modalStack.length === 0) {
        setBackgroundInert(false);
      }
      window.removeEventListener("keydown", handleKeyDown);
      const prev = previousFocusRef.current;
      if (prev && prev.isConnected && typeof prev.focus === "function") {
        prev.focus();
      }
    };
  }, [isOpen]);

  if (!shouldRender) return null;

  const maxWidthClasses = {
    sm: "max-w-sm",
    md: "max-w-md",
    lg: "max-w-lg",
    xl: "max-w-xl",
  }[maxWidth];

  const isSheet = mobilePresentation === "sheet";
  const scrimClass = stackDepth === 0 ? "bg-black/45" : "bg-black/20";

  const modalContent = (
    <div
      style={{ zIndex: 70 + stackDepth * 2 }}
      onClick={isOpen && allowBackdropClose ? onClose : undefined}
      className={`fixed inset-x-0 bottom-0 ${
        belowTitleBar ? "top-8" : "top-0 pt-[var(--safe-top,env(safe-area-inset-top,0px))]"
      } flex overscroll-contain ${
        isSheet ? "items-end sm:items-center justify-center p-0 sm:p-4" : "items-center justify-center p-4"
      } ${scrimClass} ${isOpen ? "animate-fade-in" : "animate-fade-out pointer-events-none"}`}
    >
      <div
        ref={dialogRef}
        role={effectiveRole}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={ariaDescribedBy}
        tabIndex={-1}
        className={`w-full ${maxWidthClasses} ${
          isSheet
            ? "max-sm:max-w-none rounded-t-2xl rounded-b-none sm:rounded-2xl max-h-[90%]"
            : "rounded-2xl max-h-[90%]"
        } bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 shadow-2xl overflow-hidden flex flex-col text-left outline-none ${
          isOpen ? "animate-pop-in" : "animate-pop-out"
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {isSheet && (
          <div
            aria-hidden="true"
            className="sm:hidden flex justify-center pt-2.5 pb-0.5 bg-zinc-50 dark:bg-zinc-900 shrink-0"
          >
            <span className="w-9 h-1 rounded-full bg-zinc-300 dark:bg-zinc-700" />
          </div>
        )}
        <div
          className={`flex ${
            headerContent ? "items-start pt-3.5 pb-3" : "items-center py-3 sm:py-3.5"
          } justify-between gap-2.5 px-4 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 shrink-0`}
        >
          {headerContent ? (
            <div className="flex items-center gap-2.5 flex-1 min-w-0">
              <span id={titleId} className="sr-only">
                {title}
              </span>
              {headerContent}
            </div>
          ) : (
            <div className="flex items-center gap-2 min-w-0">
              {variant !== "default" && (
                <AlertTriangle
                  size={18}
                  aria-hidden="true"
                  className={
                    variant === "danger"
                      ? "text-rose-600 dark:text-rose-400 shrink-0"
                      : "text-amber-600 dark:text-amber-400 shrink-0"
                  }
                />
              )}
              <h2
                id={titleId}
                className="text-base font-semibold tracking-tight text-zinc-900 dark:text-zinc-100 leading-snug truncate"
              >
                {title}
              </h2>
            </div>
          )}
          {dismissible && (
            <Tooltip content={t("common.closeDialog")} placement="left">
              <button
                type="button"
                onClick={onClose}
                aria-label={t("common.closeDialog")}
                className="touch-target w-8 h-8 flex items-center justify-center rounded-xl border border-transparent text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200/60 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 transition-colors cursor-pointer shrink-0"
              >
                <X size={16} />
              </button>
            </Tooltip>
          )}
        </div>
        <div
          ref={bodyRef}
          className={`overflow-y-auto flex-1 overscroll-contain ${
            footer
              ? "p-4"
              : isSheet
              ? "p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:pb-4"
              : "p-4"
          }`}
        >
          {children}
        </div>
        {footer && (
          <div
            className={`px-4 py-3 sm:py-3.5 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50/80 dark:bg-zinc-900/95 shrink-0 [&_button]:min-h-[38px] sm:[&_button]:min-h-0 ${
              isSheet ? "pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:pb-3.5" : ""
            }`}
          >
            {footer}
          </div>
        )}
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modalContent, document.body) : modalContent;
};
