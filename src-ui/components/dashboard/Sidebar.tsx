// ============================================================================
// File: Sidebar.tsx
// Description: Left sidebar navigation menu supporting built-in and user-created
//              categories, favorites view, generator, settings, and vault lock.
// ============================================================================

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  KeyRound,
  FileText,
  CreditCard,
  Star,
  Sparkles,
  Lock,
  Layers,
  Settings,
  Plus,
  Pencil,
  MoreVertical,
  ShieldCheck,
  ShieldAlert,
  Trash2,
  RefreshCw,
  ChevronDown,
  Contact,
  Wifi,
  Terminal,
  Landmark,
} from "lucide-react";

const CUSTOM_EXPANDED_KEY = "passvisor_sidebar_custom_expanded";
const TOOLS_COMPACT_KEY = "passvisor_sidebar_tools_compact";
import { CustomCategory, SyncStatus } from "../../types";
import { useI18n } from "../../i18n";
import { Tooltip } from "../common/Tooltip";
import { LabelIcon } from "../common/LabelIcon";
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

// ----------------------------------------------------------------------------
// 1. Sidebar
// - Resizable desktop navigation rail for built-in categories, custom labels, tools, and vault lock.
//
// Args:
//   - selectedCategory: Currently active category or label filter key.
//   - onSelectCategory: Selects a built-in category, custom label, or trash view.
//   - customCategories: User-defined custom labels listed in the collapsible section.
//   - onOpenCreateCategory: Opens the modal to create a new custom label.
//   - onRenameCategory: Optional handler to open the rename modal for a custom label.
//   - onDeleteCategory: Handler to delete a custom label.
//   - onOpenGenerator: Activates the password generator workspace.
//   - onOpenAuthenticator: Activates the 2FA Authenticator Hub view.
//   - onOpenSecurityAudit: Activates the Security Audit view.
//   - onOpenSettings: Activates the Settings view.
//   - onLock: Locks the vault immediately.
//   - isAuthenticatorActive: Highlights the Authenticator navigation item.
//   - isSecurityAuditActive: Highlights the Security Audit navigation item.
//   - isGeneratorActive: Highlights the Generator navigation item.
//   - isSettingsActive: Highlights the Settings navigation item.
//   - counts: Optional item count map keyed by category/label ID.
//   - width: Current sidebar pixel width (collapses to icon mode below 100px).
//   - isSnapping: Enables smooth width transition when snapping between widths.
//   - syncStatus: Current sync status used to render the quick sync button state.
//   - isSyncing: Indicates whether a sync cycle is in progress.
//   - onSyncNow: Triggers an immediate sync from the sidebar footer.
//
// Return:
//   - React.ReactElement: Rendered desktop sidebar navigation panel.
// ----------------------------------------------------------------------------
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
  const [isToolsCompact, setIsToolsCompact] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(TOOLS_COMPACT_KEY) === "true";
    } catch {
      return false;
    }
  });
  const [openLabelMenu, setOpenLabelMenu] = useState<{
    cat: CustomCategory;
    top: number;
    left: number;
    openUp: boolean;
  } | null>(null);
  const labelMenuRef = useRef<HTMLDivElement>(null);
  const labelsWrapRef = useRef<HTMLDivElement>(null);
  const labelsPanelRef = useRef<HTMLDivElement>(null);
  const isLabelsVisible = isCustomExpanded || isCollapsed;
  const prevLabelsVisibleRef = useRef<boolean>(isLabelsVisible);

  useLayoutEffect(() => {
    const panel = labelsPanelRef.current;
    const wrap = labelsWrapRef.current;
    if (!panel || !wrap) {
      prevLabelsVisibleRef.current = isLabelsVisible;
      return;
    }

    if (prevLabelsVisibleRef.current === isLabelsVisible) {
      panel.style.maxHeight = isLabelsVisible ? "100%" : "0px";
      panel.style.opacity = isLabelsVisible ? "1" : "0";
      return;
    }
    prevLabelsVisibleRef.current = isLabelsVisible;

    if (isLabelsVisible) {
      panel.style.transition = "none";
      panel.style.maxHeight = "0px";
      panel.style.opacity = "0";
      void panel.offsetHeight;
      const targetHeight = Math.min(
        scrollRef.current?.scrollHeight ?? panel.scrollHeight,
        wrap.clientHeight || panel.scrollHeight
      );
      panel.style.transition =
        "max-height 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease";
      panel.style.maxHeight = `${targetHeight}px`;
      panel.style.opacity = "1";
    } else {
      const currentHeight = panel.offsetHeight;
      panel.style.transition = "none";
      panel.style.maxHeight = `${currentHeight}px`;
      panel.style.opacity = "1";
      void panel.offsetHeight;
      panel.style.transition =
        "max-height 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease";
      panel.style.maxHeight = "0px";
      panel.style.opacity = "0";
    }
  }, [isLabelsVisible, scrollRef]);

  useEffect(() => {
    if (!openLabelMenu) return;
    const handleOutside = (e: MouseEvent) => {
      if (labelMenuRef.current?.contains(e.target as Node)) return;
      setOpenLabelMenu(null);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpenLabelMenu(null);
      }
    };
    const handleClose = () => setOpenLabelMenu(null);
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKey, true);
    window.addEventListener("scroll", handleClose, true);
    window.addEventListener("resize", handleClose);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKey, true);
      window.removeEventListener("scroll", handleClose, true);
      window.removeEventListener("resize", handleClose);
    };
  }, [openLabelMenu]);

  // --------------------------------------------------------------------------
  // Handler: handleToggleLabelMenu
  // - Positions and toggles the portal context menu for renaming or deleting a custom label.
  // --------------------------------------------------------------------------
  const handleToggleLabelMenu = (e: React.MouseEvent<HTMLButtonElement>, cat: CustomCategory) => {
    e.stopPropagation();
    if (openLabelMenu?.cat.id === cat.id) {
      setOpenLabelMenu(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const menuWidth = 156;
    const estHeight = 84;
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUp = spaceBelow < estHeight && rect.top > spaceBelow;
    const top = openUp ? Math.max(8, rect.top - 6) : rect.bottom + 6;
    const left = Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8));
    setOpenLabelMenu({ cat, top, left, openUp });
  };

  // --------------------------------------------------------------------------
  // Handler: toggleCustomExpanded
  // - Toggles and persists the expanded state of the custom labels section.
  // --------------------------------------------------------------------------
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

  // --------------------------------------------------------------------------
  // Handler: toggleToolsCompact
  // - Toggles and persists compact icon-row mode for the bottom tools section.
  // --------------------------------------------------------------------------
  const toggleToolsCompact = () => {
    setIsToolsCompact((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(TOOLS_COMPACT_KEY, String(next));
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
    ...((counts?.identity ?? 0) > 0 || selectedCategory === "identity"
      ? [{ id: "identity", label: t("tpl.identity"), icon: Contact }]
      : []),
    ...((counts?.wifi ?? 0) > 0 || selectedCategory === "wifi"
      ? [{ id: "wifi", label: t("tpl.wifi"), icon: Wifi }]
      : []),
    ...((counts?.ssh_key ?? 0) > 0 || selectedCategory === "ssh_key"
      ? [{ id: "ssh_key", label: t("tpl.sshKey"), icon: Terminal }]
      : []),
    ...((counts?.bank ?? 0) > 0 || selectedCategory === "bank"
      ? [{ id: "bank", label: t("tpl.bank"), icon: Landmark }]
      : []),
    { id: "trash", label: t("cat.trash"), icon: Trash2 },
  ];

  const handleSidebarKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    const key = e.key;
    if (
      key !== "ArrowDown" &&
      key !== "ArrowUp" &&
      key !== "ArrowLeft" &&
      key !== "ArrowRight" &&
      key !== "Home" &&
      key !== "End"
    ) {
      return;
    }

    const activeEl = document.activeElement as HTMLElement | null;
    if (!activeEl || !e.currentTarget.contains(activeEl)) return;

    // Horizontal navigation inside compact Tools icon strip
    const compactRow = activeEl.closest<HTMLElement>("[data-tools-compact-row='true']");
    if (compactRow && (key === "ArrowLeft" || key === "ArrowRight")) {
      const rowBtns = Array.from(
        compactRow.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")
      );
      const idx = rowBtns.indexOf(activeEl as HTMLButtonElement);
      if (idx !== -1) {
        e.preventDefault();
        const nextIdx =
          key === "ArrowRight"
            ? (idx + 1) % rowBtns.length
            : (idx - 1 + rowBtns.length) % rowBtns.length;
        rowBtns[nextIdx]?.focus();
        return;
      }
    }

    // Horizontal switch between Custom Label row button and its '...' menu button
    if (key === "ArrowRight" && activeEl.hasAttribute("data-sidebar-row-btn")) {
      const menuBtn = activeEl
        .closest(".spotlight-card")
        ?.querySelector<HTMLButtonElement>("[data-sidebar-row-menu='true']");
      if (menuBtn) {
        e.preventDefault();
        menuBtn.focus();
        return;
      }
    }
    if (key === "ArrowLeft" && activeEl.hasAttribute("data-sidebar-row-menu")) {
      const rowBtn = activeEl
        .closest(".spotlight-card")
        ?.querySelector<HTMLButtonElement>("[data-sidebar-row-btn='true']");
      if (rowBtn) {
        e.preventDefault();
        rowBtn.focus();
        return;
      }
    }

    if (key === "ArrowLeft" || key === "ArrowRight") return;

    // Vertical roving navigation across all visible, non-inert primary buttons in Sidebar
    const allBtns = Array.from(
      e.currentTarget.querySelectorAll<HTMLButtonElement>(
        "button:not(:disabled):not([data-sidebar-row-menu='true'])"
      )
    ).filter((btn) => {
      if (btn.closest("[inert], [aria-hidden='true']")) return false;
      const rect = btn.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });

    if (allBtns.length === 0) return;

    const currentBtn = activeEl.hasAttribute("data-sidebar-row-menu")
      ? activeEl
          .closest(".spotlight-card")
          ?.querySelector<HTMLButtonElement>("[data-sidebar-row-btn='true']") ?? null
      : (activeEl as HTMLButtonElement);
    const currentIdx = currentBtn ? allBtns.indexOf(currentBtn) : -1;
    if (currentIdx === -1) return;

    e.preventDefault();
    const nextIdx =
      key === "ArrowDown"
        ? (currentIdx + 1) % allBtns.length
        : key === "ArrowUp"
        ? (currentIdx - 1 + allBtns.length) % allBtns.length
        : key === "Home"
        ? 0
        : allBtns.length - 1;
    allBtns[nextIdx]?.focus();
  };

  return (
    <aside
      style={{ width: `${width}px` }}
      onKeyDown={handleSidebarKeyDown}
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
              <span className="animate-sidebar-mode text-[10px] font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider select-none truncate">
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
                  type="button"
                  onClick={() => onSelectCategory(cat.id)}
                  aria-label={isCollapsed ? cat.label : undefined}
                  aria-current={isActive ? "page" : undefined}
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
              <Tooltip
                content={isCustomExpanded ? t("cat.labelsCollapse") : t("cat.labelsExpand")}
                placement="right"
              >
                <button
                  type="button"
                  onClick={toggleCustomExpanded}
                  aria-expanded={isCustomExpanded}
                  className="animate-sidebar-mode flex items-center gap-1 min-w-0 flex-1 px-1 py-0.5 rounded-md text-[10px] font-semibold text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200 uppercase tracking-wider transition-colors cursor-pointer"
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
              </Tooltip>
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

          {customCategories.length > 0 && (
            <div ref={labelsWrapRef} className="flex-1 min-h-0 flex flex-col">
              <div
                ref={labelsPanelRef}
                aria-hidden={!isLabelsVisible}
                inert={!isLabelsVisible ? true : undefined}
                onTransitionEnd={(e) => {
                  if (e.propertyName === "max-height" && isLabelsVisible && labelsPanelRef.current) {
                    labelsPanelRef.current.style.maxHeight = "100%";
                  }
                }}
                style={{
                  maxHeight: isLabelsVisible ? "100%" : "0px",
                  opacity: isLabelsVisible ? 1 : 0,
                }}
                className={`relative min-h-0 -mx-0.5 overflow-hidden flex flex-col ${
                  isLabelsVisible ? "" : "pointer-events-none"
                }`}
              >
                <RubberBandGlowBars axis="y" startRef={startGlowRef} endRef={endGlowRef} />
                <div
                  ref={scrollRef}
                  {...handlers}
                  className="min-h-0 overflow-y-auto overscroll-y-contain px-0.5 py-0.5"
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
                        data-sidebar-row-btn="true"
                        onClick={() => onSelectCategory(cat.name)}
                        aria-label={isCollapsed ? cat.name : undefined}
                        aria-current={isActive ? "page" : undefined}
                        className="flex items-center gap-2.5 flex-1 min-w-0 h-full text-left cursor-pointer"
                      >
                        <LabelIcon labelName={cat.name} size={15} />
                        {!isCollapsed && (
                          <span className="animate-sidebar-mode truncate flex-1 min-w-0">{cat.name}</span>
                        )}
                      </button>
                    </Tooltip>
                    {!isCollapsed && (
                      <div className="animate-sidebar-mode flex items-center shrink-0">
                        <span
                          className={`text-[10px] font-mono font-semibold tabular-nums text-zinc-400 dark:text-zinc-500 ${
                            openLabelMenu?.cat.id === cat.id
                              ? "hidden"
                              : "group-hover:hidden group-focus-within:hidden"
                          }`}
                        >
                          {count}
                        </span>
                        <button
                          type="button"
                          data-sidebar-row-menu="true"
                          onClick={(e) => handleToggleLabelMenu(e, cat)}
                          aria-label={`${t("auth2fa.moreActions")}: ${cat.name}`}
                          aria-haspopup="menu"
                          aria-expanded={openLabelMenu?.cat.id === cat.id}
                          className={`${
                            openLabelMenu?.cat.id === cat.id
                              ? "inline-flex text-zinc-900 dark:text-zinc-100 bg-zinc-200/70 dark:bg-zinc-800"
                              : "hidden group-hover:inline-flex group-focus-within:inline-flex text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-200/60 dark:hover:bg-zinc-800"
                          } items-center justify-center p-1 -mr-1 rounded-md transition-colors cursor-pointer`}
                        >
                          <MoreVertical size={13} />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
                </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Actions */}
      <div className="flex flex-col gap-1 pt-2.5 border-t border-zinc-200 dark:border-zinc-800 w-full shrink-0">
        {!isCollapsed && (
          <div className="h-5 mb-0.5 px-2 flex items-center justify-between">
            <Tooltip
              content={isToolsCompact ? t("nav.toolsExpand") : t("nav.toolsCollapse")}
              placement="right"
            >
              <button
                type="button"
                onClick={toggleToolsCompact}
                aria-expanded={!isToolsCompact}
                className="animate-sidebar-mode flex items-center gap-1 min-w-0 flex-1 px-1 py-0.5 rounded-md text-[10px] font-semibold text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200 uppercase tracking-wider transition-colors cursor-pointer"
              >
                <ChevronDown
                  size={12}
                  className={`shrink-0 transition-transform duration-200 ${
                    isToolsCompact ? "-rotate-90" : "rotate-0"
                  }`}
                />
                <span className="truncate">{t("nav.tools")}</span>
              </button>
            </Tooltip>
          </div>
        )}

        <div
          aria-hidden={!(isToolsCompact && !isCollapsed)}
          inert={!(isToolsCompact && !isCollapsed) ? true : undefined}
          className={`grid transition-[grid-template-rows,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            isToolsCompact && !isCollapsed
              ? "grid-rows-[1fr] opacity-100"
              : "grid-rows-[0fr] opacity-0 pointer-events-none"
          }`}
        >
          <div className="overflow-hidden -mx-0.5 px-0.5 py-0.5">
          <div data-tools-compact-row="true" className="flex items-center gap-1 w-full pb-1">
            <Tooltip content={t("nav.authenticator")} placement="top">
              <button
                type="button"
                onClick={onOpenAuthenticator}
                aria-label={t("nav.authenticator")}
                aria-current={isAuthenticatorActive ? "page" : undefined}
                className={`flex-1 h-8 flex items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                  isAuthenticatorActive
                    ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white border-zinc-200 dark:border-zinc-700 shadow-xs"
                    : "bg-zinc-50 dark:bg-zinc-950 border-transparent text-zinc-500 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 hover:bg-zinc-200/60 dark:hover:bg-zinc-900"
                }`}
              >
                <ShieldCheck size={15} />
              </button>
            </Tooltip>

            <Tooltip content={t("nav.health")} placement="top">
              <button
                type="button"
                onClick={onOpenSecurityAudit}
                aria-label={t("nav.health")}
                aria-current={isSecurityAuditActive ? "page" : undefined}
                className={`flex-1 h-8 flex items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                  isSecurityAuditActive
                    ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white border-zinc-200 dark:border-zinc-700 shadow-xs"
                    : "bg-zinc-50 dark:bg-zinc-950 border-transparent text-zinc-500 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 hover:bg-zinc-200/60 dark:hover:bg-zinc-900"
                }`}
              >
                <ShieldAlert size={15} />
              </button>
            </Tooltip>

            <Tooltip content={t("gen.title")} placement="top">
              <button
                type="button"
                onClick={onOpenGenerator}
                aria-label={t("nav.generator")}
                aria-current={isGeneratorActive ? "page" : undefined}
                className={`flex-1 h-8 flex items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                  isGeneratorActive
                    ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white border-zinc-200 dark:border-zinc-700 shadow-xs"
                    : "bg-zinc-50 dark:bg-zinc-950 border-transparent text-zinc-500 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 hover:bg-zinc-200/60 dark:hover:bg-zinc-900"
                }`}
              >
                <Sparkles size={15} />
              </button>
            </Tooltip>

            <Tooltip content={t("nav.settings")} placement="top">
              <button
                type="button"
                onClick={onOpenSettings}
                aria-label={t("nav.settings")}
                aria-current={isSettingsActive ? "page" : undefined}
                className={`flex-1 h-8 flex items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                  isSettingsActive
                    ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white border-zinc-200 dark:border-zinc-700 shadow-xs"
                    : "bg-zinc-50 dark:bg-zinc-950 border-transparent text-zinc-500 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 hover:bg-zinc-200/60 dark:hover:bg-zinc-900"
                }`}
              >
                <Settings size={15} />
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
                placement="top"
              >
                <button
                  type="button"
                  onClick={onSyncNow}
                  disabled={isSyncing}
                  aria-label={t("sync.syncNowBtn")}
                  className="relative flex-1 h-8 flex items-center justify-center rounded-lg border border-transparent bg-zinc-50 dark:bg-zinc-950 text-zinc-500 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 hover:bg-zinc-200/60 dark:hover:bg-zinc-900 transition-colors cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw
                    size={14}
                    className={
                      isSyncing
                        ? "animate-spin text-sky-600 dark:text-sky-400"
                        : syncStatus.last_error
                        ? "text-rose-500"
                        : "text-emerald-600 dark:text-emerald-400"
                    }
                  />
                  {syncStatus.pending_changes > 0 && !isSyncing && (
                    <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-amber-500" />
                  )}
                </button>
              </Tooltip>
            )}
          </div>
          </div>
        </div>

        <div
          aria-hidden={isToolsCompact && !isCollapsed}
          inert={isToolsCompact && !isCollapsed ? true : undefined}
          className={`grid transition-[grid-template-rows,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            !isToolsCompact || isCollapsed
              ? "grid-rows-[1fr] opacity-100"
              : "grid-rows-[0fr] opacity-0 pointer-events-none"
          }`}
        >
          <div className="overflow-hidden -mx-0.5 px-0.5 py-0.5">
          <div className="flex flex-col gap-1">
        <Tooltip content={t("nav.authenticator")} placement="right" disabled={!isCollapsed}>
          <button
            type="button"
            onClick={onOpenAuthenticator}
            aria-label={isCollapsed ? t("nav.authenticator") : undefined}
            aria-current={isAuthenticatorActive ? "page" : undefined}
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
            aria-label={isCollapsed ? t("nav.health") : undefined}
            aria-current={isSecurityAuditActive ? "page" : undefined}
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
            aria-label={isCollapsed ? t("nav.generator") : undefined}
            aria-current={isGeneratorActive ? "page" : undefined}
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

        <Tooltip content={t("nav.settings")} placement="right" disabled={!isCollapsed}>
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label={isCollapsed ? t("nav.settings") : undefined}
            aria-current={isSettingsActive ? "page" : undefined}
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
              aria-label={isCollapsed ? t("sync.syncNowBtn") : undefined}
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
          </div>
          </div>
        </div>

        <Tooltip content={t("nav.lockVault")} shortcut="Ctrl+L" placement="right" disabled={!isCollapsed}>
          <button
            type="button"
            onClick={onLock}
            aria-label={isCollapsed ? t("nav.lockVault") : undefined}
            className="relative group spotlight-card spotlight-danger flex items-center justify-between h-9 w-full px-3 gap-2.5 min-w-0 rounded-xl text-xs font-medium border border-transparent hover:border-rose-300/80 dark:hover:border-rose-500/35 bg-zinc-50 dark:bg-zinc-950 text-zinc-600 dark:text-zinc-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 dark:hover:bg-rose-500/15 transition-colors duration-150 cursor-pointer"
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
      {openLabelMenu &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={labelMenuRef}
            role="menu"
            style={{
              position: "fixed",
              top: openLabelMenu.top,
              left: openLabelMenu.left,
              width: 156,
              transform: openLabelMenu.openUp ? "translateY(-100%)" : undefined,
            }}
            className="z-[90] p-1.5 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700/90 shadow-xl flex flex-col gap-0.5 text-left"
          >
            {onRenameCategory && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = openLabelMenu.cat;
                  setOpenLabelMenu(null);
                  onRenameCategory(target);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
              >
                <Pencil size={13} className="shrink-0 text-zinc-500 dark:text-zinc-400" />
                <span className="truncate">{t("cat.renameTooltip")}</span>
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const target = openLabelMenu.cat;
                setOpenLabelMenu(null);
                onDeleteCategory(target);
              }}
              className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
            >
              <Trash2 size={13} className="shrink-0 text-rose-500" />
              <span className="truncate">{t("cat.deleteTitle")}</span>
            </button>
          </div>,
          document.body
        )}
    </aside>
  );
};
