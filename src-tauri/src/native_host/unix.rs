// ============================================================================
// File: unix.rs
// Description: Linux & macOS Native Messaging transport adapter using user-
//              scoped Unix Domain Sockets (0600) and standard browser manifest
//              directories.
// ============================================================================

use std::io;
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};

use tauri::Manager;

use crate::commands::AppState;
use super::{
    build_firefox_native_host_manifest, build_native_host_manifest, handle_native_request_json,
    read_frame, user_ipc_hash, write_frame, NativeResponse, MANIFEST_FILENAME, NATIVE_HOST_ARG,
};

const LAUNCHER_FILENAME: &str = "passvisor-native-host.sh";

// ----------------------------------------------------------------------------
// 1. native_socket_path
// - Resolves the per-user Unix Domain Socket path under `XDG_RUNTIME_DIR`
//   (falling back to the OS temp directory).
//
// Args:
//   - None
//
// Return:
//   - PathBuf: Socket file path containing the user's non-PII IPC hash.
// ----------------------------------------------------------------------------
pub fn native_socket_path() -> PathBuf {
    let base = std::env::var_os("XDG_RUNTIME_DIR")
        .map(PathBuf::from)
        .filter(|p| p.is_dir())
        .unwrap_or_else(std::env::temp_dir);
    base.join(format!("passvisor-nm-{}.sock", user_ipc_hash()))
}

