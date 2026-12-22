// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if std::env::args().any(|arg| arg == passvisor_lib::native_host::NATIVE_HOST_ARG) {
        passvisor_lib::native_host::run_native_host_proxy();
        return;
    }
    passvisor_lib::run()
}
