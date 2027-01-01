// ============================================================================
// File: AuthenticatorView.tsx
// Description: Centralized 2FA Authenticator Hub displaying both standalone and
//              vault-card-linked TOTP codes with instant search, tap-to-copy,
//              sleep/wake synchronization, and standalone CRUD/linking controls.
// ============================================================================

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  Edit3,
  MoreVertical,
  Plus,
  ShieldCheck,
  Star,
  Trash2,
} from "lucide-react";
import { TotpItemSummary, VaultEntry, VaultEntryHeader } from "../../types";
import { getEntry, listTotpCodes, parseTotpUri } from "../../services/tauriApi";
import { useI18n } from "../../i18n";
import { useRubberBand } from "../../hooks/useRubberBand";
import { RubberBandGlowBars } from "../common/RubberBandGlowBars";
import { SearchBar } from "../common/SearchBar";
import { Tooltip } from "../common/Tooltip";
import { Button } from "../common/Button";
import { SpotlightBorder } from "../common/SpotlightBorder";
import { generateUuid } from "../../utils/uuid";
import { useAnimatedPresence } from "../../hooks/useAnimatedPresence";
import { TotpFabSpeedDial } from "../mobile/TotpFabSpeedDial";
import { formatTotpDigits, TotpCountdownRing } from "./TotpFieldView";
import { AddEditTotpModal } from "./AddEditTotpModal";
import { QrScannerModal } from "./QrScannerModal";

export interface AuthenticatorViewProps {
  isUnlocked: boolean;
  vaultHeaders: VaultEntryHeader[];
  copiedFieldId: string | null;
  onCopy: (text: string, fieldId?: string, isSensitive?: boolean) => void;
  onOpenLinkedEntry: (entryId: string) => void;
  onSaveEntry: (entry: VaultEntry, isNew: boolean) => Promise<boolean>;
  onDeleteStandalone: (entryId: string, title: string) => void;
  onToggleFavoriteStandalone: (entryId: string) => Promise<void>;
  onPromoteToCard: (entry: VaultEntry) => void;
  onVaultChanged: () => Promise<void> | void;
  onNotify: (message: string, type?: "info" | "error") => void;
  onClose?: () => void;
  onOpenAddTotp?: (initialSecret?: string) => void;
  onOpenEditTotp?: (entry: VaultEntry) => void;
  isMobile?: boolean;
}

