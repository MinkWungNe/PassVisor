// ============================================================================
// File: tauriApi.ts
// Description: Type-safe client wrappers for Tauri IPC commands with dev-only
//              dynamic Web Mock Fallback (stripped from production builds).
// ============================================================================

import { invoke } from "@tauri-apps/api/core";
import {
  AndroidAutofillStatus,
  AttachmentMeta,
  BackupPreview,
  BiometricPromptOptions,
  BiometricStatus,
  BreachCheckReport,
  BrowserExtensionStatus,
  ConflictMode,
  CustomCategory,
  ExportFormat,
  GeneratedRecoveryKey,
  ImportResult,
  InstalledAndroidApp,
  JoinSyncResult,
  ParsedTotpUri,
  QrScanResponse,
  RecoveryKeyStatus,
  RemoteProviderInput,
  RemoteVaultInspectResult,
  SyncCycleReport,
  SyncStatus,
  ThirdPartyFormat,
  ThirdPartyPreview,
  TotpCodeResult,
  TotpItemSummary,
  VaultEntry,
  VaultEntryHeader,
  VaultHealthReport,
  VaultStatus,
} from "../types";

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

export async function softDeleteEntry(id: string): Promise<boolean> {
  if (!isTauri()) {
    return await (await getMockVaultService()).softDeleteEntry(id);
  }
  return await invoke<boolean>("soft_delete_entry", { id });
}

export async function listTrashedEntries(): Promise<VaultEntryHeader[]> {
  if (!isTauri()) {
    return await (await getMockVaultService()).listTrashedEntries();
  }
  return await invoke<VaultEntryHeader[]>("list_trashed_entries");
}

export async function restoreEntry(id: string): Promise<boolean> {
  if (!isTauri()) {
    return await (await getMockVaultService()).restoreEntry(id);
  }
  return await invoke<boolean>("restore_entry", { id });
}

export async function purgeEntry(id: string): Promise<boolean> {
  if (!isTauri()) {
    return await (await getMockVaultService()).purgeEntry(id);
  }
  return await invoke<boolean>("purge_entry", { id });
}

export async function emptyTrash(): Promise<number> {
  if (!isTauri()) {
    return await (await getMockVaultService()).emptyTrash();
  }
  return await invoke<number>("empty_trash");
}

