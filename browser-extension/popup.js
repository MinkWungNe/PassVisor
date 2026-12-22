// ============================================================================
// File: popup.js
// Description: Popup controller for PassVisor Chromium extension.
//              Checks desktop connection first, keeps layouts flat and
//              non-repetitive, and supports plain-language EN/VI copy.
// ============================================================================

const extApi = globalThis.browser ?? globalThis.chrome;
const LANG_KEY = "passvisor_ext_lang";
const THEME_KEY = "passvisor_ext_theme";
const THEME_ORDER = ["system", "light", "dark"];
const APP_VERSION = `v${extApi.runtime?.getManifest?.().version || "0.6.0"}`;

const COPY = {
  en: {
    checking: "Checking connection…",
    setupTitle: "Connect to the app",
    setupDesc: "PassVisor on your computer isn't connected yet.",
    step1: "Open PassVisor on your computer → Settings → Browser Extension.",
    step2: "Copy this code and paste it into the app:",
    step3: "Click Connect in the app, then tap Check Again below.",
    setupHint: "Already connected? Make sure PassVisor is open on your computer.",
    copyId: "Copy",
    copiedId: "Code copied",
    checkAgain: "Check Again",
    idFallback: "Unavailable",
    lockedTitle: "Vault is locked",
    lockedDesc: "Unlock PassVisor on your computer to fill or search your passwords.",
    unlockBtn: "Unlock PassVisor",
    readyTitle: "Ready to fill",
    readyDesc: "Open any sign-in page, or search and add a login right below.",
    noMatchTitle: "No accounts for {host}",
    noMatchDesc: "The account may be saved under another name, or not saved yet.",
    searchVaultBtn: "Search Vault",
    addLoginBtn: "Add Login",
    backBtn: "Back",
    searchPlaceholder: "Search title, username, or site…",
    searchNoResults: "No matching accounts found.",
    addTitle: "Add Login",
    fieldTitle: "Title",
    fieldTitlePlaceholder: "e.g. GitHub",
    fieldUser: "Username or email",
    fieldUserPlaceholder: "you@example.com",
    fieldPass: "Password",
    fieldPassPlaceholder: "Enter password",
    fieldUrl: "Website",
    fieldUrlPlaceholder: "https://example.com",
    showPass: "Show",
    hidePass: "Hide",
    saveBtn: "Save",
    savingBtn: "Saving…",
    savedToast: "Saved",
    errTitleReq: "Please enter a title.",
    errEmptyLogin: "Add a username, password, or website.",
    errSave: "Could not save. Please try again.",
    matchesOne: "1 matching login",
    matchesMany: "{count} matching logins",
    refresh: "Refresh",
    fill: "Fill",
    fill2fa: "Fill + 2FA",
    user: "User",
    pass: "Pass",
    totp: "2FA",
    totpReady: "2FA ready",
    loginFallback: "Login",
    filled: "Filled",
    copiedTotp: "Filled · 2FA copied",
    noForm: "No login form found",
    copiedUser: "Username copied",
    copiedPass: "Password copied",
    copied2fa: "2FA code copied",
    copyFailed: "Could not copy",
    unavailable: "Unavailable",
    generateBtn: "Generate",
    genTitle: "Generator",
    genLength: "Length",
    genRegenerate: "New",
    genCopy: "Copy Password",
    genCopied: "Password copied",
    promptSaveTitle: "Save new login?",
    promptUpdateTitle: "Update saved password?",
    promptSaveAction: "Save",
    promptUpdateAction: "Update",
    promptDismiss: "Dismiss",
    updatedToast: "Password updated",
  },
  vi: {
    checking: "Đang kiểm tra kết nối…",
    setupTitle: "Kết nối với ứng dụng",
    setupDesc: "PassVisor trên máy tính chưa được kết nối.",
    step1: "Mở PassVisor trên máy tính → Cài đặt → Tiện ích trình duyệt.",
    step2: "Chép mã dưới đây rồi dán vào ô trên ứng dụng:",
    step3: "Bấm Kết nối trên ứng dụng, rồi bấm Kiểm tra lại bên dưới.",
    setupHint: "Đã kết nối rồi? Hãy kiểm tra ứng dụng PassVisor đang mở.",
    copyId: "Chép mã",
    copiedId: "Đã chép mã",
    checkAgain: "Kiểm tra lại",
    idFallback: "Không có sẵn",
    lockedTitle: "Kho đang khóa",
    lockedDesc: "Mở khóa PassVisor trên máy tính để tự điền hoặc tìm mật khẩu.",
    unlockBtn: "Mở khóa PassVisor",
    readyTitle: "Sẵn sàng tự điền",
    readyDesc: "Mở bất kỳ trang đăng nhập nào, hoặc tìm và thêm thẻ ngay bên dưới.",
    noMatchTitle: "Chưa có tài khoản cho {host}",
    noMatchDesc: "Tài khoản có thể đang lưu dưới tên khác, hoặc chưa được lưu.",
    searchVaultBtn: "Tìm trong kho",
    addLoginBtn: "Thêm thẻ",
    backBtn: "Quay lại",
    searchPlaceholder: "Tìm theo tên, tài khoản hoặc trang…",
    searchNoResults: "Không tìm thấy tài khoản nào.",
    addTitle: "Thêm thẻ",
    fieldTitle: "Tên thẻ",
    fieldTitlePlaceholder: "vd: GitHub",
    fieldUser: "Tài khoản hoặc email",
    fieldUserPlaceholder: "ten@email.com",
    fieldPass: "Mật khẩu",
    fieldPassPlaceholder: "Nhập mật khẩu",
    fieldUrl: "Trang web",
    fieldUrlPlaceholder: "https://example.com",
    showPass: "Hiện",
    hidePass: "Ẩn",
    saveBtn: "Lưu",
    savingBtn: "Đang lưu…",
    savedToast: "Đã lưu",
    errTitleReq: "Vui lòng nhập tên thẻ.",
    errEmptyLogin: "Nhập ít nhất tài khoản, mật khẩu hoặc trang web.",
    errSave: "Không thể lưu. Vui lòng thử lại.",
    matchesOne: "1 tài khoản khớp",
    matchesMany: "{count} tài khoản khớp",
    refresh: "Làm mới",
    fill: "Điền",
    fill2fa: "Điền + 2FA",
    user: "Tài khoản",
    pass: "Mật khẩu",
    totp: "2FA",
    totpReady: "Đã bật 2FA",
    loginFallback: "Đăng nhập",
    filled: "Đã điền",
    copiedTotp: "Đã điền · chép 2FA",
    noForm: "Không thấy ô đăng nhập",
    copiedUser: "Đã chép tài khoản",
    copiedPass: "Đã chép mật khẩu",
    copied2fa: "Đã chép mã 2FA",
    copyFailed: "Không chép được",
    unavailable: "Không khả dụng",
    generateBtn: "Tạo MK",
    genTitle: "Tạo mật khẩu",
    genLength: "Độ dài",
    genRegenerate: "Tạo mới",
    genCopy: "Sao chép mật khẩu",
    genCopied: "Đã chép mật khẩu",
    promptSaveTitle: "Lưu tài khoản mới?",
    promptUpdateTitle: "Cập nhật mật khẩu đã lưu?",
    promptSaveAction: "Lưu",
    promptUpdateAction: "Cập nhật",
    promptDismiss: "Bỏ qua",
    updatedToast: "Đã cập nhật mật khẩu",
  },
};

