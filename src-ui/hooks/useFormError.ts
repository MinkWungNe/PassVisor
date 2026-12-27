// ============================================================================
// File: useFormError.ts
// Description: Shared hook managing form error messages and synchronized 500ms
//              submit-button shake feedback with automatic timer cleanup.
// ============================================================================

import { useCallback, useEffect, useRef, useState } from "react";

// ----------------------------------------------------------------------------
// 1. useFormError
// - Manages form error state paired with a 500ms shake animation flag.
//
// Args:
//   - None.
//
// Return:
//   - Object: Error state, shake flag, and trigger/clear helper callbacks.
// ----------------------------------------------------------------------------
export function useFormError() {
  const [error, setError] = useState<string | null>(null);
  const [isShaking, setIsShaking] = useState(false);
  const timerRef = useRef<number | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => clearTimer, [clearTimer]);

  // --------------------------------------------------------------------------
  // Handler: triggerError
  // - Sets an error message and triggers a timed 500ms shake animation.
  // --------------------------------------------------------------------------
  const triggerError = useCallback(
    (message: string) => {
      clearTimer();
      setError(message);
      setIsShaking(true);
      timerRef.current = window.setTimeout(() => {
        setIsShaking(false);
        timerRef.current = null;
      }, 500);
    },
    [clearTimer]
  );

  // --------------------------------------------------------------------------
  // Handler: clearError
  // - Clears the active error message and cancels any pending shake timer.
  // --------------------------------------------------------------------------
  const clearError = useCallback(() => {
    clearTimer();
    setError(null);
    setIsShaking(false);
  }, [clearTimer]);

  return { error, setError, isShaking, triggerError, clearError };
}
