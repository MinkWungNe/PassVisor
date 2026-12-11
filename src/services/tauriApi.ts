// ============================================================================
// File: tauriApi.ts
// Description: Type-safe client wrappers for Tauri IPC commands with dev-only
//              dynamic Web Mock Fallback (stripped from production builds).
// ============================================================================

import { invoke } from "@tauri-apps/api/core";
import { CustomCategory, VaultEntry, VaultEntryHeader, VaultStatus } from "../types";

async function getMockVaultService() {
  if (!import.meta.env.DEV) {
    throw new Error("Tauri runtime is required in production builds.");
  }
  const mod = await import("./mockApi");
  return mod.mockVaultService;
}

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

export async function getVaultStatus(): Promise<VaultStatus> {
  if (!isTauri()) {
    return await (await getMockVaultService()).getVaultStatus();
  }
  return await invoke<VaultStatus>("get_vault_status");
}

export async function initVault(masterPassword: string): Promise<void> {
  if (!isTauri()) {
    return await (await getMockVaultService()).initVault(masterPassword);
  }
  await invoke<void>("init_vault", { masterPassword });
}

export async function unlockVault(masterPassword: string): Promise<void> {
  if (!isTauri()) {
    return await (await getMockVaultService()).unlockVault(masterPassword);
  }
  await invoke<void>("unlock_vault", { masterPassword });
}

export async function lockVault(): Promise<void> {
  if (!isTauri()) {
    return await (await getMockVaultService()).lockVault();
  }
  await invoke<void>("lock_vault");
}

export async function resetActivity(): Promise<void> {
  if (!isTauri()) {
    return await (await getMockVaultService()).resetActivity();
  }
  await invoke<void>("reset_activity");
}

export async function listEntryHeaders(): Promise<VaultEntryHeader[]> {
  if (!isTauri()) {
    return await (await getMockVaultService()).listEntryHeaders();
  }
  return await invoke<VaultEntryHeader[]>("list_entry_headers");
}

export async function getEntry(id: string): Promise<VaultEntry | null> {
  if (!isTauri()) {
    return await (await getMockVaultService()).getEntry(id);
  }
  return await invoke<VaultEntry | null>("get_entry", { id });
}

export async function createEntry(entry: VaultEntry): Promise<void> {
  if (!isTauri()) {
    return await (await getMockVaultService()).createEntry(entry);
  }
  await invoke<void>("create_entry", { entry });
}

export async function updateEntry(entry: VaultEntry): Promise<void> {
  if (!isTauri()) {
    return await (await getMockVaultService()).updateEntry(entry);
  }
  await invoke<void>("update_entry", { entry });
}

export async function deleteEntry(id: string): Promise<boolean> {
  if (!isTauri()) {
    return await (await getMockVaultService()).deleteEntry(id);
  }
  return await invoke<boolean>("delete_entry", { id });
}

export async function toggleFavorite(id: string): Promise<boolean> {
  if (!isTauri()) {
    return await (await getMockVaultService()).toggleFavorite(id);
  }
  return await invoke<boolean>("toggle_favorite", { id });
}

export async function searchEntries(query: string, category?: string): Promise<VaultEntry[]> {
  if (!isTauri()) {
    return await (await getMockVaultService()).searchEntries(query, category);
  }
  return await invoke<VaultEntry[]>("search_entries", { query, category: category || null });
}

export async function searchEntryHeaders(query: string, category?: string): Promise<VaultEntryHeader[]> {
  if (!isTauri()) {
    return await (await getMockVaultService()).searchEntryHeaders(query, category);
  }
  return await invoke<VaultEntryHeader[]>("search_entry_headers", { query, category: category || null });
}

export async function listCategories(): Promise<CustomCategory[]> {
  if (!isTauri()) {
    return await (await getMockVaultService()).listCategories();
  }
  return await invoke<CustomCategory[]>("list_categories");
}

export async function createCategory(name: string): Promise<CustomCategory> {
  if (!isTauri()) {
    return await (await getMockVaultService()).createCategory(name);
  }
  return await invoke<CustomCategory>("create_category", { name });
}

export async function deleteCategory(id: string): Promise<boolean> {
  if (!isTauri()) {
    return await (await getMockVaultService()).deleteCategory(id);
  }
  return await invoke<boolean>("delete_category", { id });
}

export async function getAutoLockTimeout(): Promise<number> {
  if (!isTauri()) {
    return await (await getMockVaultService()).getAutoLockTimeout();
  }
  return await invoke<number>("get_auto_lock_timeout");
}

export async function setAutoLockTimeout(timeoutSecs: number): Promise<void> {
  if (!isTauri()) {
    return await (await getMockVaultService()).setAutoLockTimeout(timeoutSecs);
  }
  await invoke<void>("set_auto_lock_timeout", { timeoutSecs });
}
