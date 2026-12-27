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
}

// ----------------------------------------------------------------------------
// 2. useDesktopSplitters
// - Manages resizable sidebar and entry-list widths with collapse snapping.
//
// Args:
//   - None.
//
// Return:
//   - DesktopSplittersState: Column widths, resize flags, refs, and starters.
// ----------------------------------------------------------------------------
export function useDesktopSplitters(): DesktopSplittersState {
  const [sidebarWidth, setSidebarWidth] = useState<number>(224);
  const sidebarWidthRef = useRef<number>(sidebarWidth);
  sidebarWidthRef.current = sidebarWidth;
  const [isSnappingSidebar, setIsSnappingSidebar] = useState<boolean>(false);
  const sidebarSnapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [entryListWidth, setEntryListWidth] = useState<number>(320);
  const [isResizingSidebar, setIsResizingSidebar] = useState<boolean>(false);
  const [isResizingList, setIsResizingList] = useState<boolean>(false);
  const sidebarSplitterRef = useRef<HTMLDivElement>(null);
  const listSplitterRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    return () => {
      if (sidebarSnapTimerRef.current) {
        clearTimeout(sidebarSnapTimerRef.current);
        sidebarSnapTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!isResizingSidebar && !isResizingList) return;

    const handleMouseMove = (e: MouseEvent) => {
      if (isResizingSidebar) {
        updateSplitterY(sidebarSplitterRef.current, e.clientY);
        const rawWidth = e.clientX;
        const newWidth = rawWidth < 140 ? 64 : Math.min(Math.max(rawWidth, 160), 340);
        const wasCollapsed = sidebarWidthRef.current < 100;
        const willCollapse = newWidth < 100;
        if (wasCollapsed !== willCollapse) {
          setIsSnappingSidebar(true);
          if (sidebarSnapTimerRef.current) clearTimeout(sidebarSnapTimerRef.current);
          sidebarSnapTimerRef.current = setTimeout(() => {
            setIsSnappingSidebar(false);
            sidebarSnapTimerRef.current = null;
          }, 220);
        }
        sidebarWidthRef.current = newWidth;
        setSidebarWidth(newWidth);
      } else if (isResizingList) {
        updateSplitterY(listSplitterRef.current, e.clientY);
        const newWidth = Math.min(Math.max(e.clientX - sidebarWidthRef.current, 230), 480);
        setEntryListWidth(newWidth);
      }
    };

    const handleMouseUp = () => {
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

  // --------------------------------------------------------------------------
  // Handler: startSidebarResize
  // - Begins horizontal drag resizing for the left navigation sidebar.
  // --------------------------------------------------------------------------
  const startSidebarResize = (e: React.MouseEvent<HTMLDivElement>) => {
    updateSplitterY(sidebarSplitterRef.current, e.clientY);
    setIsResizingSidebar(true);
  };

  // --------------------------------------------------------------------------
  // Handler: startListResize
  // - Begins horizontal drag resizing for the middle entry list column.
  // --------------------------------------------------------------------------
  const startListResize = (e: React.MouseEvent<HTMLDivElement>) => {
    updateSplitterY(listSplitterRef.current, e.clientY);
    setIsResizingList(true);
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
  };
}
