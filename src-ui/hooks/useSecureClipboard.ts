// ============================================================================
// File: useSecureClipboard.ts
// Description: Custom React hook for cross-platform secure clipboard copying
//              with automatic 30-second clearing and mobile/unfocused resume check.
// ============================================================================

import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n";
import { logSafeError } from "../utils/error";

const CLEAR_TIMEOUT_MS = 30000;

interface AndroidClipboardBridge {
  writeText: (text: string, isSensitive: boolean) => boolean;
  clearIfMatches: (expected: string) => boolean;
}

declare global {
  interface Window {
    AndroidClipboard?: AndroidClipboardBridge;
  }
}

export interface SecureClipboardState {
  copiedFieldId: string | null;
  copiedMessage: string | null;
  copyToClipboard: (text: string, fieldId?: string, isSensitive?: boolean) => Promise<boolean>;
  clearSensitiveClipboard: (forceClearMemory?: boolean) => Promise<void>;
}

// ----------------------------------------------------------------------------
// 1. useSecureClipboard
// - Copies text to clipboard with 30-second auto-clear for sensitive values.
//
// Args:
//   - None.
//
// Return:
//   - SecureClipboardState: Copied field state, toast message, and copy/clear actions.
// ----------------------------------------------------------------------------
export function useSecureClipboard(): SecureClipboardState {
  const { t } = useI18n();
  const [copiedFieldId, setCopiedFieldId] = useState<string | null>(null);
  const [copiedMessage, setCopiedMessage] = useState<string | null>(null);

  const sensitiveTargetRef = useRef<{ text: string; timestamp: number } | null>(null);
  const clearTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // --------------------------------------------------------------------------
  // Handler: scheduleToastClear
  // - Resets the clipboard feedback toast after the specified delay.
  // --------------------------------------------------------------------------
  const scheduleToastClear = useCallback((delayMs: number) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setCopiedFieldId(null);
      setCopiedMessage(null);
      toastTimerRef.current = null;
    }, delayMs);
  }, []);

  // --------------------------------------------------------------------------
  // Handler: clearClipboardIfMatching
  // - Clears the system clipboard only if it still holds the copied secret.
  // --------------------------------------------------------------------------
  const clearClipboardIfMatching = useCallback(async (forceClearMemory = false) => {
    const pending = sensitiveTargetRef.current;
    if (!pending) return;

    if (window.AndroidClipboard) {
      if (document.visibilityState !== "visible" && !forceClearMemory) {
        // On Android 10+, ClipboardManager.primaryClip returns null while backgrounded.
        // Keep sensitiveTargetRef intact so handleResume retries once the app regains focus.
        return;
      }

      if (clearTimerRef.current !== null) {
        window.clearTimeout(clearTimerRef.current);
        clearTimerRef.current = null;
      }
      sensitiveTargetRef.current = null;
      setCopiedFieldId(null);

      try {
        if (window.AndroidClipboard.clearIfMatches(pending.text)) {
          setCopiedMessage(t("clip.cleared"));
          scheduleToastClear(3000);
        }
      } catch (err) {
        logSafeError("Failed to clear Android clipboard automatically:", err);
      }
      return;
    }

    let currentClipboard: string;
    try {
      currentClipboard = await navigator.clipboard.readText();
    } catch {
      if (forceClearMemory && sensitiveTargetRef.current === pending) {
        if (clearTimerRef.current !== null) {
          window.clearTimeout(clearTimerRef.current);
          clearTimerRef.current = null;
        }
        sensitiveTargetRef.current = null;
        setCopiedFieldId(null);
        return;
      }
      // Keep sensitiveTargetRef intact when unfocused/denied so resume clears it once focused.
      return;
    }

    // Abort if a newer copy occurred while readText() was awaiting.
    if (sensitiveTargetRef.current !== pending) {
      return;
    }

    if (clearTimerRef.current !== null) {
      window.clearTimeout(clearTimerRef.current);
      clearTimerRef.current = null;
    }
    sensitiveTargetRef.current = null;
    setCopiedFieldId(null);

    if (currentClipboard === pending.text) {
      try {
        await navigator.clipboard.writeText("");
        setCopiedMessage(t("clip.cleared"));
        scheduleToastClear(3000);
      } catch (err) {
        logSafeError("Failed to clear clipboard automatically:", err);
      }
    }
  }, [scheduleToastClear, t]);

  useEffect(() => {
    const handleResume = () => {
      if (document.visibilityState === "visible" && sensitiveTargetRef.current) {
        const elapsed = Date.now() - sensitiveTargetRef.current.timestamp;
        if (elapsed >= CLEAR_TIMEOUT_MS) {
          void clearClipboardIfMatching();
        }
      }
    };

    document.addEventListener("visibilitychange", handleResume);
    window.addEventListener("focus", handleResume);

    return () => {
      document.removeEventListener("visibilitychange", handleResume);
      window.removeEventListener("focus", handleResume);
    };
  }, [clearClipboardIfMatching]);

  useEffect(() => {
    return () => {
      if (clearTimerRef.current !== null) {
        window.clearTimeout(clearTimerRef.current);
      }
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      sensitiveTargetRef.current = null;
    };
  }, []);

  // --------------------------------------------------------------------------
  // Handler: copyToClipboard
  // - Writes text to Android bridge or Web Clipboard API and schedules auto-clear.
  // --------------------------------------------------------------------------
  const copyToClipboard = useCallback(
    async (text: string, fieldId?: string, isSensitive: boolean = true): Promise<boolean> => {
      if (!text) return false;

      try {
        if (window.AndroidClipboard) {
          const copiedByAndroid = window.AndroidClipboard.writeText(text, isSensitive) === true;
          if (!copiedByAndroid) {
            if (isSensitive) {
              // Fail closed on Android for sensitive values: Web Clipboard API omits EXTRA_IS_SENSITIVE.
              setCopiedMessage(t("clip.failed"));
              scheduleToastClear(3000);
              return false;
            }
            await navigator.clipboard.writeText(text);
          }
        } else {
          await navigator.clipboard.writeText(text);
        }

        if (clearTimerRef.current !== null) {
          window.clearTimeout(clearTimerRef.current);
          clearTimerRef.current = null;
        }

        const id = fieldId || "default";
        setCopiedFieldId(id);
        setCopiedMessage(isSensitive ? t("clip.copiedSensitive") : t("clip.copied"));

        if (isSensitive) {
          sensitiveTargetRef.current = { text, timestamp: Date.now() };
          clearTimerRef.current = window.setTimeout(() => {
            clearTimerRef.current = null;
            void clearClipboardIfMatching();
          }, CLEAR_TIMEOUT_MS);
          scheduleToastClear(3500);
        } else {
          sensitiveTargetRef.current = null;
          scheduleToastClear(3000);
        }

        return true;
      } catch (err) {
        logSafeError("Clipboard copy failed:", err);
        setCopiedMessage(t("clip.failed"));
        scheduleToastClear(3000);
        return false;
      }
    },
    [clearClipboardIfMatching, scheduleToastClear, t]
  );

  return {
    copiedFieldId,
    copiedMessage,
    copyToClipboard,
    clearSensitiveClipboard: clearClipboardIfMatching,
  };
}
