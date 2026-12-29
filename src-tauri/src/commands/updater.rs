// ============================================================================
// File: updater.rs
// Description: Cross-platform application update commands for PassVisor.
//              - Windows Installed (NSIS/MSI): cryptographically verified
//                auto-download & install via `tauri-plugin-updater` (Ed25519)
//                when `PASSVISOR_UPDATER_PUBKEY` is configured at build time.
//              - Windows True Portable (or unsigned self-builds): Rust-side
//                `ureq` TLS check against `latest.json` / GitHub Releases API
//                returning a safe release page URL (WebView stays 100% offline).
//              - Android: delegated to native Google Play In-App Updates API
//                (`PlayUpdateManager.kt`) to comply with Google Play policies.
// ============================================================================

use std::cmp::Ordering;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};

use crate::storage::StorageMode;

use super::error::CommandError;
use super::state::{ensure_window_label, AppState};

pub const GITHUB_RELEASES_PAGE: &str = "https://github.com/PassVisor/PassVisor/releases/latest";
pub const UPDATER_LATEST_JSON_URL: &str =
    "https://github.com/PassVisor/PassVisor/releases/latest/download/latest.json";
pub const GITHUB_LATEST_API_URL: &str =
    "https://api.github.com/repos/PassVisor/PassVisor/releases/latest";

#[cfg(not(any(target_os = "android", target_os = "ios")))]
const MAX_UPDATE_METADATA_BYTES: usize = 512 * 1024;
const ALLOWED_RELEASE_HOST: &str = "github.com";
const ALLOWED_RELEASE_PATH_PREFIX: &str = "/PassVisor/PassVisor/releases";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AppUpdateInfo {
    pub available: bool,
    pub current_version: String,
    pub latest_version: String,
    pub notes: String,
    pub published_at: Option<String>,
    pub release_url: String,
    pub can_auto_install: bool,
    pub is_portable: bool,
}

#[derive(Debug, Clone, Serialize)]
#[cfg(not(any(target_os = "android", target_os = "ios")))]
struct UpdateProgressPayload {
    downloaded: u64,
    total: Option<u64>,
}

#[derive(Debug, Deserialize)]
#[cfg(not(any(target_os = "android", target_os = "ios")))]
struct TauriLatestJson {
    version: String,
    #[serde(default)]
    notes: String,
    #[serde(default)]
    pub_date: Option<String>,
}

#[derive(Debug, Deserialize)]
#[cfg(not(any(target_os = "android", target_os = "ios")))]
struct GitHubReleaseApi {
    tag_name: String,
    #[serde(default)]
    body: String,
    #[serde(default)]
    published_at: Option<String>,
    #[serde(default)]
    html_url: String,
}

/// Optional compile-time Ed25519 updater public key injected by `build.rs` from `.env`.
#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn compiled_updater_pubkey() -> Option<&'static str> {
    option_env!("PASSVISOR_UPDATER_PUBKEY")
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

// ----------------------------------------------------------------------------
// 1. parse_semver
// - Parses a `vMAJOR.MINOR.PATCH[-prerelease]` version string into numeric
//   components and an optional prerelease tag.
//
// Args:
//   - raw: Version string (e.g. `"0.8.1"`, `"v0.9.0-rc.1"`).
//
// Return:
//   - Option<(u64, u64, u64, Option<String>)>: Parsed tuple or None if invalid.
// ----------------------------------------------------------------------------
pub fn parse_semver(raw: &str) -> Option<(u64, u64, u64, Option<String>)> {
    let trimmed = raw.trim().trim_start_matches(['v', 'V']);
    if trimmed.is_empty() {
        return None;
    }
    let without_build = trimmed.split('+').next()?;
    let (core, pre) = match without_build.split_once('-') {
        Some((c, p)) => (c, Some(p.to_string())),
        None => (without_build, None),
    };
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next()?.parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    if parts.next().is_some() {
        return None;
    }
    Some((major, minor, patch, pre))
}

