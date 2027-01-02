// ============================================================================
// File: mockApi.ts
// Description: Standalone Web Mock service providing realistic in-memory &
//              localStorage simulated vault data for fast browser UI/UX design.
// ============================================================================

import { generateUuid } from "../utils/uuid";
import {
  AndroidAutofillStatus,
  AttachmentMeta,
  BackupPreview,
  BiometricStatus,
  BreachCheckReport,
  BulkLabelUpdateResult,
  ConflictMode,
  CustomCategory,
  ExportFormat,
  getEntryCategories,
  getEntryTemplate,
  ImportResult,
  InstalledAndroidApp,
  isBuiltinTemplate,
  JoinSyncResult,
  ParsedTotpUri,
  PasskeySummary,
  QrScanResponse,
  RemoteProviderInput,
  RemoteVaultInspectResult,
  SyncCycleReport,
  SyncStatus,
  ThirdPartyFormat,
  ThirdPartyPreview,
  TotpAlgorithm,
  TotpCodeResult,
  TotpItemSummary,
  VaultEntry,
  VaultEntryHeader,
  VaultHealthItem,
  VaultHealthReport,
  VaultStatus,
} from "../types";
import { validateCategoryName } from "./categoryValidation";
import { calculatePasswordStrength } from "./passwordGen";

// --------------------------------------------------------------------------
// Section: Storage Keys & Demo Seed Data
// - LocalStorage/SessionStorage keys and realistic initial demo vault entries.
// --------------------------------------------------------------------------
const STORAGE_KEY = "passvisor_web_mock_entries_v1";
const CATEGORIES_STORAGE_KEY = "passvisor_web_mock_categories_v1";
const AUTOLOCK_STORAGE_KEY = "passvisor_web_mock_autolock_v1";
const LOCK_STATE_KEY = "passvisor_web_mock_locked_v1";
const BIOMETRIC_STORAGE_KEY = "passvisor_web_mock_biometric_v1";
const SYNC_STORAGE_KEY = "passvisor_web_mock_sync_v1";
const TRASH_RETENTION_SECS = 30 * 24 * 60 * 60;
const MAX_PASSWORD_HISTORY_ITEMS = 10;

type MockEntryRecord = VaultEntry & { deleted_at?: number | null };

function isShowcaseMode(): boolean {
  try {
    return (
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("showcase") === "1"
    );
  } catch {
    return false;
  }
}

const SHOWCASE_DEMO_CATEGORIES: CustomCategory[] = [
  { id: "cat-personal", name: "Personal", created_at: 1766000000, updated_at: 1766000000 },
  { id: "cat-work", name: "Work", created_at: 1766000100, updated_at: 1766000100 },
  { id: "cat-finance", name: "Finance", created_at: 1766000200, updated_at: 1766000200 },
];

const SHOWCASE_DEMO_ENTRIES: VaultEntry[] = [
  {
    id: "showcase-github",
    title: "GitHub",
    category: "login",
    categories: ["login", "Work"],
    template: "login",
    is_favorite: true,
    fields: [
      { id: "sc-gh-1", label: "Username", field_type: "text", value: "minh.tran" },
      { id: "sc-gh-2", label: "Password", field_type: "concealed", value: "K9#vL2!mP84@xQ7wR5nB" },
      { id: "sc-gh-3", label: "Website", field_type: "url", value: "https://github.com" },
      {
        id: "sc-gh-totp",
        label: "2FA Authenticator",
        field_type: "totp",
        value: "otpauth://totp/GitHub:minh.tran?secret=JBSWY3DPEHPK3PXP&issuer=GitHub",
      },
    ],
    notes: "Primary developer account with Passkey and 2FA enabled.",
    password_updated_at: 1766800000,
    created_at: 1765000000,
    updated_at: 1766900000,
  },
  {
    id: "showcase-apple",
    title: "Apple Account",
    category: "login",
    categories: ["login", "Personal"],
    template: "login",
    is_favorite: true,
    fields: [
      { id: "sc-ap-1", label: "Email", field_type: "text", value: "minh.tran@icloud.com" },
      { id: "sc-ap-2", label: "Password", field_type: "concealed", value: "R4$tN9&bV2!cX7mK3pL8" },
      { id: "sc-ap-3", label: "Website", field_type: "url", value: "https://account.apple.com" },
      {
        id: "sc-ap-totp",
        label: "2FA Authenticator",
        field_type: "totp",
        value: "otpauth://totp/Apple:minh.tran%40icloud.com?secret=NB2W45DFOIZAU43P&issuer=Apple",
      },
    ],
    notes: "Synced across MacBook and iPhone.",
    password_updated_at: 1766700000,
    created_at: 1765100000,
    updated_at: 1766880000,
  },
  {
    id: "showcase-google",
    title: "Google",
    category: "login",
    categories: ["login", "Personal"],
    template: "login",
    is_favorite: true,
    fields: [
      { id: "sc-gg-1", label: "Email", field_type: "text", value: "minh.tran@gmail.com" },
      { id: "sc-gg-2", label: "Password", field_type: "concealed", value: "M7!qW3#zX8$vC2nB6jH9" },
      { id: "sc-gg-3", label: "Website", field_type: "url", value: "https://accounts.google.com" },
      {
        id: "sc-gg-totp",
        label: "2FA Authenticator",
        field_type: "totp",
        value: "otpauth://totp/Google:minh.tran%40gmail.com?secret=MFRGGZDFMZTWQ2LK&issuer=Google",
      },
    ],
    notes: "Personal email, Drive sync, and Calendar.",
    password_updated_at: 1766600000,
    created_at: 1765200000,
    updated_at: 1766850000,
  },
  {
    id: "showcase-cloudflare",
    title: "Cloudflare",
    category: "login",
    categories: ["login", "Work"],
    template: "login",
    is_favorite: true,
    fields: [
      { id: "sc-cf-1", label: "Email", field_type: "text", value: "ops@studio.dev" },
      { id: "sc-cf-2", label: "Password", field_type: "concealed", value: "T6@pL9#kM4!wQ2zX8nV5" },
      { id: "sc-cf-3", label: "Dashboard", field_type: "url", value: "https://dash.cloudflare.com" },
      {
        id: "sc-cf-totp",
        label: "2FA Authenticator",
        field_type: "totp",
        value: "otpauth://totp/Cloudflare:ops%40studio.dev?secret=KRSXG5CTMVRXEZLU&issuer=Cloudflare",
      },
    ],
    notes: "DNS and R2 storage buckets.",
    password_updated_at: 1766500000,
    created_at: 1765300000,
    updated_at: 1766820000,
  },
  {
    id: "showcase-proton",
    title: "Proton Mail",
    category: "login",
    categories: ["login", "Personal"],
    template: "login",
    is_favorite: false,
    fields: [
      { id: "sc-pm-1", label: "Email", field_type: "text", value: "minh.tran@proton.me" },
      { id: "sc-pm-2", label: "Password", field_type: "concealed", value: "Z3!xC7@vB9#nM4kL2pQ8" },
      { id: "sc-pm-3", label: "Website", field_type: "url", value: "https://account.proton.me" },
      {
        id: "sc-pm-totp",
        label: "2FA Authenticator",
        field_type: "totp",
        value: "otpauth://totp/Proton:minh.tran%40proton.me?secret=GEZDGNBVGY3TQOJQ&issuer=Proton",
      },
    ],
    created_at: 1765400000,
    updated_at: 1766780000,
  },
  {
    id: "showcase-spotify",
    title: "Spotify",
    category: "login",
    categories: ["login", "Personal"],
    template: "login",
    is_favorite: false,
    fields: [
      { id: "sc-sp-1", label: "Email", field_type: "text", value: "minh.tran@gmail.com" },
      { id: "sc-sp-2", label: "Password", field_type: "concealed", value: "W5#eR8$tY2!uI9oP4aS7" },
      { id: "sc-sp-3", label: "Website", field_type: "url", value: "https://accounts.spotify.com" },
    ],
    created_at: 1765500000,
    updated_at: 1766740000,
  },
  {
    id: "showcase-figma",
    title: "Figma",
    category: "login",
    categories: ["login", "Work"],
    template: "login",
    is_favorite: false,
    fields: [
      { id: "sc-fg-1", label: "Work Email", field_type: "text", value: "minh.tran@studio.design" },
      { id: "sc-fg-2", label: "Password", field_type: "concealed", value: "D8@fG3#hJ6!kL9zX2cV5" },
      { id: "sc-fg-3", label: "Website", field_type: "url", value: "https://www.figma.com" },
    ],
    created_at: 1765600000,
    updated_at: 1766700000,
  },
  {
    id: "showcase-discord",
    title: "Discord",
    category: "login",
    categories: ["login", "Personal"],
    template: "login",
    is_favorite: false,
    fields: [
      { id: "sc-dc-1", label: "Username", field_type: "text", value: "minhtran" },
      { id: "sc-dc-2", label: "Password", field_type: "concealed", value: "B4!nM7@qW2#eR5tY8uI3" },
      { id: "sc-dc-3", label: "Website", field_type: "url", value: "https://discord.com/login" },
      {
        id: "sc-dc-totp",
        label: "2FA Authenticator",
        field_type: "totp",
        value: "otpauth://totp/Discord:minhtran?secret=MZXW6YTBOI5GC43T&issuer=Discord",
      },
    ],
    created_at: 1765700000,
    updated_at: 1766660000,
  },
  {
    id: "showcase-card",
    title: "Visa Platinum",
    category: "card",
    categories: ["card", "Finance"],
    template: "card",
    is_favorite: false,
    fields: [
      { id: "sc-cd-1", label: "Cardholder Name", field_type: "text", value: "MINH TRAN" },
      { id: "sc-cd-2", label: "Card Number", field_type: "concealed", value: "4532 8910 2345 8841" },
      { id: "sc-cd-3", label: "Expiration Date", field_type: "text", value: "09/29" },
      { id: "sc-cd-4", label: "Security Code (CVV)", field_type: "concealed", value: "742" },
      { id: "sc-cd-5", label: "PIN", field_type: "concealed", value: "4829" },
    ],
    notes: "Primary everyday card for travel and online subscriptions.",
    created_at: 1765800000,
    updated_at: 1766620000,
  },
  {
    id: "showcase-wifi",
    title: "Studio Wi-Fi 6E",
    category: "wifi",
    categories: ["wifi", "Personal"],
    template: "wifi",
    is_favorite: false,
    fields: [
      { id: "sc-wf-1", label: "Network Name (SSID)", field_type: "text", value: "Studio-Fiber-6E" },
      { id: "sc-wf-2", label: "Password", field_type: "concealed", value: "S7ud10-F1b3r-2026-WPA3!" },
      { id: "sc-wf-3", label: "Router Admin", field_type: "url", value: "http://192.168.1.1" },
    ],
    created_at: 1765900000,
    updated_at: 1766580000,
  },
  {
    id: "showcase-aws",
    title: "AWS Console",
    category: "totp",
    categories: ["totp", "Work"],
    template: "totp",
    is_favorite: false,
    fields: [
      { id: "sc-aw-1", label: "Account", field_type: "text", value: "admin@studio.dev" },
      {
        id: "sc-aw-totp",
        label: "2FA Authenticator",
        field_type: "totp",
        value: "otpauth://totp/AWS:admin%40studio.dev?secret=ORSXG5A5MF3XG5DM&issuer=AWS",
      },
    ],
    created_at: 1766000000,
    updated_at: 1766540000,
  },
  {
    id: "showcase-recovery",
    title: "Emergency Recovery Note",
    category: "note",
    categories: ["note", "Personal"],
    template: "note",
    is_favorite: false,
    fields: [
      { id: "sc-rc-1", label: "Backup Drive", field_type: "text", value: "USB Vault Key — Desk Safe" },
      { id: "sc-rc-2", label: "Last Verified", field_type: "date", value: "2026-12-20" },
    ],
    notes: "Encrypted .pvbackup archive and printed 256-bit recovery key stored offline.",
    created_at: 1766100000,
    updated_at: 1766500000,
  },
];