const contentEl = document.getElementById("content");
const contentScrollEl = document.getElementById("content-scroll");
const rbTopEl = document.getElementById("rb-top");
const rbBottomEl = document.getElementById("rb-bottom");
const domainLabel = document.getElementById("domain-label");
const toastEl = document.getElementById("toast");
const langToggleBtn = document.getElementById("lang-toggle");
const themeToggleBtn = document.getElementById("theme-toggle");

let activeTab = null;
let currentTheme = (() => {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (THEME_ORDER.includes(saved)) return saved;
  } catch {
    // ignore storage errors
  }
  return "system";
})();

function makeThemeIcon(mode) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", "12");
  svg.setAttribute("height", "12");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const add = (tag, attrs) => {
    const n = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    svg.appendChild(n);
  };
  if (mode === "light") {
    add("circle", { cx: "12", cy: "12", r: "4" });
    add("path", { d: "M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" });
  } else if (mode === "dark") {
    add("path", { d: "M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" });
  } else {
    add("rect", { x: "3", y: "4", width: "18", height: "12", rx: "2" });
    add("path", { d: "M8 20h8M12 16v4" });
  }
  return svg;
}

function applyTheme() {
  if (currentTheme === "system") {
    document.documentElement.removeAttribute("data-theme");
  } else {
    document.documentElement.setAttribute("data-theme", currentTheme);
  }
  themeToggleBtn.innerHTML = "";
  themeToggleBtn.appendChild(makeThemeIcon(currentTheme));
  themeToggleBtn.setAttribute("aria-label", `Theme: ${currentTheme}`);
}

themeToggleBtn.addEventListener("click", () => {
  const idx = THEME_ORDER.indexOf(currentTheme);
  currentTheme = THEME_ORDER[(idx + 1) % THEME_ORDER.length];
  try {
    localStorage.setItem(THEME_KEY, currentTheme);
  } catch {
    // ignore storage errors
  }
  applyTheme();
});

