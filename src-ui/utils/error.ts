// ============================================================================
// File: error.ts
// Description: Shared error formatting utility for Tauri IPC and async hooks.
// ============================================================================

// ----------------------------------------------------------------------------
// 1. getErrorMessage
// - Extracts a human-readable message from Tauri errors, Error instances, or raw values.
//
// Args:
//   - err: Thrown error value from IPC or async operations.
//   - fallback: Optional default message when extraction yields nothing.
//
// Return:
//   - string: Formatted error message suitable for display.
// ----------------------------------------------------------------------------
function sanitizeDisplayMessage(raw: string, fallback?: string): string {
  let text = raw.trim();
  if (!text) return fallback ?? "";

  // Unwrap JSON-formatted Tauri CommandError payloads ({"code","message"})
  if (text.startsWith("{") && text.endsWith("}")) {
    try {
      const parsed = JSON.parse(text) as { message?: unknown };
      if (typeof parsed.message === "string" && parsed.message.trim()) {
        text = parsed.message.trim();
      }
    } catch {
      // Keep original text if not valid JSON
    }
  }

  // In production builds, redact local filesystem paths before displaying to UI
  if (!import.meta.env.DEV) {
    text = text
      .replace(/[A-Za-z]:\\[^\s"'<>|]+/g, "[local-path]")
      .replace(/\/(?:data|storage|Users|home|var|tmp|mnt)\/[^\s"'<>|]+/g, "[local-path]");
  }

  return text || fallback || "";
}

export function getErrorMessage(err: unknown, fallback?: string): string {
  if (typeof err === "object" && err !== null && "message" in err) {
    const msg = String((err as { message: unknown }).message);
    if (msg) return sanitizeDisplayMessage(msg, fallback);
  }
  if (typeof err === "string" && err) return sanitizeDisplayMessage(err, fallback);
  return fallback ?? sanitizeDisplayMessage(String(err));
}

// ----------------------------------------------------------------------------
// 2. getErrorCode
// - Extracts the structured uppercase error code from a Tauri CommandError.
//
// Args:
//   - err: Thrown error object or Error instance containing a JSON payload.
//
// Return:
//   - string | undefined: Machine-readable error code if present.
// ----------------------------------------------------------------------------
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

// ----------------------------------------------------------------------------
// 3. logSafeError
// - Logs detailed errors in development while emitting only safe error codes
//   in production builds to avoid leaking runtime payloads in WebView logs.
// ----------------------------------------------------------------------------
export function logSafeError(context: string, err: unknown): void {
  if (import.meta.env.DEV) {
    console.error(context, err);
    return;
  }
  const code = getErrorCode(err) ?? (err instanceof Error ? err.name : "UNKNOWN_ERROR");
  console.error(context, code);
}