const SHOWCASE_PASSKEYS: Record<string, PasskeySummary[]> = {
  "showcase-github": [
    {
      credential_id: "pk-github-demo-01",
      rp_id: "github.com",
      rp_name: "GitHub",
      user_name: "minh.tran",
      user_display_name: "Minh Tran",
      created_at: 1766400000,
      last_used_at: 1766895000,
    },
  ],
  "showcase-apple": [
    {
      credential_id: "pk-apple-demo-01",
      rp_id: "apple.com",
      rp_name: "Apple",
      user_name: "minh.tran@icloud.com",
      user_display_name: "Minh Tran",
      created_at: 1766450000,
      last_used_at: 1766870000,
    },
  ],
  "showcase-google": [
    {
      credential_id: "pk-google-demo-01",
      rp_id: "google.com",
      rp_name: "Google",
      user_name: "minh.tran@gmail.com",
      user_display_name: "Minh Tran",
      created_at: 1766480000,
      last_used_at: 1766840000,
    },
  ],
};

const INITIAL_DEMO_ENTRIES: VaultEntry[] = [
  {
    id: "demo-google",
    title: "Google Workspace",
    category: "login",
    is_favorite: true,
    fields: [
      { id: "f-1", label: "Email / Username", field_type: "text", value: "alex.chen@gmail.com" },
      { id: "f-2", label: "Master Password", field_type: "concealed", value: "g8#K9$vL2!mP90@x" },
      { id: "f-3", label: "Sign-in URL", field_type: "url", value: "https://accounts.google.com" },
    ],
    notes: "Primary personal account with 2-Step Verification backup codes stored in secure vault.",
    created_at: 1718000000,
    updated_at: 1718050000,
  },
  {
    id: "demo-github",
    title: "GitHub Enterprise",
    category: "login",
    is_favorite: true,
    fields: [
      { id: "f-4", label: "Username", field_type: "text", value: "octocat_engineer" },
      { id: "f-5", label: "Account Password", field_type: "concealed", value: "p@ssw0rd!GH-8902-Secure" },
      { id: "f-6", label: "Repository URL", field_type: "url", value: "https://github.com" },
      { id: "f-7", label: "Personal Access Token", field_type: "concealed", value: "ghp_984fjk324098fkldsj09324aZbC" },
      {
        id: "f-totp-demo",
        label: "2FA Authenticator",
        field_type: "totp",
        value: "otpauth://totp/GitHub:octocat_engineer?secret=JBSWY3DPEHPK3PXP&issuer=GitHub",
      },
    ],
    notes: "Production organization access with Ed25519 signing key.",
    password_history: [
      {
        field_label: "Account Password",
        value: "gh-legacy-token#2024",
        changed_at: 1715000000,
      },
    ],
    password_updated_at: 1718150000,
    created_at: 1718100000,
    updated_at: 1718150000,
  },
  {
    id: "demo-card",
    title: "Chase Sapphire Reserve",
    category: "card",
    is_favorite: true,
    fields: [
      { id: "f-8", label: "Cardholder Name", field_type: "text", value: "ALEXANDER CHEN" },
      { id: "f-9", label: "Card Number", field_type: "concealed", value: "4111 2222 3333 4444" },
      { id: "f-10", label: "Expiration Date", field_type: "text", value: "08/29" },
      { id: "f-11", label: "Security Code (CVV)", field_type: "concealed", value: "892" },
      { id: "f-12", label: "ATM PIN", field_type: "concealed", value: "5028" },
    ],
    notes: "Primary business travel & dining card with airport lounge pass.",
    created_at: 1718200000,
    updated_at: 1718220000,
  },
  {
    id: "demo-ssh",
    title: "Production Bastion SSH",
    category: "note",
    is_favorite: false,
    fields: [
      { id: "f-13", label: "Bastion Host", field_type: "text", value: "bastion.us-east-1.internal" },
      { id: "f-14", label: "Port", field_type: "text", value: "2222" },
      { id: "f-15", label: "Passphrase", field_type: "concealed", value: "K3y-Vault-Ch41n-2026-Zeroize!" },
    ],
    notes: "Disaster recovery cluster access. Strict firewall white-list active.",
    created_at: 1718250000,
    updated_at: 1718290000,
  },
  {
    id: "demo-wifi",
    title: "Home Studio Wi-Fi 6E",
    category: "note",
    is_favorite: false,
    fields: [
      { id: "f-16", label: "Network SSID", field_type: "text", value: "CyberSanctuary-6E" },
      { id: "f-17", label: "WPA3 Passphrase", field_type: "concealed", value: "W1F1-P@ss-Ultra-Fast-99" },
      { id: "f-18", label: "Gateway Router", field_type: "url", value: "http://192.168.1.1" },
    ],
    notes: "Private 10Gbps fiber optic mesh network.",
    created_at: 1718300000,
    updated_at: 1718310000,
  },
  {
    id: "demo-totp-vpn",
    title: "Company VPN",
    category: "totp",
    is_favorite: false,
    fields: [
      { id: "f-vpn-acc", label: "Account", field_type: "text", value: "alex.chen@corp.io" },
      {
        id: "f-vpn-totp",
        label: "2FA Authenticator",
        field_type: "totp",
        value: "otpauth://totp/CompanyVPN:alex.chen%40corp.io?secret=MFRGGZDFMZTWQ2LK&issuer=CompanyVPN",
      },
    ],
    created_at: 1718320000,
    updated_at: 1718320000,
  },
];

// --------------------------------------------------------------------------
// Section: MockVaultService — State & Persistence
// - In-memory vault state backed by browser localStorage and sessionStorage.
// --------------------------------------------------------------------------
class MockVaultService {
  private entries: MockEntryRecord[] = [];
  private categories: CustomCategory[] = [];
  private isUnlocked: boolean = true;
  private isInitialized: boolean = true;
  private masterPassword: string | null = null;

  constructor() {
    this.loadState();
  }

  private loadState() {
    if (isShowcaseMode()) {
      this.entries = JSON.parse(JSON.stringify(SHOWCASE_DEMO_ENTRIES));
      this.categories = JSON.parse(JSON.stringify(SHOWCASE_DEMO_CATEGORIES));
      this.isUnlocked = true;
      return;
    }
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) {
        this.entries = JSON.parse(stored);
        // Ensure existing localStorage previews receive the live Phase 3 2FA sample field once
        const hasAnyTotp = this.entries.some((e) =>
          e.fields?.some((f) => f.field_type === "totp")
        );
        if (!hasAnyTotp) {
          const githubDemo = this.entries.find((e) => e.id === "demo-github");
          if (githubDemo) {
            githubDemo.fields.push({
              id: "f-totp-demo",
              label: "2FA Authenticator",
              field_type: "totp",
              value:
                "otpauth://totp/GitHub:octocat_engineer?secret=JBSWY3DPEHPK3PXP&issuer=GitHub",
            });
            this.persist();
          }
        }
        const hasStandaloneTotp = this.entries.some((e) => e.category === "totp");
        if (!hasStandaloneTotp) {
          const vpnDemo = INITIAL_DEMO_ENTRIES.find((e) => e.id === "demo-totp-vpn");
          if (vpnDemo) {
            this.entries.push(JSON.parse(JSON.stringify(vpnDemo)));
            this.persist();
          }
        }
      } else {
        this.entries = [...INITIAL_DEMO_ENTRIES];
        this.persist();
      }

      const storedCategories = localStorage.getItem(CATEGORIES_STORAGE_KEY);
      if (storedCategories) {
        this.categories = JSON.parse(storedCategories);
      }