// Keep overflow-y hidden when untransformed content fits so rubber-band translate3d never spawns a phantom scrollbar
function syncScrollOverflow() {
  if (!contentScrollEl || !contentEl) return;
  const overflows = contentEl.offsetHeight > contentScrollEl.clientHeight + 1;
  contentScrollEl.classList.toggle("no-scroll", !overflows);
}

if (typeof ResizeObserver !== "undefined" && contentScrollEl && contentEl) {
  let scrollSyncRaf = null;
  const scheduleSyncScrollOverflow = () => {
    if (scrollSyncRaf !== null) return;
    scrollSyncRaf = requestAnimationFrame(() => {
      scrollSyncRaf = null;
      syncScrollOverflow();
    });
  };
  const ro = new ResizeObserver(scheduleSyncScrollOverflow);
  ro.observe(contentScrollEl);
  ro.observe(contentEl);
}

// Vertical rubber-band overscroll matching Desktop useRubberBand + RubberBandGlowBars
if (!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches && contentScrollEl) {
  let offset = 0;
  let settleTimer = null;

  const updateGlow = (el, intensity) => {
    if (!el) return;
    const clamped = Math.max(0, Math.min(1, intensity));
    el.style.opacity = String(clamped);
    el.style.transform = `scaleX(${0.75 + clamped * 0.25})`;
  };

  const resetBand = () => {
    offset = 0;
    contentEl.style.transition = "transform 180ms cubic-bezier(0.22, 1, 0.36, 1)";
    contentEl.style.transform = "translate3d(0, 0, 0)";
    updateGlow(rbTopEl, 0);
    updateGlow(rbBottomEl, 0);
    syncScrollOverflow();
  };

  contentScrollEl.addEventListener(
    "wheel",
    (e) => {
      if (Math.abs(e.deltaY) < 1) return;
      const { scrollTop, scrollHeight, clientHeight } = contentScrollEl;
      const fitsWithoutScroll = contentEl.offsetHeight <= clientHeight + 1;
      const atTop = fitsWithoutScroll || scrollTop <= 1;
      const atBottom = fitsWithoutScroll || scrollTop + clientHeight >= scrollHeight - 1;
      const pullingDown = e.deltaY < 0 && atTop;
      const pullingUp = e.deltaY > 0 && atBottom;

      if (!pullingDown && !pullingUp && offset === 0) return;

      if (fitsWithoutScroll) {
        contentScrollEl.classList.add("no-scroll");
      }

      const delta = -e.deltaY * 0.28;
      offset = Math.max(-28, Math.min(28, offset + delta));
      contentEl.style.transition = "none";
      contentEl.style.transform = `translate3d(0, ${offset.toFixed(1)}px, 0)`;

      const intensity = Math.min(1, Math.abs(offset) / 18);
      updateGlow(rbTopEl, offset > 0 ? intensity : 0);
      updateGlow(rbBottomEl, offset < 0 ? intensity : 0);

      clearTimeout(settleTimer);
      settleTimer = setTimeout(resetBand, 110);
    },
    { passive: true }
  );
}

applyTheme();
let currentLang = (() => {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved === "vi" || saved === "en") return saved;
  } catch {
    // ignore storage errors
  }
  return (navigator.language || "").toLowerCase().startsWith("vi") ? "vi" : "en";
})();

function t(key, vars) {
  const raw = COPY[currentLang]?.[key] ?? COPY.en[key] ?? key;
  if (!vars) return raw;
  return raw.replace(/\{(\w+)\}/g, (_m, k) => String(vars[k] ?? ""));
}

function showToast(msg) {
  toastEl.textContent = msg;
  setTimeout(() => {
    if (toastEl.textContent === msg) {
      toastEl.textContent = "";
    }
  }, 1900);
}

function createEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function makeStatusIcon(kind, dotTone) {
  const wrap = createEl("div", "icon-badge");
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", "20");
  svg.setAttribute("height", "20");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");

  const add = (tag, attrs) => {
    const node = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    svg.appendChild(node);
  };

  if (kind === "lock") {
    add("rect", { x: "4", y: "11", width: "16", height: "10", rx: "2" });
    add("path", { d: "M8 11V7a4 4 0 0 1 8 0v4" });
  } else if (kind === "check") {
    add("path", { d: "m5 12.5 4.5 4.5L19 7.5" });
  } else if (kind === "search") {
    add("circle", { cx: "11", cy: "11", r: "7" });
    add("path", { d: "m20 20-3.5-3.5" });
  }
  wrap.appendChild(svg);

  if (dotTone) {
    wrap.appendChild(createEl("span", dotTone === "warn" ? "icon-dot warn" : "icon-dot"));
  }
  return wrap;
}

