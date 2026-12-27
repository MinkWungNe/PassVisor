// ============================================================================
// File: usePointerSortable.ts
// Description: Zero-re-render Pointer Events vertical drag-and-drop hook
//              featuring 1:1 pointer tracking, sibling slide animations,
//              edge auto-scroll, and FLIP drop settlement.
// ============================================================================

import React, { useEffect, useRef, useState } from "react";

interface DragSession {
  pointerId: number;
  originIndex: number;
  targetIndex: number;
  startY: number;
  lastClientY: number;
  currentDy: number;
  slotShiftY: number;
  gap: number;
  draggedHeight: number;
  originTop: number;
  originBottom: number;
  minDy: number;
  maxDy: number;
  rects: Array<{ top: number; bottom: number; height: number } | null>;
  scrollParent: HTMLElement | null;
  startScrollTop: number;
  autoScrollRaf: number | null;
}

// ----------------------------------------------------------------------------
// 1. findScrollParent
// - Walks ancestor elements to find the nearest vertically scrollable container.
//
// Args:
//   - el: Starting DOM element to search upward from.
//
// Return:
//   - HTMLElement | null: Nearest scrollable ancestor, or null if none exists.
// ----------------------------------------------------------------------------
function findScrollParent(el: HTMLElement | null): HTMLElement | null {
  let node = el?.parentElement ?? null;
  while (node) {
    const { overflowY } = window.getComputedStyle(node);
    if (/(auto|scroll)/.test(overflowY) && node.scrollHeight > node.clientHeight) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

// ----------------------------------------------------------------------------
// 2. clearRowStyle
// - Resets inline transform, transition, and will-change styles on a row.
//
// Args:
//   - row: Target row element to reset.
//
// Return:
//   - void
// ----------------------------------------------------------------------------
function clearRowStyle(row: HTMLDivElement | null) {
  if (!row) return;
  row.style.transform = "";
  row.style.transition = "";
  row.style.willChange = "";
}

export interface UsePointerSortableOptions {
  itemCount: number;
  onReorder: (fromIndex: number, toIndex: number) => void;
}

export interface PointerSortableHandleProps {
  onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => void;
  onPointerMove: (e: React.PointerEvent<HTMLButtonElement>) => void;
  onPointerUp: (e: React.PointerEvent<HTMLButtonElement>) => void;
  onPointerCancel: (e: React.PointerEvent<HTMLButtonElement>) => void;
}

export interface UsePointerSortableResult {
  listContainerRef: React.RefObject<HTMLDivElement | null>;
  placeholderRef: React.RefObject<HTMLDivElement | null>;
  rowRefs: React.RefObject<(HTMLDivElement | null)[]>;
  draggedIndex: number | null;
  placeholderBox: { top: number; height: number } | null;
  getHandleProps: (index: number) => PointerSortableHandleProps;
}

// ----------------------------------------------------------------------------
// 3. usePointerSortable
// - Provides zero-re-render vertical drag-and-drop sorting via Pointer Events.
//
// Args:
//   - options: Item count and reorder callback invoked on drop commit.
//
// Return:
//   - UsePointerSortableResult: Container/row refs, drag state, and handle props.
// ----------------------------------------------------------------------------
export function usePointerSortable({
  itemCount,
  onReorder,
}: UsePointerSortableOptions): UsePointerSortableResult {
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [placeholderBox, setPlaceholderBox] = useState<{ top: number; height: number } | null>(
    null
  );
  const listContainerRef = useRef<HTMLDivElement | null>(null);
  const placeholderRef = useRef<HTMLDivElement | null>(null);
  const rowRefs = useRef<(HTMLDivElement | null)[]>([]);
  const dragSessionRef = useRef<DragSession | null>(null);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settleRafRef = useRef<number | null>(null);
  const onReorderRef = useRef(onReorder);
  onReorderRef.current = onReorder;

  rowRefs.current.length = itemCount;

  useEffect(() => {
    return () => {
      if (dragSessionRef.current?.autoScrollRaf != null) {
        cancelAnimationFrame(dragSessionRef.current.autoScrollRaf);
      }
      if (settleRafRef.current != null) {
        cancelAnimationFrame(settleRafRef.current);
      }
      if (settleTimerRef.current != null) {
        clearTimeout(settleTimerRef.current);
      }
    };
  }, []);

  const clearAllRowStyles = () => {
    rowRefs.current.forEach(clearRowStyle);
  };

  const stopAutoScroll = (session: DragSession | null) => {
    if (session?.autoScrollRaf != null) {
      cancelAnimationFrame(session.autoScrollRaf);
      session.autoScrollRaf = null;
    }
  };

  // --------------------------------------------------------------------------
  // Handler: applyDragFrame
  // - Updates dragged row, sibling slide offsets, and drop placeholder live.
  // --------------------------------------------------------------------------
  const applyDragFrame = (clientY: number) => {
    const session = dragSessionRef.current;
    if (!session) return;

    const scrollDelta = session.scrollParent
      ? session.scrollParent.scrollTop - session.startScrollTop
      : 0;
    const rawDy = clientY - session.startY + scrollDelta;
    const dy =
      session.minDy <= session.maxDy
        ? Math.max(session.minDy, Math.min(session.maxDy, rawDy))
        : rawDy;

    session.currentDy = dy;
    session.lastClientY = clientY;

    const draggedEl = rowRefs.current[session.originIndex];
    if (draggedEl) {
      draggedEl.style.transition = "box-shadow 150ms ease, border-color 150ms ease";
      draggedEl.style.willChange = "transform";
      draggedEl.style.transform = `translate3d(0px, ${dy}px, 0px) scale(1.02)`;
    }

    const draggedTop = session.originTop + dy;
    const draggedBottom = session.originBottom + dy;
    let targetIdx = session.originIndex;
    if (dy < 0) {
      for (let i = 0; i < session.originIndex; i += 1) {
        const r = session.rects[i];
        if (r && draggedTop < r.top + r.height / 2) {
          targetIdx = i;
          break;
        }
      }
    } else if (dy > 0) {
      for (let i = session.originIndex + 1; i < session.rects.length; i += 1) {
        const r = session.rects[i];
        if (r && draggedBottom > r.top + r.height / 2) {
          targetIdx = i;
        }
      }
    }

    const stride = session.draggedHeight + session.gap;
    for (let i = 0; i < rowRefs.current.length; i += 1) {
      if (i === session.originIndex) continue;
      const row = rowRefs.current[i];
      if (!row) continue;
      row.style.transition = "transform 180ms cubic-bezier(0.22, 1, 0.36, 1)";
      row.style.willChange = "transform";

      if (targetIdx > session.originIndex && i > session.originIndex && i <= targetIdx) {
        row.style.transform = `translate3d(0px, ${-stride}px, 0px)`;
      } else if (targetIdx < session.originIndex && i >= targetIdx && i < session.originIndex) {
        row.style.transform = `translate3d(0px, ${stride}px, 0px)`;
      } else {
        row.style.transform = "translate3d(0px, 0px, 0px)";
      }
    }

    let slotShiftY = 0;
    if (targetIdx > session.originIndex) {
      for (let i = session.originIndex + 1; i <= targetIdx; i += 1) {
        const r = session.rects[i];
        slotShiftY += (r ? r.height : session.draggedHeight) + session.gap;
      }
    } else if (targetIdx < session.originIndex) {
      for (let i = targetIdx; i < session.originIndex; i += 1) {
        const r = session.rects[i];
        slotShiftY -= (r ? r.height : session.draggedHeight) + session.gap;
      }
    }

    session.targetIndex = targetIdx;
    session.slotShiftY = slotShiftY;

    if (placeholderRef.current) {
      placeholderRef.current.style.transform = `translate3d(0px, ${slotShiftY}px, 0px)`;
    }
  };

  // --------------------------------------------------------------------------
  // Handler: updateAutoScroll
  // - Starts or stops edge auto-scrolling when the pointer nears container bounds.
  // --------------------------------------------------------------------------
  const updateAutoScroll = () => {
    const session = dragSessionRef.current;
    if (!session?.scrollParent) return;

    const scrollParent = session.scrollParent;
    const scrollRect = scrollParent.getBoundingClientRect();
    const edgeThreshold = 48;

    const computeSpeed = (clientY: number): number => {
      if (clientY < scrollRect.top + edgeThreshold) {
        const ratio = Math.min(1, (scrollRect.top + edgeThreshold - clientY) / edgeThreshold);
        return -Math.ceil(ratio * 10);
      }
      if (clientY > scrollRect.bottom - edgeThreshold) {
        const ratio = Math.min(1, (clientY - (scrollRect.bottom - edgeThreshold)) / edgeThreshold);
        return Math.ceil(ratio * 10);
      }
      return 0;
    };

    if (computeSpeed(session.lastClientY) === 0) {
      stopAutoScroll(session);
      return;
    }

    if (session.autoScrollRaf != null) return;

    const step = () => {
      const active = dragSessionRef.current;
      if (!active || active.scrollParent !== scrollParent) return;
      const speed = computeSpeed(active.lastClientY);
      if (speed === 0) {
        active.autoScrollRaf = null;
        return;
      }
      const prevTop = scrollParent.scrollTop;
      scrollParent.scrollTop += speed;
      if (scrollParent.scrollTop !== prevTop) {
        applyDragFrame(active.lastClientY);
      }
      active.autoScrollRaf = requestAnimationFrame(step);
    };

    session.autoScrollRaf = requestAnimationFrame(step);
  };

  // --------------------------------------------------------------------------
  // Handler: handleDragStart
  // - Captures pointer, snapshots row geometry, and initializes a drag session.
  // --------------------------------------------------------------------------
  const handleDragStart = (e: React.PointerEvent<HTMLButtonElement>, index: number) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.preventDefault();

    if (settleRafRef.current != null) {
      cancelAnimationFrame(settleRafRef.current);
      settleRafRef.current = null;
    }
    if (settleTimerRef.current != null) {
      clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
    clearAllRowStyles();

    const rects = rowRefs.current.map((row) => {
      if (!row) return null;
      const rect = row.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom, height: rect.height };
    });

    const originRect = rects[index];
    if (!originRect) return;

    let gap = 12;
    for (let i = 0; i < rects.length - 1; i += 1) {
      const a = rects[i];
      const b = rects[i + 1];
      if (a && b) {
        gap = Math.max(0, b.top - a.bottom);
        break;
      }
    }

    const firstRect = rects.find((r): r is NonNullable<typeof r> => r !== null) ?? originRect;
    const lastRect =
      [...rects].reverse().find((r): r is NonNullable<typeof r> => r !== null) ?? originRect;
    const listRect = listContainerRef.current?.getBoundingClientRect();
    const scrollParent = findScrollParent(listContainerRef.current);

    e.currentTarget.setPointerCapture?.(e.pointerId);

    dragSessionRef.current = {
      pointerId: e.pointerId,
      originIndex: index,
      targetIndex: index,
      startY: e.clientY,
      lastClientY: e.clientY,
      currentDy: 0,
      slotShiftY: 0,
      gap,
      draggedHeight: originRect.height,
      originTop: originRect.top,
      originBottom: originRect.bottom,
      minDy: firstRect.top - originRect.top - 20,
      maxDy: lastRect.bottom - originRect.bottom + 20,
      rects,
      scrollParent,
      startScrollTop: scrollParent ? scrollParent.scrollTop : 0,
      autoScrollRaf: null,
    };

    const draggedEl = rowRefs.current[index];
    if (draggedEl) {
      draggedEl.style.transition = "box-shadow 150ms ease, border-color 150ms ease";
      draggedEl.style.willChange = "transform";
      draggedEl.style.transform = "translate3d(0px, 0px, 0px) scale(1.02)";
    }

    setPlaceholderBox({
      top: originRect.top - (listRect?.top ?? 0),
      height: originRect.height,
    });
    setDraggedIndex(index);
  };

  // --------------------------------------------------------------------------
  // Handler: handleDragMove
  // - Processes pointer movement to update drag transforms and auto-scroll.
  // --------------------------------------------------------------------------
  const handleDragMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== e.pointerId) return;
    applyDragFrame(e.clientY);
    updateAutoScroll();
  };

  // --------------------------------------------------------------------------
  // Handler: finishDrag
  // - Ends the drag session, commits reorder if applicable, and runs FLIP settle.
  // --------------------------------------------------------------------------
  const finishDrag = (e: React.PointerEvent<HTMLButtonElement>, commit: boolean) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== e.pointerId) return;

    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    stopAutoScroll(session);
    dragSessionRef.current = null;

    const draggedEl = rowRefs.current[session.originIndex];
    const residualY = commit ? session.currentDy - session.slotShiftY : session.currentDy;

    for (let i = 0; i < rowRefs.current.length; i += 1) {
      if (i !== session.originIndex) {
        clearRowStyle(rowRefs.current[i]);
      }
    }

    if (commit && session.targetIndex !== session.originIndex) {
      onReorderRef.current(session.originIndex, session.targetIndex);
    }

    setDraggedIndex(null);
    setPlaceholderBox(null);

    if (draggedEl) {
      if (Math.abs(residualY) > 1) {
        draggedEl.style.transition = "none";
        draggedEl.style.willChange = "transform";
        draggedEl.style.transform = `translate3d(0px, ${residualY}px, 0px) scale(1.015)`;
        settleRafRef.current = requestAnimationFrame(() => {
          settleRafRef.current = null;
          draggedEl.style.transition = "transform 170ms cubic-bezier(0.22, 1, 0.36, 1)";
          draggedEl.style.transform = "translate3d(0px, 0px, 0px) scale(1)";
        });
        settleTimerRef.current = setTimeout(() => {
          settleTimerRef.current = null;
          clearRowStyle(draggedEl);
        }, 190);
      } else {
        clearRowStyle(draggedEl);
      }
    }
  };

  // --------------------------------------------------------------------------
  // Handler: getHandleProps
  // - Returns Pointer Event handlers bound to a specific sortable row index.
  // --------------------------------------------------------------------------
  const getHandleProps = (index: number): PointerSortableHandleProps => ({
    onPointerDown: (e) => handleDragStart(e, index),
    onPointerMove: handleDragMove,
    onPointerUp: (e) => finishDrag(e, true),
    onPointerCancel: (e) => finishDrag(e, false),
  });

  return {
    listContainerRef,
    placeholderRef,
    rowRefs,
    draggedIndex,
    placeholderBox,
    getHandleProps,
  };
}
