// ============================================================================
// File: windows.rs
// Description: Windows Native Messaging transport adapter using Named Pipes
//              and HKCU Registry registration for Chromium & Firefox browsers.
// ============================================================================

use std::fs::OpenOptions;
use std::io;
use std::os::windows::io::{FromRawHandle, IntoRawHandle};
use std::path::Path;

use tauri::Manager;
use windows::core::PCWSTR;
use windows::Win32::Foundation::{CloseHandle, GetLastError, ERROR_PIPE_CONNECTED, INVALID_HANDLE_VALUE};
use windows::Win32::Storage::FileSystem::{FlushFileBuffers, PIPE_ACCESS_DUPLEX};
use windows::Win32::System::Pipes::{
    ConnectNamedPipe, CreateNamedPipeW, DisconnectNamedPipe, PIPE_READMODE_BYTE,
    PIPE_REJECT_REMOTE_CLIENTS, PIPE_TYPE_BYTE, PIPE_WAIT,
};
use windows::Win32::System::Registry::{
    RegCloseKey, RegCreateKeyExW, RegDeleteTreeW, RegSetValueExW, HKEY, HKEY_CURRENT_USER,
    KEY_WRITE, REG_OPTION_NON_VOLATILE, REG_SZ,
};

use crate::commands::AppState;
use super::{
    build_firefox_native_host_manifest, build_native_host_manifest, handle_native_request_json,
    read_frame, user_ipc_hash, write_frame, NativeResponse, FIREFOX_MANIFEST_FILENAME,
    MANIFEST_FILENAME, NATIVE_HOST_ARG,
};

const LAUNCHER_FILENAME: &str = "passvisor-native-host.cmd";

const CHROMIUM_REG_KEYS: &[&str] = &[
    r"Software\Google\Chrome\NativeMessagingHosts\com.minkwungne.passvisor",
    r"Software\Microsoft\Edge\NativeMessagingHosts\com.minkwungne.passvisor",
    r"Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\com.minkwungne.passvisor",
];

const FIREFOX_REG_KEY: &str = r"Software\Mozilla\NativeMessagingHosts\com.minkwungne.passvisor";

// ----------------------------------------------------------------------------
// 1. native_pipe_path
// - Constructs the per-user Windows Named Pipe path using a non-PII user hash.
//
// Args:
//   - None
//
// Return:
//   - String: Named pipe path (`\\.\pipe\passvisor-nm-<hash>`).
// ----------------------------------------------------------------------------
pub fn native_pipe_path() -> String {
    format!(r"\\.\pipe\passvisor-nm-{}", user_ipc_hash())
}

fn to_wide_null(s: &str) -> Vec<u16> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    OsStr::new(s)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

// ----------------------------------------------------------------------------
// 2. run_native_host_proxy
// - Relays length-prefixed stdin/stdout frames between the browser and the
//   running PassVisor desktop app over the local Windows Named Pipe.
//
// Args:
//   - None
//
// Return:
//   - (): Exits when stdin closes or stdout write fails.
// ----------------------------------------------------------------------------
pub fn run_native_host_proxy() {
    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut reader = stdin.lock();
    let mut writer = stdout.lock();
    let pipe_path = native_pipe_path();

    while let Ok(Some(req_bytes)) = read_frame(&mut reader) {
        let resp_bytes = match OpenOptions::new().read(true).write(true).open(&pipe_path) {
            Ok(mut pipe) => {
                let res = write_frame(&mut pipe, &req_bytes).and_then(|_| read_frame(&mut pipe));
                match res {
                    Ok(Some(bytes)) => bytes,
                    _ => serde_json::to_vec(&NativeResponse::err("APP_COMMUNICATION_FAILED"))
                        .unwrap_or_default(),
                }
            }
            Err(_) => serde_json::to_vec(&NativeResponse::err("PASSVISOR_NOT_RUNNING"))
                .unwrap_or_default(),
        };

        if write_frame(&mut writer, &resp_bytes).is_err() {
            break;
        }
    }
}

// ----------------------------------------------------------------------------
// 3. spawn_native_host_server
// - Spawns a background thread hosting a local-only Windows Named Pipe server
//   (`PIPE_REJECT_REMOTE_CLIENTS`) to serve Native Messaging requests.
//
// Args:
//   - app_handle: Tauri `AppHandle` for accessing `AppState` and emitting events.
//
// Return:
//   - (): Detaches the background pipe server thread.
// ----------------------------------------------------------------------------
pub fn spawn_native_host_server(app_handle: tauri::AppHandle) {
    let pipe_name = native_pipe_path();
    let wide_name = to_wide_null(&pipe_name);

    std::thread::spawn(move || loop {
        let handle = unsafe {
            CreateNamedPipeW(
                PCWSTR(wide_name.as_ptr()),
                PIPE_ACCESS_DUPLEX,
                PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS,
                1,
                64 * 1024,
                64 * 1024,
                0,
                None,
            )
        };
        if handle == INVALID_HANDLE_VALUE {
            std::thread::sleep(std::time::Duration::from_millis(500));
            continue;
        }

        let connected = unsafe { ConnectNamedPipe(handle, None) }.is_ok()
            || unsafe { GetLastError() } == ERROR_PIPE_CONNECTED;

        if connected {
            let mut file = unsafe { std::fs::File::from_raw_handle(handle.0) };
            if let Ok(Some(req_bytes)) = read_frame(&mut file) {
                let state = app_handle.state::<AppState>();
                let show_handle = app_handle.clone();
                let resp = handle_native_request_json(&state, &req_bytes, &move || {
                    crate::show_main_window(&show_handle);
                });
                if resp.ok && resp.entry_id.is_some() && resp.password.is_none() {
                    let _ = tauri::Emitter::emit(&app_handle, "vault-changed", ());
                }
                if let Ok(resp_bytes) = serde_json::to_vec(&resp) {
                    let _ = write_frame(&mut file, &resp_bytes);
                }
                let _ = unsafe { FlushFileBuffers(handle) };
            }
            let raw = file.into_raw_handle();
            let _ = raw;
            let _ = unsafe { DisconnectNamedPipe(handle) };
        }
        let _ = unsafe { CloseHandle(handle) };
    });
}

