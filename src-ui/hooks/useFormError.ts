// ============================================================================
// File: useFormError.ts
// Description: Shared hook managing form error messages and synchronized 500ms
//              submit-button shake feedback with automatic timer cleanup.
// ============================================================================

import { useCallback, useEffect, useRef, useState } from "react";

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

  const clearError = useCallback(() => {
    clearTimer();
    setError(null);
    setIsShaking(false);
  }, [clearTimer]);

  return { error, setError, isShaking, triggerError, clearError };
}
