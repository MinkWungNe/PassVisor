// ============================================================================
// File: observer.js
// Description: Lightweight passive submit observer detecting login/password
//              form submissions to offer an in-popup Save/Update prompt.
// ============================================================================

(() => {
  const extApi = globalThis.browser ?? globalThis.chrome;
  if (!extApi?.runtime?.sendMessage) return;

  function isVisibleInput(el) {
    if (!el || el.disabled) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  document.addEventListener(
    "submit",
    (event) => {
      const form = event.target;
      if (!(form instanceof HTMLFormElement)) return;

      const inputs = Array.from(form.querySelectorAll("input")).filter(isVisibleInput);
      const pwdInputs = inputs.filter((el) => el.type === "password" && el.value.length > 0);
      if (!pwdInputs.length) return;

      // Prefer the last non-empty password input (handles password change forms)
      const pwdInput = pwdInputs[pwdInputs.length - 1];
      const pwdIdx = inputs.indexOf(pwdInput);
      let username = "";
      for (let i = pwdIdx - 1; i >= 0; i--) {
        const cand = inputs[i];
        if (["text", "email", "tel", ""].includes((cand.type || "").toLowerCase())) {
          const val = (cand.value || "").trim();
          if (val) {
            username = val;
            break;
          }
        }
      }

      try {
        extApi.runtime.sendMessage({
          type: "captured_login",
          payload: {
            url: window.location.href,
            title: window.location.hostname || document.title || "Login",
            username,
            password: pwdInput.value,
          },
        });
      } catch {
        // Ignore if extension context was reloaded
      }
    },
    true
  );

  // Relay Passkey bridge messages from MAIN world to background Native Host.
  // Explicitly whitelist fields and use a dedicated message type so a hostile
  // webpage cannot override `type` to invoke privileged popup-only native requests.
  window.addEventListener("message", (event) => {
    if (
      event.source !== window ||
      event.origin !== window.location.origin ||
      !event.data ||
      event.data.source !== "passvisor-passkey-req"
    ) {
      return;
    }
    const { requestId, action, payload } = event.data;
    if (
      typeof requestId !== "string" ||
      !requestId ||
      requestId.length > 128 ||
      (action !== "passkey_create" && action !== "passkey_get") ||
      !payload ||
      typeof payload !== "object"
    ) {
      return;
    }

    const sanitizedPayload =
      action === "passkey_create"
        ? {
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
            rp_id: typeof payload.rp_id === "string" ? payload.rp_id : "",
            client_data_json:
              typeof payload.client_data_json === "string" ? payload.client_data_json : "",
            allow_credentials: Array.isArray(payload.allow_credentials)
              ? payload.allow_credentials.filter((x) => typeof x === "string")
              : [],
          };

    try {
      const reply = (response) => {
        window.postMessage(
          { source: "passvisor-passkey-resp", requestId, response: response || null },
          window.location.origin
        );
      };
      const maybePromise = extApi.runtime.sendMessage(
        { type: "passkey_bridge", action, payload: sanitizedPayload },
        reply
      );
      if (maybePromise && typeof maybePromise.then === "function") {
        maybePromise.then(reply).catch(() => reply(null));
      }
    } catch {
      window.postMessage(
        { source: "passvisor-passkey-resp", requestId, response: null },
        window.location.origin
      );
    }
  });
})();