export async function toggleFavorite(id: string): Promise<boolean> {
  if (!isTauri()) {
    return await (await getMockVaultService()).toggleFavorite(id);
  }
  return await invoke<boolean>("toggle_favorite", { id });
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

export async function renameCategory(id: string, name: string): Promise<CustomCategory> {
  if (!isTauri()) {
    return await (await getMockVaultService()).renameCategory(id, name);
  }
  return await invoke<CustomCategory>("rename_category", { id, name });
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

export async function changeMasterPassword(
  currentPassword: string,
  newPassword: string
): Promise<void> {
  if (!isTauri()) {
    return await (await getMockVaultService()).changeMasterPassword(currentPassword, newPassword);
  }
  await invoke<void>("change_master_password", { currentPassword, newPassword });
}

export async function exportVaultBackup(
  filePath: string,
  backupPassword?: string | null
): Promise<number> {
  if (!isTauri()) {
    return await (await getMockVaultService()).exportVaultBackup(filePath, backupPassword);
  }
  return await invoke<number>("export_vault_backup", {
    filePath,
    backupPassword: backupPassword || null,
  });
}

export async function previewVaultBackup(
  filePath: string,
  backupPassword?: string | null,
  webText?: string
): Promise<BackupPreview> {
  if (!isTauri()) {
    return await (await getMockVaultService()).previewVaultBackup(webText ?? "", backupPassword);
  }
  return await invoke<BackupPreview>("preview_vault_backup", {
    filePath,
    backupPassword: backupPassword || null,
  });
}

export async function importVaultBackup(
  filePath: string,
  backupPassword: string | null | undefined,
  conflictMode: ConflictMode,
  webText?: string
): Promise<ImportResult> {
  if (!isTauri()) {
    return await (await getMockVaultService()).importVaultBackup(
      webText ?? "",
      backupPassword,
      conflictMode
    );
  }
  return await invoke<ImportResult>("import_vault_backup", {
    filePath,
    backupPassword: backupPassword || null,
    conflictMode,
  });
}

export async function previewThirdPartyImport(
  filePath: string,
  format: ThirdPartyFormat,
  webText?: string
): Promise<ThirdPartyPreview> {
  if (!isTauri()) {
    return await (await getMockVaultService()).previewThirdPartyImport(webText ?? "", format);
  }
  return await invoke<ThirdPartyPreview>("preview_third_party_import", {
    filePath,
    format,
  });
}

export async function importThirdParty(
  filePath: string,
  format: ThirdPartyFormat,
  conflictMode: ConflictMode,
  webText?: string
): Promise<ImportResult> {
  if (!isTauri()) {
    return await (await getMockVaultService()).importThirdParty(
      webText ?? "",
      format,
      conflictMode
    );
  }
  return await invoke<ImportResult>("import_third_party", {
    filePath,
    format,
    conflictMode,
  });
}

export async function parseTotpUri(input: string): Promise<ParsedTotpUri> {
  if (!isTauri()) {
    return await (await getMockVaultService()).parseTotpUri(input);
  }
  return await invoke<ParsedTotpUri>("parse_totp_uri", { input });
}

export async function generateTotpCode(input: string): Promise<TotpCodeResult> {
  if (!isTauri()) {
    return await (await getMockVaultService()).generateTotpCode(input);
  }
  return await invoke<TotpCodeResult>("generate_totp_code", { input });
}

export async function listTotpCodes(): Promise<TotpItemSummary[]> {
  if (!isTauri()) {
    return await (await getMockVaultService()).listTotpCodes();
  }
  return await invoke<TotpItemSummary[]>("list_totp_codes");
}

export async function linkTotpToEntry(
  standaloneId: string,
  targetEntryId: string
): Promise<void> {
  if (!isTauri()) {
    return await (await getMockVaultService()).linkTotpToEntry(standaloneId, targetEntryId);
  }
  await invoke<void>("link_totp_to_entry", { standaloneId, targetEntryId });
}

export async function scanAndroidQrCode(
  title?: string,
  hint?: string
): Promise<QrScanResponse> {
  if (!isTauri()) {
    return await (await getMockVaultService()).scanAndroidQrCode();
  }
  return await invoke<QrScanResponse>("scan_android_qr_code", {
    title: title ?? null,
    hint: hint ?? null,
  });
}

export async function analyzeVaultHealth(): Promise<VaultHealthReport> {
  if (!isTauri()) {
    return await (await getMockVaultService()).analyzeVaultHealth();
  }
  return await invoke<VaultHealthReport>("analyze_vault_health");
}

export async function checkVaultBreaches(): Promise<BreachCheckReport> {
  if (!isTauri()) {
    return await (await getMockVaultService()).checkVaultBreaches();
  }
  return await invoke<BreachCheckReport>("check_vault_breaches");
}

export async function getBiometricStatus(): Promise<BiometricStatus> {
  if (!isTauri()) {
    return await (await getMockVaultService()).getBiometricStatus();
  }
  return await invoke<BiometricStatus>("get_biometric_status");
}

export async function enableBiometricUnlock(
  prompts?: BiometricPromptOptions
): Promise<BiometricStatus> {
  if (!isTauri()) {
    return await (await getMockVaultService()).enableBiometricUnlock();
  }
  return await invoke<BiometricStatus>("enable_biometric_unlock", {
    promptTitle: prompts?.promptTitle ?? null,
    promptSubtitle: prompts?.promptSubtitle ?? null,
    promptCancel: prompts?.promptCancel ?? null,
  });
}

export async function disableBiometricUnlock(): Promise<BiometricStatus> {
  if (!isTauri()) {
    return await (await getMockVaultService()).disableBiometricUnlock();
  }
  return await invoke<BiometricStatus>("disable_biometric_unlock");
}

export async function unlockVaultWithBiometric(
  prompts?: BiometricPromptOptions
): Promise<void> {
  if (!isTauri()) {
    return await (await getMockVaultService()).unlockVaultWithBiometric();
  }
  await invoke<void>("unlock_vault_with_biometric", {
    promptTitle: prompts?.promptTitle ?? null,
    promptSubtitle: prompts?.promptSubtitle ?? null,
    promptCancel: prompts?.promptCancel ?? null,
  });
}

export async function getAndroidAutofillStatus(): Promise<AndroidAutofillStatus> {
  if (!isTauri()) {
    return await (await getMockVaultService()).getAndroidAutofillStatus();
  }
  return await invoke<AndroidAutofillStatus>("get_android_autofill_status");
}

export async function openAndroidAutofillSettings(): Promise<boolean> {
  if (!isTauri()) {
    return await (await getMockVaultService()).openAndroidAutofillSettings();
  }
  return await invoke<boolean>("open_android_autofill_settings");
}

export async function listInstalledAndroidApps(): Promise<InstalledAndroidApp[]> {
  if (!isTauri()) {
    return await (await getMockVaultService()).listInstalledAndroidApps();
  }
  return await invoke<InstalledAndroidApp[]>("list_installed_android_apps");
}

export async function getSyncStatus(): Promise<SyncStatus> {
  if (!isTauri()) {
    return await (await getMockVaultService()).getSyncStatus();
  }
  return await invoke<SyncStatus>("get_sync_status");
}

export async function configureSyncLocalFolder(folderPath: string): Promise<SyncStatus> {
  if (!isTauri()) {
    return await (await getMockVaultService()).configureSyncLocalFolder(folderPath);
  }
  return await invoke<SyncStatus>("configure_sync_local_folder", { folderPath });
}

export async function configureSyncWebDav(
  url: string,
  username: string,
  password: string
): Promise<SyncStatus> {
  if (!isTauri()) {
    return await (await getMockVaultService()).configureSyncWebDav(url, username, password);
  }
  return await invoke<SyncStatus>("configure_sync_webdav", { url, username, password });
}

export async function startGDriveOAuth(
  customClientId?: string | null,
  customClientSecret?: string | null
): Promise<SyncStatus> {
  if (!isTauri()) {
    return await (await getMockVaultService()).startGDriveOAuth(customClientId, customClientSecret);
  }
  return await invoke<SyncStatus>("start_gdrive_oauth", {
    customClientId: customClientId || null,
    customClientSecret: customClientSecret || null,
  });
}

export async function startGDriveOAuthForJoin(
  customClientId?: string | null,
  customClientSecret?: string | null
): Promise<RemoteVaultInspectResult> {
  if (!isTauri()) {
    return await (await getMockVaultService()).startGDriveOAuthForJoin(
      customClientId,
      customClientSecret
    );
  }
  return await invoke<RemoteVaultInspectResult>("start_gdrive_oauth_for_join", {
    customClientId: customClientId || null,
    customClientSecret: customClientSecret || null,
  });
}

export async function disconnectSync(): Promise<SyncStatus> {
  if (!isTauri()) {
    return await (await getMockVaultService()).disconnectSync();
  }
  return await invoke<SyncStatus>("disconnect_sync");
}

export async function syncNow(): Promise<SyncCycleReport> {
  if (!isTauri()) {
    return await (await getMockVaultService()).syncNow();
  }
  return await invoke<SyncCycleReport>("sync_now");
}

export async function inspectRemoteSyncVault(
  provider: RemoteProviderInput
): Promise<RemoteVaultInspectResult> {
  if (!isTauri()) {
    return await (await getMockVaultService()).inspectRemoteSyncVault(provider);
  }
  return await invoke<RemoteVaultInspectResult>("inspect_remote_sync_vault", { provider });
}

export async function joinRemoteSyncVault(
  provider: RemoteProviderInput,
  masterPassword: string
): Promise<JoinSyncResult> {
  if (!isTauri()) {
    return await (await getMockVaultService()).joinRemoteSyncVault(provider, masterPassword);
  }
  return await invoke<JoinSyncResult>("join_remote_sync_vault", { provider, masterPassword });
}

export async function reauthSyncMasterPassword(
  newMasterPassword: string
): Promise<SyncCycleReport> {
  if (!isTauri()) {
    return await (await getMockVaultService()).reauthSyncMasterPassword(newMasterPassword);
  }
  return await invoke<SyncCycleReport>("reauth_sync_master_password", { newMasterPassword });
}

export async function replaceLocalVaultWithPendingSync(
  masterPassword: string
): Promise<JoinSyncResult> {
  if (!isTauri()) {
    return await (await getMockVaultService()).replaceLocalVaultWithPendingSync(masterPassword);
  }
  return await invoke<JoinSyncResult>("replace_local_vault_with_pending_sync", {
    masterPassword,
  });
}

export async function cancelPendingReplaceSync(): Promise<void> {
  if (!isTauri()) {
    return await (await getMockVaultService()).cancelPendingReplaceSync();
  }
  await invoke<void>("cancel_pending_replace_sync");
}

export async function getRecoveryKeyStatus(): Promise<RecoveryKeyStatus> {
  if (!isTauri()) {
    return await (await getMockVaultService()).getRecoveryKeyStatus();
  }
  return await invoke<RecoveryKeyStatus>("get_recovery_key_status");
}

export async function generateRecoveryKey(): Promise<GeneratedRecoveryKey> {
  if (!isTauri()) {
    return await (await getMockVaultService()).generateRecoveryKey();
  }
  return await invoke<GeneratedRecoveryKey>("generate_recovery_key");
}

export async function revokeRecoveryKey(): Promise<boolean> {
  if (!isTauri()) {
    return await (await getMockVaultService()).revokeRecoveryKey();
  }
  return await invoke<boolean>("revoke_recovery_key");
}

export async function recoverVaultWithKey(
  recoveryKey: string,
  newMasterPassword: string
): Promise<void> {
  if (!isTauri()) {
    return await (await getMockVaultService()).recoverVaultWithKey(
      recoveryKey,
      newMasterPassword
    );
  }
  await invoke<void>("recover_vault_with_key", { recoveryKey, newMasterPassword });
}

export async function getMinimizeToTray(): Promise<boolean> {
  if (!isTauri()) {
    return await (await getMockVaultService()).getMinimizeToTray();
  }
  return await invoke<boolean>("get_minimize_to_tray");
}

export async function setMinimizeToTray(enabled: boolean): Promise<void> {
  if (!isTauri()) {
    return await (await getMockVaultService()).setMinimizeToTray(enabled);
  }
  await invoke<void>("set_minimize_to_tray", { enabled });
}

export async function getBrowserExtensionStatus(): Promise<BrowserExtensionStatus> {
  if (!isTauri()) {
    return await (await getMockVaultService()).getBrowserExtensionStatus();
  }
  return await invoke<BrowserExtensionStatus>("get_browser_extension_status");
}

export async function registerBrowserHost(extensionId: string): Promise<BrowserExtensionStatus> {
  if (!isTauri()) {
    return await (await getMockVaultService()).registerBrowserHost(extensionId);
  }
  return await invoke<BrowserExtensionStatus>("register_browser_host", { extensionId });
}

export async function unregisterBrowserHost(): Promise<BrowserExtensionStatus> {
  if (!isTauri()) {
    return await (await getMockVaultService()).unregisterBrowserHost();
  }
  return await invoke<BrowserExtensionStatus>("unregister_browser_host");
}

export async function duplicateEntry(id: string): Promise<VaultEntry> {
  if (!isTauri()) {
    return await (await getMockVaultService()).duplicateEntry(id);
  }
  return await invoke<VaultEntry>("duplicate_entry", { id });
}

export async function bulkMoveCategory(ids: string[], category: string): Promise<number> {
  if (!isTauri()) {
    return await (await getMockVaultService()).bulkMoveCategory(ids, category);
  }
  return await invoke<number>("bulk_move_category", { ids, category });
}

export async function bulkSoftDeleteEntries(ids: string[]): Promise<number> {
  if (!isTauri()) {
    return await (await getMockVaultService()).bulkSoftDeleteEntries(ids);
  }
  return await invoke<number>("bulk_soft_delete_entries", { ids });
}

export async function bulkRestoreEntries(ids: string[]): Promise<number> {
  if (!isTauri()) {
    return await (await getMockVaultService()).bulkRestoreEntries(ids);
  }
  return await invoke<number>("bulk_restore_entries", { ids });
}

export async function listEntryAttachments(entryId: string): Promise<AttachmentMeta[]> {
  if (!isTauri()) {
    return await (await getMockVaultService()).listEntryAttachments(entryId);
  }
  return await invoke<AttachmentMeta[]>("list_entry_attachments", { entryId });
}

export async function addEntryAttachment(
  entryId: string,
  filePath: string,
  overrideFilename?: string | null,
  webFile?: File | null
): Promise<AttachmentMeta> {
  if (!isTauri()) {
    return await (await getMockVaultService()).addEntryAttachment(
      entryId,
      filePath,
      overrideFilename,
      webFile
    );
  }
  return await invoke<AttachmentMeta>("add_entry_attachment", {
    entryId,
    filePath,
    overrideFilename: overrideFilename || null,
  });
}

export async function exportEntryAttachment(
  attachmentId: string,
  destPath: string
): Promise<number> {
  if (!isTauri()) {
    return await (await getMockVaultService()).exportEntryAttachment(attachmentId, destPath);
  }
  return await invoke<number>("export_entry_attachment", { attachmentId, destPath });
}

export async function deleteEntryAttachment(attachmentId: string): Promise<boolean> {
  if (!isTauri()) {
    return await (await getMockVaultService()).deleteEntryAttachment(attachmentId);
  }
  return await invoke<boolean>("delete_entry_attachment", { attachmentId });
}

export async function exportVaultWithReauth(
  filePath: string,
  format: ExportFormat,
  masterPassword: string,
  backupPassword?: string | null
): Promise<number> {
  if (!isTauri()) {
    return await (await getMockVaultService()).exportVaultWithReauth(
      filePath,
      format,
      masterPassword,
      backupPassword
    );
  }
  return await invoke<number>("export_vault_with_reauth", {
    filePath,
    format,
    masterPassword,
    backupPassword: backupPassword || null,
  });
}