// ----------------------------------------------------------------------------
// 4. write_hkcu_default_string
// - Creates or opens an `HKEY_CURRENT_USER` registry key and writes its default
//   `REG_SZ` string value pointing to a Native Messaging manifest path.
//
// Args:
//   - subkey: Relative HKCU registry key path.
//   - value: Absolute path to the JSON manifest file.
//
// Return:
//   - Result<(), String>: `Ok(())` on success or registry error message.
// ----------------------------------------------------------------------------
fn write_hkcu_default_string(subkey: &str, value: &str) -> Result<(), String> {
    let wide_val = to_wide_null(value);
    let val_bytes: &[u8] = unsafe {
        std::slice::from_raw_parts(wide_val.as_ptr() as *const u8, wide_val.len() * 2)
    };
    let wide_key = to_wide_null(subkey);
    let mut hkey = HKEY::default();
    let status = unsafe {
        RegCreateKeyExW(
            HKEY_CURRENT_USER,
            PCWSTR(wide_key.as_ptr()),
            Some(0),
            None,
            REG_OPTION_NON_VOLATILE,
            KEY_WRITE,
            None,
            &mut hkey,
            None,
        )
    };
    if status.is_err() {
        return Err(format!("Failed to create registry key: {}", subkey));
    }
    let set_status =
        unsafe { RegSetValueExW(hkey, PCWSTR::null(), Some(0), REG_SZ, Some(val_bytes)) };
    let _ = unsafe { RegCloseKey(hkey) };
    if set_status.is_err() {
        return Err(format!("Failed to write registry value for: {}", subkey));
    }
    Ok(())
}

// ----------------------------------------------------------------------------
// 5. register_native_host
// - Generates the `.cmd` launcher and Chromium/Firefox JSON manifests, then
//   registers them under `HKCU\Software\...\NativeMessagingHosts`.
//
// Args:
//   - data_dir: PassVisor data directory for storing launcher and manifests.
//   - exe_path: Path to the PassVisor executable.
//   - extension_id: Validated Chromium extension ID.
//
// Return:
//   - Result<String, String>: Chromium manifest path or I/O/registry error.
// ----------------------------------------------------------------------------
pub fn register_native_host(
    data_dir: &Path,
    exe_path: &Path,
    extension_id: &str,
) -> Result<String, String> {
    std::fs::create_dir_all(data_dir).map_err(|e| e.to_string())?;
    let exe_str = exe_path.to_string_lossy();
    if exe_str.is_empty()
        || exe_str.contains('"')
        || exe_str.chars().any(|c| c.is_control())
    {
        return Err("Executable path contains unsupported characters for launcher".to_string());
    }
    let escaped_exe = exe_str.replace('%', "%%");

    let launcher_path = data_dir.join(LAUNCHER_FILENAME);
    let launcher_content = format!("@echo off\r\n\"{}\" {}\r\n", escaped_exe, NATIVE_HOST_ARG);
    crate::util::atomic_write_file(&launcher_path, launcher_content.as_bytes(), true)
        .map_err(|e| e.to_string())?;

    let manifest_path = data_dir.join(MANIFEST_FILENAME);
    let manifest_json = build_native_host_manifest(&launcher_path.to_string_lossy(), extension_id);
    crate::util::atomic_write_file(&manifest_path, manifest_json.as_bytes(), true)
        .map_err(|e| e.to_string())?;

    let firefox_manifest_path = data_dir.join(FIREFOX_MANIFEST_FILENAME);
    let firefox_manifest_json =
        build_firefox_native_host_manifest(&launcher_path.to_string_lossy());
    crate::util::atomic_write_file(&firefox_manifest_path, firefox_manifest_json.as_bytes(), true)
        .map_err(|e| e.to_string())?;

    let manifest_str = manifest_path.to_string_lossy().into_owned();
    let firefox_manifest_str = firefox_manifest_path.to_string_lossy().into_owned();

    for subkey in CHROMIUM_REG_KEYS {
        write_hkcu_default_string(subkey, &manifest_str)?;
    }
    write_hkcu_default_string(FIREFOX_REG_KEY, &firefox_manifest_str)?;

    Ok(manifest_str)
}

// ----------------------------------------------------------------------------
// 6. unregister_native_host
// - Deletes HKCU Native Messaging registry keys and removes generated `.cmd`
//   launcher and JSON manifest files.
//
// Args:
//   - data_dir: PassVisor data directory containing generated host files.
//
// Return:
//   - Result<(), String>: Always returns `Ok(())` after best-effort cleanup.
// ----------------------------------------------------------------------------
pub fn unregister_native_host(data_dir: &Path) -> Result<(), String> {
    for subkey in CHROMIUM_REG_KEYS
        .iter()
        .copied()
        .chain(std::iter::once(FIREFOX_REG_KEY))
    {
        let wide_key = to_wide_null(subkey);
        let _ = unsafe { RegDeleteTreeW(HKEY_CURRENT_USER, PCWSTR(wide_key.as_ptr())) };
    }
    let _ = std::fs::remove_file(data_dir.join(MANIFEST_FILENAME));
    let _ = std::fs::remove_file(data_dir.join(FIREFOX_MANIFEST_FILENAME));
    let _ = std::fs::remove_file(data_dir.join(LAUNCHER_FILENAME));
    Ok(())
}