function sendNative(nativeRequest) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ nativeRequest }, (resp) => {
      resolve(resp || { ok: false, error: "NO_RESPONSE" });
    });
  });
}

async function copyText(text, successMsg) {
  // shortcut: MV3 popups terminate timers on blur; upgrade to offscreen/background clearing if required
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMsg);
  } catch {
    showToast(t("copyFailed"));
  }
}

function makeExtensionIdBox() {
  const extId = chrome.runtime?.id || t("idFallback");
  const box = createEl("div", "id-box");
  attachSpotlight(box, 10, 140);
  const code = createEl("span", "id-text", extId);
  const copyBtn = createEl("button", "copy-id-btn", t("copyId"));
  copyBtn.type = "button";
  copyBtn.addEventListener("click", () => {
    if (chrome.runtime?.id) {
      void copyText(chrome.runtime.id, t("copiedId"));
    }
  });
  box.append(code, copyBtn);
  return box;
}

function renderChecking() {
  contentEl.innerHTML = "";
  const block = createEl("div", "state-block");
  block.append(createEl("div", "spinner"), createEl("p", "state-desc", t("checking")));
  contentEl.appendChild(block);
}

function renderConnectOnboarding() {
  contentEl.innerHTML = "";

  const heading = createEl("div", "setup-heading");
  heading.append(
    createEl("h1", "state-title", t("setupTitle")),
    createEl("p", "state-desc", t("setupDesc"))
  );

  // Flat hairline step list (no nested card containers)
  const steps = createEl("div", "steps");

  const s1 = createEl("div", "step");
  s1.append(createEl("span", "step-num", "1"), createEl("span", "", t("step1")));

  const s2Group = createEl("div", "stack");
  const s2 = createEl("div", "step");
  s2.append(createEl("span", "step-num", "2"), createEl("span", "", t("step2")));
  s2Group.append(s2, makeExtensionIdBox());

  const s3 = createEl("div", "step");
  s3.append(createEl("span", "step-num", "3"), createEl("span", "", t("step3")));

  steps.append(s1, s2Group, s3);

  const retryBtn = createEl("button", "primary full", t("checkAgain"));
  retryBtn.type = "button";
  retryBtn.addEventListener("click", () => void init());

  const hint = createEl("p", "hint-line", t("setupHint"));
  contentEl.append(heading, steps, retryBtn, hint);
}

function renderLocked() {
  contentEl.innerHTML = "";

  const block = createEl("div", "state-block");
  block.append(
    makeStatusIcon("lock", "warn"),
    createEl("h1", "state-title", t("lockedTitle")),
    createEl("p", "state-desc", t("lockedDesc"))
  );

  const stack = createEl("div", "stack");
  const unlockBtn = createEl("button", "primary full", t("unlockBtn"));
  unlockBtn.type = "button";
  unlockBtn.addEventListener("click", async () => {
    await sendNative({ type: "unlock_request" });
    window.close();
  });

  const retryBtn = createEl("button", "full", t("checkAgain"));
  retryBtn.type = "button";
  retryBtn.addEventListener("click", () => void init());

  stack.append(unlockBtn, retryBtn);
  contentEl.append(block, stack);
}

function renderReadyNonWebTab() {
  contentEl.innerHTML = "";

  const block = createEl("div", "state-block");
  block.append(
    makeStatusIcon("check", "ok"),
    createEl("h1", "state-title", t("readyTitle")),
    createEl("p", "state-desc", t("readyDesc"))
  );
  contentEl.append(block, makeQuickActionRow());
}

async function fillInTab(entryId, allowManual = false) {
  if (!activeTab?.id || !activeTab.url) return;
  const resp = await sendNative({
    type: "get_credentials",
    entry_id: entryId,
    url: activeTab.url,
    allow_manual: allowManual,
  });
  if (!resp.ok) {
    showToast(resp.error || t("unavailable"));
    return;
  }

  const [{ result: alreadyLoaded }] = await chrome.scripting.executeScript({
    target: { tabId: activeTab.id },
    func: () => typeof passvisorFillCredentials === "function",
  });
  if (!alreadyLoaded) {
    await chrome.scripting.executeScript({
      target: { tabId: activeTab.id },
      files: ["content.js"],
    });
  }
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId: activeTab.id },
    func: (username, password) => passvisorFillCredentials(username, password),
    args: [resp.username || "", resp.password || ""],
  });

  if (resp.totp_code) {
    await copyText(resp.totp_code, t("copiedTotp"));
  } else if (result?.filled) {
    showToast(t("filled"));
  } else {
    showToast(t("noForm"));
  }
}

