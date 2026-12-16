// ============================================================================
// File: platform.ts
// Description: Runtime OS platform helpers distinguishing Android WebView from
//              Desktop environments independently of viewport width.
// ============================================================================

export function isAndroidPlatform(): boolean {
  if (typeof window === "undefined") return false;
  if (typeof window.AndroidInsets !== "undefined") return true;
  return /Android/i.test(window.navigator.userAgent);
}
