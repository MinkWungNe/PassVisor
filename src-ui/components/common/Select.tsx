// ============================================================================
// File: Select.tsx
// Description: Custom portal-rendered accessible dropdown select matching
//              PassVisor's monochromatic glass aesthetic with auto-flip
//              positioning, optional option groups/icons, and keyboard nav.
// ============================================================================

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";
import { SpotlightBorder } from "./SpotlightBorder";

export interface SelectOption {
  value: string;
  label: string;
  icon?: React.ReactNode;
  group?: string;
  disabled?: boolean;
}

export interface SelectProps {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
  size?: "xs" | "sm" | "md";
  variant?: "default" | "ghost";
  spotlight?: boolean;
  align?: "left" | "right";
  menuMinWidth?: number;
  className?: string;
}

// ----------------------------------------------------------------------------
// 1. Select
// - Portal-rendered accessible dropdown select with auto-flip and keyboard nav.
//
// Args:
//   - value: Currently selected option value.
//   - onChange: Callback invoked when an option is selected.
//   - options: List of selectable options with optional icons and groups.
//   - placeholder: Fallback label shown when no option matches value.
//   - ariaLabel: Accessible label for trigger combobox and listbox menu.
//   - disabled: Disables trigger interaction when true.
//   - size: Visual density preset ("xs" | "sm" | "md").
//   - variant: Trigger surface style ("default" | "ghost").
//   - spotlight: Enables SpotlightBorder hover glow on the trigger.
//   - align: Horizontal menu alignment relative to trigger ("left" | "right").
//   - menuMinWidth: Minimum dropdown menu width in pixels.
//   - className: Optional additional trigger classes.
//
// Return:
//   - JSX.Element: Trigger button and portaled dropdown listbox.
// ----------------------------------------------------------------------------
export const Select: React.FC<SelectProps> = ({
  value,
  onChange,
  options,
  placeholder,
  ariaLabel,
  disabled = false,
  size = "md",
  variant = "default",
  spotlight = false,
  align = "left",
  menuMinWidth = 148,
  className = "",
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const [menuPos, setMenuPos] = useState<{
    top: number;
    left: number;
    width: number;
    openUp: boolean;
  } | null>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const selectedOption = useMemo(
    () => options.find((o) => o.value === value) ?? null,
    [options, value]
  );

  // Group options while preserving original order
  const groupedSections = useMemo(() => {
    const sections: Array<{ group?: string; items: Array<{ opt: SelectOption; idx: number }> }> = [];
    options.forEach((opt, idx) => {
      const last = sections[sections.length - 1];
      if (last && last.group === opt.group) {
        last.items.push({ opt, idx });
      } else {
        sections.push({ group: opt.group, items: [{ opt, idx }] });
      }
    });
    return sections;
  }, [options]);

  // --------------------------------------------------------------------------
  // Handler: computePosition
  // - Calculates viewport-clamped dropdown coordinates and auto-flip direction.
  // --------------------------------------------------------------------------
  const computePosition = () => {
    const trigger = triggerRef.current;
    if (!trigger) return { top: 0, left: 0, width: menuMinWidth, openUp: false };
    const rect = trigger.getBoundingClientRect();
    const width = Math.max(rect.width, menuMinWidth);
    const estHeight = Math.min(260, options.length * 34 + 16);
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    const openUp = spaceBelow < estHeight && spaceAbove > spaceBelow;
    const top = openUp ? Math.max(8, rect.top - 6) : rect.bottom + 6;
    let left = align === "right" ? rect.right - width : rect.left;
    left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
    return { top, left, width, openUp };
  };

  useLayoutEffect(() => {
    if (!isOpen) return;
    setMenuPos(computePosition());
    const selectedIdx = options.findIndex((o) => o.value === value && !o.disabled);
    setActiveIndex(selectedIdx >= 0 ? selectedIdx : options.findIndex((o) => !o.disabled));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, options.length, value]);

  useEffect(() => {
    if (!isOpen) return;

    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setIsOpen(false);
    };

    const handleScroll = (e: Event) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      setIsOpen(false);
    };

    const handleResize = () => setIsOpen(false);

    const handleKeyDown = (e: KeyboardEvent) => {
      switch (e.key) {
        case "Escape":
          e.preventDefault();
          e.stopPropagation();
          setIsOpen(false);
          triggerRef.current?.focus();
          break;

        case "ArrowDown":
          e.preventDefault();
          setActiveIndex((prev) => {
            for (let step = 1; step <= options.length; step += 1) {
              const next = (prev + step) % options.length;
              if (!options[next]?.disabled) return next;
            }
            return prev;
          });
          break;

        case "ArrowUp":
          e.preventDefault();
          setActiveIndex((prev) => {
            for (let step = 1; step <= options.length; step += 1) {
              const next = (prev - step + options.length) % options.length;
              if (!options[next]?.disabled) return next;
            }
            return prev;
          });
          break;

        case "Enter":
        case " ":
          if (activeIndex >= 0 && options[activeIndex] && !options[activeIndex].disabled) {
            e.preventDefault();
            onChange(options[activeIndex].value);
            setIsOpen(false);
            triggerRef.current?.focus();
          }
          break;
      }
    };

    document.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("scroll", handleScroll, true);
    window.addEventListener("resize", handleResize);
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("scroll", handleScroll, true);
      window.removeEventListener("resize", handleResize);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [isOpen, activeIndex, options, onChange]);

  const sizeClass =
    size === "xs"
      ? "px-2 py-1 text-[11px] rounded-lg gap-1"
      : size === "sm"
      ? "px-3 py-2 text-xs rounded-xl gap-1.5"
      : "px-3 py-2 text-sm rounded-xl gap-2";

  const variantClass =
    variant === "ghost"
      ? "bg-transparent border border-transparent text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200/60 dark:hover:bg-zinc-800/70"
      : "bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-800 text-zinc-900 dark:text-zinc-100 hover:border-zinc-400 dark:hover:border-zinc-700";

  const triggerRadius = size === "xs" ? 8 : 12;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-expanded={isOpen}
        aria-haspopup="listbox"
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => {
          if (disabled) return;
          if (!isOpen) {
            setMenuPos(computePosition());
          }
          setIsOpen((v) => !v);
        }}
        className={`relative inline-flex items-center justify-between font-medium transition-colors duration-150 focus:outline-none cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed min-w-0 ${
          spotlight ? "spotlight-card" : ""
        } ${sizeClass} ${variantClass} ${className}`}
      >
        {spotlight && <SpotlightBorder radius={triggerRadius} glowSize={180} />}
        <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
          {selectedOption?.icon && <span className="shrink-0">{selectedOption.icon}</span>}
          <span className={`truncate ${!selectedOption ? "text-zinc-400 dark:text-zinc-500" : ""}`}>
            {selectedOption?.label ?? placeholder ?? ""}
          </span>
        </span>
        <ChevronDown
          size={size === "xs" ? 12 : 14}
          className={`shrink-0 text-zinc-400 dark:text-zinc-500 transition-transform duration-150 ${
            isOpen ? "rotate-180" : "rotate-0"
          }`}
        />
      </button>

      {isOpen &&
        menuPos &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            aria-label={ariaLabel}
            style={{
              position: "fixed",
              top: menuPos.top,
              left: menuPos.left,
              width: menuPos.width,
              transform: menuPos.openUp ? "translateY(-100%)" : undefined,
              scrollbarGutter: "auto",
            }}
            className="z-[90] max-h-64 overflow-y-auto p-1.5 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700/90 shadow-xl flex flex-col gap-0.5 text-left"
          >
            {groupedSections.map((section, sIdx) => (
              <React.Fragment key={section.group ?? `sec-${sIdx}`}>
                {section.group && (
                  <div className="px-2.5 pt-1.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500 select-none">
                    {section.group}
                  </div>
                )}
                {section.items.map(({ opt, idx }) => {
                  const isSelected = opt.value === value;
                  const isHighlighted = idx === activeIndex;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      disabled={opt.disabled}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => {
                        if (opt.disabled) return;
                        onChange(opt.value);
                        setIsOpen(false);
                        triggerRef.current?.focus();
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                        isSelected
                          ? "bg-zinc-100 dark:bg-zinc-800 text-zinc-950 dark:text-white"
                          : isHighlighted
                          ? "bg-zinc-100/70 dark:bg-zinc-800/60 text-zinc-900 dark:text-zinc-100"
                          : "text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100/70 dark:hover:bg-zinc-800/60"
                      }`}
                    >
                      <span className="inline-flex items-center gap-2 min-w-0 truncate">
                        {opt.icon && <span className="shrink-0">{opt.icon}</span>}
                        <span className="truncate">{opt.label}</span>
                      </span>
                      {isSelected && (
                        <Check size={13} className="shrink-0 text-zinc-900 dark:text-zinc-100" />
                      )}
                    </button>
                  );
                })}
              </React.Fragment>
            ))}
          </div>,
          document.body
        )}
    </>
  );
};