      const lockedFlag = sessionStorage.getItem(LOCK_STATE_KEY);
      this.isUnlocked = lockedFlag !== "true";
    } catch {
      this.entries = [...INITIAL_DEMO_ENTRIES];
      this.categories = [];
      this.isUnlocked = true;
    }
  }

  private persist() {
    if (isShowcaseMode()) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.entries));
      localStorage.setItem(CATEGORIES_STORAGE_KEY, JSON.stringify(this.categories));
    } catch {
      // Ignored in restricted iframe/browser environments
    }
  }

  // --------------------------------------------------------------------------
  // Section: Vault Lifecycle & Security Settings
  // - Status, init, unlock, lock, trash auto-purge, and password rotation.
  // --------------------------------------------------------------------------
  async getVaultStatus(): Promise<VaultStatus> {
    return {
      is_initialized: this.isInitialized,
      is_unlocked: this.isUnlocked,
    };
  }

  async initVault(masterPassword: string): Promise<void> {
    this.isInitialized = true;
    this.isUnlocked = true;
    this.masterPassword = masterPassword;
    sessionStorage.removeItem(LOCK_STATE_KEY);
  }

  async unlockVault(masterPassword: string): Promise<void> {
    if (this.masterPassword !== null && masterPassword !== this.masterPassword) {
      throw { code: "INVALID_MASTER_PASSWORD", message: "Invalid master password" };
    }
    this.isUnlocked = true;
    sessionStorage.removeItem(LOCK_STATE_KEY);
    this.autoPurgeExpiredTrash();
  }

  private autoPurgeExpiredTrash() {
    const cutoff = Math.floor(Date.now() / 1000) - TRASH_RETENTION_SECS;
    const before = this.entries.length;
    this.entries = this.entries.filter(
      (e) => e.deleted_at == null || e.deleted_at > cutoff
    );
    if (this.entries.length !== before) {
      this.persist();
    }
  }

  async changeMasterPassword(currentPassword: string, newPassword: string): Promise<void> {
    if (!currentPassword || (this.masterPassword !== null && currentPassword !== this.masterPassword)) {
      throw { code: "INVALID_MASTER_PASSWORD", message: "Invalid master password" };
    }
    if (newPassword.length < 8) {
      throw { code: "INVALID_INPUT", message: "Master password must be at least 8 characters long" };
    }
    if (newPassword === currentPassword) {
      throw { code: "INVALID_INPUT", message: "New master password must be different from current password" };
    }
    this.masterPassword = newPassword;
    localStorage.removeItem(BIOMETRIC_STORAGE_KEY);
  }

  async lockVault(): Promise<void> {
    this.isUnlocked = false;
    sessionStorage.setItem(LOCK_STATE_KEY, "true");
  }

  async resetActivity(): Promise<void> {
    // No-op in browser mock
  }

  // --------------------------------------------------------------------------
  // Section: Entries, Trash & Search
  // - Entry CRUD, password history tracking, soft-delete/restore, and search.
  // --------------------------------------------------------------------------
  async listEntryHeaders(): Promise<VaultEntryHeader[]> {
    return this.entries
      .filter((e) => e.deleted_at == null)
      .sort((a, b) => {
        if (a.is_favorite !== b.is_favorite) {
          return a.is_favorite ? -1 : 1;
        }
        return b.updated_at - a.updated_at;
      })
      .map((e) => ({
        id: e.id,
        title: e.title,
        category: e.category,
        categories: e.categories ? [...e.categories] : [e.category],
        template: e.template ?? null,
        is_favorite: e.is_favorite,
        updated_at: e.updated_at,
      }));
  }

  async getEntry(id: string): Promise<VaultEntry | null> {
    const entry = this.entries.find((e) => e.id === id);
    if (!entry) return null;
    const copy: MockEntryRecord = JSON.parse(JSON.stringify(entry));
    delete copy.deleted_at;
    return copy;
  }

  async createEntry(entry: VaultEntry): Promise<void> {
    const now = Math.floor(Date.now() / 1000);
    const hasConcealed = entry.fields.some(
      (f) => f.field_type === "concealed" && f.value.length > 0
    );
    const newEntry: MockEntryRecord = {
      ...entry,
      id: entry.id || `demo-${Date.now()}`,
      password_history: entry.password_history ?? [],
      password_updated_at:
        entry.password_updated_at ?? (hasConcealed ? entry.updated_at || now : null),
      created_at: entry.created_at || now,
      updated_at: now,
      deleted_at: null,
    };
    this.entries.unshift(newEntry);
    this.persist();
  }

  async updateEntry(entry: VaultEntry): Promise<void> {
    const idx = this.entries.findIndex((e) => e.id === entry.id);
    if (idx === -1) return;
    const existing = this.entries[idx];
    const now = entry.updated_at || Math.floor(Date.now() / 1000);
    const history = [...(existing.password_history ?? [])];
    let passwordChanged = false;
    const matchedIdx = new Set<number>();

    for (const oldF of existing.fields) {
      if (oldF.field_type !== "concealed" || !oldF.value) continue;
      let newIdx = entry.fields.findIndex(
        (nf) => nf.id === oldF.id && nf.field_type === "concealed"
      );
      if (newIdx === -1) {
        newIdx = entry.fields.findIndex(
          (nf, i) =>
            !matchedIdx.has(i) &&
            nf.field_type === "concealed" &&
            nf.label.toLowerCase() === oldF.label.toLowerCase()
        );
      }
      const changed =
        newIdx === -1 ? true : entry.fields[newIdx].value !== oldF.value;
      if (newIdx !== -1) matchedIdx.add(newIdx);
      if (changed) {
        passwordChanged = true;
        const latest = history[0];
        if (!latest || latest.field_label !== oldF.label || latest.value !== oldF.value) {
          history.unshift({
            field_label: oldF.label,
            value: oldF.value,
            changed_at: now,
          });
        }
      }
    }

    if (!passwordChanged) {
      for (let i = 0; i < entry.fields.length; i += 1) {
        const nf = entry.fields[i];
        if (nf.field_type === "concealed" && nf.value) {
          const oldF = existing.fields.find((of) => of.id === nf.id);
          if (!matchedIdx.has(i) || (oldF && !oldF.value)) {
            passwordChanged = true;
            break;
          }
        }
      }
    }

    this.entries[idx] = {
      ...entry,
      password_history: history.slice(0, MAX_PASSWORD_HISTORY_ITEMS),
      password_updated_at: passwordChanged
        ? now
        : existing.password_updated_at ?? entry.password_updated_at ?? null,
      android_packages: entry.android_packages ?? existing.android_packages ?? [],
      updated_at: now,
      deleted_at: existing.deleted_at ?? null,
    };
    this.persist();
  }

  async softDeleteEntry(id: string): Promise<boolean> {
    const entry = this.entries.find((e) => e.id === id && e.deleted_at == null);
    if (!entry) return false;
    const now = Math.floor(Date.now() / 1000);
    entry.deleted_at = now;
    entry.updated_at = now;
    this.persist();
    return true;
  }

  async listTrashedEntries(): Promise<VaultEntryHeader[]> {
    return this.entries
      .filter((e) => e.deleted_at != null)
      .sort((a, b) => (b.deleted_at ?? 0) - (a.deleted_at ?? 0))
      .map((e) => ({
        id: e.id,
        title: e.title,
        category: e.category,
        categories: e.categories ? [...e.categories] : [e.category],
        template: e.template ?? null,
        is_favorite: e.is_favorite,
        updated_at: e.updated_at,
        deleted_at: e.deleted_at ?? null,
      }));
  }

  async restoreEntry(id: string): Promise<boolean> {
    const entry = this.entries.find((e) => e.id === id && e.deleted_at != null);
    if (!entry) return false;
    const lower = entry.category.trim().toLowerCase();
    const isBuiltIn = isBuiltinTemplate(lower);
    if (isBuiltIn) {
      entry.category = lower;
    } else {
      const activeCustom = this.categories.find(
        (c) => c.name.toLowerCase() === lower
      );
      entry.category = activeCustom ? activeCustom.name : "note";
    }
    entry.deleted_at = null;
    entry.updated_at = Math.floor(Date.now() / 1000);
    this.persist();
    return true;
  }

  async purgeEntry(id: string): Promise<boolean> {
    const initialLen = this.entries.length;
    this.entries = this.entries.filter((e) => e.id !== id);
    const deleted = this.entries.length < initialLen;
    if (deleted) this.persist();
    return deleted;
  }

  async emptyTrash(): Promise<number> {
    const before = this.entries.length;
    this.entries = this.entries.filter((e) => e.deleted_at == null);
    const removed = before - this.entries.length;
    if (removed > 0) this.persist();
    return removed;
  }

  async toggleFavorite(id: string): Promise<boolean> {
    const entry = this.entries.find((e) => e.id === id && e.deleted_at == null);
    if (entry) {
      entry.is_favorite = !entry.is_favorite;
      entry.updated_at = Math.floor(Date.now() / 1000);
      this.persist();
      return entry.is_favorite;
    }
    return false;
  }

  async searchEntryHeaders(query: string, category?: string): Promise<VaultEntryHeader[]> {
    const q = query.toLowerCase().trim();
    const results = this.entries.filter((e) => {
      if (e.deleted_at != null) return false;
      const matchCategory =
        !category ||
        category === "all" ||
        (isBuiltinTemplate(category)
          ? getEntryTemplate(e) === category.toLowerCase()
          : getEntryCategories(e).some((c) => c.toLowerCase() === category.toLowerCase()));
      if (!matchCategory) return false;
      if (!q) return true;

      const titleMatch = e.title.toLowerCase().includes(q);
      const noteMatch = e.notes?.toLowerCase().includes(q);
      const fieldMatch = e.fields.some(
        (f) =>
          f.field_type !== "concealed" &&
          f.field_type !== "totp" &&
          (f.label.toLowerCase().includes(q) || f.value.toLowerCase().includes(q))
      );
      return titleMatch || noteMatch || fieldMatch;
    });
    return results.map((e) => ({
      id: e.id,
      title: e.title,
      category: e.category,
      categories: e.categories ? [...e.categories] : [e.category],
      template: e.template ?? null,
      is_favorite: e.is_favorite,
      updated_at: e.updated_at,
    }));
  }

  // --------------------------------------------------------------------------
  // Section: Custom Categories & Auto-Lock
  // - Label creation, deletion, renaming, and auto-lock timeout persistence.
  // --------------------------------------------------------------------------
  async listCategories(): Promise<CustomCategory[]> {
    return [...this.categories].sort((a, b) => a.name.localeCompare(b.name));
  }

  async createCategory(rawName: string): Promise<CustomCategory> {
    const check = validateCategoryName(
      rawName,
      this.categories.map((c) => c.name)
    );
    if (!check.ok) {
      throw new Error(check.errorKey);
    }

    const now = Math.floor(Date.now() / 1000);
    const cat: CustomCategory = {
      id: generateUuid(),
      name: check.name,
      created_at: now,
      updated_at: now,
    };
    this.categories.push(cat);
    this.persist();
    return cat;
  }

  async deleteCategory(id: string): Promise<boolean> {
    const target = this.categories.find((c) => c.id === id);
    if (!target) return false;

    this.categories = this.categories.filter((c) => c.id !== id);
    const targetLower = target.name.toLowerCase();
    this.entries = this.entries.map((entry) => {
      const nextPrimary = entry.category.toLowerCase() === targetLower ? "note" : entry.category;
      const nextCats = (entry.categories ?? []).filter((c) => c.toLowerCase() !== targetLower);
      return {
        ...entry,
        category: nextPrimary,
        categories: nextCats.length > 0 ? nextCats : [nextPrimary],
      };
    });
    this.persist();
    return true;
  }

  async renameCategory(id: string, rawName: string): Promise<CustomCategory> {
    const name = rawName.trim();
    if (!name) {
      throw new Error(JSON.stringify({ code: "INVALID_INPUT", message: "Category name cannot be empty." }));
    }
    const target = this.categories.find((c) => c.id === id);
    if (!target) {
      throw new Error(JSON.stringify({ code: "INVALID_INPUT", message: "Category not found." }));
    }
    const clash = this.categories.some(
      (c) => c.id !== id && c.name.toLowerCase() === name.toLowerCase()
    );
    if (clash) {
      throw new Error(JSON.stringify({ code: "INVALID_INPUT", message: "Category already exists." }));
    }
    const now = Math.floor(Date.now() / 1000);
    const oldName = target.name;
    const updated: CustomCategory = { ...target, name, updated_at: now };
    this.categories = this.categories.map((c) => (c.id === id ? updated : c));
    const oldLower = oldName.toLowerCase();
    this.entries = this.entries.map((e) => ({
      ...e,
      category: e.category.toLowerCase() === oldLower ? name : e.category,
      categories: e.categories
        ? e.categories.map((c) => (c.toLowerCase() === oldLower ? name : c))
        : e.categories,
    }));
    this.persist();
    return updated;
  }

  async getAutoLockTimeout(): Promise<number> {
    try {
      const raw = localStorage.getItem(AUTOLOCK_STORAGE_KEY);
      const parsed = raw ? Number(raw) : 300;
      return [60, 300, 900, 1800].includes(parsed) ? parsed : 300;
    } catch {
      return 300;
    }
  }

  async setAutoLockTimeout(timeoutSecs: number): Promise<void> {
    try {
      localStorage.setItem(AUTOLOCK_STORAGE_KEY, String(timeoutSecs));
    } catch {
      // Ignore in restricted storage environments
    }
  }

  // --------------------------------------------------------------------------
  // Section: Backup Export & Third-Party Import
  // - Mock `.pvbackup` download/parsing, conflict resolution, and CSV/JSON import.
  // --------------------------------------------------------------------------
  async exportVaultBackup(_filePath: string, backupPassword?: string | null): Promise<number> {
    const payload = {
      format: "passvisor-backup",
      version: 1,
      mock_password: backupPassword || null,
      exported_at: Math.floor(Date.now() / 1000),
      categories: this.categories,
      entries: this.entries,
    };
    const json = JSON.stringify(payload, null, 2);
    if (typeof document !== "undefined") {
      const blob = new Blob([json], { type: "application/octet-stream" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "passvisor-backup.pvbackup";
      a.click();
      URL.revokeObjectURL(url);
    }
    return json.length;
  }

  private parseMockPvBackup(
    webText: string,
    backupPassword?: string | null
  ): {
    exported_at: number;
    categories: CustomCategory[];
    entries: VaultEntry[];
  } {
    const parsed = JSON.parse(webText);
    if (parsed?.format !== "passvisor-backup" || !Array.isArray(parsed?.entries)) {
      throw new Error(JSON.stringify({ code: "INVALID_INPUT", message: "Invalid backup file." }));
    }
    if (parsed.mock_password && parsed.mock_password !== (backupPassword || null)) {
      throw { code: "INVALID_MASTER_PASSWORD", message: "Incorrect backup password" };
    }
    return {
      exported_at: Number(parsed.exported_at || 0),
      categories: Array.isArray(parsed.categories) ? parsed.categories : [],
      entries: parsed.entries,
    };
  }

  private countMatches(incoming: VaultEntry[]): { new_entries: number; conflicts: number } {
    const ids = new Set(this.entries.map((e) => e.id));
    const keys = new Set(this.entries.map((e) => `${e.title.toLowerCase()}::${e.category.toLowerCase()}`));
    let conflicts = 0;
    let new_entries = 0;
    for (const entry of incoming) {
      const key = `${entry.title.toLowerCase()}::${entry.category.toLowerCase()}`;
      if (ids.has(entry.id) || keys.has(key)) conflicts += 1;
      else new_entries += 1;
    }
    return { new_entries, conflicts };
  }

  private commitImportBatch(
    cats: CustomCategory[],
    incoming: VaultEntry[],
    conflictMode: ConflictMode
  ): ImportResult {
    let categories_added = 0;
    for (const c of cats) {
      if (!this.categories.some((existing) => existing.id === c.id)) {
        this.categories.push(c);
        categories_added += 1;
      }
    }
    let imported = 0;
    let overwritten = 0;
    let skipped = 0;
    for (const entry of incoming) {
      const existingIdx = this.entries.findIndex(
        (e) =>
          e.id === entry.id ||
          (e.title.toLowerCase() === entry.title.toLowerCase() &&
            e.category.toLowerCase() === entry.category.toLowerCase())
      );
      if (existingIdx >= 0) {
        if (conflictMode === "skip") {
          skipped += 1;
        } else if (conflictMode === "overwrite") {
          this.entries[existingIdx] = { ...entry, id: this.entries[existingIdx].id };
          overwritten += 1;
        } else {
          this.entries.push({ ...entry, id: generateUuid() });
          imported += 1;
        }
      } else {
        this.entries.push({ ...entry, id: entry.id || generateUuid() });
        imported += 1;
      }
    }
    this.persist();
    return { imported, overwritten, skipped, categories_added };
  }

  async previewVaultBackup(webText: string, backupPassword?: string | null): Promise<BackupPreview> {
    const parsed = this.parseMockPvBackup(webText, backupPassword);
    const { new_entries, conflicts } = this.countMatches(parsed.entries);
    return {
      format: "passvisor-backup",
      total_entries: parsed.entries.length,
      new_entries,
      conflicts,
      categories_count: parsed.categories.length,
      exported_at: parsed.exported_at,
    };
  }

  async importVaultBackup(
    webText: string,
    backupPassword: string | null | undefined,
    conflictMode: ConflictMode
  ): Promise<ImportResult> {
    const parsed = this.parseMockPvBackup(webText, backupPassword);
    return this.commitImportBatch(parsed.categories, parsed.entries, conflictMode);
  }

  async previewThirdPartyImport(webText: string, format: ThirdPartyFormat): Promise<ThirdPartyPreview> {
    const parsed = parseMockThirdParty(webText, format);
    const { new_entries, conflicts } = this.countMatches(parsed.entries);
    return {
      format,
      total_entries: parsed.entries.length,
      new_entries,
      conflicts,
      skipped_rows: parsed.skipped,
    };
  }

  async importThirdParty(
    webText: string,
    format: ThirdPartyFormat,
    conflictMode: ConflictMode
  ): Promise<ImportResult> {
    const parsed = parseMockThirdParty(webText, format);
    return this.commitImportBatch([], parsed.entries, conflictMode);
  }

  // --------------------------------------------------------------------------
  // Section: TOTP Authenticator & Security Health Audit
  // - WebCrypto HMAC TOTP generation, entry linking, health, and breach checks.
  // --------------------------------------------------------------------------
  async parseTotpUri(input: string): Promise<ParsedTotpUri> {
    return parseMockTotpConfig(input);
  }

  async generateTotpCode(input: string): Promise<TotpCodeResult> {
    const cfg = parseMockTotpConfig(input);
    const keyBytes = decodeBase32Mock(cfg.secret);
    const now = Math.floor(Date.now() / 1000);
    const counter = Math.floor(now / cfg.period);
    const remaining_seconds = cfg.period - (now % cfg.period);

    const counterBuf = new ArrayBuffer(8);
    const view = new DataView(counterBuf);
    view.setUint32(0, Math.floor(counter / 0x100000000), false);
    view.setUint32(4, counter >>> 0, false);

    const algoName =
      cfg.algorithm === "SHA256" ? "SHA-256" : cfg.algorithm === "SHA512" ? "SHA-512" : "SHA-1";
    const cryptoKey = await crypto.subtle.importKey(
      "raw",
      keyBytes.buffer as ArrayBuffer,
      { name: "HMAC", hash: algoName },
      false,
      ["sign"]
    );
    const sig = new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, counterBuf));
    const offset = sig[sig.length - 1] & 0x0f;
    const bin =
      ((sig[offset] & 0x7f) << 24) |
      ((sig[offset + 1] & 0xff) << 16) |
      ((sig[offset + 2] & 0xff) << 8) |
      (sig[offset + 3] & 0xff);
    const code = String(bin % 10 ** cfg.digits).padStart(cfg.digits, "0");

    return {
      code,
      digits: cfg.digits,
      period: cfg.period,
      remaining_seconds,
      algorithm: cfg.algorithm,
      issuer: cfg.issuer,
      account: cfg.account,
    };
  }

  async listTotpCodes(): Promise<TotpItemSummary[]> {
    const ordered = this.entries
      .filter((e) => e.deleted_at == null)
      .sort((a, b) => {
        if (a.is_favorite !== b.is_favorite) return a.is_favorite ? -1 : 1;
        return a.title.localeCompare(b.title);
      });

    const summaries: TotpItemSummary[] = [];
    for (const entry of ordered) {
      const isStandalone = entry.category.toLowerCase() === "totp";
      const hasExplicitTextField =
        isStandalone && entry.fields.some((f) => f.field_type === "text");
      const accountField = entry.fields.find(
        (f) =>
          f.field_type === "text" &&
          f.value.trim().length > 0 &&
          (isStandalone ||
            /account|user|email|login/i.test(f.label))
      );

      for (const field of entry.fields) {
        if (field.field_type !== "totp") continue;
        try {
          const res = await this.generateTotpCode(field.value);
          const resolvedAccount = hasExplicitTextField
            ? accountField?.value.trim() ?? null
            : res.account ?? accountField?.value.trim() ?? null;
          summaries.push({
            entry_id: entry.id,
            entry_title: entry.title,
            entry_category: entry.category,
            is_standalone: isStandalone,
            is_favorite: entry.is_favorite,
            field_id: field.id,
            field_label: field.label,
            account_hint: resolvedAccount,
            issuer: res.issuer,
            code: res.code,
            digits: res.digits,
            period: res.period,
            remaining_seconds: res.remaining_seconds,
            is_invalid: false,
          });
        } catch {
          summaries.push({
            entry_id: entry.id,
            entry_title: entry.title,
            entry_category: entry.category,
            is_standalone: isStandalone,
            is_favorite: entry.is_favorite,
            field_id: field.id,
            field_label: field.label,
            account_hint: accountField?.value.trim() ?? null,
            issuer: null,
            code: null,
            digits: 6,
            period: 30,
            remaining_seconds: 0,
            is_invalid: true,
          });
        }
      }
    }
    return summaries;
  }

  async linkTotpToEntry(standaloneId: string, targetEntryId: string): Promise<void> {
    if (standaloneId === targetEntryId) {
      throw new Error(JSON.stringify({ code: "INVALID_INPUT", message: "Cannot link to self" }));
    }
    const standalone = this.entries.find((e) => e.id === standaloneId);
    const target = this.entries.find((e) => e.id === targetEntryId);
    if (!standalone || !target || standalone.category !== "totp" || target.category === "totp") {
      throw new Error(JSON.stringify({ code: "INVALID_INPUT", message: "Invalid link entries" }));
    }
    const totpFields = standalone.fields.filter((f) => f.field_type === "totp");
    if (totpFields.length === 0) {
      throw new Error(JSON.stringify({ code: "INVALID_INPUT", message: "No TOTP fields" }));
    }
    const usedIds = new Set(target.fields.map((f) => f.id));
    for (const tf of totpFields) {
      target.fields.push({
        ...tf,
        id: usedIds.has(tf.id) ? generateUuid() : tf.id,
      });
    }
    target.is_favorite = target.is_favorite || standalone.is_favorite;
    target.updated_at = Math.floor(Date.now() / 1000);
    this.entries = this.entries.filter((e) => e.id !== standaloneId);
    this.persist();
  }

  async analyzeVaultHealth(): Promise<VaultHealthReport> {
    const now = Math.floor(Date.now() / 1000);
    const staleThreshold = 180 * 24 * 60 * 60;
    let totalEntries = 0;
    let loginEntries = 0;
    let passwordsAnalyzed = 0;
    const weak: VaultHealthItem[] = [];
    const stale: VaultHealthItem[] = [];
    const missing_2fa: VaultHealthItem[] = [];
    const reuseMap = new Map<string, Array<{ entry: MockEntryRecord; fieldLabel: string }>>();

    for (const entry of this.entries) {
      if (entry.deleted_at != null) continue;
      const cat = entry.category.toLowerCase();
      if (cat === "totp") continue;
      totalEntries += 1;
      const isLogin = cat === "login";
      const isCard = cat === "card";
      let hasConcealed = false;
      let hasTotp = false;

      for (const f of entry.fields) {
        if (f.field_type === "totp" && f.value.trim()) {
          hasTotp = true;
        }
        if (!isCard && f.field_type === "concealed" && f.value) {
          hasConcealed = true;
          passwordsAnalyzed += 1;
          const strength = calculatePasswordStrength(f.value);
          if (strength.entropy < 50) {
            weak.push({
              entry_id: entry.id,
              entry_title: entry.title,
              entry_category: entry.category,
              field_label: f.label,
              entropy: strength.entropy,
              reuse_group_size: null,
              age_days: null,
              breach_count: null,
            });
          }
          const bucket = reuseMap.get(f.value) ?? [];
          bucket.push({ entry, fieldLabel: f.label });
          reuseMap.set(f.value, bucket);
        }
      }

      if (isLogin) {
        loginEntries += 1;
        if (!hasTotp) {
          missing_2fa.push({
            entry_id: entry.id,
            entry_title: entry.title,
            entry_category: entry.category,
            field_label: null,
            entropy: null,
            reuse_group_size: null,
            age_days: null,
            breach_count: null,
          });
        }
        if (hasConcealed) {
          const pwdTs = entry.password_updated_at ?? entry.updated_at;
          const ageSecs = Math.max(0, now - pwdTs);
          if (ageSecs >= staleThreshold) {
            stale.push({
              entry_id: entry.id,
              entry_title: entry.title,
              entry_category: entry.category,
              field_label: null,
              entropy: null,
              reuse_group_size: null,
              age_days: Math.floor(ageSecs / 86400),
              breach_count: null,
            });
          }
        }
      }
    }

    const reused: VaultHealthItem[] = [];
    for (const group of reuseMap.values()) {
      if (group.length < 2) continue;
      for (const item of group) {
        reused.push({
          entry_id: item.entry.id,
          entry_title: item.entry.title,
          entry_category: item.entry.category,
          field_label: item.fieldLabel,
          entropy: null,
          reuse_group_size: group.length,
          age_days: null,
          breach_count: null,
        });
      }
    }

    const score =
      passwordsAnalyzed === 0 && loginEntries === 0
        ? 100
        : Math.max(
            0,
            100 -
              Math.min(40, weak.length * 12) -
              Math.min(35, reused.length * 10) -
              Math.min(15, stale.length * 4) -
              Math.min(10, missing_2fa.length * 3)
          );

    return {
      score,
      total_entries: totalEntries,
      login_entries: loginEntries,
      passwords_analyzed: passwordsAnalyzed,
      weak,
      reused,
      stale,
      missing_2fa,
      analyzed_at: now,
    };
  }

  async checkVaultBreaches(): Promise<BreachCheckReport> {
    let checkedPasswords = 0;
    const breached: VaultHealthItem[] = [];
    const prefixes = new Set<string>();

    for (const entry of this.entries) {
      if (entry.deleted_at != null) continue;
      const cat = entry.category.toLowerCase();
      if (cat === "totp" || cat === "card") continue;
      for (const f of entry.fields) {
        if (f.field_type === "concealed" && f.value) {
          checkedPasswords += 1;
          prefixes.add(f.id);
          const lower = f.value.toLowerCase();
          const strength = calculatePasswordStrength(f.value);
          if (lower.includes("password") || lower === "123456" || strength.entropy < 36) {
            breached.push({
              entry_id: entry.id,
              entry_title: entry.title,
              entry_category: entry.category,
              field_label: f.label,
              entropy: null,
              reuse_group_size: null,
              age_days: null,
              breach_count: 1420,
            });
          }
        }
      }
    }

    return {
      checked_passwords: checkedPasswords,
      unique_prefixes_queried: prefixes.size,
      breached,
      checked_at: Math.floor(Date.now() / 1000),
    };
  }

  // --------------------------------------------------------------------------
  // Section: Biometric Unlock & Android Stubs
  // - Simulated biometric enrollment/unlock and desktop-safe Android no-ops.
  // --------------------------------------------------------------------------
  async getBiometricStatus(): Promise<BiometricStatus> {
    const enabled = localStorage.getItem(BIOMETRIC_STORAGE_KEY) === "true";
    return {
      available: true,
      enabled,
      blocked_by_portable: false,
      platform: "windows",
      reason: null,
    };
  }

  async enableBiometricUnlock(): Promise<BiometricStatus> {
    if (!this.isUnlocked) {
      throw { code: "VAULT_LOCKED", message: "Vault is currently locked" };
    }
    localStorage.setItem(BIOMETRIC_STORAGE_KEY, "true");
    return await this.getBiometricStatus();
  }

  async disableBiometricUnlock(): Promise<BiometricStatus> {
    if (!this.isUnlocked) {
      throw { code: "VAULT_LOCKED", message: "Vault is currently locked" };
    }
    localStorage.removeItem(BIOMETRIC_STORAGE_KEY);
    return await this.getBiometricStatus();
  }

  async unlockVaultWithBiometric(): Promise<void> {
    const status = await this.getBiometricStatus();
    if (!status.enabled) {
      throw {
        code: "BIOMETRIC_INVALIDATED",
        message: "Biometric unlock is not enabled",
      };
    }
    this.isUnlocked = true;
    sessionStorage.setItem(LOCK_STATE_KEY, "false");
  }

  async getAndroidAutofillStatus(): Promise<AndroidAutofillStatus> {
    return { supported: false, enabled: false };
  }

  async openAndroidAutofillSettings(): Promise<boolean> {
    return false;
  }

  async listInstalledAndroidApps(): Promise<InstalledAndroidApp[]> {
    return [];
  }

  async scanAndroidQrCode(): Promise<QrScanResponse> {
    return { status: "UNAVAILABLE", content: null, error_message: null };
  }

  // --------------------------------------------------------------------------
  // Section: Cloud Sync Providers & Cycles
  // - Simulated sync configuration, OAuth flows, join inspection, and syncNow.
  // --------------------------------------------------------------------------
  private loadMockSync(): SyncStatus {
    if (isShowcaseMode()) {
      const now = Math.floor(Date.now() / 1000);
      return {
        configured: true,
        provider_type: "g_drive",
        provider_label: "Google Drive (App Data)",
        last_synced_at: now - 45,
        last_error: null,
        is_syncing: false,
        pending_changes: 0,
      };
    }
    const raw = localStorage.getItem(SYNC_STORAGE_KEY);
    if (raw) {
      try {
        return JSON.parse(raw) as SyncStatus;
      } catch {
        // ignore invalid stored mock
      }
    }
    return {
      configured: false,
      provider_type: "none",
      provider_label: null,
      last_synced_at: null,
      last_error: null,
      is_syncing: false,
      pending_changes: 0,
    };
  }

  private saveMockSync(next: SyncStatus): SyncStatus {
    localStorage.setItem(SYNC_STORAGE_KEY, JSON.stringify(next));
    return next;
  }

  async getSyncStatus(): Promise<SyncStatus> {
    if (!this.isUnlocked) {
      throw { code: "VAULT_LOCKED", message: "Vault is currently locked" };
    }
    return this.loadMockSync();
  }

  async configureSyncLocalFolder(folderPath: string): Promise<SyncStatus> {
    if (!this.isUnlocked) {
      throw { code: "VAULT_LOCKED", message: "Vault is currently locked" };
    }
    return this.saveMockSync({
      configured: true,
      provider_type: "local_folder",
      provider_label: folderPath,
      last_synced_at: null,
      last_error: null,
      is_syncing: false,
      pending_changes: this.entries.length,
    });
  }

  async configureSyncWebDav(
    url: string,
    _username: string,
    _password: string
  ): Promise<SyncStatus> {
    if (!this.isUnlocked) {
      throw { code: "VAULT_LOCKED", message: "Vault is currently locked" };
    }
    return this.saveMockSync({
      configured: true,
      provider_type: "web_dav",
      provider_label: url,
      last_synced_at: null,
      last_error: null,
      is_syncing: false,
      pending_changes: this.entries.length,
    });
  }

  async configureSyncS3(params: {
    endpoint: string;
    region: string;
    bucket: string;
    prefix?: string | null;
    accessKeyId: string;
    secretAccessKey: string;
    forcePathStyle: boolean;
  }): Promise<SyncStatus> {
    if (!this.isUnlocked) {
      throw { code: "VAULT_LOCKED", message: "Vault is currently locked" };
    }
    return this.saveMockSync({
      configured: true,
      provider_type: "s3_compatible",
      provider_label: `${params.bucket} (${params.endpoint})`,
      last_synced_at: null,
      last_error: null,
      is_syncing: false,
      pending_changes: 0,
    });
  }

  async startOneDriveOAuth(_customClientId?: string | null): Promise<SyncStatus> {
    if (!this.isUnlocked) {
      throw { code: "VAULT_LOCKED", message: "Vault is currently locked" };
    }
    return this.saveMockSync({
      configured: true,
      provider_type: "one_drive",
      provider_label: "demo@outlook.com",
      last_synced_at: null,
      last_error: null,
      is_syncing: false,
      pending_changes: 0,
    });
  }

  async startOneDriveOAuthForJoin(
    _customClientId?: string | null
  ): Promise<RemoteVaultInspectResult> {
    return {
      vault_id: "mock-remote-vault-001",
      key_version: 1,
      updated_at: Math.floor(Date.now() / 1000),
      has_checkpoint: true,
      delta_count: 2,
    };
  }

  async startGDriveOAuth(
    _customClientId?: string | null,
    _customClientSecret?: string | null
  ): Promise<SyncStatus> {
    if (!this.isUnlocked) {
      throw { code: "VAULT_LOCKED", message: "Vault is currently locked" };
    }
    return this.saveMockSync({
      configured: true,
      provider_type: "g_drive",
      provider_label: "demo@passvisor.local",
      last_synced_at: null,
      last_error: null,
      is_syncing: false,
      pending_changes: this.entries.length,
    });
  }

  async startGDriveOAuthForJoin(
    _customClientId?: string | null,
    _customClientSecret?: string | null
  ): Promise<RemoteVaultInspectResult> {
    return {
      vault_id: "mock-remote-vault-001",
      key_version: 1,
      updated_at: Math.floor(Date.now() / 1000),
      has_checkpoint: true,
      delta_count: 2,
    };
  }

  async disconnectSync(): Promise<SyncStatus> {
    if (!this.isUnlocked) {
      throw { code: "VAULT_LOCKED", message: "Vault is currently locked" };
    }
    localStorage.removeItem(SYNC_STORAGE_KEY);
    return this.loadMockSync();
  }

  async deleteRemoteSyncData(masterPassword: string): Promise<SyncStatus> {
    if (!this.isUnlocked) {
      throw { code: "VAULT_LOCKED", message: "Vault is currently locked" };
    }
    if (!masterPassword || (this.masterPassword && masterPassword !== this.masterPassword)) {
      throw { code: "INVALID_MASTER_PASSWORD", message: "Invalid master password" };
    }
    localStorage.removeItem(SYNC_STORAGE_KEY);
    return this.loadMockSync();
  }

  async replaceLocalVaultWithPendingSync(_masterPassword: string): Promise<JoinSyncResult> {
    if (!this.isUnlocked) {
      throw { code: "VAULT_LOCKED", message: "Vault is currently locked" };
    }
    const now = Math.floor(Date.now() / 1000);
    return {
      vault_id: "mock-remote-vault-002",
      imported_entries: this.entries.length,
      imported_categories: this.categories.length,
      synced_at: now,
    };
  }

  async overwriteRemoteVaultWithPendingSync(): Promise<SyncStatus> {
    if (!this.isUnlocked) {
      throw { code: "VAULT_LOCKED", message: "Vault is currently locked" };
    }
    const current = this.loadMockSync();
    return this.saveMockSync({
      configured: true,
      provider_type: current.provider_type === "none" ? "g_drive" : current.provider_type,
      provider_label: current.provider_label ?? "Google Drive",
      last_synced_at: Math.floor(Date.now() / 1000),
      last_error: null,
      is_syncing: false,
      pending_changes: 0,
    });
  }

  async cancelPendingReplaceSync(): Promise<void> {
    return;
  }

  // --------------------------------------------------------------------------
  // Section: Recovery Key, Tray, Browser Host, Hardware Keys & Passkeys
  // - Simulated emergency recovery, tray setting, extension host, and FIDO keys.
  // --------------------------------------------------------------------------
  async getRecoveryKeyStatus(): Promise<{ enabled: boolean; hint: string | null; created_at: number | null }> {
    const raw = localStorage.getItem("passvisor_mock_recovery");
    if (!raw) return { enabled: false, hint: null, created_at: null };
    try {
      const parsed = JSON.parse(raw) as { hint: string; created_at: number };
      return { enabled: true, hint: parsed.hint, created_at: parsed.created_at };
    } catch {
      return { enabled: false, hint: null, created_at: null };
    }
  }

  async generateRecoveryKey(): Promise<{ recovery_key: string; hint: string; created_at: number }> {
    const key = "PV-DEMO-MOCK-TEST-KEY2-3456-789A-BCDE-FGHI-JKLM-NOPQ-RSTU-VWXY-Z234";
    const hint = "Z234";
    const created_at = Math.floor(Date.now() / 1000);
    localStorage.setItem("passvisor_mock_recovery", JSON.stringify({ key, hint, created_at }));
    return { recovery_key: key, hint, created_at };
  }

  async revokeRecoveryKey(): Promise<boolean> {
    const existed = localStorage.getItem("passvisor_mock_recovery") !== null;
    localStorage.removeItem("passvisor_mock_recovery");
    return existed;
  }

  async recoverVaultWithKey(recoveryKey: string, newMasterPassword: string): Promise<void> {
    const raw = localStorage.getItem("passvisor_mock_recovery");
    if (!raw) throw { code: "INVALID_INPUT", message: "No active recovery key" };
    const parsed = JSON.parse(raw) as { key: string };
    const norm = (s: string) => s.toUpperCase().replace(/[^A-Z2-7]/g, "");
    if (norm(recoveryKey) !== norm(parsed.key)) {
      throw { code: "INVALID_INPUT", message: "Invalid recovery key" };
    }
    this.masterPassword = newMasterPassword;
    localStorage.removeItem(BIOMETRIC_STORAGE_KEY);
    localStorage.removeItem("passvisor_mock_recovery");
    this.isUnlocked = true;
  }

  async getMinimizeToTray(): Promise<boolean> {
    return localStorage.getItem("passvisor_mock_tray") === "1";
  }

  async setMinimizeToTray(enabled: boolean): Promise<void> {
    localStorage.setItem("passvisor_mock_tray", enabled ? "1" : "0");
  }

  async getAutoStartStatus(): Promise<{
    supported: boolean;
    enabled: boolean;
    is_portable: boolean;
  }> {
    return {
      supported: true,
      enabled: localStorage.getItem("passvisor_mock_autostart") === "1",
      is_portable: false,
    };
  }

  async setAutoStart(enabled: boolean): Promise<{
    supported: boolean;
    enabled: boolean;
    is_portable: boolean;
  }> {
    localStorage.setItem("passvisor_mock_autostart", enabled ? "1" : "0");
    return await this.getAutoStartStatus();
  }

  async getBrowserExtensionStatus(): Promise<{
    supported: boolean;
    registered: boolean;
    extension_id: string | null;
    manifest_path: string | null;
    is_portable: boolean;
  }> {
    const extId = localStorage.getItem("passvisor_mock_ext_id");
    const reg = localStorage.getItem("passvisor_mock_ext_reg") === "1";
    return {
      supported: true,
      registered: reg,
      extension_id: extId,
      manifest_path: reg ? "C:\\Users\\Demo\\AppData\\Roaming\\PassVisor\\com.minkwungne.passvisor.json" : null,
      is_portable: false,
    };
  }

  async registerBrowserHost(extensionId: string) {
    localStorage.setItem("passvisor_mock_ext_id", extensionId.toLowerCase());
    localStorage.setItem("passvisor_mock_ext_reg", "1");
    return await this.getBrowserExtensionStatus();
  }

  async unregisterBrowserHost() {
    localStorage.setItem("passvisor_mock_ext_reg", "0");
    return await this.getBrowserExtensionStatus();
  }

  private loadMockHwKeys(): Array<{ id: string; label: string; created_at: number }> {
    try {
      const raw = localStorage.getItem("passvisor_mock_hwkeys");
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  private saveMockHwKeys(keys: Array<{ id: string; label: string; created_at: number }>) {
    localStorage.setItem("passvisor_mock_hwkeys", JSON.stringify(keys));
  }

  async getHardwareKeyStatus() {
    const keys = this.loadMockHwKeys();
    return {
      available: true,
      enabled: keys.length > 0,
      count: keys.length,
      platform: "windows",
      reason: null,
    };
  }

  async listHardwareKeys() {
    if (!this.isUnlocked) {
      throw { code: "VAULT_LOCKED", message: "Vault is currently locked" };
    }
    return this.loadMockHwKeys();
  }

  async registerHardwareKey(masterPassword: string, label: string) {
    if (!this.isUnlocked) {
      throw { code: "VAULT_LOCKED", message: "Vault is currently locked" };
    }
    if (!masterPassword) {
      throw { code: "INVALID_MASTER_PASSWORD", message: "Invalid Master Password" };
    }
    const keys = this.loadMockHwKeys();
    const item = {
      id: `hw-${Date.now()}`,
      label: label.trim() || "Security Key",
      created_at: Math.floor(Date.now() / 1000),
    };
    keys.push(item);
    this.saveMockHwKeys(keys);
    return item;
  }

  async removeHardwareKey(slotId: string) {
    if (!this.isUnlocked) {
      throw { code: "VAULT_LOCKED", message: "Vault is currently locked" };
    }
    const keys = this.loadMockHwKeys();
    const next = keys.filter((k) => k.id !== slotId);
    this.saveMockHwKeys(next);
    return next.length !== keys.length;
  }

  async unlockVaultWithHardwareKey() {
    if (this.loadMockHwKeys().length === 0) {
      throw { code: "INVALID_INPUT", message: "No hardware security keys registered" };
    }
    this.isUnlocked = true;
  }

  async listEntryPasskeys(entryId: string): Promise<PasskeySummary[]> {
    if (!this.isUnlocked) {
      throw { code: "VAULT_LOCKED", message: "Vault is currently locked" };
    }
    if (isShowcaseMode()) {
      return SHOWCASE_PASSKEYS[entryId] ?? [];
    }
    return [];
  }

  async deleteEntryPasskey(_entryId: string, _credentialId: string) {
    if (!this.isUnlocked) {
      throw { code: "VAULT_LOCKED", message: "Vault is currently locked" };
    }
    return false;
  }

  async syncNow(): Promise<SyncCycleReport> {
    if (!this.isUnlocked) {
      throw { code: "VAULT_LOCKED", message: "Vault is currently locked" };
    }
    const cur = this.loadMockSync();
    if (!cur.configured) {
      throw { code: "SYNC_NOT_CONFIGURED", message: "Cloud sync is not configured" };
    }
    const now = Math.floor(Date.now() / 1000);
    this.saveMockSync({
      ...cur,
      last_synced_at: now,
      last_error: null,
      pending_changes: 0,
    });
    return {
      applied_deltas: 0,
      pushed_items: cur.pending_changes,
      conflicts_preserved: 0,
      compacted: false,
      synced_at: now,
    };
  }

  async inspectRemoteSyncVault(
    _provider: RemoteProviderInput
  ): Promise<RemoteVaultInspectResult> {
    return {
      vault_id: "mock-remote-vault-001",
      key_version: 1,
      updated_at: Math.floor(Date.now() / 1000),
      has_checkpoint: true,
      delta_count: 2,
    };
  }

  async joinRemoteSyncVault(
    provider: RemoteProviderInput,
    masterPassword: string
  ): Promise<JoinSyncResult> {
    if (!masterPassword) {
      throw { code: "INVALID_MASTER_PASSWORD", message: "Invalid master password" };
    }
    const now = Math.floor(Date.now() / 1000);
    await this.initVault(masterPassword);
    switch (provider.type) {
      case "local_folder":
        await this.configureSyncLocalFolder(provider.folder_path);
        break;

      case "web_dav":
        await this.configureSyncWebDav(provider.url, provider.username, provider.password);
        break;

      case "s3_compatible":
        await this.configureSyncS3({
          endpoint: provider.endpoint,
          region: provider.region,
          bucket: provider.bucket,
          prefix: provider.prefix,
          accessKeyId: provider.access_key_id,
          secretAccessKey: provider.secret_access_key,
          forcePathStyle: provider.force_path_style,
        });
        break;

      case "one_drive_pending":
        await this.startOneDriveOAuth();
        break;

      case "g_drive_pending":
        await this.startGDriveOAuth();
        break;
    }
    return {
      vault_id: "mock-remote-vault-001",
      imported_entries: this.entries.length,
      imported_categories: this.categories.length,
      synced_at: now,
    };
  }

  async reauthSyncMasterPassword(_newMasterPassword: string): Promise<SyncCycleReport> {
    return await this.syncNow();
  }

  async deleteLocalVault(masterPassword: string): Promise<void> {
    if (!this.isUnlocked) {
      throw { code: "VAULT_LOCKED", message: "Vault is currently locked" };
    }
    if (!masterPassword || (this.masterPassword && masterPassword !== this.masterPassword)) {
      throw { code: "INVALID_MASTER_PASSWORD", message: "Invalid master password" };
    }
    this.isInitialized = false;
    this.isUnlocked = false;
    this.masterPassword = null;
    this.entries = [];
    this.categories = [];
    this.saveMockSync({
      configured: false,
      provider_type: "none",
      provider_label: null,
      last_synced_at: null,
      last_error: null,
      is_syncing: false,
      pending_changes: 0,
    });
    this.saveMockHwKeys([]);
    this.persist();
  }

  async confirmUseLocalVaultForPendingSync(): Promise<SyncStatus> {
    return this.loadMockSync();
  }

  async resetAndCreateVaultForPendingSync(newMasterPassword: string): Promise<SyncStatus> {
    if (!newMasterPassword || newMasterPassword.length < 8) {
      throw { code: "INVALID_INPUT", message: "Master password must be at least 8 characters long" };
    }
    this.entries = [];
    this.categories = [];
    this.masterPassword = newMasterPassword;
    this.isInitialized = true;
    this.isUnlocked = true;
    this.persist();
    return this.loadMockSync();
  }

  // --------------------------------------------------------------------------
  // Section: Bulk Operations, Attachments & Re-Authenticated Export
  // - Duplication, bulk actions, in-memory attachment blobs, and verified export.
  // --------------------------------------------------------------------------
  private mockAttachments: AttachmentMeta[] = [];
  private mockAttachmentBlobs = new Map<string, Blob>();

  async duplicateEntry(id: string): Promise<VaultEntry> {
    const src = this.entries.find((e) => e.id === id && !e.deleted_at);
    if (!src) throw new Error("Entry not found");
    const now = Math.floor(Date.now() / 1000);
    const copy: MockEntryRecord = {
      ...src,
      id: generateUuid(),
      title: `${src.title.trim()} (Copy)`,
      is_favorite: false,
      fields: src.fields.map((f) => ({ ...f, id: generateUuid() })),
      password_history: [],
      categories: src.categories ? [...src.categories] : [src.category],
      template: src.template ?? null,
      created_at: now,
      updated_at: now,
    };
    this.entries.unshift(copy);
    this.persist();
    return copy;
  }

  async bulkMoveCategory(ids: string[], category: string): Promise<number> {
    const idSet = new Set(ids);
    const now = Math.floor(Date.now() / 1000);
    let moved = 0;
    for (const e of this.entries) {
      if (idSet.has(e.id) && !e.deleted_at && e.category.toLowerCase() !== "totp") {
        const existingTpl = getEntryTemplate(e);
        if (isBuiltinTemplate(category)) {
          e.category = category.toLowerCase();
          e.template = category.toLowerCase();
          const labels = getEntryCategories(e).filter((c) => !isBuiltinTemplate(c));
          e.categories = [e.category, ...labels];
        } else {
          if (!e.template && existingTpl !== "custom") {
            e.template = existingTpl;
          }
          const current = getEntryCategories(e);
          if (!current.some((c) => c.toLowerCase() === category.toLowerCase())) {
            e.categories = [...current, category];
          }
        }
        e.updated_at = now;
        moved += 1;
      }
    }
    this.persist();
    return moved;
  }

  async bulkUpdateEntryLabels(
    ids: string[],
    addLabels: string[],
    removeLabels: string[]
  ): Promise<BulkLabelUpdateResult> {
    const idSet = new Set(ids);
    const validMap = new Map<string, string>();
    for (const c of this.categories) {
      validMap.set(c.name.toLowerCase(), c.name);
    }
    const resolvedAdds: string[] = [];
    const addSeen = new Set<string>();
    for (const raw of addLabels) {
      const trimmed = raw.trim();
      const lower = trimmed.toLowerCase();
      if (!trimmed || isBuiltinTemplate(lower) || addSeen.has(lower)) continue;
      const canonical = validMap.get(lower);
      if (!canonical) throw new Error(`Target label '${trimmed}' does not exist.`);
      addSeen.add(lower);
      resolvedAdds.push(canonical);
    }
    const removeSet = new Set(
      removeLabels
        .map((r) => r.trim().toLowerCase())
        .filter((l) => l && !isBuiltinTemplate(l) && !addSeen.has(l))
    );
    if (resolvedAdds.length === 0 && removeSet.size === 0) {
      return { updated: 0, skipped_limit: 0 };
    }

    const now = Math.floor(Date.now() / 1000);
    let updated = 0;
    let skipped_limit = 0;
    for (const e of this.entries) {
      if (!idSet.has(e.id) || e.deleted_at || e.category.toLowerCase() === "totp") continue;
      const tpl = getEntryTemplate(e);
      const primary = tpl !== "custom" ? tpl : e.category;
      const orig = getEntryCategories(e);
      const next: string[] = [primary];
      const seen = new Set<string>([primary.toLowerCase()]);
      for (const c of orig) {
        const lower = c.toLowerCase();
        if (isBuiltinTemplate(lower) || removeSet.has(lower)) continue;
        if (!seen.has(lower) && next.length < 20) {
          seen.add(lower);
          next.push(c);
        }
      }
      let hitLimit = false;
      for (const a of resolvedAdds) {
        const lower = a.toLowerCase();
        if (seen.has(lower)) continue;
        if (next.length >= 20) {
          hitLimit = true;
          continue;
        }
        seen.add(lower);
        next.push(a);
      }
      if (hitLimit) skipped_limit += 1;
      if (JSON.stringify(next) !== JSON.stringify(orig)) {
        e.categories = next;
        if (!e.template && tpl !== "custom") e.template = tpl;
        e.updated_at = now;
        updated += 1;
      }
    }
    this.persist();
    return { updated, skipped_limit };
  }

  async fetchWebsiteFavicon(url: string): Promise<string> {
    const trimmed = url.trim();
    if (!trimmed || trimmed.toLowerCase().includes("fail")) {
      throw new Error("Could not load favicon.");
    }
    const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    let hostname = "";
    try {
      const parsed = new URL(normalized);
      hostname = parsed.hostname.replace(/^www\./i, "");
    } catch {
      throw new Error("Invalid URL.");
    }
    if (
      !hostname ||
      !hostname.includes(".") ||
      hostname === "localhost" ||
      hostname.endsWith(".local") ||
      hostname.endsWith(".invalid")
    ) {
      throw new Error("Private, local, or invalid URL.");
    }

    // Browser dev preview cannot bypass CORS; generate a crisp 64x64 monogram PNG for UI testing
    if (typeof document !== "undefined") {
      const canvas = document.createElement("canvas");
      canvas.width = 64;
      canvas.height = 64;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        const palette = ["#18181b", "#0f766e", "#1d4ed8", "#7c3aed", "#b45309", "#be123c"];
        let hash = 0;
        for (let i = 0; i < hostname.length; i += 1) {
          hash = (hash * 31 + hostname.charCodeAt(i)) >>> 0;
        }
        ctx.fillStyle = palette[hash % palette.length];
        ctx.beginPath();
        ctx.roundRect(0, 0, 64, 64, 14);
        ctx.fill();
        ctx.fillStyle = "#ffffff";
        ctx.font = "700 32px system-ui, -apple-system, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(hostname.charAt(0).toUpperCase(), 32, 34);
        return canvas.toDataURL("image/png");
      }
    }
    return "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  }

  async bulkSoftDeleteEntries(ids: string[]): Promise<number> {
    let deleted = 0;
    for (const id of ids) {
      if (await this.softDeleteEntry(id)) deleted += 1;
    }
    return deleted;
  }

  async bulkRestoreEntries(ids: string[]): Promise<number> {
    let restored = 0;
    for (const id of ids) {
      if (await this.restoreEntry(id)) restored += 1;
    }
    return restored;
  }

  async listEntryAttachments(entryId: string): Promise<AttachmentMeta[]> {
    return this.mockAttachments.filter((a) => a.entry_id === entryId);
  }

  async addEntryAttachment(
    entryId: string,
    filePath: string,
    overrideFilename?: string | null,
    webFile?: File | null
  ): Promise<AttachmentMeta> {
    const existingCount = this.mockAttachments.filter((a) => a.entry_id === entryId).length;
    if (existingCount >= 10) {
      throw new Error("Attachment limit (10 files per entry) reached.");
    }
    const sizeBytes = webFile ? webFile.size : 1024;
    if (sizeBytes > 5 * 1024 * 1024) {
      throw new Error("Attachment exceeds 5 MiB limit.");
    }
    const now = Math.floor(Date.now() / 1000);
    const filename =
      overrideFilename || webFile?.name || filePath.split(/[/\\]/).pop() || "attachment.bin";
    const id = generateUuid();
    const meta: AttachmentMeta = {
      id,
      entry_id: entryId,
      filename,
      mime_type: webFile?.type || "application/octet-stream",
      size_bytes: sizeBytes,
      created_at: now,
      updated_at: now,
    };
    this.mockAttachments.unshift(meta);
    if (webFile) {
      this.mockAttachmentBlobs.set(id, webFile);
    }
    return meta;
  }

  async exportEntryAttachment(attachmentId: string, _destPath: string): Promise<number> {
    const found = this.mockAttachments.find((a) => a.id === attachmentId);
    if (!found) return 0;
    const blob = this.mockAttachmentBlobs.get(attachmentId);
    if (blob && typeof document !== "undefined") {
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = found.filename;
      a.click();
      URL.revokeObjectURL(url);
    }
    return found.size_bytes;
  }

  async deleteEntryAttachment(attachmentId: string): Promise<boolean> {
    const before = this.mockAttachments.length;
    this.mockAttachments = this.mockAttachments.filter((a) => a.id !== attachmentId);
    this.mockAttachmentBlobs.delete(attachmentId);
    return this.mockAttachments.length < before;
  }

  async exportVaultWithReauth(
    filePath: string,
    _format: ExportFormat,
    masterPassword: string,
    backupPassword?: string | null
  ): Promise<number> {
    if (!masterPassword) {
      throw { code: "INVALID_MASTER_PASSWORD", message: "Invalid master password" };
    }
    return await this.exportVaultBackup(filePath, backupPassword);
  }
}

// --------------------------------------------------------------------------
// Section: Internal Mock Parsers & Service Export
// - Base32 decoding, otpauth URI parsing, third-party CSV/JSON parsing, and singleton.
// --------------------------------------------------------------------------
function decodeBase32Mock(raw: string): Uint8Array {
  const cleaned = raw.replace(/[\s-]/g, "").replace(/=+$/, "").toUpperCase();
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bytes: number[] = [];
  let buf = 0;
  let bits = 0;
  for (const ch of cleaned) {
    const idx = alphabet.indexOf(ch);
    if (idx < 0) {
      throw new Error(JSON.stringify({ code: "INVALID_INPUT", message: "Invalid Base32 secret" }));
    }
    buf = (buf << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buf >> bits) & 0xff);
    }
  }
  if (bytes.length < 8) {
    throw new Error(JSON.stringify({ code: "INVALID_INPUT", message: "Secret too short" }));
  }
  return new Uint8Array(bytes);
}