function getActiveHost() {
  try {
    return new URL(activeTab?.url || "").hostname || "";
  } catch {
    return "";
  }
}

let spotlightSeq = 0;

function attachSpotlight(el, radius = 12, glowSize = 130) {
  el.classList.add("spotlight-card");
  const ns = "http://www.w3.org/2000/svg";
  const gradId = `pv-spot-${++spotlightSeq}`;

  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("class", "spotlight-svg");
  svg.setAttribute("aria-hidden", "true");

  const defs = document.createElementNS(ns, "defs");
  const grad = document.createElementNS(ns, "radialGradient");
  grad.setAttribute("id", gradId);
  grad.setAttribute("gradientUnits", "userSpaceOnUse");
  grad.setAttribute("cx", "-999");
  grad.setAttribute("cy", "-999");
  grad.setAttribute("r", String(glowSize));
  grad.setAttribute("data-spotlight-grad", "1");

  const stop1 = document.createElementNS(ns, "stop");
  stop1.setAttribute("offset", "0%");
  stop1.setAttribute("stop-color", "var(--spotlight-color)");
  stop1.setAttribute("stop-opacity", "1");

  const stop2 = document.createElementNS(ns, "stop");
  stop2.setAttribute("offset", "100%");
  stop2.setAttribute("stop-color", "var(--spotlight-color)");
  stop2.setAttribute("stop-opacity", "0");

  grad.append(stop1, stop2);
  defs.appendChild(grad);

  const rect = document.createElementNS(ns, "rect");
  rect.setAttribute("x", "0.625");
  rect.setAttribute("y", "0.625");
  rect.setAttribute("width", "calc(100% - 1.25px)");
  rect.setAttribute("height", "calc(100% - 1.25px)");
  rect.setAttribute("rx", String(radius));
  rect.setAttribute("ry", String(radius));
  rect.setAttribute("fill", "none");
  rect.setAttribute("stroke", `url(#${gradId})`);
  rect.setAttribute("stroke-width", "1.25");

  svg.append(defs, rect);
  el.appendChild(svg);
}

// Single delegated mousemove coordinator matching Desktop useSpotlight()
if (window.matchMedia?.("(hover: hover)").matches) {
  let pendingX = 0;
  let pendingY = 0;
  let rafId = null;

  document.addEventListener(
    "mousemove",
    (e) => {
      pendingX = e.clientX;
      pendingY = e.clientY;
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        for (const card of document.querySelectorAll(".spotlight-card")) {
          const grad = card.querySelector("[data-spotlight-grad]");
          if (!grad) continue;
          const r = card.getBoundingClientRect();
          grad.setAttribute("cx", String(pendingX - r.left));
          grad.setAttribute("cy", String(pendingY - r.top));
        }
      });
    },
    { passive: true }
  );
}

function buildEntryCard(item, allowManual) {
  const card = createEl("div", "card");
  attachSpotlight(card, 12, 130);
  const top = createEl("div", "entry-top");
  const avatarText = (item.title || "?").trim().charAt(0).toUpperCase() || "?";
  const info = createEl("div", "entry-info");
  info.append(
    createEl("div", "card-title", item.title || "Untitled"),
    createEl(
      "div",
      "card-sub",
      item.username || (item.has_totp ? t("totpReady") : t("loginFallback"))
    )
  );
  top.append(createEl("div", "entry-avatar", avatarText), info);

  const actions = createEl("div", "actions");
  const fillBtn = createEl("button", "primary", item.has_totp ? t("fill2fa") : t("fill"));
  fillBtn.type = "button";
  fillBtn.addEventListener("click", () => void fillInTab(item.id, allowManual));
  actions.appendChild(fillBtn);

  const userBtn = createEl("button", "", t("user"));
  userBtn.type = "button";
  userBtn.disabled = !item.username;
  userBtn.addEventListener("click", () => {
    if (item.username) void copyText(item.username, t("copiedUser"));
  });
  actions.appendChild(userBtn);

  const pwdBtn = createEl("button", "", t("pass"));
  pwdBtn.type = "button";
  pwdBtn.addEventListener("click", async () => {
    const resp = await sendNative({
      type: "get_credentials",
      entry_id: item.id,
      url: activeTab?.url || "",
      allow_manual: allowManual,
    });
    if (resp.ok && resp.password) {
      await copyText(resp.password, t("copiedPass"));
    } else {
      showToast(t("unavailable"));
    }
  });
  actions.appendChild(pwdBtn);

  if (item.has_totp) {
    const otpBtn = createEl("button", "", t("totp"));
    otpBtn.type = "button";
    otpBtn.addEventListener("click", async () => {
      const resp = await sendNative({
        type: "get_credentials",
        entry_id: item.id,
        url: activeTab?.url || "",
        allow_manual: allowManual,
      });
      if (resp.ok && resp.totp_code) {
        await copyText(resp.totp_code, t("copied2fa"));
      } else {
        showToast(t("unavailable"));
      }
    });
    actions.appendChild(otpBtn);
  }

  card.append(top, actions);
  return card;
}

