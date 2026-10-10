// ============================================================================
// File: tauriApi.ts
// Description: Type-safe client wrappers for Tauri IPC commands with automatic
//              Web Mock Fallback for fast browser UI design and live demo.
// ============================================================================

import { invoke } from "@tauri-apps/api/core";
import { CustomCategory, VaultEntry, VaultEntryHeader, VaultStatus } from "../types";
// shortcut: static import bundles mockApi demo data into release builds, switch to dev-only dynamic import before public release
import { mockVaultService } from "./mockApi";

/**
 * Detects whether the code is executing inside a Tauri runtime environment.
 * In desktop or mobile builds, Tauri injects `__TAURI_INTERNALS__` onto `window`.
 */
export const isTauri = (): boolean => {
  return (
    typeof window !== "undefined" &&
    Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__)
  );
};

// ----------------------------------------------------------------------------
// 1. getVaultStatus
// - Queries initialization status and lock state of the backend vault.
// ----------------------------------------------------------------------------
export async function getVaultStatus(): Promise<VaultStatus> {
  if (!isTauri()) {
    return await mockVaultService.getVaultStatus();
  }
  return await invoke<VaultStatus>("get_vault_status");
}

// ----------------------------------------------------------------------------
// 2. initVault
// - Initializes vault with user master password and derives primary master key.
// ----------------------------------------------------------------------------
export async function initVault(masterPassword: string): Promise<void> {
  if (!isTauri()) {
    return await mockVaultService.initVault(masterPassword);
  }
  await invoke<void>("init_vault", { masterPassword });
}

// ----------------------------------------------------------------------------
// 3. unlockVault
// - Verifies candidate master password against SQLite verifier token.
// ----------------------------------------------------------------------------
export async function unlockVault(masterPassword: string): Promise<void> {
  if (!isTauri()) {
    return await mockVaultService.unlockVault(masterPassword);
  }
  await invoke<void>("unlock_vault", { masterPassword });
}

// ----------------------------------------------------------------------------
// 4. lockVault
// - Immediately purges session decryption key from backend memory.
// ----------------------------------------------------------------------------
export async function lockVault(): Promise<void> {
  if (!isTauri()) {
    return await mockVaultService.lockVault();
  }
  await invoke<void>("lock_vault");
}

// ----------------------------------------------------------------------------
// 5. resetActivity
// - Refreshes inactivity timer in backend to prevent premature auto-lock.
// ----------------------------------------------------------------------------
export async function resetActivity(): Promise<void> {
  if (!isTauri()) {
    return await mockVaultService.resetActivity();
  }
  await invoke<void>("reset_activity");
}

// ----------------------------------------------------------------------------
// 6. listEntryHeaders
// - Fetches lightweight list of entry headers without decrypting item payloads.
// ----------------------------------------------------------------------------
export async function listEntryHeaders(): Promise<VaultEntryHeader[]> {
  if (!isTauri()) {
    return await mockVaultService.listEntryHeaders();
  }
  return await invoke<VaultEntryHeader[]>("list_entry_headers");
}

// ----------------------------------------------------------------------------
// 7. getEntry
// - Retrieves and decrypts dynamic fields of a specific vault entry by ID.
// ----------------------------------------------------------------------------
export async function getEntry(id: string): Promise<VaultEntry | null> {
  if (!isTauri()) {
    return await mockVaultService.getEntry(id);
  }
  return await invoke<VaultEntry | null>("get_entry", { id });
}

// ----------------------------------------------------------------------------
// 8. createEntry
// - Encrypts sensitive fields and inserts new entry row into SQLite database.
// ----------------------------------------------------------------------------
export async function createEntry(entry: VaultEntry): Promise<void> {
  if (!isTauri()) {
    return await mockVaultService.createEntry(entry);
  }
  await invoke<void>("create_entry", { entry });
}

// ----------------------------------------------------------------------------
// 9. updateEntry
// - Re-encrypts payload and updates existing record in SQLite database.
// ----------------------------------------------------------------------------
export async function updateEntry(entry: VaultEntry): Promise<void> {
  if (!isTauri()) {
    return await mockVaultService.updateEntry(entry);
  }
  await invoke<void>("update_entry", { entry });
}

// ----------------------------------------------------------------------------
// 10. deleteEntry
// - Permanently deletes an entry from SQLite by its identifier.
// ----------------------------------------------------------------------------
export async function deleteEntry(id: string): Promise<boolean> {
  if (!isTauri()) {
    return await mockVaultService.deleteEntry(id);
  }
  return await invoke<boolean>("delete_entry", { id });
}

// ----------------------------------------------------------------------------
// 11. toggleFavorite
// - Inverts favorite flag of a vault entry without touching payload ciphertext.
// ----------------------------------------------------------------------------
export async function toggleFavorite(id: string): Promise<boolean> {
  if (!isTauri()) {
    return await mockVaultService.toggleFavorite(id);
  }
  return await invoke<boolean>("toggle_favorite", { id });
}

// ----------------------------------------------------------------------------
// 12. searchEntries
// - Deep searches entries across decrypted titles, categories, and field values.
// ----------------------------------------------------------------------------
export async function searchEntries(query: string, category?: string): Promise<VaultEntry[]> {
  if (!isTauri()) {
    return await mockVaultService.searchEntries(query, category);
  }
  return await invoke<VaultEntry[]>("search_entries", { query, category: category || null });
}

// ----------------------------------------------------------------------------
// 13. searchEntryHeaders
// - Fast unencrypted database query across titles and categories.
// ----------------------------------------------------------------------------
export async function searchEntryHeaders(query: string, category?: string): Promise<VaultEntryHeader[]> {
  if (!isTauri()) {
    return await mockVaultService.searchEntryHeaders(query, category);
  }
  return await invoke<VaultEntryHeader[]>("search_entry_headers", { query, category: category || null });
}

export async function listCategories(): Promise<CustomCategory[]> {
  if (!isTauri()) {
    return await mockVaultService.listCategories();
  }
  return await invoke<CustomCategory[]>("list_categories");
}

export async function createCategory(name: string): Promise<CustomCategory> {
  if (!isTauri()) {
    return await mockVaultService.createCategory(name);
  }
  return await invoke<CustomCategory>("create_category", { name });
}

export async function deleteCategory(id: string): Promise<boolean> {
  if (!isTauri()) {
    return await mockVaultService.deleteCategory(id);
  }
  return await invoke<boolean>("delete_category", { id });
}

export async function getAutoLockTimeout(): Promise<number> {
  if (!isTauri()) {
    return await mockVaultService.getAutoLockTimeout();
  }
  return await invoke<number>("get_auto_lock_timeout");
}

export async function setAutoLockTimeout(timeoutSecs: number): Promise<void> {
  if (!isTauri()) {
    return await mockVaultService.setAutoLockTimeout(timeoutSecs);
  }
  await invoke<void>("set_auto_lock_timeout", { timeoutSecs });
}