// ----------------------------------------------------------------------------
// 1. AuthenticatorView
// - Centralized 2FA hub displaying live TOTP codes with search, copy, and CRUD controls.
//
// Args:
//   - isUnlocked: Whether the vault is currently unlocked.
//   - vaultHeaders: Vault entry headers used for linking and refresh triggers.
//   - copiedFieldId: Currently highlighted copied field identifier.
//   - onCopy: Copies a TOTP code to the clipboard with feedback.
//   - onOpenLinkedEntry: Navigates to the vault card owning a linked TOTP field.
//   - onSaveEntry: Persists standalone TOTP entries created or edited here.
//   - onDeleteStandalone: Requests deletion of a standalone TOTP entry.
//   - onToggleFavoriteStandalone: Toggles favorite state on a standalone TOTP entry.
//   - onPromoteToCard: Promotes a standalone TOTP entry into a full vault card.
//   - onVaultChanged: Refreshes parent vault state after TOTP mutations.
//   - onNotify: Displays status or error toast messages.
//   - onOpenAddTotp: Optional mobile handler to open the full-page add-TOTP flow.
//   - onOpenEditTotp: Optional mobile handler to open the full-page edit-TOTP flow.
//   - isMobile: Switches layout and FAB controls for mobile viewports.
//
// Return:
//   - React.ReactElement: Rendered 2FA Authenticator Hub view.
// ----------------------------------------------------------------------------
export const AuthenticatorView: React.FC<AuthenticatorViewProps> = ({
  isUnlocked,
  vaultHeaders,
  copiedFieldId,
  onCopy,
  onOpenLinkedEntry,
  onSaveEntry,
  onDeleteStandalone,
  onToggleFavoriteStandalone,
  onPromoteToCard,
  onVaultChanged,
  onNotify,
  onOpenAddTotp,
  onOpenEditTotp,
  isMobile = false,
}) => {
  const { t } = useI18n();
  const [items, setItems] = useState<TotpItemSummary[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<VaultEntry | null>(null);
  const [initialSecret, setInitialSecret] = useState<string | undefined>(undefined);
  const [isFabOpen, setIsFabOpen] = useState(false);
  const [isQuickQrOpen, setIsQuickQrOpen] = useState(false);
  const [openMenu, setOpenMenu] = useState<{
    item: TotpItemSummary;
    top: number;
    right: number;
    openUpward: boolean;
  } | null>(null);
  const { shouldRender: shouldRenderMenu } = useAnimatedPresence(Boolean(openMenu), 140);
  const lastMenuRef = useRef(openMenu);
  if (openMenu) {
    lastMenuRef.current = openMenu;
  }
  const menuData = openMenu ?? lastMenuRef.current;
  const refreshInFlightRef = useRef(false);
  const quickSaveInFlightRef = useRef(false);
  const itemsRef = useRef<TotpItemSummary[]>(items);
  itemsRef.current = items;

  const { scrollRef, innerRef, startGlowRef, endGlowRef, handlers } = useRubberBand({
    axis: "y",
    enableWheel: !isMobile,
    enableTouch: isMobile,
  });

  // --------------------------------------------------------------------------
  // Handler: refreshCodes
  // - Fetches the latest TOTP codes from the backend while preventing overlapping requests.
  // --------------------------------------------------------------------------
  const refreshCodes = useCallback(async () => {
    if (!isUnlocked) {
      setItems([]);
      setIsLoading(false);
      return;
    }
    if (refreshInFlightRef.current) return;
    refreshInFlightRef.current = true;
    try {
      const next = await listTotpCodes();
      setItems(next);
    } catch {
      // Keep previous list if transient lock or error occurs
    } finally {
      refreshInFlightRef.current = false;
      setIsLoading(false);
    }
  }, [isUnlocked]);

  useEffect(() => {
    if (!isUnlocked) {
      setItems([]);
      setIsModalOpen(false);
      setEditingEntry(null);
      setOpenMenu(null);
      return;
    }
    setIsLoading(true);
    void refreshCodes();
  }, [isUnlocked, refreshCodes, vaultHeaders]);

  // Re-sync immediately when waking from sleep or returning to window
  useEffect(() => {
    if (!isUnlocked) return;
    const onResume = () => {
      if (document.visibilityState === "visible") {
        void refreshCodes();
      }
    };
    document.addEventListener("visibilitychange", onResume);
    window.addEventListener("focus", onResume);
    return () => {
      document.removeEventListener("visibilitychange", onResume);
      window.removeEventListener("focus", onResume);
    };
  }, [isUnlocked, refreshCodes]);

  const menuRef = useRef<HTMLDivElement | null>(null);
  const menuPrevFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!openMenu) return;
    menuPrevFocusRef.current = document.activeElement as HTMLElement | null;
    const focusTimer = window.requestAnimationFrame(() => {
      const firstItem = menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]');
      firstItem?.focus();
    });

    const closeMenu = () => setOpenMenu(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeMenu();
        return;
      }
      if (e.key === "Tab") {
        closeMenu();
        return;
      }
      const items = menuRef.current
        ? Array.from(menuRef.current.querySelectorAll<HTMLElement>('[role="menuitem"]'))
        : [];
      if (items.length === 0) return;
      const idx = items.indexOf(document.activeElement as HTMLElement);
      if (e.key === "ArrowDown") {
        e.preventDefault();
        items[(idx + 1) % items.length].focus();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        items[(idx - 1 + items.length) % items.length].focus();
      } else if (e.key === "Home") {
        e.preventDefault();
        items[0].focus();
      } else if (e.key === "End") {
        e.preventDefault();
        items[items.length - 1].focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", closeMenu);
    return () => {
      window.cancelAnimationFrame(focusTimer);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", closeMenu);
      const prev = menuPrevFocusRef.current;
      if (prev && prev.isConnected && typeof prev.focus === "function") {
        prev.focus();
      }
    };
  }, [openMenu]);

  // Single 1s countdown loop handling mixed periods (e.g. 30s & 60s) smoothly
  useEffect(() => {
    if (!isUnlocked || items.length === 0) return;
    const timer = window.setInterval(() => {
      const shouldRefresh = itemsRef.current.some(
        (item) => !item.is_invalid && item.remaining_seconds <= 1
      );
      setItems((prev) =>
        prev.map((item) => {
          if (item.is_invalid) return item;
          if (item.remaining_seconds <= 1) {
            return { ...item, remaining_seconds: item.period };
          }
          return { ...item, remaining_seconds: item.remaining_seconds - 1 };
        })
      );
      if (shouldRefresh) {
        void refreshCodes();
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isUnlocked, items.length, refreshCodes]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.entry_title.toLowerCase().includes(q) ||
        (item.issuer?.toLowerCase().includes(q) ?? false) ||
        (item.account_hint?.toLowerCase().includes(q) ?? false) ||
        item.field_label.toLowerCase().includes(q)
    );
  }, [items, searchQuery]);

  // --------------------------------------------------------------------------
  // Handler: handleOpenAdd
  // - Opens the add-TOTP flow via mobile callback or desktop modal with optional secret.
  // --------------------------------------------------------------------------
  const handleOpenAdd = (prefillSecret?: string) => {
    if (onOpenAddTotp) {
      onOpenAddTotp(prefillSecret);
      return;
    }
    setEditingEntry(null);
    setInitialSecret(prefillSecret);
    setIsModalOpen(true);
  };

  // --------------------------------------------------------------------------
  // Handler: handleQuickQrScanned
  // - Parses a scanned otpauth URI and directly saves a standalone 2FA entry or falls back to the form.
  // --------------------------------------------------------------------------
  const handleQuickQrScanned = async (uri: string) => {
    if (quickSaveInFlightRef.current) return;
    quickSaveInFlightRef.current = true;
    try {
      const parsed = await parseTotpUri(uri);
      const issuer = parsed.issuer?.trim() ?? "";
      const account = parsed.account?.trim() ?? "";

      if (!issuer && !account) {
        handleOpenAdd(uri);
        return;
      }

      const now = Math.floor(Date.now() / 1000);
      const title = issuer || account;
      const fields = [
        ...(issuer && account
          ? [
              {
                id: generateUuid(),
                label: "Account",
                field_type: "text" as const,
                value: account,
              },
            ]
          : []),
        {
          id: generateUuid(),
          label: "2FA Authenticator",
          field_type: "totp" as const,
          value: uri,
        },
      ];

      const payload: VaultEntry = {
        id: generateUuid(),
        title,
        category: "totp",
        is_favorite: false,
        fields,
        created_at: now,
        updated_at: now,
      };

      const ok = await onSaveEntry(payload, true);
      if (ok) {
        await onVaultChanged();
        await refreshCodes();
        onNotify(t("auth2fa.addedToast"), "info");
      }
    } catch {
      handleOpenAdd(uri);
    } finally {
      quickSaveInFlightRef.current = false;
    }
  };

  // --------------------------------------------------------------------------
  // Handler: handleOpenEditStandalone
  // - Loads the full standalone TOTP entry and opens it in edit mode.
  // --------------------------------------------------------------------------
  const handleOpenEditStandalone = async (entryId: string) => {
    const full = await getEntry(entryId);
    if (!full) return;
    if (onOpenEditTotp) {
      onOpenEditTotp(full);
      return;
    }
    setInitialSecret(undefined);
    setEditingEntry(full);
    setIsModalOpen(true);
  };

  return (
    <div className="flex-1 flex flex-col bg-zinc-50/50 dark:bg-zinc-950/60 overflow-hidden select-none">
      {/* Desktop Header */}
      {!isMobile && (
        <header className="h-[60px] shrink-0 px-6 border-b border-zinc-200 dark:border-zinc-800 bg-white/70 dark:bg-zinc-900/60 flex items-center">
          <div className="max-w-4xl w-full mx-auto flex items-center justify-between gap-4">
            <div className="flex items-center gap-2 min-w-0">
              <h1 className="text-base font-bold tracking-tight text-zinc-900 dark:text-white truncate">
                {t("auth2fa.title")}
              </h1>
              <span
                aria-label={t("list.itemsCount", { count: items.length })}
                className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-mono font-semibold tabular-nums bg-zinc-200/80 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 shrink-0"
              >
                {items.length}
              </span>
            </div>

            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => handleOpenAdd()}
              className="shrink-0"
            >
              <Plus size={14} />
              <span>{t("auth2fa.addBtn")}</span>
            </Button>
          </div>
        </header>
      )}

      {/* Search Bar (unified with Vault EntryList) */}
      <div
        className={
          isMobile
            ? "px-3 pt-2.5 pb-1 bg-zinc-50 dark:bg-zinc-950 shrink-0"
            : "px-6 pt-3 pb-2.5 border-b border-zinc-200/70 dark:border-zinc-800/70 shrink-0 bg-zinc-100/70 dark:bg-zinc-950/60"
        }
      >
        <div className={isMobile ? "" : "max-w-4xl mx-auto"}>
          <SearchBar
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder={t("auth2fa.searchPlaceholder")}
            clearAriaLabel={t("list.clearSearch")}
            isMobile={isMobile}
          />
        </div>
      </div>

      {/* Scrollable TOTP Cards Area */}
      <div className="relative flex-1 overflow-hidden">
        <RubberBandGlowBars axis="y" startRef={startGlowRef} endRef={endGlowRef} />

        <div
          ref={scrollRef}
          {...handlers}
          onScroll={() => {
            if (openMenu) setOpenMenu(null);
          }}
          className={`h-full overflow-y-auto px-4 sm:px-6 py-4 ${isMobile ? "pb-24" : ""}`}
        >
          <div ref={innerRef} className="max-w-4xl mx-auto">
            {isLoading ? null : filteredItems.length === 0 ? (
              <div className="py-14 flex flex-col items-center justify-center text-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-zinc-200/70 dark:bg-zinc-900 border border-zinc-300/70 dark:border-zinc-800 flex items-center justify-center text-zinc-500">
                  <ShieldCheck size={22} />
                </div>
                <div className="flex flex-col gap-1 max-w-xs">
                  <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    {searchQuery ? t("auth2fa.noMatch") : t("auth2fa.emptyTitle")}
                  </p>
                  {!searchQuery && (
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                      {t("auth2fa.emptySubtitle")}
                    </p>
                  )}
                </div>
                {!searchQuery && (
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={() => handleOpenAdd()}
                  >
                    <Plus size={14} />
                    <span>{t("auth2fa.addBtn")}</span>
                  </Button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5 pb-4">
                {filteredItems.map((item) => {
                  const copyKey = `totp_hub_${item.entry_id}_${item.field_id}`;
                  const isCopied = copiedFieldId === copyKey;
                  const isExpiring = !item.is_invalid && item.remaining_seconds <= 5;
                  const trimmedHint = item.account_hint?.trim() ?? "";
                  const displayAccount =
                    trimmedHint &&
                    trimmedHint.toLowerCase() !== item.entry_title.trim().toLowerCase()
                      ? trimmedHint
                      : null;

                  return (
                    <div
                      key={`${item.entry_id}:${item.field_id}`}
                      className={`relative group spotlight-card px-3.5 py-2.5 sm:px-4 sm:py-3 rounded-2xl border bg-white dark:bg-zinc-900 flex flex-col gap-1.5 shadow-xs transition-all text-left ${
                        item.is_invalid
                          ? "border-rose-300/80 dark:border-rose-900/50 cursor-default"
                          : isCopied
                          ? "border-zinc-400 dark:border-zinc-600 cursor-pointer"
                          : "border-zinc-200/90 dark:border-zinc-800/90 hover:border-zinc-400 dark:hover:border-zinc-700 active:scale-[0.99] cursor-pointer"
                      }`}
                    >
                      <SpotlightBorder radius={16} />
                      {!item.is_invalid && item.code && (
                        <button
                          type="button"
                          aria-label={t("auth2fa.copyAria", { title: item.entry_title })}
                          onClick={() => {
                            if (item.code) onCopy(item.code, copyKey, true);
                          }}
                          className="absolute inset-0 z-0 rounded-2xl cursor-pointer"
                        />
                      )}
                      {/* Top Row: <Service>: <Account> (~90% width) + single Overflow Action */}
                      <div className="relative z-10 flex items-center justify-between gap-2 pointer-events-none">
                        <p className="text-[13px] leading-snug line-clamp-1 break-words min-w-0 flex-1">
                          {item.is_standalone && item.is_favorite && (
                            <Star
                              size={12}
                              aria-hidden="true"
                              className="inline-block fill-amber-400 text-amber-400 mr-1.5 -mt-0.5 align-middle"
                            />
                          )}
                          <span className="font-bold text-zinc-950 dark:text-white">
                            {item.entry_title}
                          </span>
                          {displayAccount && (
                            <span className="font-normal text-zinc-500 dark:text-zinc-400">
                              {`: ${displayAccount}`}
                            </span>
                          )}
                        </p>

                        <div className="shrink-0 -mr-1.5 -my-1 pointer-events-auto">
                          {!item.is_standalone ? (
                            <Tooltip content={t("auth2fa.openCard")} placement="top">
                              <button
                                type="button"
                                aria-label={t("auth2fa.openCard")}
                                onClick={() => onOpenLinkedEntry(item.entry_id)}
                                className="touch-target w-8 h-8 flex items-center justify-center rounded-lg text-zinc-500 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                              >
                                <ArrowUpRight size={15} />
                              </button>
                            </Tooltip>
                          ) : (
                            <Tooltip content={t("auth2fa.moreActions")} placement="top">
                              <button
                                type="button"
                                aria-label={t("auth2fa.moreActions")}
                                aria-haspopup="menu"
                                aria-expanded={openMenu?.item.entry_id === item.entry_id}
                                onClick={(e) => {
                                  if (openMenu?.item.entry_id === item.entry_id) {
                                    setOpenMenu(null);
                                    return;
                                  }
                                  const rect = e.currentTarget.getBoundingClientRect();
                                  const openUpward = window.innerHeight - rect.bottom < 160;
                                  const top = openUpward
                                    ? window.innerHeight - rect.top + 4
                                    : rect.bottom + 4;
                                  const right = Math.max(8, window.innerWidth - rect.right);
                                  setOpenMenu({ item, top, right, openUpward });
                                }}
                                className="touch-target w-8 h-8 flex items-center justify-center rounded-lg text-zinc-500 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                              >
                                <MoreVertical size={16} />
                              </button>
                            </Tooltip>
                          )}
                        </div>
                      </div>

                      {/* Bottom Row: Live Code + Ring + Copied Feedback */}
                      {item.is_invalid ? (
                        <div className="relative z-10 flex items-center justify-between text-xs text-rose-600 dark:text-rose-400 pt-0.5">
                          <span className="flex items-center gap-1.5 font-medium">
                            <AlertTriangle size={14} />
                            {t("auth2fa.invalidShort")}
                          </span>
                          {!item.is_standalone && (
                            <button
                              type="button"
                              onClick={() => onOpenLinkedEntry(item.entry_id)}
                              className="underline font-semibold cursor-pointer"
                            >
                              {t("auth2fa.openCard")}
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="relative z-10 flex items-center justify-between gap-3 pointer-events-none">
                          <div className="flex items-center gap-2.5">
                            <TotpCountdownRing
                              remaining={item.remaining_seconds}
                              period={item.period}
                              ariaLabel={t("detail.totpExpiresIn", { seconds: item.remaining_seconds })}
                            />
                            <span
                              className={`font-mono text-2xl sm:text-[26px] font-bold tracking-wider tabular-nums leading-none ${
                                isExpiring
                                  ? "text-rose-600 dark:text-rose-400"
                                  : "text-zinc-950 dark:text-white"
                              }`}
                            >
                              {item.code ? formatTotpDigits(item.code) : "--- ---"}
                            </span>
                          </div>

                          {isCopied && (
                            <span className="flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 animate-fade-in">
                              <Check size={13} />
                              {t("detail.copied")}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {isMobile && (
        <TotpFabSpeedDial
          isOpen={isFabOpen}
          onOpenChange={setIsFabOpen}
          onScanQr={() => setIsQuickQrOpen(true)}
          onManualEntry={() => handleOpenAdd()}
        />
      )}

      <QrScannerModal
        isOpen={isQuickQrOpen}
        onClose={() => setIsQuickQrOpen(false)}
        onScanned={(uri) => void handleQuickQrScanned(uri)}
      />

      {shouldRenderMenu &&
        menuData &&
        createPortal(
          <>
            <div
              aria-hidden="true"
              className={`fixed inset-0 z-40 ${openMenu ? "" : "pointer-events-none"}`}
              onClick={() => setOpenMenu(null)}
            />
            <div
              ref={menuRef}
              role="menu"
              aria-label={t("auth2fa.moreActions")}
              style={{
                top: menuData.openUpward ? undefined : menuData.top,
                bottom: menuData.openUpward ? menuData.top : undefined,
                right: menuData.right,
              }}
              className={`fixed z-50 w-48 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 shadow-xl py-1 ${
                openMenu ? "animate-pop-in" : "animate-pop-out pointer-events-none"
              }`}
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = menuData.item;
                  setOpenMenu(null);
                  void onToggleFavoriteStandalone(target.entry_id).then(refreshCodes);
                }}
                className="w-full px-3 py-2 flex items-center gap-2.5 text-left text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
              >
                <Star
                  size={14}
                  className={
                    menuData.item.is_favorite
                      ? "fill-amber-400 text-amber-400 shrink-0"
                      : "text-zinc-400 shrink-0"
                  }
                />
                <span>
                  {menuData.item.is_favorite ? t("detail.removeFav") : t("detail.addFav")}
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = menuData.item;
                  setOpenMenu(null);
                  void handleOpenEditStandalone(target.entry_id);
                }}
                className="w-full px-3 py-2 flex items-center gap-2.5 text-left text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
              >
                <Edit3 size={14} className="text-zinc-500 dark:text-zinc-400 shrink-0" />
                <span>{t("auth2fa.editAction")}</span>
              </button>
              <div className="my-1 border-t border-zinc-200/80 dark:border-zinc-800/80" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = menuData.item;
                  setOpenMenu(null);
                  onDeleteStandalone(target.entry_id, target.entry_title);
                }}
                className="w-full px-3 py-2 flex items-center gap-2.5 text-left text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
              >
                <Trash2 size={14} className="shrink-0" />
                <span>{t("auth2fa.deleteAction")}</span>
              </button>
            </div>
          </>,
          document.body
        )}

      <AddEditTotpModal
        isOpen={isModalOpen}
        onClose={() => {
          setIsModalOpen(false);
          setEditingEntry(null);
          setInitialSecret(undefined);
        }}
        editingEntry={editingEntry}
        initialSecret={initialSecret}
        vaultHeaders={vaultHeaders}
        onSaveEntry={onSaveEntry}
        onPromoteToCard={onPromoteToCard}
        onVaultChanged={async () => {
          await onVaultChanged();
          await refreshCodes();
        }}
        onNotify={onNotify}
      />
    </div>
  );
};
