// ============================================================================
// File: EntryList.tsx
// Description: Searchable list pane rendering lightweight entry headers,
//              category icons, favorite indicators, and add entry trigger
//              styled with Neutral Monochromatic glassmorphism.
// ============================================================================

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Plus,
  Star,
  Layers,
  Trash2,
  ArrowUpDown,
  Check,
  CheckSquare,
  Square,
  RotateCcw,
} from "lucide-react";
import { CustomCategory, EntrySortBy, getEntryCategories, getEntryTemplate, isBuiltinTemplate, VaultEntryHeader } from "../../types";
import { getCategoryIcon } from "../common/categoryIcon";
import { LabelIcon } from "../common/LabelIcon";
import { getLabelStyle, LABEL_COLOR_TOKENS, useLabelStylesVersion } from "../../services/labelStyles";
import { SearchBar } from "../common/SearchBar";
import { useI18n } from "../../i18n";
import { useRubberBand } from "../../hooks/useRubberBand";
import { RubberBandGlowBars } from "../common/RubberBandGlowBars";
import { SpotlightBorder } from "../common/SpotlightBorder";
import { Select } from "../common/Select";
import { getTrashDaysLeft } from "../../utils/trash";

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
  afterSearch?: React.ReactNode;
  isTrashMode?: boolean;
  onEmptyTrash?: () => void;
  sortBy?: EntrySortBy;
  onSortChange?: (sort: EntrySortBy) => void;
  customCategories?: CustomCategory[];
  onBulkMoveCategory?: (ids: string[], category: string) => Promise<number>;
  onBulkSoftDelete?: (ids: string[]) => Promise<number>;
  onBulkRestore?: (ids: string[]) => Promise<number>;
}

let labelMeasureCtx: CanvasRenderingContext2D | null | undefined;

function measureLabelChipWidth(label: string): number {
  const CHROME_PX = 24; // 8px icon + 2px gap + 12px horizontal padding + 2px border
  const MAX_CHIP_PX = 84;
  if (labelMeasureCtx === undefined && typeof document !== "undefined") {
    try {
      const canvas = document.createElement("canvas");
      labelMeasureCtx = canvas.getContext("2d");
      if (labelMeasureCtx) {
        labelMeasureCtx.font = "500 9px system-ui, -apple-system, sans-serif";
      }
    } catch {
      labelMeasureCtx = null;
    }
  }
  const textPx = labelMeasureCtx
    ? Math.ceil(labelMeasureCtx.measureText(label).width)
    : Math.ceil(label.length * 5.6);
  return Math.min(MAX_CHIP_PX, CHROME_PX + textPx);
}

