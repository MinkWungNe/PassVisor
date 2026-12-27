// ============================================================================
// File: useDesktopSplitters.ts
// Description: Desktop 3-column resize splitter hook managing sidebar collapse
//              snapping, entry list resizing, and cursor glow tracking.
// ============================================================================

import React, { useEffect, useRef, useState } from "react";

// ----------------------------------------------------------------------------
// 1. updateSplitterY
// - Updates the `--mouse-y` CSS variable on a splitter element for cursor glow.
//
// Args:
//   - el: Target splitter DOM element.
//   - clientY: Pointer vertical coordinate in viewport pixels.
//
// Return:
//   - void
// ----------------------------------------------------------------------------
function updateSplitterY(el: HTMLDivElement | null, clientY: number) {
  if (!el) return;
  const rect = el.getBoundingClientRect();
  el.style.setProperty("--mouse-y", `${clientY - rect.top}px`);
}

const SIDEBAR_WIDTH_KEY = "pv_desktop_sidebar_width";
const LIST_WIDTH_KEY = "pv_desktop_list_width";
const DEFAULT_SIDEBAR_WIDTH = 224;
const DEFAULT_LIST_WIDTH = 320;
const COLLAPSED_SIDEBAR_WIDTH = 64;
const MIN_EXPANDED_SIDEBAR = 160;
const MAX_SIDEBAR_WIDTH = 340;
const MIN_LIST_WIDTH = 230;
const MAX_LIST_WIDTH = 480;
const MIN_DETAIL_WIDTH = 420;

function readStoredWidth(key: string, fallback: number): number {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function writeStoredWidth(key: string, value: number): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, String(Math.round(value)));
  } catch {
    // ignore storage errors
  }
}

function clampColumnWidths(
  sidebar: number,
  list: number,
  viewportWidth: number
): { sidebar: number; list: number } {
  let nextSidebar =
    sidebar < 140
      ? COLLAPSED_SIDEBAR_WIDTH
      : Math.min(Math.max(sidebar, MIN_EXPANDED_SIDEBAR), MAX_SIDEBAR_WIDTH);
  let nextList = Math.min(Math.max(list, MIN_LIST_WIDTH), MAX_LIST_WIDTH);

  if (viewportWidth > 0) {
    const maxCombined = Math.max(
      COLLAPSED_SIDEBAR_WIDTH + MIN_LIST_WIDTH,
      viewportWidth - MIN_DETAIL_WIDTH
    );
    if (nextSidebar + nextList > maxCombined) {
      // First shrink list down to MIN_LIST_WIDTH
      nextList = Math.max(MIN_LIST_WIDTH, maxCombined - nextSidebar);
      // If still tight, shrink or collapse sidebar
      if (nextSidebar + nextList > maxCombined) {
        const remainingForSidebar = maxCombined - nextList;
        nextSidebar =
          remainingForSidebar < MIN_EXPANDED_SIDEBAR
            ? COLLAPSED_SIDEBAR_WIDTH
            : Math.min(remainingForSidebar, MAX_SIDEBAR_WIDTH);
      }
    }
  }

  return { sidebar: nextSidebar, list: nextList };
}

export interface DesktopSplittersState {
  sidebarWidth: number;
  entryListWidth: number;
  isSnappingSidebar: boolean;
  isResizingSidebar: boolean;
  isResizingList: boolean;
  sidebarSplitterRef: React.RefObject<HTMLDivElement | null>;
  listSplitterRef: React.RefObject<HTMLDivElement | null>;
  startSidebarResize: (e: React.MouseEvent<HTMLDivElement>) => void;
  startListResize: (e: React.MouseEvent<HTMLDivElement>) => void;
  resetSidebarWidth: () => void;
  resetListWidth: () => void;
  nudgeSidebarWidth: (delta: number) => void;
  nudgeListWidth: (delta: number) => void;
}