// ----------------------------------------------------------------------------
// 2. run_native_host_proxy
// - Relays length-prefixed stdin/stdout frames between the browser and the
//   running PassVisor desktop app over the user-scoped Unix Domain Socket.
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
    let sock_path = native_socket_path();

    while let Ok(Some(req_bytes)) = read_frame(&mut reader) {
        let resp_bytes = match UnixStream::connect(&sock_path) {
            Ok(mut stream) => {
                let res = write_frame(&mut stream, &req_bytes).and_then(|_| read_frame(&mut stream));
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
// - Binds a `0600` user-scoped Unix Domain Socket and spawns a background
//   thread handling incoming Native Messaging proxy connections.
//
// Args:
//   - app_handle: Tauri `AppHandle` for accessing `AppState` and emitting events.
//
// Return:
//   - (): Detaches the listener thread if socket binding succeeds.
// ----------------------------------------------------------------------------
pub fn spawn_native_host_server(app_handle: tauri::AppHandle) {
    let sock_path = native_socket_path();
    let _ = std::fs::remove_file(&sock_path);

    let Ok(listener) = UnixListener::bind(&sock_path) else {
        return;
    };
    let _ = std::fs::set_permissions(&sock_path, std::fs::Permissions::from_mode(0o600));

    std::thread::spawn(move || {
        for stream_res in listener.incoming() {
            let Ok(mut stream) = stream_res else {
                continue;
            };
            let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(5)));
            let _ = stream.set_write_timeout(Some(std::time::Duration::from_secs(5)));
            if let Ok(Some(req_bytes)) = read_frame(&mut stream) {
                let state = app_handle.state::<AppState>();
                let show_handle = app_handle.clone();
                let resp = handle_native_request_json(&state, &req_bytes, &move || {
                    crate::show_main_window(&show_handle);
                });
                if resp.ok && resp.entry_id.is_some() && resp.password.is_none() {
                    let _ = tauri::Emitter::emit(&app_handle, "vault-changed", ());
                }
                if let Ok(resp_bytes) = serde_json::to_vec(&resp) {
                    let _ = write_frame(&mut stream, &resp_bytes);
                }
            }
        }
    });
}

fn home_dir() -> Result<PathBuf, String> {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .ok_or_else(|| "HOME environment variable is not set".to_string())
}

fn chromium_manifest_dirs(home: &Path) -> Vec<PathBuf> {
    #[cfg(target_os = "macos")]
    {
        vec![
            home.join("Library/Application Support/Google/Chrome/NativeMessagingHosts"),
            home.join("Library/Application Support/Microsoft Edge/NativeMessagingHosts"),
            home.join("Library/Application Support/BraveSoftware/Brave-Browser/NativeMessagingHosts"),
            home.join("Library/Application Support/Chromium/NativeMessagingHosts"),
        ]
    }
    #[cfg(not(target_os = "macos"))]
    {
        vec![
            home.join(".config/google-chrome/NativeMessagingHosts"),
            home.join(".config/microsoft-edge/NativeMessagingHosts"),
            home.join(".config/BraveSoftware/Brave-Browser/NativeMessagingHosts"),
            home.join(".config/chromium/NativeMessagingHosts"),
        ]
    }
}

fn firefox_manifest_dir(home: &Path) -> PathBuf {
    #[cfg(target_os = "macos")]
    {
        home.join("Library/Application Support/Mozilla/NativeMessagingHosts")
    }
    #[cfg(not(target_os = "macos"))]
    {
        home.join(".mozilla/native-messaging-hosts")
    }
}

// ----------------------------------------------------------------------------
// 4. register_native_host
// - Generates the executable POSIX shell launcher and installs Chromium and
//   Firefox Native Messaging manifests into detected user browser directories.
//
// Args:
//   - data_dir: PassVisor data directory for storing the launcher script.
//   - exe_path: Path to the PassVisor executable.
//   - extension_id: Validated Chromium extension ID.
//
// Return:
//   - Result<String, String>: Primary installed manifest path or I/O error.
// ----------------------------------------------------------------------------
pub fn register_native_host(
    data_dir: &Path,
    exe_path: &Path,
    extension_id: &str,
) -> Result<String, String> {
    std::fs::create_dir_all(data_dir).map_err(|e| e.to_string())?;
    let escaped_exe = exe_path.to_string_lossy().replace('\'', "'\\''");
    let launcher_path = data_dir.join(LAUNCHER_FILENAME);
    let launcher_content = format!("#!/bin/sh\nexec '{}' {}\n", escaped_exe, NATIVE_HOST_ARG);
    std::fs::write(&launcher_path, launcher_content).map_err(|e| e.to_string())?;
    std::fs::set_permissions(&launcher_path, std::fs::Permissions::from_mode(0o755))
        .map_err(|e| e.to_string())?;

    let launcher_str = launcher_path.to_string_lossy().into_owned();
    let chromium_json = build_native_host_manifest(&launcher_str, extension_id);
    let firefox_json = build_firefox_native_host_manifest(&launcher_str);

    let home = home_dir()?;
    let mut primary_manifest = data_dir.join(MANIFEST_FILENAME);
    std::fs::write(&primary_manifest, &chromium_json).map_err(|e| e.to_string())?;

    for dir in chromium_manifest_dirs(&home) {
        if dir.parent().map(|p| p.exists()).unwrap_or(false) {
            let _ = std::fs::create_dir_all(&dir);
            let target = dir.join(MANIFEST_FILENAME);
            if std::fs::write(&target, &chromium_json).is_ok() {
                primary_manifest = target;
            }
        }
    }

    let ff_dir = firefox_manifest_dir(&home);
    if ff_dir.parent().map(|p| p.exists()).unwrap_or(false) {
        let _ = std::fs::create_dir_all(&ff_dir);
        let _ = std::fs::write(ff_dir.join(MANIFEST_FILENAME), &firefox_json);
    }

    Ok(primary_manifest.to_string_lossy().into_owned())
}

// ----------------------------------------------------------------------------
// 5. unregister_native_host
// - Removes the POSIX launcher script and installed browser manifest files.
//
// Args:
//   - data_dir: PassVisor data directory containing generated host files.
//
// Return:
//   - Result<(), String>: Always returns `Ok(())` after best-effort removal.
// ----------------------------------------------------------------------------
pub fn unregister_native_host(data_dir: &Path) -> Result<(), String> {
    let _ = std::fs::remove_file(data_dir.join(MANIFEST_FILENAME));
    let _ = std::fs::remove_file(data_dir.join(LAUNCHER_FILENAME));
    if let Ok(home) = home_dir() {
        for dir in chromium_manifest_dirs(&home) {
            let _ = std::fs::remove_file(dir.join(MANIFEST_FILENAME));
        }
        let _ = std::fs::remove_file(firefox_manifest_dir(&home).join(MANIFEST_FILENAME));
    }
    Ok(())
}
