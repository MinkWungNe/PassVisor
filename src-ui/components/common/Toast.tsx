// ============================================================================
// File: Toast.tsx
// Description: Refined floating notification toast with glassmorphism styling.
// ============================================================================

import React, { useRef } from "react";
import { CheckCircle2, AlertCircle } from "lucide-react";
import { useAnimatedPresence } from "../../hooks/useAnimatedPresence";

export interface ToastProps {
  message: string | null;
  type?: "info" | "success" | "error";
}

// ----------------------------------------------------------------------------
// 1. Toast
// - Renders temporary floating banner at bottom-center with paired enter/exit motion.
// ----------------------------------------------------------------------------
export const Toast: React.FC<ToastProps> = ({ message, type = "info" }) => {
  const isVisible = Boolean(message);
  const { shouldRender } = useAnimatedPresence(isVisible, 160);
  const lastContentRef = useRef<{ message: string; type: "info" | "success" | "error" } | null>(null);

  if (message) {
    lastContentRef.current = { message, type };
  }

  if (!shouldRender || !lastContentRef.current) return null;

  const { message: displayMessage, type: displayType } = lastContentRef.current;

  return (
    <div className="fixed inset-x-4 bottom-[calc(8.75rem+env(safe-area-inset-bottom))] sm:bottom-6 z-[80] flex justify-center pointer-events-none">
      <div
        role={displayType === "error" ? "alert" : "status"}
        className={`pointer-events-auto w-fit max-w-full flex items-center gap-2 px-3.5 py-2.5 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 shadow-2xl text-xs font-medium text-zinc-900 dark:text-zinc-100 ${
          isVisible ? "animate-fade-up" : "animate-fade-down pointer-events-none"
        }`}
      >
        {displayType === "error" ? (
          <AlertCircle size={15} className="text-rose-600 dark:text-rose-400 shrink-0" />
        ) : (
          <CheckCircle2 size={15} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
        )}
        <span className="leading-snug">{displayMessage}</span>
      </div>
    </div>
  );
};
