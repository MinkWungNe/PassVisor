// ============================================================================
// File: content.js
// Description: Explicit user-triggered form autofill helper injected strictly
//              when the user clicks Fill in the PassVisor popup.
// ============================================================================

function passvisorSetInputValue(el, value) {
  const nativeSetter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value"
  )?.set;
  if (nativeSetter) {
    nativeSetter.call(el, value);
  } else {
    el.value = value;
  }
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

function passvisorIsVisible(el) {
  if (!el || el.disabled || el.readOnly) return false;
  const style = window.getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function passvisorFillCredentials(username, password) {
  const inputs = Array.from(document.querySelectorAll("input")).filter(passvisorIsVisible);
  const passwordInput = inputs.find((el) => el.type === "password") || null;

  let usernameInput = null;
  if (passwordInput) {
    const pwdIdx = inputs.indexOf(passwordInput);
    for (let i = pwdIdx - 1; i >= 0; i--) {
      const candidate = inputs[i];
      if (["text", "email", "tel", ""].includes((candidate.type || "").toLowerCase())) {
        usernameInput = candidate;
        break;
      }
    }
  } else {
    usernameInput =
      inputs.find((el) => el.type === "email") ||
      inputs.find((el) =>
        /user|email|login/i.test(`${el.name} ${el.id} ${el.autocomplete}`)
      ) ||
      null;
  }

  let filled = false;
  if (usernameInput && username) {
    passvisorSetInputValue(usernameInput, username);
    filled = true;
  }
  if (passwordInput && password) {
    passvisorSetInputValue(passwordInput, password);
    filled = true;
  }
  return { filled };
}
