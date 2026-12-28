// ============================================================================
// File: useVault.ts
// Description: Custom React hook managing vault lifecycle state (status, unlock,
//              lock, initialization) and periodic sync with backend.
// ============================================================================

import { useCallback, useEffect, useState } from "react";
import {
  getBiometricStatus,
  getVaultStatus,
  initVault,
  lockVault,
  unlockVault,
  unlockVaultWithBiometric,
} from "../services/tauriApi";
import {
  BiometricPromptOptions,
  BiometricStatus,
  BiometricUnlockResult,
  VaultStatus,
} from "../types";
import { getErrorCode, getErrorMessage, logSafeError } from "../utils/error";

export interface VaultHookState {
  status: VaultStatus | null;
  biometricStatus: BiometricStatus | null;
  isLoading: boolean;
  error: string | null;
  initialize: (masterPassword: string) => Promise<boolean>;
  unlock: (masterPassword: string) => Promise<boolean>;
  unlockWithBiometric: (prompts?: BiometricPromptOptions) => Promise<BiometricUnlockResult>;
  lock: () => Promise<void>;
  refreshStatus: () => Promise<void>;
  refreshBiometricStatus: () => Promise<void>;
}

// ----------------------------------------------------------------------------
// 1. useVault
// - Manages global vault lifecycle and coordinates with backend session status.
//
// Args:
//   - None.
//
// Return:
//   - VaultHookState: Lifecycle flags, error reporting, and dispatch actions.
// ----------------------------------------------------------------------------
export function useVault(): VaultHookState {
  const [status, setStatus] = useState<VaultStatus | null>(null);
  const [biometricStatus, setBiometricStatus] = useState<BiometricStatus | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const refreshBiometricStatus = useCallback(async () => {
    try {
      const bio = await getBiometricStatus();
      setBiometricStatus(bio);
    } catch {
      setBiometricStatus(null);
    }
  }, []);

  // --------------------------------------------------------------------------
  // Handler: refreshStatus
  // - Fetches latest initialization and lock status from backend.
  // --------------------------------------------------------------------------
  const refreshStatus = useCallback(async () => {
    try {
      const s = await getVaultStatus();
      setStatus(s);
      setError(null);
      if (s.is_initialized) {
        void refreshBiometricStatus();
      } else {
        setBiometricStatus(null);
      }
    } catch (err: unknown) {
      logSafeError("Failed to query vault status:", err);
      setError(getErrorMessage(err));
    } finally {
      setIsLoading(false);
    }
  }, [refreshBiometricStatus]);

  useEffect(() => {
    refreshStatus();
  }, [refreshStatus]);

  // Periodic polling + immediate resume check when unlocked to detect auto-lock expiration
  useEffect(() => {
    if (!status?.is_unlocked) return;

    const verifyUnlocked = () => {
      getVaultStatus()
        .then((s) => {
          if (!s.is_unlocked) {
            setStatus((prev) => (prev ? { ...prev, is_unlocked: false } : s));
            void refreshBiometricStatus();
          }
        })
        .catch(() => {});
    };

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        verifyUnlocked();
      }
    };

    const interval = setInterval(verifyUnlocked, 10000);
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("focus", verifyUnlocked);

    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("focus", verifyUnlocked);
    };
  }, [status?.is_unlocked, refreshBiometricStatus]);

  // --------------------------------------------------------------------------
  // Handler: initialize
  // - Sets up new vault and derives master key on Argon2id background thread.
  // --------------------------------------------------------------------------
  const initialize = useCallback(
    async (masterPassword: string): Promise<boolean> => {
      setIsLoading(true);
      setError(null);
      try {
        await initVault(masterPassword);
        await refreshStatus();
        return true;
      } catch (err: unknown) {
        logSafeError("Vault initialization failed:", err);
        setError(getErrorMessage(err));
        return false;
      } finally {
        setIsLoading(false);
      }
    },
    [refreshStatus]
  );

  // --------------------------------------------------------------------------
  // Handler: unlock
  // - Validates master password and establishes memory session.
  // --------------------------------------------------------------------------
  const unlock = useCallback(
    async (masterPassword: string): Promise<boolean> => {
      setIsLoading(true);
      setError(null);
      try {
        await unlockVault(masterPassword);
        await refreshStatus();
        return true;
      } catch (err: unknown) {
        logSafeError("Vault unlock failed:", err);
        setError(getErrorMessage(err, "Invalid Master Password"));
        return false;
      } finally {
        setIsLoading(false);
      }
    },
    [refreshStatus]
  );

  // --------------------------------------------------------------------------
  // Handler: unlockWithBiometric
  // - Prompts OS biometrics / Windows Hello to unwrap stored master key.
  // --------------------------------------------------------------------------
  const unlockWithBiometric = useCallback(
    async (prompts?: BiometricPromptOptions): Promise<BiometricUnlockResult> => {
      setIsLoading(true);
      setError(null);
      try {
        await unlockVaultWithBiometric(prompts);
        await refreshStatus();
        return { ok: true };
      } catch (err: unknown) {
        const code = getErrorCode(err);
        const message = getErrorMessage(err, "Biometric verification failed");
        if (code === "BIOMETRIC_INVALIDATED") {
          void refreshBiometricStatus();
        }
        return { ok: false, code, message };
      } finally {
        setIsLoading(false);
      }
    },
    [refreshStatus, refreshBiometricStatus]
  );

  // --------------------------------------------------------------------------
  // Handler: lock
  // - Flushes active session and reverts UI to lock screen.
  // --------------------------------------------------------------------------
  const lock = useCallback(async () => {
    setIsLoading(true);
    try {
      await lockVault();
    } catch (err) {
      logSafeError("Vault lock IPC error:", err);
    } finally {
      setStatus((prev) => (prev ? { ...prev, is_unlocked: false } : null));
      void refreshBiometricStatus();
      setIsLoading(false);
    }
  }, [refreshBiometricStatus]);

  return {
    status,
    biometricStatus,
    isLoading,
    error,
    initialize,
    unlock,
    unlockWithBiometric,
    lock,
    refreshStatus,
    refreshBiometricStatus,
  };
}
