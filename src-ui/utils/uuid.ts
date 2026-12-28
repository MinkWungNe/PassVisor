// ============================================================================
// File: uuid.ts
// Description: Cryptographically secure UUID v4 generator with fallback for
//              older Android 8.0+ System WebView builds lacking crypto.randomUUID.
// ============================================================================

/**
 * Generates an RFC 4122 version 4 UUID using `crypto.randomUUID()` when
 * available, falling back to `crypto.getRandomValues()` on older WebViews
 * (e.g. Android 8.0-10 System WebView < Chrome 92).
 */
export function generateUuid(): string {
  const c = typeof globalThis !== "undefined" ? globalThis.crypto : undefined;
  if (c && typeof c.randomUUID === "function") {
    return c.randomUUID();
  }
  if (c && typeof c.getRandomValues === "function") {
    const bytes = new Uint8Array(16);
    c.getRandomValues(bytes);
    // RFC 4122 v4: set version (0100) and variant (10xx) bits
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0"));
    return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex.slice(6, 8).join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10, 16).join("")}`;
  }
  throw new Error("Secure random generator is unavailable in this WebView.");
}
