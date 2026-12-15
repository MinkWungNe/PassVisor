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

/**
 * Extracts the structured uppercase `code` string from a Tauri CommandError object.
 */
export function getErrorCode(err: unknown): string | undefined {
  if (typeof err === "object" && err !== null && "code" in err) {
    const code = (err as { code: unknown }).code;
    if (typeof code === "string" && code) return code;
  }
  if (err instanceof Error) {
    try {
      const parsed = JSON.parse(err.message) as { code?: unknown };
      if (typeof parsed.code === "string" && parsed.code) return parsed.code;
    } catch {
      // Ignore non-JSON error messages
    }
  }
  return undefined;
}
