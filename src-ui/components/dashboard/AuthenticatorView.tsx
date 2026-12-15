// ============================================================================
// File: AuthenticatorView.tsx
// Description: Centralized 2FA Authenticator Hub displaying both standalone and
//              vault-card-linked TOTP codes with instant search, tap-to-copy,
//              sleep/wake synchronization, and standalone CRUD/linking controls.
// ============================================================================

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  Check,
  Edit3,
  Plus,
  Search,
  ShieldCheck,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { TotpItemSummary, VaultEntry, VaultEntryHeader } from "../../types";
import { getEntry, listTotpCodes } from "../../services/tauriApi";
import { useI18n } from "../../i18n";
import { useRubberBand } from "../../hooks/useRubberBand";
import { RubberBandGlowBars } from "../common/RubberBandGlowBars";
import { Tooltip } from "../common/Tooltip";
import { Button } from "../common/Button";
import { formatTotpDigits, TotpCountdownRing } from "./TotpFieldView";
import { AddEditTotpModal } from "./AddEditTotpModal";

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
  isMobile?: boolean;
}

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
  onClose,
  isMobile = false,
}) => {
  const { t } = useI18n();
  const [items, setItems] = useState<TotpItemSummary[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<VaultEntry | null>(null);
  const refreshInFlightRef = useRef(false);

  const { scrollRef, innerRef, startGlowRef, endGlowRef, handlers } = useRubberBand({
    axis: "y",
    enableWheel: !isMobile,
    enableTouch: isMobile,
  });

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

  // Single 1s countdown loop handling mixed periods (e.g. 30s & 60s) smoothly
  useEffect(() => {
    if (!isUnlocked || items.length === 0) return;
    const timer = window.setInterval(() => {
      let needsRefresh = false;
      setItems((prev) =>
        prev.map((item) => {
          if (item.is_invalid) return item;
          if (item.remaining_seconds <= 1) {
            needsRefresh = true;
            return { ...item, remaining_seconds: item.period };
          }
          return { ...item, remaining_seconds: item.remaining_seconds - 1 };
        })
      );
      if (needsRefresh) {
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

  const handleOpenEditStandalone = async (entryId: string) => {
    const full = await getEntry(entryId);
    if (!full) return;
    setEditingEntry(full);
    setIsModalOpen(true);
  };

  return (
    <div className="flex-1 flex flex-col bg-zinc-50/50 dark:bg-zinc-950/60 overflow-hidden select-none">
      {/* Desktop Header (matches height of EntryList / SettingsView headers) */}
      {!isMobile && (
        <header className="h-[84px] px-6 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-4 shrink-0 bg-white/80 dark:bg-zinc-900/60 backdrop-blur-md">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 flex items-center justify-center shrink-0">
              <ShieldCheck size={17} className="text-zinc-800 dark:text-zinc-100" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-zinc-950 dark:text-white tracking-tight truncate">
                {t("auth2fa.title")}
              </h2>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                {items.length} {t("nav.authenticatorShort")}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => {
                setEditingEntry(null);
                setIsModalOpen(true);
              }}
            >
              <Plus size={14} />
              <span>{t("auth2fa.addBtn")}</span>
            </Button>
            {onClose && (
              <Tooltip content={t("common.close")} placement="bottom">
                <button
                  type="button"
                  onClick={onClose}
                  aria-label={t("common.close")}
                  className="p-2 rounded-xl border border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                >
                  <ArrowLeft size={16} />
                </button>
              </Tooltip>
            )}
          </div>
        </header>
      )}

      {/* Search Bar & Mobile Quick Add */}
      <div className="px-4 sm:px-6 pt-3 pb-2.5 border-b border-zinc-200/70 dark:border-zinc-800/70 flex items-center gap-2 shrink-0 bg-zinc-100/70 dark:bg-zinc-950/60">
        <div className="relative flex-1">
          <Search
            size={14}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t("auth2fa.searchPlaceholder")}
            className="w-full bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl pl-8 pr-8 py-2 text-xs text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 focus:outline-none focus:border-zinc-400 dark:focus:border-zinc-600 transition-colors"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label={t("list.clearSearch")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
            >
              <X size={13} />
            </button>
          )}
        </div>

        {isMobile && (
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => {
              setEditingEntry(null);
              setIsModalOpen(true);
            }}
            className="shrink-0"
          >
            <Plus size={14} />
            <span>{t("auth2fa.addBtn")}</span>
          </Button>
        )}
      </div>

      {/* Scrollable TOTP Cards Area */}
      <div className="relative flex-1 overflow-hidden">
        <RubberBandGlowBars axis="y" startRef={startGlowRef} endRef={endGlowRef} />

        <div
          ref={scrollRef}
          {...handlers}
          className="h-full overflow-y-auto px-4 sm:px-6 py-4"
        >
          <div ref={innerRef} className="max-w-3xl mx-auto">
            {isLoading ? (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {[1, 2, 3].map((n) => (
                  <div
                    key={n}
                    className="h-24 rounded-2xl bg-zinc-200/60 dark:bg-zinc-900 animate-pulse border border-zinc-200 dark:border-zinc-800"
                  />
                ))}
              </div>
            ) : filteredItems.length === 0 ? (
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
                    onClick={() => {
                      setEditingEntry(null);
                      setIsModalOpen(true);
                    }}
                  >
                    <Plus size={14} />
                    <span>{t("auth2fa.addBtn")}</span>
                  </Button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 pb-4">
                {filteredItems.map((item) => {
                  const copyKey = `totp_hub_${item.entry_id}_${item.field_id}`;
                  const isCopied = copiedFieldId === copyKey;
                  const isExpiring = !item.is_invalid && item.remaining_seconds <= 5;
                  const subline = item.account_hint || item.field_label;

                  return (
                    <div
                      key={`${item.entry_id}:${item.field_id}`}
                      role="button"
                      tabIndex={0}
                      aria-label={t("auth2fa.copyAria", { title: item.entry_title })}
                      onClick={() => {
                        if (!item.is_invalid && item.code) {
                          onCopy(item.code, copyKey, true);
                        }
                      }}
                      onKeyDown={(e) => {
                        if ((e.key === "Enter" || e.key === " ") && !item.is_invalid && item.code) {
                          e.preventDefault();
                          onCopy(item.code, copyKey, true);
                        }
                      }}
                      className={`group p-4 rounded-2xl border bg-white dark:bg-zinc-900 flex flex-col gap-3 shadow-xs transition-all text-left ${
                        item.is_invalid
                          ? "border-rose-300/80 dark:border-rose-900/50 cursor-default"
                          : isCopied
                          ? "border-emerald-500/60 bg-emerald-50/40 dark:bg-emerald-950/20 cursor-pointer"
                          : "border-zinc-200/90 dark:border-zinc-800/90 hover:border-zinc-400 dark:hover:border-zinc-700 active:scale-[0.99] cursor-pointer"
                      }`}
                    >
                      {/* Top Row: Title + Subline + Context Actions */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="text-sm font-bold text-zinc-950 dark:text-white truncate">
                              {item.entry_title}
                            </span>
                            {item.is_standalone && (
                              <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-zinc-100 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400 shrink-0">
                                {t("auth2fa.standaloneBadge")}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                            {subline}
                          </p>
                        </div>

                        <div
                          className="flex items-center gap-0.5 shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {!item.is_standalone ? (
                            <Tooltip content={t("auth2fa.openCard")} placement="top">
                              <button
                                type="button"
                                aria-label={t("auth2fa.openCard")}
                                onClick={() => onOpenLinkedEntry(item.entry_id)}
                                className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                              >
                                <ArrowUpRight size={15} />
                              </button>
                            </Tooltip>
                          ) : (
                            <>
                              <Tooltip
                                content={item.is_favorite ? t("detail.removeFav") : t("detail.addFav")}
                                placement="top"
                              >
                                <button
                                  type="button"
                                  aria-label={item.is_favorite ? t("detail.removeFav") : t("detail.addFav")}
                                  onClick={() => void onToggleFavoriteStandalone(item.entry_id).then(refreshCodes)}
                                  className="p-1.5 rounded-lg text-zinc-400 hover:text-amber-500 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                                >
                                  <Star
                                    size={14}
                                    className={item.is_favorite ? "fill-amber-400 text-amber-400" : ""}
                                  />
                                </button>
                              </Tooltip>
                              <Tooltip content={t("auth2fa.editAction")} placement="top">
                                <button
                                  type="button"
                                  aria-label={t("auth2fa.editAction")}
                                  onClick={() => void handleOpenEditStandalone(item.entry_id)}
                                  className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                                >
                                  <Edit3 size={14} />
                                </button>
                              </Tooltip>
                              <Tooltip content={t("auth2fa.deleteAction")} placement="top">
                                <button
                                  type="button"
                                  aria-label={t("auth2fa.deleteAction")}
                                  onClick={() => onDeleteStandalone(item.entry_id, item.entry_title)}
                                  className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer"
                                >
                                  <Trash2 size={14} />
                                </button>
                              </Tooltip>
                            </>
                          )}
                        </div>
                      </div>

                      {/* Bottom Row: Live Code + Ring + Copy Indicator */}
                      {item.is_invalid ? (
                        <div className="flex items-center justify-between text-xs text-rose-600 dark:text-rose-400 pt-1">
                          <span className="flex items-center gap-1.5 font-medium">
                            <AlertTriangle size={14} />
                            {t("auth2fa.invalidShort")}
                          </span>
                          {!item.is_standalone && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenLinkedEntry(item.entry_id);
                              }}
                              className="underline font-semibold cursor-pointer"
                            >
                              {t("auth2fa.openCard")}
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-3 pt-1">
                          <div className="flex items-center gap-3">
                            <TotpCountdownRing
                              remaining={item.remaining_seconds}
                              period={item.period}
                              ariaLabel={t("detail.totpExpiresIn", { seconds: item.remaining_seconds })}
                            />
                            <span
                              className={`font-mono text-xl sm:text-2xl font-bold tracking-wider tabular-nums ${
                                isExpiring
                                  ? "text-rose-600 dark:text-rose-400"
                                  : "text-zinc-950 dark:text-white"
                              }`}
                            >
                              {item.code ? formatTotpDigits(item.code) : "--- ---"}
                            </span>
                          </div>

                          {isCopied && (
                            <span className="flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 animate-in fade-in duration-150">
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

      <AddEditTotpModal
        isOpen={isModalOpen}
        onClose={() => {
          setIsModalOpen(false);
          setEditingEntry(null);
        }}
        editingEntry={editingEntry}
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
