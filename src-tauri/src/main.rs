// ============================================================================
// File: main.rs
// Description: Desktop executable entry point routing Native Messaging proxy
//              invocations or launching the main Tauri application.
// ============================================================================

// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

// ----------------------------------------------------------------------------
// 1. main
// - Dispatches `--native-host` invocations to the Native Messaging stdio proxy,
//   or starts the PassVisor Tauri desktop application.
//
// Args:
//   - None
//
// Return:
//   - (): Exits after the proxy loop or Tauri runtime terminates.
// ----------------------------------------------------------------------------
fn main() {
    if std::env::args().any(|arg| arg == passvisor_lib::native_host::NATIVE_HOST_ARG) {
        passvisor_lib::native_host::run_native_host_proxy();
        return;
    }
    passvisor_lib::run()
}
