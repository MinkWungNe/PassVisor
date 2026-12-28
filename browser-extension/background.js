// ============================================================================
// File: background.js
// Description: Manifest V3 background worker relaying popup/shortcut messages
//              to the PassVisor Native Messaging host and managing ephemeral
//              RAM-only Save/Update prompts (60s TTL, zero disk persistence).
// ============================================================================

const extApi = globalThis.browser ?? globalThis.chrome;
const NATIVE_HOST_NAME = "com.minkwungne.passvisor";
const PENDING_SAVE_KEY = "passvisor_pending_save";
const PENDING_TTL_MS = 60_000;

let memoryPendingSave = null;

function sendNativePromise(nativeRequest) {
  return new Promise((resolve) => {
    try {
      const maybePromise = extApi.runtime.sendNativeMessage(
        NATIVE_HOST_NAME,
        nativeRequest,
        (response) => {
          if (extApi.runtime.lastError) {
            resolve({
              ok: false,
              error: extApi.runtime.lastError.message || "NATIVE_HOST_UNAVAILABLE",
            });
            return;
          }
          resolve(response || { ok: false, error: "EMPTY_RESPONSE" });
        }
      );
      if (maybePromise && typeof maybePromise.then === "function") {
        maybePromise
          .then((resp) => resolve(resp || { ok: false, error: "EMPTY_RESPONSE" }))
          .catch((err) =>
            resolve({ ok: false, error: err?.message || "NATIVE_HOST_UNAVAILABLE" })
          );
      }
    } catch (err) {
      resolve({ ok: false, error: err?.message || "NATIVE_HOST_UNAVAILABLE" });
    }
  });
}

async function setPendingSave(entry) {
  memoryPendingSave = entry;
  try {
    if (extApi.storage?.session) {
      if (entry) {
        await extApi.storage.session.set({ [PENDING_SAVE_KEY]: entry });
      } else {
        await extApi.storage.session.remove(PENDING_SAVE_KEY);
      }
    }
  } catch {
    // RAM fallback already updated
  }
  try {
    await extApi.action?.setBadgeText?.({ text: entry ? "1" : "" });
    if (entry) {
      await extApi.action?.setBadgeBackgroundColor?.({ color: "#18181b" });
    }
  } catch {
    // Ignore badge errors on unsupported environments
  }
}

async function getPendingSave() {
  let item = memoryPendingSave;
  try {
    if (!item && extApi.storage?.session) {
      const stored = await extApi.storage.session.get(PENDING_SAVE_KEY);
      item = stored?.[PENDING_SAVE_KEY] || null;
    }
  } catch {
    // Use RAM copy
  }
  if (!item || Date.now() > item.expiresAt) {
    if (item) {
      await setPendingSave(null);
    }
    return null;
  }
  return item;
}

async function handleCapturedLogin(payload) {
  if (!payload || !payload.password || !payload.url) return;
  if (!payload.url.startsWith("http://") && !payload.url.startsWith("https://")) return;

  const matchesResp = await sendNativePromise({
    type: "get_matches",
    url: payload.url,
  });

  // Only offer prompt when desktop app is connected and unlocked
  if (!matchesResp.ok || !matchesResp.unlocked) return;

  const matches = matchesResp.matches || [];
  const lowerUser = (payload.username || "").trim().toLowerCase();
  const existing = matches.find((m) => {
    const mUser = (m.username || "").trim().toLowerCase();
    return lowerUser ? mUser === lowerUser : matches.length === 1;
  });

  await setPendingSave({
    mode: existing ? "update" : "create",
    entryId: existing ? existing.id : null,
    title: existing ? existing.title : payload.title || "Login",
    username: (payload.username || "").trim(),
    password: payload.password,
    url: payload.url,
    expiresAt: Date.now() + PENDING_TTL_MS,
  });
}