const EntryRowLabels: React.FC<{ labels: string[] }> = ({ labels }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [visibleCount, setVisibleCount] = useState<number>(labels.length);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container || labels.length === 0) {
      setVisibleCount(labels.length);
      return;
    }

    const compute = () => {
      const available = container.clientWidth;
      if (available <= 0) {
        setVisibleCount(labels.length);
        return;
      }
      const gap = 4;
      const badgeReserve = 26;
      let used = 0;
      let count = 0;

      for (let i = 0; i < labels.length; i += 1) {
        const w = measureLabelChipWidth(labels[i]);
        const needed = (count > 0 ? gap : 0) + w;
        const hasMoreAfter = i < labels.length - 1;
        const totalWithBadge = used + needed + (hasMoreAfter ? gap + badgeReserve : 0);
        if (totalWithBadge <= available) {
          used += needed;
          count += 1;
        } else {
          break;
        }
      }
      setVisibleCount(count);
    };

    compute();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(compute);
    ro.observe(container);
    return () => ro.disconnect();
  }, [labels]);

  if (labels.length === 0) return null;
  const shown = labels.slice(0, visibleCount);
  const hiddenCount = labels.length - shown.length;

  return (
    <div ref={containerRef} className="flex items-center gap-1 min-w-0 flex-1 overflow-hidden">
      {shown.map((lbl) => {
        const tokens = LABEL_COLOR_TOKENS[getLabelStyle(lbl).color];
        return (
          <span
            key={lbl}
            className={`inline-flex items-center gap-0.5 text-[9px] px-1.5 py-px rounded border font-medium shrink-0 max-w-[84px] ${tokens.chip}`}
          >
            <LabelIcon labelName={lbl} size={8} />
            <span className="truncate">{lbl}</span>
          </span>
        );
      })}
      {hiddenCount > 0 && (
        <span className="inline-flex items-center justify-center text-[9px] px-1.5 py-px rounded font-mono font-semibold shrink-0 bg-zinc-200/80 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300">
          +{hiddenCount}
        </span>
      )}
    </div>
  );
};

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
  afterSearch,
  isTrashMode = false,
  onEmptyTrash,
  sortBy = "favorites_first",
  onSortChange,
  customCategories = [],
  onBulkMoveCategory,
  onBulkSoftDelete,
  onBulkRestore,
}) => {
  const { t } = useI18n();
  useLabelStylesVersion();
  const widthStyle = typeof width === "number" ? `${width}px` : width;
  const [isSelectMode, setIsSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [moveTarget, setMoveTarget] = useState("");
  const [isBulkBusy, setIsBulkBusy] = useState(false);
  const [isMobileSortOpen, setIsMobileSortOpen] = useState(false);
  const bulkBusyRef = useRef(false);
  const mobileSortRef = useRef<HTMLDivElement | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressStartRef = useRef<{ x: number; y: number } | null>(null);
  const longPressTriggeredRef = useRef(false);

  const cancelEntryLongPress = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressStartRef.current = null;
  };

  useEffect(() => cancelEntryLongPress, []);

  const startEntryLongPress = (entryId: string, touch: React.Touch) => {
    if (!isMobile || !canBulk || isSelectMode) return;
    cancelEntryLongPress();
    longPressTriggeredRef.current = false;
    longPressStartRef.current = { x: touch.clientX, y: touch.clientY };
    longPressTimerRef.current = setTimeout(() => {
      longPressTriggeredRef.current = true;
      longPressTimerRef.current = null;
      setIsMobileSortOpen(false);
      setIsSelectMode(true);
      setSelectedIds([entryId]);
    }, 450);
  };

  useEffect(() => {
    if (!isMobileSortOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (mobileSortRef.current && !mobileSortRef.current.contains(e.target as Node)) {
        setIsMobileSortOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsMobileSortOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isMobileSortOpen]);

  useEffect(() => {
    setSelectedIds((prev) => prev.filter((id) => headers.some((h) => h.id === id)));
  }, [headers]);

  useEffect(() => {
    setIsSelectMode(false);
    setSelectedIds([]);
  }, [isTrashMode]);

  const toggleItemSelection = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleToggleSelectAll = () => {
    if (selectedIds.length === headers.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(headers.map((h) => h.id));
    }
  };

const VIRTUALIZE_THRESHOLD = 80;
const ESTIMATED_ROW_HEIGHT = 64;
const VIRTUAL_OVERSCAN = 12;

  const canBulk = Boolean(onBulkSoftDelete || onBulkMoveCategory || onBulkRestore);

  // Micro-Tension Bounce: shared zero-re-render physical spring at scroll boundaries
  const {
    scrollRef: scrollContainerRef,
    innerRef: innerListRef,
    startGlowRef: topTensionRef,
    endGlowRef: bottomTensionRef,
    handlers: rubberBandHandlers,
  } = useRubberBand({
    axis: "y",
    enableWheel: !isMobile,
    enableTouch: isMobile,
  });

  // Windowed virtualization for large vaults (80+ entries) — keeps 1,000–5,000+ card lists at 60fps
  const shouldVirtualize = headers.length >= VIRTUALIZE_THRESHOLD;
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(640);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el || !shouldVirtualize) return;
    const syncMetrics = () => {
      setViewportHeight(el.clientHeight > 0 ? el.clientHeight : 640);
      setScrollTop(el.scrollTop);
    };
    syncMetrics();
    const onScroll = () => setScrollTop(el.scrollTop);
    el.addEventListener("scroll", onScroll, { passive: true });
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(syncMetrics);
      ro.observe(el);
    }
    return () => {
      el.removeEventListener("scroll", onScroll);
      ro?.disconnect();
    };
  }, [scrollContainerRef, shouldVirtualize, headers.length]);

  const virtualStartIdx = shouldVirtualize
    ? Math.max(0, Math.floor(scrollTop / ESTIMATED_ROW_HEIGHT) - VIRTUAL_OVERSCAN)
    : 0;
  const virtualEndIdx = shouldVirtualize
    ? Math.min(
        headers.length,
        Math.ceil((scrollTop + viewportHeight) / ESTIMATED_ROW_HEIGHT) + VIRTUAL_OVERSCAN
      )
    : headers.length;
  const visibleHeaders = shouldVirtualize
    ? headers.slice(virtualStartIdx, virtualEndIdx)
    : headers;
  const topSpacerHeight = shouldVirtualize ? virtualStartIdx * ESTIMATED_ROW_HEIGHT : 0;
  const bottomSpacerHeight = shouldVirtualize
    ? Math.max(0, (headers.length - virtualEndIdx) * ESTIMATED_ROW_HEIGHT)
    : 0;

  return (
    <div
      style={{ width: widthStyle }}
      className="bg-zinc-50/60 dark:bg-zinc-950 border-r border-zinc-200 dark:border-zinc-800 flex flex-col h-full select-none text-left shrink-0 transition-[background-color,border-color] duration-150 overflow-hidden"
    >
      {/* Header & Search */}
      <div
        className={
          isMobile
            ? "relative z-30 px-3 pt-2.5 pb-1 bg-zinc-50 dark:bg-zinc-950 flex flex-col gap-2"
            : "h-[88px] shrink-0 px-3.5 justify-center border-b border-zinc-200 dark:border-zinc-800 bg-white/70 dark:bg-zinc-900/60 flex flex-col gap-2"
        }
      >
        {/* Header (Desktop only; mobile shows category counts via afterSearch chips) */}
        {!isMobile && (
          <div className="h-8 flex items-center justify-between gap-2 min-w-0">
            <span className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 truncate min-w-0">
              {isTrashMode
                ? t("trash.itemsCount", { count: headers.length })
                : t("list.itemsCount", { count: headers.length })}
            </span>
            {isTrashMode ? (
              headers.length > 0 && onEmptyTrash && (
                <button
                  type="button"
                  onClick={onEmptyTrash}
                  className="shrink-0 whitespace-nowrap flex items-center gap-1.5 bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 text-xs font-semibold px-2.5 py-1 rounded-xl transition-all duration-150 cursor-pointer active:scale-[0.98]"
                >
                  <Trash2 size={13} className="shrink-0" />
                  <span>{t("trash.emptyBtn")}</span>
                </button>
              )
            ) : (
              /* Shows [+ New Item] on Desktop when list is non-empty or during search */
              (headers.length > 0 || Boolean(searchQuery)) && (
                <button
                  type="button"
                  onClick={onAddNew}
                  className="shrink-0 whitespace-nowrap flex items-center gap-1.5 bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 text-xs font-semibold px-2.5 py-1 rounded-xl transition-all duration-150 cursor-pointer shadow-xs active:scale-[0.98]"
                >
                  <Plus size={14} className="shrink-0" />
                  <span>{t("list.newItem")}</span>
                  <kbd className="hidden sm:inline text-[9px] font-mono opacity-60 ml-0.5 font-normal">Ctrl+N</kbd>
                </button>
              )
            )}
          </div>
        )}

        {/* Search Input Box (with embedded Sort trigger on Mobile) */}
        <div ref={mobileSortRef} className="relative w-full">
          <SearchBar
            value={searchQuery}
            onChange={onSearchChange}
            placeholder={t("list.searchPlaceholder")}
            ariaLabel={t("list.searchAria")}
            clearAriaLabel={t("list.clearSearch")}
            inputRef={searchInputRef}
            isMobile={isMobile}
            shortcutHint="Ctrl+F"
            endSlot={
              isMobile && !isTrashMode && onSortChange ? (
                <button
                  type="button"
                  aria-label={t("sort.label")}
                  aria-haspopup="menu"
                  aria-expanded={isMobileSortOpen}
                  onClick={() => setIsMobileSortOpen((v) => !v)}
                  className={`touch-target relative w-7 h-7 rounded-lg flex items-center justify-center transition-colors cursor-pointer active:scale-95 ${
                    isMobileSortOpen
                      ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950"
                      : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-200/70 dark:hover:bg-zinc-800"
                  }`}
                >
                  <ArrowUpDown size={14} />
                  {sortBy !== "favorites_first" && !isMobileSortOpen && (
                    <span
                      aria-hidden="true"
                      className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-sky-500"
                    />
                  )}
                </button>
              ) : undefined
            }
          />

          {isMobile && isMobileSortOpen && !isTrashMode && onSortChange && (
            <div
              role="menu"
              aria-label={t("sort.label")}
              className="absolute right-0 top-[calc(100%+6px)] z-50 w-48 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 shadow-xl py-1 animate-pop-in"
            >
              {(
                [
                  { value: "favorites_first", label: t("sort.favoritesFirst") },
                  { value: "updated_desc", label: t("sort.updatedDesc") },
                  { value: "title_asc", label: t("sort.titleAsc") },
                  { value: "title_desc", label: t("sort.titleDesc") },
                ] as const
              ).map((opt) => {
                const isActive = sortBy === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="menuitemradio"
                    aria-checked={isActive}
                    onClick={() => {
                      onSortChange(opt.value);
                      setIsMobileSortOpen(false);
                    }}
                    className={`w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left text-xs transition-colors cursor-pointer ${
                      isActive
                        ? "font-semibold text-zinc-950 dark:text-white bg-zinc-100/80 dark:bg-zinc-800/80"
                        : "font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    }`}
                  >
                    <span className="truncate">{opt.label}</span>
                    {isActive && <Check size={14} className="shrink-0 text-zinc-900 dark:text-white" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {afterSearch}

      {/* Trash 30-day retention note */}
      {isTrashMode && headers.length > 0 && (
        <div className="px-3.5 py-2 border-b border-zinc-200/70 dark:border-zinc-800/70 bg-zinc-50/80 dark:bg-zinc-950/80 flex items-center gap-2 text-[11px] text-zinc-600 dark:text-zinc-400 shrink-0">
          <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
          <span className="truncate">{t("trash.emptySubtitle")}</span>
        </div>
      )}

      {/* Sort & Bulk Selection Toolbar (Desktop always; Mobile only while Select Mode is active) */}
      {((!isMobile && (onSortChange || (canBulk && headers.length > 0))) ||
        (isMobile && isSelectMode)) && (
        <div className={`px-3 ${isMobile ? "py-1.5" : "py-1.5"} border-b border-zinc-200/70 dark:border-zinc-800/70 bg-white/50 dark:bg-zinc-900/40 flex flex-col gap-1.5 shrink-0`}>
          {!isMobile && (
          <div className="flex items-center justify-between gap-2 min-w-0">
            {!isTrashMode && onSortChange ? (
              <div className="flex items-center gap-0.5 text-[11px] text-zinc-500 dark:text-zinc-400 min-w-0">
                <ArrowUpDown size={11} className="shrink-0" />
                <Select
                  ariaLabel={t("sort.label")}
                  value={sortBy}
                  onChange={(val) => onSortChange(val as EntrySortBy)}
                  size="xs"
                  variant="ghost"
                  menuMinWidth={165}
                  options={[
                    { value: "favorites_first", label: t("sort.favoritesFirst") },
                    { value: "updated_desc", label: t("sort.updatedDesc") },
                    { value: "title_asc", label: t("sort.titleAsc") },
                    { value: "title_desc", label: t("sort.titleDesc") },
                  ]}
                />
              </div>
            ) : (
              <span />
            )}

            {canBulk && headers.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setIsSelectMode((v) => !v);
                  setSelectedIds([]);
                }}
                className={`text-[11px] font-semibold rounded-lg transition-colors cursor-pointer px-2 py-0.5 ${
                  isSelectMode
                    ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950"
                    : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-white hover:bg-zinc-200/60 dark:hover:bg-zinc-800"
                }`}
              >
                {isSelectMode ? t("bulk.cancel") : t("bulk.select")}
              </button>
            )}
          </div>
          )}

          {isSelectMode && (
            <div className={`flex flex-wrap items-center justify-between gap-1.5 ${isMobile ? "" : "pt-1 border-t border-zinc-200/70 dark:border-zinc-800/70"}`}>
              <div className="flex items-center gap-1.5">
                {isMobile && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsSelectMode(false);
                      setSelectedIds([]);
                    }}
                    className="h-8 px-2.5 text-[11px] font-semibold rounded-lg bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 cursor-pointer"
                  >
                    {t("bulk.cancel")}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleToggleSelectAll}
                  className={`text-[10px] font-semibold rounded-lg bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-700 cursor-pointer ${
                    isMobile ? "h-8 px-2.5" : "px-2 py-1"
                  }`}
                >
                  {t("bulk.selectAll")}
                </button>
                <span className="text-[10px] font-mono text-zinc-500 dark:text-zinc-400">
                  {t("bulk.selectedCount", { count: selectedIds.length })}
                </span>
              </div>

              {selectedIds.length > 0 && (
                <div className="flex items-center gap-1.5">
                  {!isTrashMode && onBulkMoveCategory && (
                    <Select
                      ariaLabel={t("bulk.move")}
                      value={moveTarget}
                      placeholder={t("bulk.movePlaceholder")}
                      size={isMobile ? "sm" : "xs"}
                      align="right"
                      menuMinWidth={170}
                      onChange={async (target) => {
                        if (!target || bulkBusyRef.current) return;
                        bulkBusyRef.current = true;
                        setIsBulkBusy(true);
                        try {
                          await onBulkMoveCategory(selectedIds, target);
                          setMoveTarget("");
                          setSelectedIds([]);
                          setIsSelectMode(false);
                        } finally {
                          bulkBusyRef.current = false;
                          setIsBulkBusy(false);
                        }
                      }}
                      disabled={isBulkBusy}
                      options={[
                        { value: "login", label: t("cat.login"), group: t("cat.heading") },
                        { value: "card", label: t("cat.card"), group: t("cat.heading") },
                        { value: "note", label: t("cat.note"), group: t("cat.heading") },
                        { value: "identity", label: t("tpl.identity"), group: t("cat.heading") },
                        { value: "wifi", label: t("tpl.wifi"), group: t("cat.heading") },
                        { value: "ssh_key", label: t("tpl.sshKey"), group: t("cat.heading") },
                        { value: "bank", label: t("tpl.bank"), group: t("cat.heading") },
                        ...customCategories.map((c) => ({
                          value: c.name,
                          label: c.name,
                          icon: <LabelIcon labelName={c.name} size={11} />,
                          group: t("cat.customHeading"),
                        })),
                      ]}
                    />
                  )}

                  {isTrashMode && onBulkRestore ? (
                    <button
                      type="button"
                      disabled={isBulkBusy}
                      onClick={async () => {
                        if (bulkBusyRef.current) return;
                        bulkBusyRef.current = true;
                        setIsBulkBusy(true);
                        try {
                          await onBulkRestore(selectedIds);
                          setSelectedIds([]);
                          setIsSelectMode(false);
                        } finally {
                          bulkBusyRef.current = false;
                          setIsBulkBusy(false);
                        }
                      }}
                      className={`flex items-center gap-1 rounded-lg text-[10px] font-semibold bg-zinc-100 dark:bg-zinc-800 text-zinc-800 dark:text-zinc-200 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-200 dark:hover:bg-zinc-700 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                        isMobile ? "h-8 px-2.5" : "px-2 py-1"
                      }`}
                    >
                      <RotateCcw size={11} className="text-emerald-600 dark:text-emerald-400" />
                      <span>{t("bulk.restore")}</span>
                    </button>
                  ) : (
                    !isTrashMode &&
                    onBulkSoftDelete && (
                      <button
                        type="button"
                        disabled={isBulkBusy}
                        onClick={async () => {
                          if (bulkBusyRef.current) return;
                          bulkBusyRef.current = true;
                          setIsBulkBusy(true);
                          try {
                            await onBulkSoftDelete(selectedIds);
                            setSelectedIds([]);
                            setIsSelectMode(false);
                          } finally {
                            bulkBusyRef.current = false;
                            setIsBulkBusy(false);
                          }
                        }}
                        className={`flex items-center gap-1 rounded-lg text-[10px] font-semibold bg-rose-500/15 text-rose-600 dark:text-rose-400 hover:bg-rose-500/25 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                          isMobile ? "h-8 px-2.5" : "px-2 py-1"
                        }`}
                      >
                        <Trash2 size={11} />
                        <span>{t("bulk.delete")}</span>
                      </button>
                    )
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Scroll Viewport Container with Boundary Vignettes */}
      <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden border-b border-zinc-200/50 dark:border-zinc-800/50">
        <RubberBandGlowBars
          axis="y"
          startRef={topTensionRef}
          endRef={bottomTensionRef}
          startTestId="top-tension-glow"
          endTestId="bottom-tension-glow"
        />

        {/* Item List Scroll Area */}
        <div
          ref={scrollContainerRef}
          data-testid="entry-list-scroll"
          {...rubberBandHandlers}
          className="flex-1 overflow-y-auto overscroll-y-contain p-2.5 flex flex-col gap-1.5"
        >
          <div
            ref={innerListRef}
            data-testid="entry-list-inner"
            role={headers.length > 0 ? "listbox" : undefined}
            aria-label={headers.length > 0 ? t("nav.vault") : undefined}
            className={`flex flex-col gap-1.5 transition-transform duration-150 ease-out will-change-transform ${
              isMobile ? "pb-24" : ""
            }`}
          >
            {isLoading && headers.length === 0 ? null : headers.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 px-4 text-center text-zinc-500 dark:text-zinc-400 select-none">
                {searchQuery ? (
                  <>
                    <p className="text-xs font-medium text-zinc-700 dark:text-zinc-300">{t("list.noMatch")}</p>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1">
                      {t("list.tryAnother")}{" "}
                      <button
                        type="button"
                        onClick={() => onSearchChange("")}
                        className="underline text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white cursor-pointer font-medium"
                      >
                        {t("list.clearSearchInline")}
                      </button>
                    </p>
                  </>
                ) : isTrashMode ? (
                  <>
                    <div className="w-10 h-10 rounded-2xl bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 flex items-center justify-center text-zinc-500 dark:text-zinc-400 mb-2 shadow-xs">
                      <Trash2 size={18} />
                    </div>
                    <p className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                      {t("trash.emptyTitle")}
                    </p>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 max-w-[200px] leading-relaxed">
                      {t("trash.emptySubtitle")}
                    </p>
                  </>
                ) : (
                  <>
                    <div className="w-10 h-10 rounded-2xl bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 flex items-center justify-center text-zinc-500 dark:text-zinc-400 mb-2 shadow-xs">
                      <Layers size={18} />
                    </div>
                    <p className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">{t("list.emptyTitle")}</p>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 max-w-[180px] leading-relaxed">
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
              <>
                {topSpacerHeight > 0 && (
                  <div
                    aria-hidden="true"
                    data-testid="virtual-top-spacer"
                    style={{ height: `${topSpacerHeight}px`, flexShrink: 0 }}
                  />
                )}
                {visibleHeaders.map((item, visibleIdx) => {
                  const isSelected = isSelectMode ? selectedIds.includes(item.id) : item.id === selectedId;
                  return (
                    <div
                      key={item.id}
                      role="option"
                      tabIndex={0}
                      aria-selected={isSelected}
                      onTouchStart={(e) => {
                        if (e.touches[0]) {
                          startEntryLongPress(item.id, e.touches[0]);
                        }
                      }}
                      onTouchMove={(e) => {
                        const start = longPressStartRef.current;
                        const touch = e.touches[0];
                        if (start && touch) {
                          const dx = Math.abs(touch.clientX - start.x);
                          const dy = Math.abs(touch.clientY - start.y);
                          if (dx > 10 || dy > 10) {
                            cancelEntryLongPress();
                          }
                        }
                      }}
                      onTouchEnd={cancelEntryLongPress}
                      onTouchCancel={cancelEntryLongPress}
                      onClick={() => {
                        if (longPressTriggeredRef.current) {
                          longPressTriggeredRef.current = false;
                          return;
                        }
                        if (isSelectMode) {
                          toggleItemSelection(item.id);
                        } else {
                          onSelectId(item.id);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          if (isSelectMode) {
                            toggleItemSelection(item.id);
                          } else {
                            onSelectId(item.id);
                          }
                        } else if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Home" || e.key === "End") {
                          const options = innerListRef.current?.querySelectorAll<HTMLElement>('[role="option"]');
                          if (!options || options.length === 0) return;
                          e.preventDefault();
                          const nextIdx =
                            e.key === "ArrowDown"
                              ? Math.min(visibleIdx + 1, options.length - 1)
                              : e.key === "ArrowUp"
                              ? Math.max(visibleIdx - 1, 0)
                              : e.key === "Home"
                              ? 0
                              : options.length - 1;
                          options[nextIdx]?.focus();
                        }
                      }}
                      className={`relative group spotlight-card flex items-center justify-between p-2.5 sm:p-3 rounded-2xl cursor-pointer transition-all duration-150 border active:scale-[0.99] ${
                        isSelected
                          ? "bg-zinc-100 dark:bg-zinc-800 text-zinc-950 dark:text-white border-zinc-300 dark:border-zinc-600 shadow-sm ring-1 ring-zinc-300/40 dark:ring-zinc-600/50 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                          : "bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800/60 border-zinc-200/90 dark:border-zinc-800/90 hover:border-zinc-300 dark:hover:border-zinc-700 text-zinc-600 dark:text-zinc-400 shadow-xs dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.03)]"
                      }`}
                    >
                      <SpotlightBorder radius={16} />
                      <div className="flex items-center gap-3 min-w-0 flex-1 overflow-hidden">
                        {isSelectMode && (
                          <span className="shrink-0 text-zinc-700 dark:text-zinc-200">
                            {isSelected ? <CheckSquare size={16} /> : <Square size={16} className="text-zinc-400 dark:text-zinc-500" />}
                          </span>
                        )}
                        <div
                          className={`w-8 h-8 rounded-xl border flex items-center justify-center shrink-0 transition-colors ${
                            isSelected
                              ? "bg-zinc-900 dark:bg-zinc-700 border-zinc-900 dark:border-zinc-600 text-white dark:text-zinc-100 shadow-xs"
                              : "bg-zinc-100 dark:bg-zinc-800 border-zinc-200/70 dark:border-zinc-700/60 text-zinc-500 dark:text-zinc-400 group-hover:text-zinc-950 dark:group-hover:text-zinc-100 group-hover:border-zinc-300 dark:group-hover:border-zinc-600"
                          }`}
                        >
                          {getCategoryIcon(getEntryTemplate(item))}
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
                          <div className="flex items-center gap-1.5 min-w-0 overflow-hidden">
                            <span className="text-[10px] text-zinc-500 dark:text-zinc-400 font-medium capitalize truncate shrink-0">
                              {getEntryTemplate(item)}
                            </span>
                            <EntryRowLabels
                              labels={getEntryCategories(item).filter((c) => !isBuiltinTemplate(c))}
                            />
                          </div>
                        </div>
                      </div>

                      {isTrashMode ? (
                        <span className="shrink-0 ml-2 text-[10px] font-mono font-medium text-amber-600 dark:text-amber-400 tabular-nums">
                          {t("trash.daysLeft", { days: getTrashDaysLeft(item.deleted_at) })}
                        </span>
                      ) : (
                        item.is_favorite && (
                          <Star size={13} className="text-amber-500 dark:text-amber-400 fill-current shrink-0 ml-2" />
                        )
                      )}
                    </div>
                  );
                })}
                {bottomSpacerHeight > 0 && (
                  <div
                    aria-hidden="true"
                    data-testid="virtual-bottom-spacer"
                    style={{ height: `${bottomSpacerHeight}px`, flexShrink: 0 }}
                  />
                )}
              </>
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
      </div>
    </div>
  );
};
