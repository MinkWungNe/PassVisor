// ============================================================================
// File: EntryList.tsx
// Description: Searchable list pane rendering lightweight entry headers,
//              category icons, favorite indicators, and add entry trigger
//              styled with Neutral Monochromatic glassmorphism.
// ============================================================================

import React, { useEffect, useRef } from "react";
import {
  Search,
  Plus,
  Star,
  Layers,
  X,
} from "lucide-react";
import { VaultEntryHeader } from "../../types";
import { EntryListSkeleton } from "../common/Skeleton";
import { getCategoryIcon } from "../common/categoryIcon";
import { useI18n } from "../../i18n";
import { Tooltip } from "../common/Tooltip";

export interface EntryListProps {
  headers: VaultEntryHeader[];
  selectedId: string | null;
  onSelectId: (id: string) => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  onAddNew: () => void;
  isLoading: boolean;
  searchInputRef?: React.RefObject<HTMLInputElement | null>;
  width?: number | string;
  isMobile?: boolean;
}

// ----------------------------------------------------------------------------
// 1. EntryList
// - Displays instant search input and scrollable list of vault item summaries.
//
// Args:
//   - headers: Unencrypted entry header summaries.
//   - selectedId: Currently inspected item ID.
//   - onSelectId: Callback selecting an item to inspect.
//   - searchQuery: Search filter text.
//   - onSearchChange: Callback updating search filter.
//   - onAddNew: Callback launching new card modal.
//   - isLoading: Flag reflecting database query work.
//   - searchInputRef: Ref attached to search input box for shortcut focus.
//   - width: Dynamic panel width in pixels or percentage/string.
//   - isMobile: Responsive flag adapting headers and scroll padding for mobile.
//
// Return:
//   - JSX.Element: Header list column layout.
// ----------------------------------------------------------------------------
export const EntryList: React.FC<EntryListProps> = ({
  headers,
  selectedId,
  onSelectId,
  searchQuery,
  onSearchChange,
  onAddNew,
  isLoading,
  searchInputRef,
  width = 320,
  isMobile = false,
}) => {
  const { t } = useI18n();
  const widthStyle = typeof width === "number" ? `${width}px` : width;

  // Micro-Tension Bounce: zero-re-render physical spring at scroll boundaries
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const innerListRef = useRef<HTMLDivElement>(null);
  const topTensionRef = useRef<HTMLDivElement>(null);
  const bottomTensionRef = useRef<HTMLDivElement>(null);
  const bounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const resetTensionBar = (bar: HTMLDivElement | null) => {
    if (!bar) return;
    bar.style.opacity = "0";
    bar.style.transform = "scaleX(0.7)";
  };

  const resetAllBounce = () => {
    if (bounceTimerRef.current) {
      clearTimeout(bounceTimerRef.current);
      bounceTimerRef.current = null;
    }
    if (innerListRef.current) {
      innerListRef.current.style.transform = "translateY(0px)";
    }
    resetTensionBar(topTensionRef.current);
    resetTensionBar(bottomTensionRef.current);
  };

  useEffect(() => {
    return () => {
      if (bounceTimerRef.current) {
        clearTimeout(bounceTimerRef.current);
        bounceTimerRef.current = null;
      }
    };
  }, []);

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (isMobile) return;
    const el = scrollContainerRef.current;
    const inner = innerListRef.current;
    if (!el || !inner) return;

    // Support Windows DPI fractional pixels (use 4px tolerance)
    const isAtTop = el.scrollTop <= 2 && e.deltaY < 0;
    const isAtBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 4 && e.deltaY > 0;

    if (isAtTop || isAtBottom) {
      const pull = Math.min(16, Math.max(5, Math.abs(e.deltaY) * 0.15));
      resetTensionBar(isAtTop ? bottomTensionRef.current : topTensionRef.current);

      inner.style.transform = `translateY(${isAtTop ? pull : -pull}px)`;
      const activeBar = isAtTop ? topTensionRef.current : bottomTensionRef.current;
      if (activeBar) {
        activeBar.style.opacity = "1";
        activeBar.style.transform = `scaleX(${Math.min(0.92, 0.7 + (pull / 16) * 0.22)})`;
      }

      if (bounceTimerRef.current) clearTimeout(bounceTimerRef.current);
      bounceTimerRef.current = setTimeout(resetAllBounce, 300);
    } else if (bounceTimerRef.current) {
      resetAllBounce();
    }
  };

  return (
    <div
      style={{ width: widthStyle }}
      className="bg-zinc-50/60 dark:bg-zinc-950 border-r border-zinc-200 dark:border-zinc-800 flex flex-col h-full select-none text-left shrink-0 transition-[background-color,border-color] duration-150 overflow-hidden"
    >
      {/* Header & Search */}
      <div className="p-3.5 border-b border-zinc-200 dark:border-zinc-800 bg-white/70 dark:bg-zinc-900/60 flex flex-col gap-2.5">
        {/* Header (fixed height h-8 so empty vs populated state never shifts header layout) */}
        <div className="h-8 flex items-center justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
            {t("list.itemsCount", { count: headers.length })}
          </span>
          {/* Shows [+ New Item] on Desktop only when list is non-empty to avoid duplicate buttons during empty states */}
          {!isMobile && headers.length > 0 && (
            <button
              type="button"
              onClick={onAddNew}
              className="flex items-center gap-1.5 bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 text-xs font-semibold px-2.5 py-1 rounded-xl transition-all duration-150 cursor-pointer shadow-xs active:scale-[0.98]"
            >
              <Plus size={14} />
              <span>{t("list.newItem")}</span>
              <kbd className="text-[9px] font-mono opacity-60 ml-0.5 font-normal">Ctrl+N</kbd>
            </button>
          )}
        </div>

        {/* Search Input Box */}
        <div className="spotlight-card [--glow-size:200px] relative flex items-center rounded-xl">
          <Search
            size={14}
            className="absolute left-3 text-zinc-400 dark:text-zinc-500 pointer-events-none"
          />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={t("list.searchPlaceholder")}
            aria-label={t("list.searchAria")}
            className="w-full bg-zinc-100/80 dark:bg-zinc-900/90 border border-zinc-200/90 dark:border-zinc-800 rounded-xl pl-9 pr-16 py-1.5 text-xs text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-500 focus:outline-none focus:border-zinc-400 dark:focus:border-zinc-700 transition-colors shadow-xs"
          />
          {searchQuery ? (
            <Tooltip content={t("list.clearSearch")} placement="top">
              <button
                type="button"
                onClick={() => onSearchChange("")}
                aria-label={t("list.clearSearch")}
                className="absolute right-2 p-1 rounded-md text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 cursor-pointer transition-colors"
              >
                <X size={13} />
              </button>
            </Tooltip>
          ) : (
            <kbd className="absolute right-3 text-[10px] font-mono text-zinc-400 dark:text-zinc-500 pointer-events-none select-none">
              Ctrl+F
            </kbd>
          )}
        </div>
      </div>

      {/* Scroll Viewport Container with Boundary Vignettes */}
      <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden border-b border-zinc-200/50 dark:border-zinc-800/50">
        {/* Top Tension Glow Bar */}
        <div
          ref={topTensionRef}
          data-testid="top-tension-glow"
          className="absolute top-0 inset-x-0 h-2.5 pointer-events-none z-30 opacity-0 scale-x-[0.7] transition-all duration-300 ease-out flex items-center justify-center"
        >
          {/* Ambient diffuse glow layer */}
          <div className="absolute inset-x-0 h-3 rounded-full bg-gradient-to-r from-zinc-800/0 via-zinc-500/25 to-zinc-800/0 dark:from-white/0 dark:via-white/35 dark:to-white/0 blur-[2px]" />
          {/* Pure core beam with zero-black alpha gradient */}
          <div className="relative w-full h-[2.5px] rounded-full bg-gradient-to-r from-zinc-800/0 via-zinc-700 to-zinc-800/0 dark:from-white/0 dark:via-white dark:to-white/0 shadow-[0_0_10px_rgba(0,0,0,0.2)] dark:shadow-[0_0_16px_rgba(255,255,255,0.95)]" />
        </div>

        {/* Item List Scroll Area */}
        <div
          ref={scrollContainerRef}
          data-testid="entry-list-scroll"
          onWheel={handleWheel}
          className={`flex-1 overflow-y-auto p-2.5 flex flex-col gap-1.5 ${
            isMobile ? "pb-28" : ""
          }`}
        >
          <div
            ref={innerListRef}
            className="flex flex-col gap-1.5 transition-transform duration-150 ease-out will-change-transform"
          >
            {isLoading && headers.length === 0 ? (
              <EntryListSkeleton />
            ) : headers.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 px-4 text-center text-zinc-500 select-none">
                {searchQuery ? (
                  <>
                    <p className="text-xs font-medium text-zinc-700 dark:text-zinc-300">{t("list.noMatch")}</p>
                    <p className="text-[11px] text-zinc-500 mt-1">
                      {t("list.tryAnother")}{" "}
                      <button
                        type="button"
                        onClick={() => onSearchChange("")}
                        className="underline text-zinc-700 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-white cursor-pointer font-medium"
                      >
                        {t("list.clearSearchInline")}
                      </button>
                    </p>
                  </>
                ) : (
                  <>
                    <div className="w-10 h-10 rounded-2xl bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 flex items-center justify-center text-zinc-500 dark:text-zinc-400 mb-2 shadow-xs">
                      <Layers size={18} />
                    </div>
                    <p className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">{t("list.emptyTitle")}</p>
                    <p className="text-[11px] text-zinc-500 mt-0.5 max-w-[180px] leading-relaxed">
                      {t("list.emptySubtitle")}
                    </p>
                    <button
                      type="button"
                      onClick={onAddNew}
                      className="mt-3 text-xs font-semibold px-3 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 shadow-xs cursor-pointer transition-colors"
                    >
                      {t("list.createFirst")}
                    </button>
                  </>
                )}
              </div>
            ) : (
              headers.map((item) => {
                const isSelected = item.id === selectedId;
                return (
                  <div
                    key={item.id}
                    onClick={() => onSelectId(item.id)}
                    className={`group spotlight-card flex items-center justify-between p-2.5 sm:p-3 rounded-2xl cursor-pointer transition-all duration-150 border ${
                      isSelected
                        ? "bg-zinc-100 dark:bg-zinc-800 text-zinc-950 dark:text-white border-zinc-300 dark:border-zinc-600 shadow-sm ring-1 ring-zinc-300/40 dark:ring-zinc-600/50 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                        : "bg-white dark:bg-zinc-900 border-zinc-200/90 dark:border-zinc-800/90 text-zinc-600 dark:text-zinc-400 shadow-xs dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] hover:border-zinc-300 dark:hover:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800/60 active:scale-[0.99]"
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1 overflow-hidden">
                      <div
                        className={`w-8 h-8 rounded-xl border flex items-center justify-center shrink-0 transition-colors ${
                          isSelected
                            ? "bg-zinc-900 dark:bg-zinc-700 border-zinc-900 dark:border-zinc-600 text-white dark:text-zinc-100 shadow-xs"
                            : "bg-zinc-100 dark:bg-zinc-800 border-zinc-200/70 dark:border-zinc-700/60 text-zinc-500 dark:text-zinc-400 group-hover:text-zinc-950 dark:group-hover:text-zinc-100 group-hover:border-zinc-300 dark:group-hover:border-zinc-600"
                        }`}
                      >
                        {getCategoryIcon(item.category)}
                      </div>
                      <div className="flex flex-col min-w-0 flex-1 overflow-hidden">
                        <span
                          className={`text-xs truncate block w-full ${
                            isSelected
                              ? "text-zinc-950 dark:text-white font-semibold"
                              : "text-zinc-800 dark:text-zinc-200 group-hover:text-zinc-950 dark:group-hover:text-white font-medium"
                          }`}
                        >
                          {item.title}
                        </span>
                        <span className="text-[10px] text-zinc-500 dark:text-zinc-400 font-medium capitalize truncate block w-full">
                          {item.category}
                        </span>
                      </div>
                    </div>

                    {item.is_favorite && (
                      <Star size={13} className="text-amber-500 dark:text-amber-400 fill-current shrink-0 ml-2" />
                    )}
                  </div>
                );
              })
            )}

            {/* End of Vault Terminal Indicator */}
            {headers.length > 0 && !isLoading && (
              <div className="pt-5 pb-3 px-3 flex items-center justify-center gap-3 select-none">
                <div className="h-px flex-1 bg-gradient-to-r from-transparent via-zinc-300 dark:via-zinc-700 to-zinc-300 dark:to-zinc-800" />
                <span className="text-[10px] uppercase font-mono tracking-wider font-semibold text-zinc-400 dark:text-zinc-500 shrink-0 flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-zinc-300 dark:bg-zinc-700" />
                  {t("list.endOfVault")}
                </span>
                <div className="h-px flex-1 bg-gradient-to-l from-transparent via-zinc-300 dark:via-zinc-700 to-zinc-300 dark:to-zinc-800" />
              </div>
            )}
          </div>
        </div>

        {/* Bottom Tension Glow Bar */}
        <div
          ref={bottomTensionRef}
          data-testid="bottom-tension-glow"
          className="absolute bottom-0 inset-x-0 h-2.5 pointer-events-none z-30 opacity-0 scale-x-[0.7] transition-all duration-300 ease-out flex items-center justify-center"
        >
          {/* Ambient diffuse glow layer */}
          <div className="absolute inset-x-0 h-3 rounded-full bg-gradient-to-r from-zinc-800/0 via-zinc-500/25 to-zinc-800/0 dark:from-white/0 dark:via-white/35 dark:to-white/0 blur-[2px]" />
          {/* Pure core beam with zero-black alpha gradient */}
          <div className="relative w-full h-[2.5px] rounded-full bg-gradient-to-r from-zinc-800/0 via-zinc-700 to-zinc-800/0 dark:from-white/0 dark:via-white dark:to-white/0 shadow-[0_0_10px_rgba(0,0,0,0.2)] dark:shadow-[0_0_16px_rgba(255,255,255,0.95)]" />
        </div>
      </div>
    </div>
  );
};
