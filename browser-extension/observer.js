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

  // Relay Passkey bridge messages from MAIN world to background Native Host
  window.addEventListener("message", (event) => {
    if (event.source !== window || !event.data || event.data.source !== "passvisor-passkey-req") {
      return;
    }
    const { requestId, action, payload } = event.data;
    if (!requestId || (action !== "passkey_create" && action !== "passkey_get")) {
      return;
    }
    try {
      const nativeRequest = { type: action, ...payload };
      const maybePromise = extApi.runtime.sendMessage({ nativeRequest }, (response) => {
        window.postMessage(
          { source: "passvisor-passkey-resp", requestId, response: response || null },
          window.location.origin
        );
      });
      if (maybePromise && typeof maybePromise.then === "function") {
        maybePromise
          .then((response) => {
            window.postMessage(
              { source: "passvisor-passkey-resp", requestId, response: response || null },
              window.location.origin
            );
          })
          .catch(() => {
            window.postMessage(
              { source: "passvisor-passkey-resp", requestId, response: null },
              window.location.origin
            );
          });
      }
    } catch {
      window.postMessage(
        { source: "passvisor-passkey-resp", requestId, response: null },
        window.location.origin
      );
    }
  });
})();