function makeQuickActionRow() {
  const row = createEl("div", "quick-row");
  const searchBtn = createEl("button", "", t("searchVaultBtn"));
  searchBtn.type = "button";
  searchBtn.addEventListener("click", () => renderSearchView());

  const genBtn = createEl("button", "", t("generateBtn"));
  genBtn.type = "button";
  genBtn.addEventListener("click", () => renderGeneratorView());

  const addBtn = createEl("button", "primary", t("addLoginBtn"));
  addBtn.type = "button";
  addBtn.addEventListener("click", () => renderAddLoginView());

  row.append(searchBtn, genBtn, addBtn);
  return row;
}

function generateSecurePassword(length = 18) {
  const sets = [
    "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
    "abcdefghijklmnopqrstuvwxyz",
    "0123456789",
    "!@#$%^&*()-_=+[]{}",
  ];
  const all = sets.join("");
  const randInt = (max) => {
    const limit = 0x100000000 - (0x100000000 % max);
    const buf = new Uint32Array(1);
    while (true) {
      crypto.getRandomValues(buf);
      if (buf[0] < limit) return buf[0] % max;
    }
  };
  const chars = sets.map((s) => s[randInt(s.length)]);
  for (let i = chars.length; i < length; i++) {
    chars.push(all[randInt(all.length)]);
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

function renderGeneratorView() {
  contentEl.innerHTML = "";

  const bar = createEl("div", "sub-bar");
  bar.append(makeBackButton(), createEl("span", "sub-title", t("genTitle")));

  let currentLength = 18;
  let generated = generateSecurePassword(currentLength);

  const box = createEl("div", "card");
  attachSpotlight(box, 12, 140);
  const output = createEl("div", "gen-output", generated);

  const sliderRow = createEl("div", "meta-row");
  const lenLabel = createEl("span", "section-label", `${t("genLength")}: ${currentLength}`);
  sliderRow.appendChild(lenLabel);

  const slider = createEl("input", "gen-slider");
  slider.type = "range";
  slider.min = "10";
  slider.max = "48";
  slider.value = String(currentLength);
  slider.addEventListener("input", () => {
    currentLength = Number(slider.value);
    lenLabel.textContent = `${t("genLength")}: ${currentLength}`;
    generated = generateSecurePassword(currentLength);
    output.textContent = generated;
  });

  const actions = createEl("div", "actions");
  const copyBtn = createEl("button", "primary", t("genCopy"));
  copyBtn.type = "button";
  copyBtn.addEventListener("click", () => void copyText(generated, t("genCopied")));

  const regenBtn = createEl("button", "", t("genRegenerate"));
  regenBtn.type = "button";
  regenBtn.addEventListener("click", () => {
    generated = generateSecurePassword(currentLength);
    output.textContent = generated;
  });

  actions.append(copyBtn, regenBtn);
  box.append(output, sliderRow, slider, actions);
  contentEl.append(bar, box);
}

function getPendingSaveFromBg() {
  return new Promise((resolve) => {
    extApi.runtime.sendMessage({ type: "get_pending_save" }, (resp) => {
      resolve(resp?.pending || null);
    });
  });
}

function clearPendingSaveInBg() {
  return new Promise((resolve) => {
    extApi.runtime.sendMessage({ type: "clear_pending_save" }, () => resolve());
  });
}

function buildPendingSaveBanner(pending) {
  const card = createEl("div", "card prompt-card");
  attachSpotlight(card, 12, 140);
  const titleText =
    pending.mode === "update" ? t("promptUpdateTitle") : t("promptSaveTitle");
  const subText = [pending.title, pending.username].filter(Boolean).join(" · ");

  card.append(
    createEl("div", "card-title", titleText),
    createEl("div", "card-sub", subText)
  );

  const actions = createEl("div", "actions");
  const confirmBtn = createEl(
    "button",
    "primary",
    pending.mode === "update" ? t("promptUpdateAction") : t("promptSaveAction")
  );
  confirmBtn.type = "button";
  confirmBtn.addEventListener("click", async () => {
    confirmBtn.disabled = true;
    const req =
      pending.mode === "update" && pending.entryId
        ? {
            type: "update_login",
            entry_id: pending.entryId,
            username: pending.username || undefined,
            password: pending.password,
            url: pending.url,
          }
        : {
            type: "create_login",
            title: pending.title || getActiveHost() || "Login",
            username: pending.username || "",
            password: pending.password,
            url: pending.url,
          };
    const resp = await sendNative(req);
    if (resp.ok) {
      await clearPendingSaveInBg();
      showToast(pending.mode === "update" ? t("updatedToast") : t("savedToast"));
      void init();
    } else {
      confirmBtn.disabled = false;
      showToast(t("errSave"));
    }
  });

  const dismissBtn = createEl("button", "", t("promptDismiss"));
  dismissBtn.type = "button";
  dismissBtn.addEventListener("click", async () => {
    await clearPendingSaveInBg();
    card.remove();
  });

  actions.append(confirmBtn, dismissBtn);
  card.appendChild(actions);
  return card;
}

function makeBackButton() {
  const btn = createEl("button", "ghost-sm");
  btn.type = "button";
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", "m15 18-6-6 6-6");
  svg.appendChild(path);
  btn.append(svg, createEl("span", "", t("backBtn")));
  btn.addEventListener("click", () => void init());
  return btn;
}

function renderSearchView() {
  contentEl.innerHTML = "";

  const bar = createEl("div", "sub-bar");
  bar.append(makeBackButton(), createEl("span", "sub-title", t("searchVaultBtn")));

  const searchWrap = createEl("div", "spotlight-input-wrap");
  const input = createEl("input", "text-input");
  input.type = "search";
  input.placeholder = t("searchPlaceholder");
  input.autofocus = true;
  searchWrap.appendChild(input);
  attachSpotlight(searchWrap, 10, 160);

  const list = createEl("div", "results-list");
  list.appendChild(createEl("div", "state-block", ""));
  list.firstChild.appendChild(createEl("div", "spinner"));

  let timer = null;
  let seq = 0;
  const runSearch = async (query) => {
    const mySeq = ++seq;
    const resp = await sendNative({ type: "search_entries", query: query.trim() });
    if (mySeq !== seq) return;
    if (!resp.ok) {
      renderConnectOnboarding();
      return;
    }
    if (!resp.unlocked) {
      renderLocked();
      return;
    }
    const items = resp.matches || [];
    list.innerHTML = "";
    if (!items.length) {
      list.appendChild(createEl("p", "empty-inline", t("searchNoResults")));
      return;
    }
    for (const item of items) {
      list.appendChild(buildEntryCard(item, true));
    }
  };

  input.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => void runSearch(input.value), 160);
  });

  contentEl.append(bar, searchWrap, list);
  input.focus();
  void runSearch("");
}

