// ============================================================================
// File: passkey_bridge.js
// Description: MAIN-world WebAuthn Passkey bridge wrapping
//              navigator.credentials.create / .get for PassVisor Desktop with
//              automatic fallback to native browser/OS authenticators.
// ============================================================================

(() => {
  if (globalThis.__PASSVISOR_PASSKEY_BRIDGE__) return;
  globalThis.__PASSVISOR_PASSKEY_BRIDGE__ = true;

  if (!navigator.credentials || typeof navigator.credentials.create !== "function") {
    return;
  }

  const origCreate = navigator.credentials.create.bind(navigator.credentials);
  const origGet = navigator.credentials.get.bind(navigator.credentials);

  function toBase64Url(buf) {
    const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function fromBase64Url(str) {
    const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.buffer;
  }

  function requestExtension(action, payload) {
    return new Promise((resolve) => {
      const requestId = `pv_pk_${Date.now()}_${Math.random().toString(36).slice(2)}`;
      const timer = setTimeout(() => {
        window.removeEventListener("message", onReply);
        resolve(null);
      }, 4500);

      function onReply(event) {
        if (event.source !== window || !event.data || event.data.source !== "passvisor-passkey-resp") {
          return;
        }
        if (event.data.requestId !== requestId) return;
        clearTimeout(timer);
        window.removeEventListener("message", onReply);
        resolve(event.data.response || null);
      }

      window.addEventListener("message", onReply);
      window.postMessage(
        { source: "passvisor-passkey-req", requestId, action, payload },
        window.location.origin
      );
    });
  }

  navigator.credentials.create = async function passvisorCreate(options) {
    if (!options || !options.publicKey) {
      return origCreate(options);
    }
    try {
      const pk = options.publicKey;
      const rpId = (pk.rp && pk.rp.id) || window.location.hostname;
      const clientDataJSON = JSON.stringify({
        type: "webauthn.create",
        challenge: toBase64Url(pk.challenge),
        origin: window.location.origin,
        crossOrigin: false,
      });

      const resp = await requestExtension("passkey_create", {
        origin: window.location.origin,
        rp_id: rpId,
        rp_name: (pk.rp && pk.rp.name) || rpId,
        user_handle: toBase64Url(pk.user.id),
        user_name: pk.user.name || "",
        user_display_name: pk.user.displayName || pk.user.name || "",
        exclude_credentials: (pk.excludeCredentials || []).map((c) => toBase64Url(c.id)),
      });

      if (!resp || !resp.ok || !resp.passkey_create) {
        return origCreate(options);
      }

      const d = resp.passkey_create;
      const rawId = fromBase64Url(d.credential_id);
      const clientDataBuf = new TextEncoder().encode(clientDataJSON).buffer;
      const attObjBuf = fromBase64Url(d.attestation_object);
      const authDataBuf = fromBase64Url(d.authenticator_data);
      const spkiBuf = fromBase64Url(d.public_key_spki);

      return {
        id: d.credential_id,
        rawId,
        type: "public-key",
        authenticatorAttachment: "platform",
        getClientExtensionResults: () => ({}),
        response: {
          clientDataJSON: clientDataBuf,
          attestationObject: attObjBuf,
          getTransports: () => ["internal", "hybrid"],
          getAuthenticatorData: () => authDataBuf,
          getPublicKey: () => spkiBuf,
          getPublicKeyAlgorithm: () => d.algorithm || -7,
        },
      };
    } catch {
      return origCreate(options);
    }
  };

  navigator.credentials.get = async function passvisorGet(options) {
    if (!options || !options.publicKey) {
      return origGet(options);
    }
    try {
      const pk = options.publicKey;
      const rpId = pk.rpId || window.location.hostname;
      const clientDataJSON = JSON.stringify({
        type: "webauthn.get",
        challenge: toBase64Url(pk.challenge),
        origin: window.location.origin,
        crossOrigin: false,
      });

      const resp = await requestExtension("passkey_get", {
        origin: window.location.origin,
        rp_id: rpId,
        client_data_json: clientDataJSON,
        allow_credentials: (pk.allowCredentials || []).map((c) => toBase64Url(c.id)),
      });

      if (!resp || !resp.ok || !resp.passkey_assertion) {
        return origGet(options);
      }

      const d = resp.passkey_assertion;
      const rawId = fromBase64Url(d.credential_id);
      const clientDataBuf = new TextEncoder().encode(clientDataJSON).buffer;
      const authDataBuf = fromBase64Url(d.authenticator_data);
      const sigBuf = fromBase64Url(d.signature);
      const userHandleBuf = d.user_handle ? fromBase64Url(d.user_handle) : null;

      return {
        id: d.credential_id,
        rawId,
        type: "public-key",
        authenticatorAttachment: "platform",
        getClientExtensionResults: () => ({}),
        response: {
          clientDataJSON: clientDataBuf,
          authenticatorData: authDataBuf,
          signature: sigBuf,
          userHandle: userHandleBuf,
        },
      };
    } catch {
      return origGet(options);
    }
  };
})();
