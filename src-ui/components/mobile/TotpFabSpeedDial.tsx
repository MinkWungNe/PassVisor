// ============================================================================
// File: TotpFabSpeedDial.tsx
// Description: Two-action Speed-Dial Floating Action Button for Mobile 2FA
//              offering direct QR scanning or manual setup key entry.
// ============================================================================

import React from "react";
import { createPortal } from "react-dom";
import { Keyboard, Plus, QrCode } from "lucide-react";
import { useI18n } from "../../i18n";
import {
  getFabExitDurationMs,
  getStaggeredFabPillMotion,
  useAnimatedPresence,
} from "../../hooks/useAnimatedPresence";

export interface TotpFabSpeedDialProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onScanQr: () => void;
  onManualEntry: () => void;
}

// ----------------------------------------------------------------------------
// 1. TotpFabSpeedDial
// - Portaled two-action speed-dial FAB for scanning QR codes or manual 2FA setup.
//
// Args:
//   - isOpen: Controls expanded speed-dial menu visibility.
//   - onOpenChange: Callback toggling the speed-dial open state.
//   - onScanQr: Callback launching QR code scanning.
//   - onManualEntry: Callback opening manual TOTP secret entry.
//
// Return:
//   - React.ReactPortal | JSX.Element: Portaled speed-dial backdrop and FAB menu.
// ----------------------------------------------------------------------------
export const TotpFabSpeedDial: React.FC<TotpFabSpeedDialProps> = ({
  isOpen,
  onOpenChange,
  onScanQr,
  onManualEntry,
}) => {
  const { t } = useI18n();

  const actions = [
    {
      id: "scan-qr",
      label: t("auth2fa.fabScanQr"),
      icon: QrCode,
      onSelect: onScanQr,
    },
    {
      id: "manual-entry",
      label: t("auth2fa.fabManualEntry"),
      icon: Keyboard,
      onSelect: onManualEntry,
    },
  ];

  const total = actions.length;
  const exitDurationMs = getFabExitDurationMs(total);
  const { shouldRender } = useAnimatedPresence(isOpen, exitDurationMs);

  const fabLayer = (
    <>
      {shouldRender && (
        <div
          aria-hidden="true"
          data-testid="totp-fab-backdrop"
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
          shouldRender ? "z-[55]" : "z-30"
        } flex flex-col items-end gap-2.5`}
      >
        {shouldRender && (
          <div
            role="menu"
            aria-label={t("auth2fa.fabMenuLabel")}
            className="flex flex-col items-end gap-3 mb-2"
          >
            {actions.map((action, index) => {
              const Icon = action.icon;
              return (
                <button
                  key={action.id}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onOpenChange(false);
                    action.onSelect();
                  }}
                  {...getStaggeredFabPillMotion(isOpen, index, total)}
                >
                  <span>{action.label}</span>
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
          aria-label={isOpen ? t("common.close") : t("auth2fa.addBtn")}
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

  return typeof document !== "undefined"
    ? createPortal(fabLayer, document.body)
    : fabLayer;
};