function renderAddLoginView() {
  contentEl.innerHTML = "";

  const bar = createEl("div", "sub-bar");
  bar.append(makeBackButton(), createEl("span", "sub-title", t("addTitle")));

  const form = createEl("form", "stack");
  const makeField = (labelText, type, placeholder, initialValue) => {
    const wrap = createEl("div", "field");
    const label = createEl("label", "field-label", labelText);
    const inputWrap = createEl("div", "spotlight-input-wrap");
    const input = createEl("input", "text-input");
    input.type = type;
    input.placeholder = placeholder;
    input.value = initialValue || "";
    inputWrap.appendChild(input);
    attachSpotlight(inputWrap, 10, 160);
    wrap.append(label, inputWrap);
    return { wrap, input };
  };

  const isWeb =
    activeTab?.url &&
    (activeTab.url.startsWith("http://") || activeTab.url.startsWith("https://"));
  const defaultTitle = isWeb ? getActiveHost() : "";
  const defaultUrl = isWeb ? activeTab.url : "";

  const titleField = makeField(t("fieldTitle"), "text", t("fieldTitlePlaceholder"), defaultTitle);
  const userField = makeField(t("fieldUser"), "text", t("fieldUserPlaceholder"), "");

  const pwdWrap = createEl("div", "field");
  pwdWrap.appendChild(createEl("label", "field-label", t("fieldPass")));
  const pwdRow = createEl("div", "pwd-row");
  const pwdInputWrap = createEl("div", "spotlight-input-wrap");
  const pwdInput = createEl("input", "text-input");
  pwdInput.type = "password";
  pwdInput.placeholder = t("fieldPassPlaceholder");
  pwdInputWrap.appendChild(pwdInput);
  attachSpotlight(pwdInputWrap, 10, 160);
  const toggleBtn = createEl("button", "ghost-sm", t("showPass"));
  toggleBtn.type = "button";
  toggleBtn.addEventListener("click", () => {
    const hidden = pwdInput.type === "password";
    pwdInput.type = hidden ? "text" : "password";
    toggleBtn.textContent = hidden ? t("hidePass") : t("showPass");
  });
  const genInlineBtn = createEl("button", "ghost-sm", t("generateBtn"));
  genInlineBtn.type = "button";
  genInlineBtn.addEventListener("click", () => {
    pwdInput.value = generateSecurePassword(18);
    pwdInput.type = "text";
    toggleBtn.textContent = t("hidePass");
  });
  pwdRow.append(pwdInputWrap, genInlineBtn, toggleBtn);
  pwdWrap.appendChild(pwdRow);

  const urlField = makeField(t("fieldUrl"), "url", t("fieldUrlPlaceholder"), defaultUrl);
  const errEl = createEl("div", "form-error", "");
  const saveBtn = createEl("button", "primary full", t("saveBtn"));
  saveBtn.type = "submit";

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    errEl.textContent = "";
    const title = titleField.input.value.trim();
    const username = userField.input.value.trim();
    const password = pwdInput.value;
    const url = urlField.input.value.trim();

    if (!title) {
      errEl.textContent = t("errTitleReq");
      return;
    }
    if (!username && !password && !url) {
      errEl.textContent = t("errEmptyLogin");
      return;
    }

    saveBtn.disabled = true;
    saveBtn.textContent = t("savingBtn");
    const resp = await sendNative({
      type: "create_login",
      title,
      username,
      password,
      url,
    });
    if (!resp.ok) {
      saveBtn.disabled = false;
      saveBtn.textContent = t("saveBtn");
      errEl.textContent = t("errSave");
      return;
    }
    if (!resp.unlocked) {
      renderLocked();
      return;
    }

    showToast(t("savedToast"));
    void init();
  });

  form.append(titleField.wrap, userField.wrap, pwdWrap, urlField.wrap, errEl, saveBtn);
  contentEl.append(bar, form);
  (defaultTitle ? userField.input : titleField.input).focus();
}

