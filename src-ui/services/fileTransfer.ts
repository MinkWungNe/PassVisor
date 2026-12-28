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

// ----------------------------------------------------------------------------
// 1. extractBaseName
// - Extracts the trailing filename from a filesystem path or Android content URI.
//
// Args:
//   - pathOrUri: Native file path or `content://` URI string.
//
// Return:
//   - string: Decoded filename segment, or the original input as fallback.
// ----------------------------------------------------------------------------
export function extractBaseName(pathOrUri: string): string {
  let decoded = pathOrUri;
  if (pathOrUri.startsWith("content://")) {
    try {
      decoded = decodeURIComponent(pathOrUri);
    } catch {
      decoded = pathOrUri;
    }
  }
  const withoutQuery = decoded.split(/[?#]/)[0] || decoded;
  const parts = withoutQuery.split(/[\\/]/);
  return parts[parts.length - 1] || pathOrUri;
}

// ----------------------------------------------------------------------------
// 2. pickSaveBackupPath
// - Opens a native save dialog for encrypted backups or returns a web-download URI.
//
// Args:
//   - defaultFileName: Suggested filename shown in the save dialog.
//   - filterName: Display label for the file type filter.
//   - extensions: Allowed file extensions without leading dots.
//
// Return:
//   - Promise<string | null>: Selected destination path, or null if cancelled.
// ----------------------------------------------------------------------------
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

// ----------------------------------------------------------------------------
// 3. pickOpenImportFile
// - Opens a native file picker or browser file input for backup/import files.
//
// Args:
//   - filterName: Display label for the native file filter.
//   - extensions: Allowed file extensions without leading dots.
//
// Return:
//   - Promise<SelectedImportFile | null>: Selected file metadata (and web text in dev).
// ----------------------------------------------------------------------------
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

// ----------------------------------------------------------------------------
// 4. pickSyncFolder
// - Opens a native directory picker for local-folder cloud sync, with dev fallback.
//
// Return:
//   - Promise<string | null>: Selected folder path, or null if cancelled.
// ----------------------------------------------------------------------------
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

// ----------------------------------------------------------------------------
// 5. saveTextFile
// - Saves plain text content via native save dialog + fs plugin, or browser download.
//
// Args:
//   - defaultFileName: Suggested output filename.
//   - content: UTF-8 text payload to write.
//   - filterName: Display label for the native file filter.
//   - extensions: Allowed file extensions without leading dots.
//
// Return:
//   - Promise<boolean>: True if saved successfully, false if user cancelled.
// ----------------------------------------------------------------------------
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
