// ============================================================================
// File: mockApi.ts
// Description: Standalone Web Mock service providing realistic in-memory &
//              localStorage simulated vault data for fast browser UI/UX design.
// ============================================================================

import { CustomCategory, VaultEntry, VaultEntryHeader, VaultStatus } from "../types";
import { validateCategoryName } from "./categoryValidation";

const STORAGE_KEY = "passvisor_web_mock_entries_v1";
const CATEGORIES_STORAGE_KEY = "passvisor_web_mock_categories_v1";
const AUTOLOCK_STORAGE_KEY = "passvisor_web_mock_autolock_v1";
const LOCK_STATE_KEY = "passvisor_web_mock_locked_v1";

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
    ],
    notes: "Production organization access with Ed25519 signing key.",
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
    category: "custom",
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
];

class MockVaultService {
  private entries: VaultEntry[] = [];
  private categories: CustomCategory[] = [];
  private isUnlocked: boolean = true;
  private isInitialized: boolean = true;

  constructor() {
    this.loadState();
  }

  private loadState() {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) {
        this.entries = JSON.parse(stored);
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
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.entries));
      localStorage.setItem(CATEGORIES_STORAGE_KEY, JSON.stringify(this.categories));
    } catch {
      // Ignored in restricted iframe/browser environments
    }
  }

  async getVaultStatus(): Promise<VaultStatus> {
    return {
      is_initialized: this.isInitialized,
      is_unlocked: this.isUnlocked,
    };
  }

  async initVault(_masterPassword: string): Promise<void> {
    this.isInitialized = true;
    this.isUnlocked = true;
    sessionStorage.removeItem(LOCK_STATE_KEY);
  }

  async unlockVault(_masterPassword: string): Promise<void> {
    this.isUnlocked = true;
    sessionStorage.removeItem(LOCK_STATE_KEY);
  }

  async lockVault(): Promise<void> {
    this.isUnlocked = false;
    sessionStorage.setItem(LOCK_STATE_KEY, "true");
  }

  async resetActivity(): Promise<void> {
    // No-op in browser mock
  }

  async listEntryHeaders(): Promise<VaultEntryHeader[]> {
    return [...this.entries]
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
        is_favorite: e.is_favorite,
        updated_at: e.updated_at,
      }));
  }

  async getEntry(id: string): Promise<VaultEntry | null> {
    const entry = this.entries.find((e) => e.id === id);
    return entry ? JSON.parse(JSON.stringify(entry)) : null;
  }

  async createEntry(entry: VaultEntry): Promise<void> {
    const newEntry = {
      ...entry,
      id: entry.id || `demo-${Date.now()}`,
      created_at: entry.created_at || Math.floor(Date.now() / 1000),
      updated_at: Math.floor(Date.now() / 1000),
    };
    this.entries.unshift(newEntry);
    this.persist();
  }

  async updateEntry(entry: VaultEntry): Promise<void> {
    const idx = this.entries.findIndex((e) => e.id === entry.id);
    if (idx !== -1) {
      this.entries[idx] = {
        ...entry,
        updated_at: Math.floor(Date.now() / 1000),
      };
      this.persist();
    }
  }

  async deleteEntry(id: string): Promise<boolean> {
    const initialLen = this.entries.length;
    this.entries = this.entries.filter((e) => e.id !== id);
    const deleted = this.entries.length < initialLen;
    if (deleted) this.persist();
    return deleted;
  }

  async toggleFavorite(id: string): Promise<boolean> {
    const entry = this.entries.find((e) => e.id === id);
    if (entry) {
      entry.is_favorite = !entry.is_favorite;
      this.persist();
      return entry.is_favorite;
    }
    return false;
  }

  async searchEntries(query: string, category?: string): Promise<VaultEntry[]> {
    const q = query.toLowerCase().trim();
    return this.entries.filter((e) => {
      const matchCategory = !category || category === "all" || e.category === category;
      if (!matchCategory) return false;
      if (!q) return true;

      const titleMatch = e.title.toLowerCase().includes(q);
      const noteMatch = e.notes?.toLowerCase().includes(q);
      const fieldMatch = e.fields.some(
        (f) =>
          f.field_type !== "concealed" &&
          (f.label.toLowerCase().includes(q) || f.value.toLowerCase().includes(q))
      );
      return titleMatch || noteMatch || fieldMatch;
    });
  }

  async searchEntryHeaders(query: string, category?: string): Promise<VaultEntryHeader[]> {
    const results = await this.searchEntries(query, category);
    return results.map((e) => ({
      id: e.id,
      title: e.title,
      category: e.category,
      is_favorite: e.is_favorite,
      updated_at: e.updated_at,
    }));
  }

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

    const cat: CustomCategory = {
      id: check.normalized,
      name: check.name,
      created_at: Math.floor(Date.now() / 1000),
    };
    this.categories.push(cat);
    this.persist();
    return cat;
  }

  async deleteCategory(id: string): Promise<boolean> {
    const target = this.categories.find((c) => c.id === id);
    if (!target) return false;

    this.categories = this.categories.filter((c) => c.id !== id);
    this.entries = this.entries.map((entry) =>
      entry.category === target.name ? { ...entry, category: "custom" } : entry
    );
    this.persist();
    return true;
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
}

export const mockVaultService = new MockVaultService();