// ----------------------------------------------------------------------------
// 2. useDesktopSplitters
// - Manages resizable sidebar and entry-list widths with collapse snapping,
//   viewport clamping, localStorage persistence, and keyboard nudging.
//
// Args:
//   - None.
//
// Return:
//   - DesktopSplittersState: Column widths, resize flags, refs, and handlers.
// ----------------------------------------------------------------------------
export function useDesktopSplitters(): DesktopSplittersState {
  const initialWidths = clampColumnWidths(
    readStoredWidth(SIDEBAR_WIDTH_KEY, DEFAULT_SIDEBAR_WIDTH),
    readStoredWidth(LIST_WIDTH_KEY, DEFAULT_LIST_WIDTH),
    typeof window !== "undefined" ? window.innerWidth : 1280
  );

  const [sidebarWidth, setSidebarWidth] = useState<number>(initialWidths.sidebar);
  const sidebarWidthRef = useRef<number>(sidebarWidth);
  sidebarWidthRef.current = sidebarWidth;
  const [isSnappingSidebar, setIsSnappingSidebar] = useState<boolean>(false);
  const sidebarSnapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [entryListWidth, setEntryListWidth] = useState<number>(initialWidths.list);
  const entryListWidthRef = useRef<number>(entryListWidth);
  entryListWidthRef.current = entryListWidth;
  const [isResizingSidebar, setIsResizingSidebar] = useState<boolean>(false);
  const [isResizingList, setIsResizingList] = useState<boolean>(false);
  const sidebarSplitterRef = useRef<HTMLDivElement>(null);
  const listSplitterRef = useRef<HTMLDivElement>(null);

  const triggerSnapAnimation = () => {
    setIsSnappingSidebar(true);
    if (sidebarSnapTimerRef.current) clearTimeout(sidebarSnapTimerRef.current);
    sidebarSnapTimerRef.current = setTimeout(() => {
      setIsSnappingSidebar(false);
      sidebarSnapTimerRef.current = null;
    }, 220);
  };

  useEffect(() => {
    return () => {
      if (sidebarSnapTimerRef.current) {
        clearTimeout(sidebarSnapTimerRef.current);
        sidebarSnapTimerRef.current = null;
      }
    };
  }, []);

  // Re-clamp columns whenever the window resizes so EntryDetail never crushes.
  useEffect(() => {
    const handleWindowResize = () => {
      const clamped = clampColumnWidths(
        sidebarWidthRef.current,
        entryListWidthRef.current,
        window.innerWidth
      );
      if (clamped.sidebar !== sidebarWidthRef.current) {
        sidebarWidthRef.current = clamped.sidebar;
        setSidebarWidth(clamped.sidebar);
      }
      if (clamped.list !== entryListWidthRef.current) {
        entryListWidthRef.current = clamped.list;
        setEntryListWidth(clamped.list);
      }
    };

    window.addEventListener("resize", handleWindowResize);
    return () => window.removeEventListener("resize", handleWindowResize);
  }, []);

  useEffect(() => {
    if (!isResizingSidebar && !isResizingList) return;

    const handleMouseMove = (e: MouseEvent) => {
      if (isResizingSidebar) {
        updateSplitterY(sidebarSplitterRef.current, e.clientY);
        const clamped = clampColumnWidths(
          e.clientX,
          entryListWidthRef.current,
          window.innerWidth
        );
        const wasCollapsed = sidebarWidthRef.current < 100;
        const willCollapse = clamped.sidebar < 100;
        if (wasCollapsed !== willCollapse) {
          triggerSnapAnimation();
        }
        sidebarWidthRef.current = clamped.sidebar;
        setSidebarWidth(clamped.sidebar);
        if (clamped.list !== entryListWidthRef.current) {
          entryListWidthRef.current = clamped.list;
          setEntryListWidth(clamped.list);
        }
      } else if (isResizingList) {
        updateSplitterY(listSplitterRef.current, e.clientY);
        const rawList = e.clientX - sidebarWidthRef.current;
        const maxAllowedList = Math.max(
          MIN_LIST_WIDTH,
          Math.min(MAX_LIST_WIDTH, window.innerWidth - sidebarWidthRef.current - MIN_DETAIL_WIDTH)
        );
        const newWidth = Math.min(Math.max(rawList, MIN_LIST_WIDTH), maxAllowedList);
        entryListWidthRef.current = newWidth;
        setEntryListWidth(newWidth);
      }
    };

    const handleMouseUp = () => {
      writeStoredWidth(SIDEBAR_WIDTH_KEY, sidebarWidthRef.current);
      writeStoredWidth(LIST_WIDTH_KEY, entryListWidthRef.current);
      setIsResizingSidebar(false);
      setIsResizingList(false);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };

    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
  }, [isResizingSidebar, isResizingList]);

  const startSidebarResize = (e: React.MouseEvent<HTMLDivElement>) => {
    updateSplitterY(sidebarSplitterRef.current, e.clientY);
    setIsResizingSidebar(true);
  };

  const startListResize = (e: React.MouseEvent<HTMLDivElement>) => {
    updateSplitterY(listSplitterRef.current, e.clientY);
    setIsResizingList(true);
  };

  const resetSidebarWidth = () => {
    const clamped = clampColumnWidths(
      DEFAULT_SIDEBAR_WIDTH,
      entryListWidthRef.current,
      window.innerWidth
    );
    if ((sidebarWidthRef.current < 100) !== (clamped.sidebar < 100)) {
      triggerSnapAnimation();
    }
    sidebarWidthRef.current = clamped.sidebar;
    setSidebarWidth(clamped.sidebar);
    writeStoredWidth(SIDEBAR_WIDTH_KEY, clamped.sidebar);
  };

  const resetListWidth = () => {
    const clamped = clampColumnWidths(
      sidebarWidthRef.current,
      DEFAULT_LIST_WIDTH,
      window.innerWidth
    );
    entryListWidthRef.current = clamped.list;
    setEntryListWidth(clamped.list);
    writeStoredWidth(LIST_WIDTH_KEY, clamped.list);
  };

  const nudgeSidebarWidth = (delta: number) => {
    const base =
      sidebarWidthRef.current < 100 && delta > 0
        ? MIN_EXPANDED_SIDEBAR
        : sidebarWidthRef.current + delta;
    const clamped = clampColumnWidths(base, entryListWidthRef.current, window.innerWidth);
    if ((sidebarWidthRef.current < 100) !== (clamped.sidebar < 100)) {
      triggerSnapAnimation();
    }
    sidebarWidthRef.current = clamped.sidebar;
    setSidebarWidth(clamped.sidebar);
    writeStoredWidth(SIDEBAR_WIDTH_KEY, clamped.sidebar);
  };

  const nudgeListWidth = (delta: number) => {
    const maxAllowedList = Math.max(
      MIN_LIST_WIDTH,
      Math.min(MAX_LIST_WIDTH, window.innerWidth - sidebarWidthRef.current - MIN_DETAIL_WIDTH)
    );
    const next = Math.min(Math.max(entryListWidthRef.current + delta, MIN_LIST_WIDTH), maxAllowedList);
    entryListWidthRef.current = next;
    setEntryListWidth(next);
    writeStoredWidth(LIST_WIDTH_KEY, next);
  };

  return {
    sidebarWidth,
    entryListWidth,
    isSnappingSidebar,
    isResizingSidebar,
    isResizingList,
    sidebarSplitterRef,
    listSplitterRef,
    startSidebarResize,
    startListResize,
    resetSidebarWidth,
    resetListWidth,
    nudgeSidebarWidth,
    nudgeListWidth,
  };
}