function renderMatches(matches, pendingSave = null) {
  contentEl.innerHTML = "";

  if (pendingSave) {
    contentEl.appendChild(buildPendingSaveBanner(pendingSave));
  }

  if (!matches.length) {
    const host = getActiveHost() || "this site";
    const block = createEl("div", "state-block");
    block.append(
      makeStatusIcon("search", null),
      createEl("h1", "state-title", t("noMatchTitle", { host })),
      createEl("p", "state-desc", t("noMatchDesc"))
    );

    contentEl.append(block, makeQuickActionRow());
    return;
  }

  const meta = createEl("div", "meta-row");
  const countLabel =
    matches.length === 1 ? t("matchesOne") : t("matchesMany", { count: matches.length });
  const refreshBtn = createEl("button", "ghost-sm", t("refresh"));
  refreshBtn.type = "button";
  refreshBtn.addEventListener("click", () => void init());
  meta.append(createEl("span", "section-label", countLabel), refreshBtn);
  contentEl.appendChild(meta);

  for (const item of matches) {
    contentEl.appendChild(buildEntryCard(item, false));
  }
  contentEl.appendChild(makeQuickActionRow());
}

function updateFooterDomain(url) {
  if (url && (url.startsWith("http://") || url.startsWith("https://"))) {
    try {
      domainLabel.textContent = new URL(url).hostname;
      return;
    } catch {
      // fall through
    }
  }
  domainLabel.textContent = APP_VERSION;
}

function updateLangButton() {
  langToggleBtn.textContent = currentLang.toUpperCase();
}

langToggleBtn.addEventListener("click", () => {
  currentLang = currentLang === "en" ? "vi" : "en";
  try {
    localStorage.setItem(LANG_KEY, currentLang);
  } catch {
    // ignore storage errors
  }
  updateLangButton();
  void init();
});

async function init() {
  updateLangButton();
  renderChecking();

  const [tab] = await extApi.tabs.query({ active: true, currentWindow: true });
  activeTab = tab || null;
  const url = activeTab?.url || "";
  updateFooterDomain(url);

  // Step 1. Always check PassVisor Desktop connection first on every tab
  const ping = await sendNative({ type: "ping" });
  if (!ping.ok) {
    renderConnectOnboarding();
    return;
  }

  // Step 2. Connected, vault locked -> prompt unlock
  if (!ping.unlocked) {
    renderLocked();
    return;
  }

  // Step 3. Connected & unlocked, non-web tab -> clean Ready state (no Extension ID)
  if (!url.startsWith("http://") && !url.startsWith("https://")) {
    renderReadyNonWebTab();
    return;
  }

  // Step 4. Web tab -> fetch eTLD+1 matched entries
  const resp = await sendNative({ type: "get_matches", url });
  if (!resp.ok) {
    renderConnectOnboarding();
    return;
  }
  if (!resp.unlocked) {
    renderLocked();
    return;
  }

  const pendingSave = await getPendingSaveFromBg();
  renderMatches(resp.matches || [], pendingSave);
}

void init();
