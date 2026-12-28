use std::collections::HashMap;
use std::fs;
use std::path::Path;

const COMPILE_TIME_ENV_KEYS: &[&str] = &[
    "PASSVISOR_GDRIVE_CLIENT_ID",
    "PASSVISOR_GDRIVE_CLIENT_SECRET",
    "PASSVISOR_GDRIVE_ANDROID_CLIENT_ID",
    "PASSVISOR_GDRIVE_WEB_CLIENT_ID",
    "PASSVISOR_ONEDRIVE_CLIENT_ID",
    "PASSVISOR_UPDATER_PUBKEY",
];

fn parse_dotenv(path: &Path) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let Ok(contents) = fs::read_to_string(path) else {
        return map;
    };
    for raw_line in contents.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let Some((k, v)) = line.split_once('=') else {
            continue;
        };
        let key = k.trim();
        let mut val = v.trim();
        if (val.starts_with('"') && val.ends_with('"') && val.len() >= 2)
            || (val.starts_with('\'') && val.ends_with('\'') && val.len() >= 2)
        {
            val = &val[1..val.len() - 1];
        }
        if !key.is_empty() {
            map.insert(key.to_string(), val.to_string());
        }
    }
    map
}

fn main() {
    let dotenv_path = Path::new("../.env");
    println!("cargo:rerun-if-changed=../.env");

    let dotenv_map = parse_dotenv(dotenv_path);
    for key in COMPILE_TIME_ENV_KEYS {
        println!("cargo:rerun-if-env-changed={}", key);
        if std::env::var_os(key).is_none() {
            if let Some(val) = dotenv_map.get(*key) {
                if !val.trim().is_empty() {
                    println!("cargo:rustc-env={}={}", key, val.trim());
                }
            }
        }
    }

    tauri_build::build()
}