// ----------------------------------------------------------------------------
// 2. is_newer_version
// - Returns true strictly when `candidate` is a newer semver release than `current`.
//   Stable releases (`0.9.0`) are considered newer than prereleases (`0.9.0-rc.1`).
//
// Args:
//   - current: Currently running app version.
//   - candidate: Remote latest version string.
//
// Return:
//   - bool: True if `candidate > current`.
// ----------------------------------------------------------------------------
pub fn is_newer_version(current: &str, candidate: &str) -> bool {
    let (Some(cur), Some(cand)) = (parse_semver(current), parse_semver(candidate)) else {
        return false;
    };
    match (cand.0, cand.1, cand.2).cmp(&(cur.0, cur.1, cur.2)) {
        Ordering::Greater => true,
        Ordering::Less => false,
        Ordering::Equal => match (&cur.3, &cand.3) {
            (Some(_), None) => true,
            (None, Some(_)) => false,
            (None, None) => false,
            (Some(a), Some(b)) => b > a,
        },
    }
}

// ----------------------------------------------------------------------------
// 3. sanitize_release_url
// - Ensures any returned release URL points strictly to the official PassVisor
//   GitHub Releases HTTPS origin; falls back to `GITHUB_RELEASES_PAGE`.
//
// Args:
//   - candidate: Raw URL string from remote metadata.
//
// Return:
//   - String: Validated official HTTPS GitHub Releases URL.
// ----------------------------------------------------------------------------
pub fn sanitize_release_url(candidate: &str) -> String {
    let trimmed = candidate.trim();
    if let Ok(url) = tauri::Url::parse(trimmed) {
        if url.scheme() == "https"
            && url.host_str() == Some(ALLOWED_RELEASE_HOST)
            && url.path().starts_with(ALLOWED_RELEASE_PATH_PREFIX)
        {
            return trimmed.to_string();
        }
    }
    GITHUB_RELEASES_PAGE.to_string()
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn sanitize_notes(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.chars().count() <= 4000 {
        trimmed.to_string()
    } else {
        let mut truncated: String = trimmed.chars().take(4000).collect();
        truncated.push_str("...");
        truncated
    }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn fetch_release_metadata_http(
    current_version: &str,
    is_portable: bool,
) -> Result<AppUpdateInfo, CommandError> {
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(8))
        .timeout(Duration::from_secs(15))
        .user_agent(&format!("PassVisor/{}", current_version))
        .build();

    // Primary: lightweight `latest.json` manifest published on GitHub Releases
    if let Ok(resp) = agent.get(UPDATER_LATEST_JSON_URL).call() {
        if let Ok(bytes) =
            crate::util::read_reader_bounded(resp.into_reader(), MAX_UPDATE_METADATA_BYTES)
        {
            if let Ok(parsed) = serde_json::from_slice::<TauriLatestJson>(&bytes) {
                let latest = parsed.version.trim().trim_start_matches(['v', 'V']).to_string();
                let available = is_newer_version(current_version, &latest);
                let tag_url = format!(
                    "https://github.com/PassVisor/PassVisor/releases/tag/v{}",
                    latest
                );
                return Ok(AppUpdateInfo {
                    available,
                    current_version: current_version.to_string(),
                    latest_version: latest,
                    notes: sanitize_notes(&parsed.notes),
                    published_at: parsed.pub_date,
                    release_url: sanitize_release_url(&tag_url),
                    can_auto_install: false,
                    is_portable,
                });
            }
        }
    }

    // Fallback: GitHub Releases REST API (`/releases/latest`)
    let resp = agent
        .get(GITHUB_LATEST_API_URL)
        .set("Accept", "application/vnd.github+json")
        .call()
        .map_err(|e| CommandError::InternalError(format!("Update check network error: {}", e)))?;

    let bytes = crate::util::read_reader_bounded(resp.into_reader(), MAX_UPDATE_METADATA_BYTES)
        .map_err(|e| CommandError::InternalError(format!("Failed reading update metadata: {}", e)))?;
    let parsed: GitHubReleaseApi = serde_json::from_slice(&bytes)
        .map_err(|e| CommandError::InternalError(format!("Invalid update metadata JSON: {}", e)))?;

    let latest = parsed
        .tag_name
        .trim()
        .trim_start_matches(['v', 'V'])
        .to_string();
    let available = is_newer_version(current_version, &latest);

    Ok(AppUpdateInfo {
        available,
        current_version: current_version.to_string(),
        latest_version: latest,
        notes: sanitize_notes(&parsed.body),
        published_at: parsed.published_at,
        release_url: sanitize_release_url(&parsed.html_url),
        can_auto_install: false,
        is_portable,
    })
}

/// Checks for a newer PassVisor release.
/// - Desktop Installed with compiled `PASSVISOR_UPDATER_PUBKEY`: uses `tauri-plugin-updater`
///   with Ed25519 signature verification (`can_auto_install = true`).
/// - Desktop Portable or unsigned self-build: uses Rust `ureq` TLS metadata check
///   (`can_auto_install = false`, opens GitHub Releases page).
/// - Android: returns `available = false` because updates are handled via Google Play In-App Updates.
#[tauri::command]
pub async fn check_app_update(
    window: tauri::WebviewWindow,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<AppUpdateInfo, CommandError> {
    ensure_window_label(window.label(), "main")?;

    let current_version = app.package_info().version.to_string();
    let is_portable = state.storage_mode == StorageMode::Portable;

    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        return Ok(AppUpdateInfo {
            available: false,
            current_version: current_version.clone(),
            latest_version: current_version,
            notes: String::new(),
            published_at: None,
            release_url: GITHUB_RELEASES_PAGE.to_string(),
            can_auto_install: false,
            is_portable,
        });
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        if !is_portable {
            if let Some(pubkey) = compiled_updater_pubkey() {
                use tauri_plugin_updater::UpdaterExt;

                let endpoint = tauri::Url::parse(UPDATER_LATEST_JSON_URL)
                    .map_err(|e| CommandError::InternalError(e.to_string()))?;
                let updater = app
                    .updater_builder()
                    .pubkey(pubkey)
                    .endpoints(vec![endpoint])
                    .map_err(|e| CommandError::InternalError(e.to_string()))?
                    .timeout(Duration::from_secs(15))
                    .build()
                    .map_err(|e| CommandError::InternalError(e.to_string()))?;

                match updater.check().await {
                    Ok(Some(update)) => {
                        let latest = update.version.trim_start_matches(['v', 'V']).to_string();
                        let tag_url = format!(
                            "https://github.com/PassVisor/PassVisor/releases/tag/v{}",
                            latest
                        );
                        return Ok(AppUpdateInfo {
                            available: true,
                            current_version,
                            latest_version: latest,
                            notes: sanitize_notes(update.body.as_deref().unwrap_or("")),
                            published_at: update.date.map(|d| d.to_string()),
                            release_url: sanitize_release_url(&tag_url),
                            can_auto_install: true,
                            is_portable: false,
                        });
                    }
                    Ok(None) => {
                        return Ok(AppUpdateInfo {
                            available: false,
                            current_version: current_version.clone(),
                            latest_version: current_version,
                            notes: String::new(),
                            published_at: None,
                            release_url: GITHUB_RELEASES_PAGE.to_string(),
                            can_auto_install: true,
                            is_portable: false,
                        });
                    }
                    Err(_) => {
                        // Fall through to read-only GitHub Releases check so users are
                        // still notified of a new release if `latest.json` is not published yet.
                    }
                }
            }
        }

        let current_clone = current_version.clone();
        tauri::async_runtime::spawn_blocking(move || {
            fetch_release_metadata_http(&current_clone, is_portable)
        })
        .await
        .map_err(|e| CommandError::InternalError(e.to_string()))?
    }
}

/// Downloads, cryptographically verifies (Ed25519), installs, and restarts PassVisor
/// on Desktop Installed builds when `PASSVISOR_UPDATER_PUBKEY` is configured.
#[tauri::command]
pub async fn install_app_update(
    window: tauri::WebviewWindow,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    ensure_window_label(window.label(), "main")?;

    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (app, state);
        return Err(CommandError::InvalidInput(
            "In-app binary installation is handled by Google Play on mobile.".to_string(),
        ));
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        if state.storage_mode == StorageMode::Portable {
            return Err(CommandError::InvalidInput(
                "True Portable Mode cannot self-overwrite; please download the Portable ZIP."
                    .to_string(),
            ));
        }

        let pubkey = compiled_updater_pubkey().ok_or_else(|| {
            CommandError::InvalidInput(
                "Auto-updater signing key is not configured in this build.".to_string(),
            )
        })?;

        use tauri::Emitter;
        use tauri_plugin_updater::UpdaterExt;

        let endpoint = tauri::Url::parse(UPDATER_LATEST_JSON_URL)
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        let updater = app
            .updater_builder()
            .pubkey(pubkey)
            .endpoints(vec![endpoint])
            .map_err(|e| CommandError::InternalError(e.to_string()))?
            .timeout(Duration::from_secs(30))
            .build()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;

        let Some(update) = updater
            .check()
            .await
            .map_err(|e| CommandError::InternalError(format!("Update check failed: {}", e)))?
        else {
            return Err(CommandError::InvalidInput(
                "PassVisor is already up to date.".to_string(),
            ));
        };

        let progress_app = app.clone();
        let mut downloaded_total: u64 = 0;

        update
            .download_and_install(
                move |chunk_len, content_length| {
                    downloaded_total = downloaded_total.saturating_add(chunk_len as u64);
                    let _ = progress_app.emit(
                        "app-update-progress",
                        UpdateProgressPayload {
                            downloaded: downloaded_total,
                            total: content_length,
                        },
                    );
                },
                || {},
            )
            .await
            .map_err(|e| {
                CommandError::InternalError(format!("Update download/install failed: {}", e))
            })?;

        // Lock vault in RAM before restarting the process
        if let Ok(mut session) = state.write_session() {
            session.lock();
        }
        state.clear_pending_oauth();

        app.restart();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_semver_comparison_handles_stable_and_prerelease() {
        assert!(is_newer_version("0.8.1", "0.9.0"));
        assert!(is_newer_version("v0.8.1", "v1.0.0"));
        assert!(is_newer_version("0.9.0-rc.1", "0.9.0"));
        assert!(is_newer_version("0.9.0-rc.1", "0.9.0-rc.2"));
        assert!(!is_newer_version("0.9.0", "0.9.0"));
        assert!(!is_newer_version("0.9.0", "0.9.0-rc.2"));
        assert!(!is_newer_version("0.9.0", "0.8.9"));
        assert!(!is_newer_version("0.9.0", "not-a-version"));
    }

    #[test]
    fn test_sanitize_release_url_restricts_to_official_github_releases() {
        assert_eq!(
            sanitize_release_url("https://github.com/PassVisor/PassVisor/releases/tag/v0.9.0"),
            "https://github.com/PassVisor/PassVisor/releases/tag/v0.9.0"
        );
        assert_eq!(
            sanitize_release_url("https://evil.example.com/PassVisor/PassVisor/releases/tag/v0.9.0"),
            GITHUB_RELEASES_PAGE
        );
        assert_eq!(
            sanitize_release_url("javascript:alert(1)"),
            GITHUB_RELEASES_PAGE
        );
        assert_eq!(
            sanitize_release_url("http://github.com/PassVisor/PassVisor/releases/tag/v0.9.0"),
            GITHUB_RELEASES_PAGE
        );
    }
}
