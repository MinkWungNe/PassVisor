// ============================================================================
// File: fileTransfer.ts
// Description: Platform-adaptive native file save/open dialogs via
//              @tauri-apps/plugin-dialog, with browser upload fallback in dev.
// ============================================================================

import { isTauri } from "./tauriApi";

export interface SelectedImportFile {
  path: string;
  displayName: string;
  webText?: string;
}

export function extractBaseName(pathOrUri: string): string {
  const decoded = pathOrUri.startsWith("content://")
    ? decodeURIComponent(pathOrUri)
    : pathOrUri;
  const parts = decoded.split(/[\\/]/);
  return parts[parts.length - 1] || pathOrUri;
}

export async function pickSaveBackupPath(
  defaultFileName: string,
  filterName = "PassVisor Encrypted Backup",
  extensions: string[] = ["pvbackup"]
): Promise<string | null> {
  if (!isTauri()) {
    return `web-download://${defaultFileName}`;
  }
  const { save } = await import("@tauri-apps/plugin-dialog");
  const selected = await save({
    defaultPath: defaultFileName,
    filters: [{ name: filterName, extensions }],
  });
  return typeof selected === "string" && selected.length > 0 ? selected : null;
}

export async function pickOpenImportFile(
  filterName: string,
  extensions: string[]
): Promise<SelectedImportFile | null> {
  if (!isTauri()) {
    return await new Promise<SelectedImportFile | null>((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = extensions.map((ext) => `.${ext}`).join(",");
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) {
          resolve(null);
          return;
        }
        const webText = await file.text();
        resolve({
          path: `web-upload://${file.name}`,
          displayName: file.name,
          webText,
        });
      };
      input.click();
    });
  }

  const { open } = await import("@tauri-apps/plugin-dialog");
  const selected = await open({
    multiple: false,
    directory: false,
    filters: [{ name: filterName, extensions }],
  });

  if (typeof selected === "string" && selected.length > 0) {
    return {
      path: selected,
      displayName: extractBaseName(selected),
    };
  }
  return null;
}

export async function pickSyncFolder(): Promise<string | null> {
  if (!isTauri()) {
    return "C:\\Users\\Demo\\OneDrive\\PassVisorSync";
  }
  const { open } = await import("@tauri-apps/plugin-dialog");
  const selected = await open({
    multiple: false,
    directory: true,
  });
  return typeof selected === "string" && selected.length > 0 ? selected : null;
}

export async function saveTextFile(
  defaultFileName: string,
  content: string,
  filterName = "Text File",
  extensions: string[] = ["txt"]
): Promise<boolean> {
  if (!isTauri()) {
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = defaultFileName;
    a.click();
    URL.revokeObjectURL(url);
    return true;
  }

  const { save } = await import("@tauri-apps/plugin-dialog");
  const selected = await save({
    defaultPath: defaultFileName,
    filters: [{ name: filterName, extensions }],
  });
  if (typeof selected !== "string" || selected.length === 0) {
    return false;
  }

  const { writeTextFile } = await import("@tauri-apps/plugin-fs");
  await writeTextFile(selected, content);
  return true;
}
