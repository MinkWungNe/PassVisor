// ============================================================================
// File: error.ts
// Description: Shared error formatting utility for Tauri IPC and async hooks.
// ============================================================================

/**
 * Extracts a human-readable error message from Tauri CommandError objects,
 * standard Error instances, or arbitrary thrown values.
 */
export function getErrorMessage(err: unknown, fallback?: string): string {
  if (typeof err === "object" && err !== null && "message" in err) {
    const msg = String((err as { message: unknown }).message);
    if (msg) return msg;
  }
  if (typeof err === "string" && err) return err;
  return fallback ?? String(err);
}
