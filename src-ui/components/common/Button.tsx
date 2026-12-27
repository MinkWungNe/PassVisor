// ============================================================================
// File: Button.tsx
// Description: Reusable standard button component with Neutral Monochromatic
//              styling, subtle glassmorphism, and responsive active states.
// ============================================================================

import React from "react";

export type ButtonVariant = "primary" | "secondary" | "danger" | "ghost" | "outline";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: "sm" | "md" | "lg";
  isLoading?: boolean;
  shake?: boolean;
  icon?: React.ReactNode;
}

// ----------------------------------------------------------------------------
// 1. Button
// - Accessible interactive button with Neutral Monochromatic styling.
// - When `icon` is provided and `isLoading` is true, swaps the icon in-place
//   for a matching spinner so text never shifts or double-icons.
// ----------------------------------------------------------------------------
export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(({
  variant = "primary",
  size = "md",
  isLoading = false,
  shake = false,
  icon,
  disabled,
  children,
  className = "",
  ...props
}, ref) => {
  const baseClasses =
    "inline-flex items-center justify-center font-medium rounded-xl whitespace-nowrap [&>svg]:shrink-0 transition-all duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-zinc-950 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer select-none active:scale-[0.98]";

  const spinnerSizeClass = size === "sm" ? "w-3.5 h-3.5" : "w-4 h-4";

  const sizeClasses = {
    sm: "px-3 py-1.5 text-xs gap-1.5",
    md: "px-4 py-2 text-sm gap-2",
    lg: "px-5 py-2.5 text-base gap-2.5",
  }[size];

  const variantClasses = {
    // Primary: High contrast monochrome (Black on Light, White on Dark)
    primary:
      "bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 shadow-xs font-semibold",
    // Secondary: Border card button
    secondary:
      "bg-white hover:bg-zinc-100 text-zinc-900 border border-zinc-300 hover:border-zinc-400 dark:bg-zinc-900 dark:hover:bg-zinc-800 dark:text-zinc-200 dark:border-zinc-700 dark:hover:border-zinc-600 shadow-xs",
    // Danger: Precision crimson
    danger:
      "bg-rose-600 hover:bg-rose-500 text-white shadow-xs font-semibold focus:ring-rose-500",
    // Ghost: Subtle highlight
    ghost:
      "bg-transparent hover:bg-zinc-100 text-zinc-600 hover:text-zinc-950 dark:hover:bg-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 border border-transparent",
    // Outline: Hairline border
    outline:
      "bg-transparent hover:bg-zinc-100 text-zinc-700 border border-zinc-300 hover:border-zinc-400 dark:hover:bg-zinc-900 dark:text-zinc-300 dark:border-zinc-700 dark:hover:border-zinc-500",
  }[variant];

  const shakeClasses = shake
    ? "animate-shake !bg-rose-600 hover:!bg-rose-500 !text-white !border-rose-500 shadow-rose-900/30"
    : "";

  return (
    <button
      ref={ref}
      disabled={disabled || isLoading}
      className={`${baseClasses} ${sizeClasses} ${variantClasses} ${shakeClasses} ${className}`}
      {...props}
    >
      {isLoading ? (
        <span
          aria-hidden="true"
          className={`inline-block ${spinnerSizeClass} shrink-0 border-2 border-current border-t-transparent rounded-full animate-spin`}
        />
      ) : (
        icon
      )}
      {children}
    </button>
  );
});

Button.displayName = "Button";