async function handleQuickFillCommand() {
  try {
    const tabs = await extApi.tabs.query({ active: true, currentWindow: true });
    const tab = tabs?.[0];
    if (!tab?.id || !tab.url) return;
    if (!tab.url.startsWith("http://") && !tab.url.startsWith("https://")) return;

    const matchesResp = await sendNativePromise({ type: "get_matches", url: tab.url });
    if (!matchesResp.ok || !matchesResp.unlocked) {
      if (extApi.action?.openPopup) {
        try {
          await extApi.action.openPopup();
        } catch {
          // Popup open may be restricted outside user gesture
        }
      }
      return;
    }

    const matches = matchesResp.matches || [];
    if (matches.length === 1) {
      const cred = await sendNativePromise({
        type: "get_credentials",
        entry_id: matches[0].id,
        url: tab.url,
        allow_manual: false,
      });
      if (!cred.ok) return;

      await extApi.scripting.executeScript({
        target: { tabId: tab.id },
        files: ["content.js"],
      });
      await extApi.scripting.executeScript({
        target: { tabId: tab.id },
        func: (username, password) => {
          if (typeof passvisorFillCredentials === "function") {
            return passvisorFillCredentials(username, password);
          }
          return { filled: false };
        },
        args: [cred.username || "", cred.password || ""],
      });
    } else if (extApi.action?.openPopup) {
      try {
        await extApi.action.openPopup();
      } catch {
        // Ignore if browser blocks programmatic popup open
      }
    }
  } catch {
    // Ignore restricted pages (chrome://, about:, etc.)
  }
}

extApi.commands?.onCommand?.addListener((command) => {
  if (command === "fill-credentials") {
    void handleQuickFillCommand();
  }
});

function resolveSenderUrl(sender) {
  const raw = sender?.url || sender?.tab?.url || "";
  if (typeof raw !== "string") return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed;
  } catch {
    return null;
  }
}

extApi.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message !== "object") return false;
  if (sender?.id && extApi.runtime?.id && sender.id !== extApi.runtime.id) {
    return false;
  }

  const isContentScript = Boolean(sender?.tab);

  if (message.type === "captured_login") {
    const senderUrl = resolveSenderUrl(sender);
    if (!senderUrl || !message.payload || typeof message.payload !== "object") {
      return false;
    }
    void handleCapturedLogin({
      ...message.payload,
      url: senderUrl.href,
      title: senderUrl.hostname || message.payload.title || "Login",
    });
    return false;
  }

  if (message.type === "passkey_bridge") {
    const senderUrl = resolveSenderUrl(sender);
    const { action, payload } = message;
    if (
      !senderUrl ||
      (action !== "passkey_create" && action !== "passkey_get") ||
      !payload ||
      typeof payload !== "object"
    ) {
      sendResponse({ ok: false, error: "INVALID_PASSKEY_REQUEST" });
      return false;
    }

    const nativeRequest =
      action === "passkey_create"
        ? {
            type: "passkey_create",
            origin: senderUrl.origin,
            rp_id: typeof payload.rp_id === "string" ? payload.rp_id : "",
            rp_name: typeof payload.rp_name === "string" ? payload.rp_name : "",
            user_handle: typeof payload.user_handle === "string" ? payload.user_handle : "",
            user_name: typeof payload.user_name === "string" ? payload.user_name : "",
            user_display_name:
              typeof payload.user_display_name === "string" ? payload.user_display_name : "",
            exclude_credentials: Array.isArray(payload.exclude_credentials)
              ? payload.exclude_credentials.filter((x) => typeof x === "string")
              : [],
          }
        : {
            type: "passkey_get",
            origin: senderUrl.origin,
            rp_id: typeof payload.rp_id === "string" ? payload.rp_id : "",
            client_data_json:
              typeof payload.client_data_json === "string" ? payload.client_data_json : "",
            allow_credentials: Array.isArray(payload.allow_credentials)
              ? payload.allow_credentials.filter((x) => typeof x === "string")
              : [],
          };

    void sendNativePromise(nativeRequest).then((resp) => sendResponse(resp));
    return true;
  }

  // Privileged popup-only actions: never allow webpage content scripts to invoke them.
  if (isContentScript) {
    sendResponse({ ok: false, error: "FORBIDDEN_SENDER" });
    return false;
  }

  if (message.type === "get_pending_save") {
    void getPendingSave().then((pending) => sendResponse({ ok: true, pending }));
    return true;
  }

  if (message.type === "clear_pending_save") {
    void setPendingSave(null).then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message.nativeRequest) {
    void sendNativePromise(message.nativeRequest).then((resp) => sendResponse(resp));
    return true;
  }

  return false;
});
