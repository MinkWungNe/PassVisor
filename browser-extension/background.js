// ============================================================================
// File: background.js
// Description: Manifest V3 service worker relaying popup messages strictly to
//              the registered PassVisor Native Messaging host.
// ============================================================================

const NATIVE_HOST_NAME = "com.minkwungne.passvisor";

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || !message.nativeRequest) {
    return false;
  }

  chrome.runtime.sendNativeMessage(NATIVE_HOST_NAME, message.nativeRequest, (response) => {
    if (chrome.runtime.lastError) {
      sendResponse({
        ok: false,
        error: chrome.runtime.lastError.message || "NATIVE_HOST_UNAVAILABLE",
      });
      return;
    }
    sendResponse(response || { ok: false, error: "EMPTY_RESPONSE" });
  });

  // Keep message channel open for async Native Messaging callback
  return true;
});
