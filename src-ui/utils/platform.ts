// ============================================================================
// File: platform.ts
// Description: Runtime OS platform helpers distinguishing Android WebView from
//              Desktop environments independently of viewport width.
// ============================================================================

// ----------------------------------------------------------------------------
// 1. isAndroidPlatform
// - Detects whether the frontend is running inside an Android WebView or browser.
//
// Return:
//   - boolean: True on Android runtime environments, false otherwise.
// ----------------------------------------------------------------------------
export function isAndroidPlatform(): boolean {
  if (typeof window === "undefined") return false;
  if (typeof window.AndroidInsets !== "undefined") return true;
  return /Android/i.test(window.navigator.userAgent);
}