function parseMockTotpConfig(rawInput: string): ParsedTotpUri {
  const trimmed = rawInput.trim();
  if (!trimmed.toLowerCase().startsWith("otpauth://")) {
    decodeBase32Mock(trimmed);
    return {
      secret: trimmed.replace(/[\s-]/g, "").toUpperCase(),
      issuer: null,
      account: null,
      algorithm: "SHA1",
      digits: 6,
      period: 30,
    };
  }
  const url = new URL(trimmed);
  if (url.hostname.toLowerCase() !== "totp") {
    throw new Error(JSON.stringify({ code: "INVALID_INPUT", message: "Only TOTP is supported" }));
  }
  const secretRaw = url.searchParams.get("secret") ?? "";
  decodeBase32Mock(secretRaw);
  const algoParam = (url.searchParams.get("algorithm") ?? "SHA1").toUpperCase();
  const algorithm: TotpAlgorithm =
    algoParam === "SHA256" || algoParam === "SHA512" ? algoParam : "SHA1";
  const digits = Number(url.searchParams.get("digits") ?? "6");
  const period = Number(url.searchParams.get("period") ?? "30");
  const label = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
  const [iss, acct] = label.includes(":") ? label.split(":", 2) : ["", label];
  return {
    secret: secretRaw.replace(/[\s-]/g, "").toUpperCase(),
    issuer: url.searchParams.get("issuer") || iss || null,
    account: acct || null,
    algorithm,
    digits: digits === 8 ? 8 : 6,
    period: period >= 15 && period <= 120 ? period : 30,
  };
}

