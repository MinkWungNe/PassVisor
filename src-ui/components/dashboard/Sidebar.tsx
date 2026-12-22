// ============================================================================
// File: Sidebar.tsx
// Description: Left sidebar navigation menu supporting built-in and user-created
//              categories, favorites view, generator, settings, and vault lock.
// ============================================================================

import React, { useState } from "react";
import {
  KeyRound,
  FileText,
  CreditCard,
  Star,
  Sparkles,
  Lock,
  Layers,
  Settings,
  Tag,
  Plus,
  Pencil,
  X,
  ShieldCheck,
  ShieldAlert,
  Trash2,
  RefreshCw,
  ChevronDown,
} from "lucide-react";

const CUSTOM_EXPANDED_KEY = "passvisor_sidebar_custom_expanded";
import { CustomCategory, SyncStatus } from "../../types";
import { useI18n } from "../../i18n";
import { Tooltip } from "../common/Tooltip";
import { SpotlightBorder } from "../common/SpotlightBorder";
import { RubberBandGlowBars } from "../common/RubberBandGlowBars";
import { useRubberBand } from "../../hooks/useRubberBand";

export interface SidebarProps {
  selectedCategory: string;
  onSelectCategory: (category: string) => void;
  customCategories: CustomCategory[];
  onOpenCreateCategory: () => void;
  onRenameCategory?: (cat: CustomCategory) => void;
  onDeleteCategory: (cat: CustomCategory) => void;
  onOpenGenerator: () => void;
  onOpenAuthenticator: () => void;
  onOpenSecurityAudit: () => void;
  onOpenSettings: () => void;
  onLock: () => void;
  isAuthenticatorActive: boolean;
  isSecurityAuditActive: boolean;
  isGeneratorActive?: boolean;
  isSettingsActive: boolean;
  counts?: Record<string, number>;
  width?: number;
  isSnapping?: boolean;
  syncStatus?: SyncStatus | null;
  isSyncing?: boolean;
  onSyncNow?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  selectedCategory,
  onSelectCategory,
  customCategories,
  onOpenCreateCategory,
  onRenameCategory,
  onDeleteCategory,
  onOpenGenerator,
  onOpenAuthenticator,
  onOpenSecurityAudit,
  onOpenSettings,
  onLock,
  isAuthenticatorActive,
  isSecurityAuditActive,
  isGeneratorActive = false,
  isSettingsActive,
  counts,
  width = 224,
  isSnapping = false,
  syncStatus,
  isSyncing = false,
  onSyncNow,
}) => {
  const { t } = useI18n();
  const isCollapsed = width < 100;
  const { scrollRef, innerRef, startGlowRef, endGlowRef, handlers } = useRubberBand({
    axis: "y",
  });
  const [isCustomExpanded, setIsCustomExpanded] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(CUSTOM_EXPANDED_KEY) !== "false";
    } catch {
      return true;
    }
  });

  const toggleCustomExpanded = () => {
    setIsCustomExpanded((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(CUSTOM_EXPANDED_KEY, String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const categories = [
    { id: "all", label: t("cat.all"), icon: Layers },
    { id: "favorites", label: t("cat.favorites"), icon: Star },
    { id: "login", label: t("cat.login"), icon: KeyRound },
    { id: "card", label: t("cat.card"), icon: CreditCard },
    { id: "note", label: t("cat.note"), icon: FileText },
  ];

  const isTrashActive =
    !isSettingsActive &&
    !isAuthenticatorActive &&
    !isSecurityAuditActive &&
    !isGeneratorActive &&
    selectedCategory === "trash";
  const trashCount = counts?.trash ?? 0;

  return (
    <aside
      style={{ width: `${width}px` }}
      className={`bg-zinc-50 dark:bg-zinc-950 border-r border-zinc-200 dark:border-zinc-800 flex flex-col justify-between p-2.5 h-full select-none text-left shrink-0 ${
        isSnapping
          ? "transition-[background-color,border-color,width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]"
          : "transition-[background-color,border-color] duration-150"
      } overflow-hidden`}
    >
      {/* Categories Menu (built-in pinned, only custom list scrolls) */}
      <div className="flex flex-col gap-3 min-w-0 min-h-0 w-full flex-1">
        <nav className="flex flex-col gap-1 min-w-0 w-full shrink-0">
          <div className="h-5 mb-1 px-3 flex items-center">
            {!isCollapsed ? (
              <span className="animate-sidebar-mode text-[10px] font-semibold text-zinc-500 uppercase tracking-wider select-none truncate">
                {t("cat.heading")}
              </span>
            ) : (
              <span className="w-4 h-px bg-zinc-200 dark:bg-zinc-800 mx-auto animate-sidebar-mode" />
            )}
          </div>
          {categories.map((cat) => {
            const Icon = cat.icon;
            const isActive =
              !isSettingsActive &&
              !isAuthenticatorActive &&
              !isSecurityAuditActive &&
              !isGeneratorActive &&
              selectedCategory === cat.id;
            return (
              <Tooltip
                key={cat.id}
                content={cat.label}
                badge={counts?.[cat.id]}
                placement="right"
                disabled={!isCollapsed}
              >
                <button
                  onClick={() => onSelectCategory(cat.id)}
                  className={`relative group spotlight-card flex items-center h-9 w-full px-3 gap-2.5 rounded-xl text-xs font-medium border transition-colors duration-150 cursor-pointer min-w-0 ${
                    isActive
                      ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white border-zinc-200 dark:border-zinc-700 shadow-xs"
                      : "bg-zinc-50 dark:bg-zinc-950 hover:bg-zinc-200/60 dark:hover:bg-zinc-900 border-transparent text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100"
                  }`}
                >
                  <SpotlightBorder radius={12} />
                  <Icon
                    size={16}
                    className={`shrink-0 ${
                      isActive
                        ? "text-zinc-950 dark:text-white"
                        : "text-zinc-500 dark:text-zinc-400 group-hover:text-zinc-950 dark:group-hover:text-zinc-100"
                    }`}
                  />
                  {!isCollapsed && (
                    <>
                      <span className="animate-sidebar-mode truncate flex-1 min-w-0 text-left">{cat.label}</span>
                      {counts && typeof counts[cat.id] === "number" && (
                        <span
                          className={`animate-sidebar-mode shrink-0 ml-1.5 text-[10px] font-mono font-semibold tabular-nums ${
                            isActive
                              ? "text-zinc-600 dark:text-zinc-400"
                              : "text-zinc-400 dark:text-zinc-500 group-hover:text-zinc-700 dark:group-hover:text-zinc-300"
                          }`}
                        >
                          {counts[cat.id]}
                        </span>
                      )}
                    </>
                  )}
                </button>
              </Tooltip>
            );
          })}
        </nav>

        {/* User Custom Categories (collapsible + independently scrollable) */}
        <div className="flex flex-col gap-1 min-w-0 min-h-0 w-full flex-1 pt-2 border-t border-zinc-200/80 dark:border-zinc-800/80">
          <div className={`h-6 mb-1 shrink-0 flex items-center ${isCollapsed ? "justify-center" : "justify-between px-2"}`}>
            {!isCollapsed && (
              <button
                type="button"
                onClick={toggleCustomExpanded}
                aria-expanded={isCustomExpanded}
                className="animate-sidebar-mode flex items-center gap-1 min-w-0 flex-1 px-1 py-0.5 rounded-md text-[10px] font-semibold text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200 uppercase tracking-wider transition-colors cursor-pointer"
              >
                <ChevronDown
                  size={12}
                  className={`shrink-0 transition-transform duration-200 ${
                    isCustomExpanded ? "rotate-0" : "-rotate-90"
                  }`}
                />
                <span className="truncate">{t("cat.customHeading")}</span>
                {!isCustomExpanded && customCategories.length > 0 && (
                  <span className="shrink-0 font-mono tabular-nums text-[9px] text-zinc-400 dark:text-zinc-500 ml-0.5">
                    ({customCategories.length})
                  </span>
                )}
              </button>
            )}
            <Tooltip content={t("cat.newButton")} placement="right">
              <button
                type="button"
                onClick={onOpenCreateCategory}
                aria-label={t("cat.newButton")}
                className="p-1 shrink-0 rounded-lg text-zinc-500 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white hover:bg-zinc-200/60 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
              >
                <Plus size={13} />
              </button>
            </Tooltip>
          </div>

          {(isCustomExpanded || isCollapsed) && customCategories.length > 0 && (
            <div className="relative flex-1 min-h-0 -mx-0.5 overflow-hidden">
              <RubberBandGlowBars axis="y" startRef={startGlowRef} endRef={endGlowRef} />
              <div
                ref={scrollRef}
                {...handlers}
                className="h-full overflow-y-auto overscroll-y-contain px-0.5 py-0.5"
              >
                <div
                  ref={innerRef}
                  className="flex flex-col gap-1 transition-transform duration-150 ease-out will-change-transform"
                >
                  {customCategories.map((cat) => {
                const isActive =
                  !isSettingsActive &&
                  !isAuthenticatorActive &&
                  !isSecurityAuditActive &&
                  !isGeneratorActive &&
                  selectedCategory === cat.name;
                const count = counts?.[cat.name] ?? 0;
                return (
                  <div
                    key={cat.id}
                    className={`relative group spotlight-card flex items-center h-9 shrink-0 w-full px-3 gap-2.5 rounded-xl text-xs font-medium border transition-colors duration-150 min-w-0 ${
                      isActive
                        ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white border-zinc-200 dark:border-zinc-700 shadow-xs"
                        : "bg-zinc-50 dark:bg-zinc-950 hover:bg-zinc-200/60 dark:hover:bg-zinc-900 border-transparent text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100"
                    }`}
                  >
                    <SpotlightBorder radius={12} />
                    <Tooltip content={cat.name} badge={count} placement="right" disabled={!isCollapsed}>
                      <button
                        type="button"
                        onClick={() => onSelectCategory(cat.name)}
                        className="flex items-center gap-2.5 flex-1 min-w-0 h-full text-left cursor-pointer"
                      >
                        <Tag
                          size={16}
                          className={`shrink-0 ${
                            isActive
                              ? "text-zinc-950 dark:text-white"
                              : "text-zinc-500 dark:text-zinc-400 group-hover:text-zinc-950 dark:group-hover:text-zinc-100"
                          }`}
                        />
                        {!isCollapsed && (
                          <span className="animate-sidebar-mode truncate flex-1 min-w-0">{cat.name}</span>
                        )}
                      </button>
                    </Tooltip>
                    {!isCollapsed && (
                      <div className="animate-sidebar-mode flex items-center gap-1 shrink-0">
                        <span className="text-[10px] font-mono font-semibold tabular-nums text-zinc-400 dark:text-zinc-500 group-hover:hidden group-focus-within:hidden">
                          {count}
                        </span>
                        {onRenameCategory && (
                          <Tooltip content={t("cat.renameTooltip")} placement="right">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onRenameCategory(cat);
                              }}
                              aria-label={`${t("cat.renameTooltip")}: ${cat.name}`}
                              className="hidden group-hover:inline-flex group-focus-within:inline-flex items-center justify-center p-0.5 rounded text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors cursor-pointer"
                            >
                              <Pencil size={11} />
                            </button>
                          </Tooltip>
                        )}
                        <Tooltip content={t("cat.deleteTitle")} placement="right">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteCategory(cat);
                            }}
                            aria-label={`${t("cat.deleteTitle")}: ${cat.name}`}
                            className="hidden group-hover:inline-flex group-focus-within:inline-flex items-center justify-center p-0.5 rounded text-zinc-400 hover:text-rose-500 transition-colors cursor-pointer"
                          >
                            <X size={12} />
                          </button>
                        </Tooltip>
                      </div>
                    )}
                  </div>
                );
              })}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Actions */}
      <div className="flex flex-col gap-1 pt-3 border-t border-zinc-200 dark:border-zinc-800 w-full">
        <Tooltip content={t("nav.authenticator")} placement="right" disabled={!isCollapsed}>
          <button
            onClick={onOpenAuthenticator}
            className={`relative group spotlight-card flex items-center h-9 w-full px-3 gap-2.5 min-w-0 rounded-xl text-xs font-medium border transition-colors duration-150 cursor-pointer ${
              isAuthenticatorActive
                ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white border-zinc-200 dark:border-zinc-700 shadow-xs"
                : "bg-zinc-50 dark:bg-zinc-950 border-transparent text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 hover:bg-zinc-200/60 dark:hover:bg-zinc-900"
            }`}
          >
            <SpotlightBorder radius={12} />
            <ShieldCheck
              size={16}
              className={`shrink-0 ${
                isAuthenticatorActive
                  ? "text-zinc-950 dark:text-white"
                  : "text-zinc-500 dark:text-zinc-400 group-hover:text-zinc-950 dark:group-hover:text-zinc-100"
              }`}
            />
            {!isCollapsed && <span className="animate-sidebar-mode truncate">{t("nav.authenticator")}</span>}
          </button>
        </Tooltip>

        <Tooltip content={t("nav.health")} placement="right" disabled={!isCollapsed}>
          <button
            type="button"
            onClick={onOpenSecurityAudit}
            className={`relative group spotlight-card flex items-center h-9 w-full px-3 gap-2.5 min-w-0 rounded-xl text-xs font-medium border transition-colors duration-150 cursor-pointer ${
              isSecurityAuditActive
                ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white border-zinc-200 dark:border-zinc-700 shadow-xs"
                : "bg-zinc-50 dark:bg-zinc-950 border-transparent text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 hover:bg-zinc-200/60 dark:hover:bg-zinc-900"
            }`}
          >
            <SpotlightBorder radius={12} />
            <ShieldAlert
              size={16}
              className={`shrink-0 ${
                isSecurityAuditActive
                  ? "text-zinc-950 dark:text-white"
                  : "text-zinc-500 dark:text-zinc-400 group-hover:text-zinc-950 dark:group-hover:text-zinc-100"
              }`}
            />
            {!isCollapsed && <span className="animate-sidebar-mode truncate">{t("nav.health")}</span>}
          </button>
        </Tooltip>

        <Tooltip content={t("gen.title")} placement="right" disabled={!isCollapsed}>
          <button
            type="button"
            onClick={onOpenGenerator}
            className={`relative group spotlight-card flex items-center h-9 w-full px-3 gap-2.5 min-w-0 rounded-xl text-xs font-medium border transition-colors duration-150 cursor-pointer ${
              isGeneratorActive
                ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white border-zinc-200 dark:border-zinc-700 shadow-xs"
                : "bg-zinc-50 dark:bg-zinc-950 border-transparent text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 hover:bg-zinc-200/60 dark:hover:bg-zinc-900"
            }`}
          >
            <SpotlightBorder radius={12} />
            <Sparkles
              size={16}
              className={`shrink-0 ${
                isGeneratorActive
                  ? "text-zinc-950 dark:text-white"
                  : "text-zinc-500 dark:text-zinc-400 group-hover:text-zinc-950 dark:group-hover:text-zinc-100"
              }`}
            />
            {!isCollapsed && <span className="animate-sidebar-mode truncate">{t("nav.generator")}</span>}
          </button>
        </Tooltip>

        <Tooltip
          content={t("cat.trash")}
          badge={trashCount}
          placement="right"
          disabled={!isCollapsed}
        >
          <button
            type="button"
            onClick={() => onSelectCategory("trash")}
            className={`relative group spotlight-card flex items-center h-9 w-full px-3 gap-2.5 rounded-xl text-xs font-medium border transition-colors duration-150 cursor-pointer min-w-0 ${
              isTrashActive
                ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white border-zinc-200 dark:border-zinc-700 shadow-xs"
                : "bg-zinc-50 dark:bg-zinc-950 hover:bg-zinc-200/60 dark:hover:bg-zinc-900 border-transparent text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100"
            }`}
          >
            <SpotlightBorder radius={12} />
            <Trash2
              size={16}
              className={`shrink-0 ${
                isTrashActive
                  ? "text-zinc-950 dark:text-white"
                  : "text-zinc-500 dark:text-zinc-400 group-hover:text-zinc-950 dark:group-hover:text-zinc-100"
              }`}
            />
            {!isCollapsed && (
              <>
                <span className="animate-sidebar-mode truncate flex-1 min-w-0 text-left">
                  {t("cat.trash")}
                </span>
                <span
                  className={`animate-sidebar-mode shrink-0 ml-1.5 text-[10px] font-mono font-semibold tabular-nums ${
                    isTrashActive
                      ? "text-zinc-600 dark:text-zinc-400"
                      : "text-zinc-400 dark:text-zinc-500 group-hover:text-zinc-700 dark:group-hover:text-zinc-300"
                  }`}
                >
                  {trashCount}
                </span>
              </>
            )}
          </button>
        </Tooltip>

        <Tooltip content={t("nav.settings")} placement="right" disabled={!isCollapsed}>
          <button
            onClick={onOpenSettings}
            className={`relative group spotlight-card flex items-center h-9 w-full px-3 gap-2.5 min-w-0 rounded-xl text-xs font-medium border transition-colors duration-150 cursor-pointer ${
              isSettingsActive
                ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white border-zinc-200 dark:border-zinc-700 shadow-xs"
                : "bg-zinc-50 dark:bg-zinc-950 border-transparent text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 hover:bg-zinc-200/60 dark:hover:bg-zinc-900"
            }`}
          >
            <SpotlightBorder radius={12} />
            <Settings size={16} className={`shrink-0 ${isSettingsActive ? "text-zinc-950 dark:text-white" : "text-zinc-500 dark:text-zinc-400 group-hover:text-zinc-950 dark:group-hover:text-zinc-100"}`} />
            {!isCollapsed && <span className="animate-sidebar-mode truncate">{t("nav.settings")}</span>}
          </button>
        </Tooltip>

        {syncStatus?.configured && onSyncNow && (
          <Tooltip
            content={
              isSyncing
                ? t("sync.statusSyncing")
                : syncStatus.last_error
                ? t("sync.statusError")
                : t("sync.syncNowBtn")
            }
            placement="right"
            disabled={!isCollapsed}
          >
            <button
              type="button"
              onClick={onSyncNow}
              disabled={isSyncing}
              className="relative group spotlight-card flex items-center justify-between h-9 w-full px-3 gap-2.5 min-w-0 rounded-xl text-xs font-medium border border-transparent bg-zinc-50 dark:bg-zinc-950 text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 hover:bg-zinc-200/60 dark:hover:bg-zinc-900 transition-colors duration-150 cursor-pointer disabled:opacity-60"
            >
              <SpotlightBorder radius={12} />
              <div className="flex items-center gap-2.5 min-w-0">
                <RefreshCw
                  size={15}
                  className={`shrink-0 ${
                    isSyncing
                      ? "animate-spin text-sky-600 dark:text-sky-400"
                      : syncStatus.last_error
                      ? "text-rose-500"
                      : "text-emerald-600 dark:text-emerald-400"
                  }`}
                />
                {!isCollapsed && (
                  <span className="animate-sidebar-mode truncate">
                    {isSyncing ? t("sync.statusSyncing") : t("sync.syncNowBtn")}
                  </span>
                )}
              </div>
              {!isCollapsed && syncStatus.pending_changes > 0 && !isSyncing && (
                <span className="animate-sidebar-mode shrink-0 w-2 h-2 rounded-full bg-amber-500" />
              )}
            </button>
          </Tooltip>
        )}

        <Tooltip content={t("nav.lockVault")} shortcut="Ctrl+L" placement="right" disabled={!isCollapsed}>
          <button
            onClick={onLock}
            className="relative group spotlight-card spotlight-danger flex items-center justify-between h-9 w-full px-3 gap-2.5 min-w-0 rounded-xl text-xs font-medium border border-transparent bg-zinc-50 dark:bg-zinc-950 text-zinc-600 dark:text-zinc-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 transition-colors duration-150 cursor-pointer"
          >
            <SpotlightBorder radius={12} />
            <div className="flex items-center gap-2.5 min-w-0">
              <Lock size={16} className="shrink-0" />
              {!isCollapsed && <span className="animate-sidebar-mode truncate">{t("nav.lockVault")}</span>}
            </div>
            {!isCollapsed && (
              <kbd className="animate-sidebar-mode shrink-0 text-[10px] font-mono text-zinc-400 dark:text-zinc-500 group-hover:text-rose-600 dark:group-hover:text-rose-400/80">
                Ctrl+L
              </kbd>
            )}
          </button>
        </Tooltip>
      </div>
    </aside>
  );
};
