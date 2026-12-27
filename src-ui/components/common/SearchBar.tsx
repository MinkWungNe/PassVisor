// ============================================================================
// File: SearchBar.tsx
// Description: Unified search input component with SpotlightBorder glow,
//              mobile-friendly sizing, clear button, and optional shortcut hint.
// ============================================================================

import React from "react";
import { Search, X } from "lucide-react";
import { SpotlightBorder } from "./SpotlightBorder";
import { Tooltip } from "./Tooltip";

export interface SearchBarProps {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  ariaLabel?: string;
  clearAriaLabel: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  isMobile?: boolean;
  shortcutHint?: string;
}

// ----------------------------------------------------------------------------
// 1. SearchBar
// - Renders a spotlight-bordered search input with clear button and shortcut hint.
//
// Args:
//   - value: Current search query string.
//   - onChange: Callback invoked when query text changes or is cleared.
//   - placeholder: Input placeholder text.
//   - ariaLabel: Optional accessible label (defaults to placeholder).
//   - clearAriaLabel: Accessible label and tooltip for the clear button.
//   - inputRef: Optional ref forwarded to the underlying input element.
//   - isMobile: Enables mobile padding/font sizing and hides shortcut badge.
//   - shortcutHint: Optional keyboard shortcut hint displayed on desktop.
//
// Return:
//   - JSX.Element: Styled search bar container.
// ----------------------------------------------------------------------------
export const SearchBar: React.FC<SearchBarProps> = ({
  value,
  onChange,
  placeholder,
  ariaLabel,
  clearAriaLabel,
  inputRef,
  isMobile = false,
  shortcutHint,
}) => {
  const desktopRightPad = shortcutHint ? "pr-16" : "pr-9";

  return (
    <div className="spotlight-card relative flex items-center rounded-xl border border-zinc-200/90 dark:border-zinc-800 focus-within:border-zinc-500 dark:focus-within:border-zinc-500 focus-within:shadow-[0_0_0_3px_rgba(113,113,122,0.14)] dark:focus-within:shadow-[0_0_0_3px_rgba(161,161,170,0.16)] bg-zinc-100/80 dark:bg-zinc-900/90 transition-[border-color,box-shadow] duration-150 shadow-xs">
      <SpotlightBorder radius={12} glowSize={200} />
      <Search
        size={14}
        className="absolute left-3 text-zinc-400 dark:text-zinc-500 pointer-events-none"
      />
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel ?? placeholder}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        className={`w-full bg-transparent border-0 rounded-xl pl-9 ${
          isMobile ? "pr-11 min-h-[44px] py-2.5 text-sm" : `${desktopRightPad} py-1.5 text-xs`
        } text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-500 focus:outline-none`}
      />
      {value ? (
        <Tooltip content={clearAriaLabel} placement="top">
          <button
            type="button"
            onClick={() => onChange("")}
            aria-label={clearAriaLabel}
            className={`absolute right-0.5 flex items-center justify-center rounded-lg text-zinc-400 dark:text-zinc-500 hover:text-zinc-600 dark:hover:text-zinc-200 cursor-pointer transition-colors ${
              isMobile ? "w-11 h-11" : "right-1.5 p-1"
            }`}
          >
            <X size={13} />
          </button>
        </Tooltip>
      ) : (
        !isMobile &&
        shortcutHint && (
          <kbd className="absolute right-3 text-[10px] font-mono text-zinc-400 dark:text-zinc-500 pointer-events-none select-none">
            {shortcutHint}
          </kbd>
        )
      )}
    </div>
  );
};