function parseMockThirdParty(
  webText: string,
  format: ThirdPartyFormat
): { entries: VaultEntry[]; skipped: number } {
  const now = Math.floor(Date.now() / 1000);
  if (format === "bitwarden_json") {
    const data = JSON.parse(webText);
    if (!Array.isArray(data?.items)) {
      throw new Error(JSON.stringify({ code: "INVALID_INPUT", message: "Invalid Bitwarden JSON." }));
    }
    const entries: VaultEntry[] = data.items.map((item: { name?: string; type?: number; login?: { username?: string; password?: string; uris?: Array<{ uri?: string }> }; notes?: string }) => ({
      id: generateUuid(),
      title: item.name || "Untitled",
      category: item.type === 3 ? "card" : item.type === 2 ? "note" : "login",
      is_favorite: false,
      fields: [
        ...(item.login?.username ? [{ id: generateUuid(), label: "Username", field_type: "text" as const, value: item.login.username }] : []),
        ...(item.login?.password ? [{ id: generateUuid(), label: "Password", field_type: "concealed" as const, value: item.login.password }] : []),
        ...(item.login?.uris?.[0]?.uri ? [{ id: generateUuid(), label: "Website", field_type: "url" as const, value: item.login.uris[0].uri }] : []),
      ],
      notes: item.notes || undefined,
      created_at: now,
      updated_at: now,
    }));
    return { entries, skipped: 0 };
  }

  const lines = webText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return { entries: [], skipped: 0 };
  const headers = lines[0].split(",").map((h) => h.trim().toLowerCase());
  const entries: VaultEntry[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cols = lines[i].split(",");
    const get = (k: string) => cols[headers.indexOf(k)]?.trim() ?? "";
    const title = get("name") || "Untitled";
    const user = get("username") || get("login_username");
    const pass = get("password") || get("login_password");
    const url = get("url") || get("login_uri");
    entries.push({
      id: generateUuid(),
      title,
      category: "login",
      is_favorite: false,
      fields: [
        ...(user ? [{ id: generateUuid(), label: "Username", field_type: "text" as const, value: user }] : []),
        ...(pass ? [{ id: generateUuid(), label: "Password", field_type: "concealed" as const, value: pass }] : []),
        ...(url ? [{ id: generateUuid(), label: "Website", field_type: "url" as const, value: url }] : []),
      ],
      created_at: now,
      updated_at: now,
    });
  }
  return { entries, skipped: 0 };
}

export const mockVaultService = new MockVaultService();
