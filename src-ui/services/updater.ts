// ============================================================================
// File: updater.ts
// Description: Cross-platform application update coordinator.
//              - Desktop (Windows Installed / Portable): invokes Rust IPC
//                `check_app_update` / `install_app_update` and listens to
//                `app-update-progress` events (WebView stays 100% offline).
//              - Android: bridges to native Google Play In-App Updates API
//                (`window.AndroidUpdater` / `PlayUpdateManager.kt`).
// ============================================================================

import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { isTauri } from "./tauriApi";

export interface AppUpdateInfo {
  available: boolean;
  current_version: string;
  latest_version: string;
  notes: string;
  published_at: string | null;
  release_url: string;
  can_auto_install: boolean;
  is_portable: boolean;
}

export interface UpdateProgressEvent {
  downloaded: number;
  total: number | null;
}

export type AndroidUpdateStatus =
  | "available"
  | "downloading"
  | "downloaded"
  | "up_to_date"
  | "unsupported"
  | "cancelled"
  | "error";

interface AndroidUpdaterBridge {
  checkForUpdate: (interactive: boolean) => void;
  completeUpdate: () => void;
}

declare global {
  interface Window {
    AndroidUpdater?: AndroidUpdaterBridge;
    __passvisorAndroidUpdateEvent?: (status: AndroidUpdateStatus, detail: string) => void;
  }
}

const AUTO_CHECK_KEY = "passvisor_auto_check_updates";
const IGNORED_VERSION_KEY = "passvisor_ignored_update_version";

export function hasAndroidPlayUpdater(): boolean {
  return typeof window !== "undefined" && typeof window.AndroidUpdater?.checkForUpdate === "function";
}

export function getAutoCheckUpdates(): boolean {
  try {
    const val = localStorage.getItem(AUTO_CHECK_KEY);
    if (val === null) return true;
    return val === "true";
  } catch {
    return true;
  }
}

export function setAutoCheckUpdates(enabled: boolean): void {
  try {
    localStorage.setItem(AUTO_CHECK_KEY, enabled ? "true" : "false");
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function getIgnoredUpdateVersion(): string | null {
  try {
    const val = localStorage.getItem(IGNORED_VERSION_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

export function setIgnoredUpdateVersion(version: string | null): void {
  try {
    if (version && version.trim()) {
      localStorage.setItem(IGNORED_VERSION_KEY, version.trim());
    } else {
      localStorage.removeItem(IGNORED_VERSION_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export async function checkAppUpdate(): Promise<AppUpdateInfo> {
  if (!isTauri()) {
    return {
      available: false,
      current_version: typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "0.0.0",
      latest_version: typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "0.0.0",
      notes: "",
      published_at: null,
      release_url: "https://github.com/MinkWungNe/PassVisor/releases/latest",
      can_auto_install: false,
      is_portable: false,
    };
  }
  return await invoke<AppUpdateInfo>("check_app_update");
}

export async function installAppUpdate(): Promise<void> {
  if (!isTauri()) return;
  await invoke<void>("install_app_update");
}

export async function listenUpdateProgress(
  handler: (payload: UpdateProgressEvent) => void
): Promise<UnlistenFn> {
  if (!isTauri()) {
    return () => {};
  }
  return await listen<UpdateProgressEvent>("app-update-progress", (event) => {
    handler(event.payload);
  });
}

export function triggerAndroidPlayUpdateCheck(interactive: boolean): boolean {
  if (!hasAndroidPlayUpdater()) return false;
  window.AndroidUpdater!.checkForUpdate(interactive);
  return true;
}

export function completeAndroidPlayUpdate(): boolean {
  if (typeof window === "undefined" || typeof window.AndroidUpdater?.completeUpdate !== "function") {
    return false;
  }
  window.AndroidUpdater.completeUpdate();
  return true;
}
