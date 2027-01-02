// ============================================================================
// File: state.rs
// Description: Application state, memory-zeroizing session key storage, and
//              inactivity auto-lock timer management for PassVisor IPC commands.
// ============================================================================

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, RwLock, RwLockWriteGuard};
use std::time::{Duration, Instant};
use rusqlite::Connection;
use zeroize::Zeroizing;

use crate::db::SyncConfig;
use crate::storage::StorageMode;
use super::error::CommandError;

/// Default auto-lock inactivity duration in seconds (5 minutes).
pub const DEFAULT_AUTO_LOCK_TIMEOUT_SECS: u64 = 300;

/// In-memory vault session holding sensitive key and tracking user activity.
pub struct VaultSession {
    master_key: Option<Zeroizing<[u8; 32]>>,
    last_activity: Instant,
    auto_lock_duration: Duration,
}

impl VaultSession {
    /// Creates a new locked session with a specified auto-lock timeout.
    pub fn new(timeout_secs: u64) -> Self {
        Self {
            master_key: None,
            last_activity: Instant::now(),
            auto_lock_duration: Duration::from_secs(timeout_secs),
        }
    }

    /// Checks whether the session is currently active and not expired.
    pub fn is_unlocked(&self) -> bool {
        if self.master_key.is_none() {
            return false;
        }
        self.last_activity.elapsed() < self.auto_lock_duration
    }

    /// Immediately zeroizes and removes the master key from memory.
    pub fn lock(&mut self) {
        self.master_key.take();
        self.last_activity = Instant::now();
    }

    /// Stores the derived master key in RAM and refreshes activity timer.
    pub fn unlock(&mut self, key: Zeroizing<[u8; 32]>) {
        self.master_key = Some(key);
        self.last_activity = Instant::now();
    }

    /// Refreshes the last activity timestamp to prevent auto-lock timeout.
    pub fn touch(&mut self) {
        self.last_activity = Instant::now();
    }

    /// Returns the active auto-lock duration in seconds.
    pub fn auto_lock_secs(&self) -> u64 {
        self.auto_lock_duration.as_secs()
    }

    /// Updates the auto-lock timeout and refreshes the activity baseline.
    pub fn set_auto_lock_secs(&mut self, timeout_secs: u64) {
        self.auto_lock_duration = Duration::from_secs(timeout_secs);
        self.last_activity = Instant::now();
    }

    /// Retrieves an ephemeral Zeroizing clone of the key if session is active.
    pub fn get_key_if_active(&mut self) -> Result<Zeroizing<[u8; 32]>, CommandError> {
        if self.master_key.is_none() {
            return Err(CommandError::VaultLocked);
        }

        if self.last_activity.elapsed() >= self.auto_lock_duration {
            self.lock();
            return Err(CommandError::VaultLocked);
        }

        self.touch();
        self.master_key
            .as_ref()
            .cloned()
            .ok_or(CommandError::VaultLocked)
    }
}

/// Verifies that an IPC command was invoked from the expected WebView window label.
pub(crate) fn ensure_window_label(actual: &str, expected: &str) -> Result<(), CommandError> {
    if actual == expected {
        Ok(())
    } else {
        Err(CommandError::InvalidInput(format!(
            "Command is not permitted from window '{}'",
            actual
        )))
    }
}

/// Pure testable helper checking whether a local path was approved by the Tauri FS scope.
pub(crate) fn ensure_scope_decision(allowed: bool) -> Result<(), CommandError> {
    if allowed {
        Ok(())
    } else {
        Err(CommandError::InvalidInput(
            "File path was not selected via the native file dialog.".to_string(),
        ))
    }
}

/// Verifies that a local path or `file://` URI is permitted by `tauri-plugin-fs` scope
/// (populated automatically when the user picks a file via `tauri-plugin-dialog`).
/// Android `content://` URIs are already permission-scoped by Android's ContentResolver.
pub(crate) fn ensure_fs_scope_allowed(
    app: &tauri::AppHandle,
    file_path: &str,
) -> Result<(), CommandError> {
    use tauri_plugin_fs::FsExt;

    if file_path.starts_with("content://") {
        return Ok(());
    }
    let path = if file_path.starts_with("file://") {
        tauri::Url::parse(file_path)
            .ok()
            .and_then(|u| u.to_file_path().ok())
            .ok_or_else(|| CommandError::InvalidInput("Invalid file URI.".to_string()))?
    } else {
        PathBuf::from(file_path)
    };
    ensure_scope_decision(app.fs_scope().is_allowed(&path))
}

/// Unified RAII guard releasing an atomic in-flight lock on drop.
pub struct FlightGuard<'a> {
    flag: &'a AtomicBool,
}

impl Drop for FlightGuard<'_> {
    fn drop(&mut self) {
        self.flag.store(false, Ordering::Release);
    }
}

pub type KdfFlightGuard<'a> = FlightGuard<'a>;
pub type SyncFlightGuard<'a> = FlightGuard<'a>;

/// Maximum consecutive failed unlock/recovery attempts before progressive backoff kicks in.
pub const AUTH_BACKOFF_THRESHOLD: u32 = 5;
/// Maximum progressive backoff duration in seconds for failed auth attempts.
pub const AUTH_BACKOFF_MAX_SECS: u64 = 30;
/// Minimum cooldown in seconds between Recovery Key generations.
pub const RECOVERY_GEN_COOLDOWN_SECS: u64 = 3;
/// Minimum cooldown in seconds between interactive OAuth flow launches.
pub const OAUTH_START_COOLDOWN_SECS: u64 = 5;
/// Minimum cooldown in milliseconds between website favicon network fetches.
pub const FAVICON_FETCH_COOLDOWN_MS: u64 = 1000;

/// In-memory rate-limiting and progressive backoff state for sensitive IPC operations.
#[derive(Default)]
struct RateLimitState {
    auth_failures: u32,
    auth_locked_until: Option<Instant>,
    last_recovery_gen: Option<Instant>,
    last_oauth_start: Option<Instant>,
    last_favicon_fetch: Option<Instant>,
    sync_backoff_until: Option<Instant>,
}

/// Shared application state managed by Tauri across IPC threads.
pub struct AppState {
    pub db: Arc<Mutex<Connection>>,
    pub db_path: Option<PathBuf>,
    pub session: RwLock<VaultSession>,
    pub storage_mode: StorageMode,
    kdf_in_flight: AtomicBool,
    sync_in_flight: AtomicBool,
    oauth_in_flight: AtomicBool,
    health_in_flight: AtomicBool,
    favicon_in_flight: AtomicBool,
    minimize_to_tray: AtomicBool,
    rate_limits: Mutex<RateLimitState>,
    pub pending_join_oauth: Mutex<Option<Zeroizing<SyncConfig>>>,
    pub pending_replace_sync: Mutex<Option<Zeroizing<SyncConfig>>>,
}

impl AppState {
    // ----------------------------------------------------------------------------
    // 1. new
    // - Creates a new AppState using the default 5-minute auto-lock timeout.
    //
    // Args:
    //   - conn: An open rusqlite Connection instance.
    //
    // Return:
    //   - Self: Initialized AppState holding database mutex and locked session.
    // ----------------------------------------------------------------------------
    pub fn new(conn: Connection) -> Self {
        Self::with_timeout(conn, DEFAULT_AUTO_LOCK_TIMEOUT_SECS)
    }

    // ----------------------------------------------------------------------------
    // 2. with_timeout
    // - Creates a new AppState with a custom auto-lock timeout in seconds.
    //
    // Args:
    //   - conn: An open rusqlite Connection instance.
    //   - timeout_secs: Inactivity threshold before auto-locking in seconds.
    //
    // Return:
    //   - Self: Initialized AppState instance.
    // ----------------------------------------------------------------------------
    pub fn with_timeout(conn: Connection, timeout_secs: u64) -> Self {
        Self::with_timeout_and_mode(conn, timeout_secs, StorageMode::Installed)
    }

    // ----------------------------------------------------------------------------
    // 3. with_timeout_and_mode
    // - Creates a new AppState with custom auto-lock timeout and storage mode.
    //
    // Args:
    //   - conn: An open rusqlite Connection instance.
    //   - timeout_secs: Inactivity threshold before auto-locking in seconds.
    //   - storage_mode: Resolved Portable vs Installed mode for hardware checks.
    //
    // Return:
    //   - Self: Initialized AppState instance.
    // ----------------------------------------------------------------------------
    pub fn with_timeout_and_mode(
        conn: Connection,
        timeout_secs: u64,
        storage_mode: StorageMode,
    ) -> Self {
        Self {
            db: Arc::new(Mutex::new(conn)),
            db_path: None,
            session: RwLock::new(VaultSession::new(timeout_secs)),
            storage_mode,
            kdf_in_flight: AtomicBool::new(false),
            sync_in_flight: AtomicBool::new(false),
            oauth_in_flight: AtomicBool::new(false),
            health_in_flight: AtomicBool::new(false),
            favicon_in_flight: AtomicBool::new(false),
            minimize_to_tray: AtomicBool::new(false),
            rate_limits: Mutex::new(RateLimitState::default()),
            pending_join_oauth: Mutex::new(None),
            pending_replace_sync: Mutex::new(None),
        }
    }

    /// Attaches the active on-disk SQLite path so export commands cannot overwrite `vault.db`.
    pub fn with_db_path(mut self, path: PathBuf) -> Self {
        self.db_path = Some(path);
        self
    }

    /// Acquires exclusive permission to run an Argon2id KDF operation, rejecting concurrent calls.
    pub fn acquire_kdf_guard(&self) -> Result<KdfFlightGuard<'_>, CommandError> {
        self.kdf_in_flight
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .map(|_| FlightGuard {
                flag: &self.kdf_in_flight,
            })
            .map_err(|_| CommandError::OperationInProgress)
    }

    /// Acquires single-flight permission to execute a BYOS sync cycle.
    pub fn acquire_sync_guard(&self) -> Result<SyncFlightGuard<'_>, CommandError> {
        self.sync_in_flight
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .map(|_| FlightGuard {
                flag: &self.sync_in_flight,
            })
            .map_err(|_| CommandError::SyncInProgress)
    }

    /// Acquires single-flight permission to run an interactive OAuth sign-in flow.
    pub fn acquire_oauth_guard(&self) -> Result<FlightGuard<'_>, CommandError> {
        self.oauth_in_flight
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .map(|_| FlightGuard {
                flag: &self.oauth_in_flight,
            })
            .map_err(|_| CommandError::OperationInProgress)
    }

    /// Acquires single-flight permission to run a HIBP vault breach check.
    pub fn acquire_health_guard(&self) -> Result<FlightGuard<'_>, CommandError> {
        self.health_in_flight
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .map(|_| FlightGuard {
                flag: &self.health_in_flight,
            })
            .map_err(|_| CommandError::OperationInProgress)
    }

    /// Acquires single-flight permission to fetch a remote website favicon.
    pub fn acquire_favicon_guard(&self) -> Result<FlightGuard<'_>, CommandError> {
        self.favicon_in_flight
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .map(|_| FlightGuard {
                flag: &self.favicon_in_flight,
            })
            .map_err(|_| CommandError::OperationInProgress)
    }

    /// Rejects unlock/recovery attempts while progressive auth backoff is active.
    pub fn check_auth_rate_limit(&self) -> Result<(), CommandError> {
        let guard = self
            .rate_limits
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        if let Some(until) = guard.auth_locked_until {
            let now = Instant::now();
            if now < until {
                let wait_secs = until.duration_since(now).as_secs().max(1);
                return Err(CommandError::RateLimited(format!(
                    "Too many failed attempts. Please wait {}s before trying again.",
                    wait_secs
                )));
            }
        }
        Ok(())
    }

    /// Records a failed unlock or recovery attempt and arms progressive backoff past threshold.
    pub fn record_auth_failure(&self) {
        if let Ok(mut guard) = self.rate_limits.lock() {
            guard.auth_failures = guard.auth_failures.saturating_add(1);
            if guard.auth_failures >= AUTH_BACKOFF_THRESHOLD {
                let exp = (guard.auth_failures - AUTH_BACKOFF_THRESHOLD).min(4);
                let delay_secs = (2u64 << exp).min(AUTH_BACKOFF_MAX_SECS);
                guard.auth_locked_until = Some(Instant::now() + Duration::from_secs(delay_secs));
            }
        }
    }

    /// Resets progressive auth failure backoff after a successful unlock or recovery.
    pub fn reset_auth_failures(&self) {
        if let Ok(mut guard) = self.rate_limits.lock() {
            guard.auth_failures = 0;
            guard.auth_locked_until = None;
        }
    }

    /// Enforces a short cooldown between Recovery Key generation calls.
    pub fn check_and_mark_recovery_gen(&self) -> Result<(), CommandError> {
        let mut guard = self
            .rate_limits
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        let now = Instant::now();
        if let Some(last) = guard.last_recovery_gen {
            let cooldown = Duration::from_secs(RECOVERY_GEN_COOLDOWN_SECS);
            if now.duration_since(last) < cooldown {
                let wait_secs = (cooldown - now.duration_since(last)).as_secs().max(1);
                return Err(CommandError::RateLimited(format!(
                    "Please wait {}s before generating another recovery key.",
                    wait_secs
                )));
            }
        }
        guard.last_recovery_gen = Some(now);
        Ok(())
    }

    /// Enforces a short cooldown between interactive OAuth browser launches.
    pub fn check_and_mark_oauth_start(&self) -> Result<(), CommandError> {
        let mut guard = self
            .rate_limits
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        let now = Instant::now();
        if let Some(last) = guard.last_oauth_start {
            let cooldown = Duration::from_secs(OAUTH_START_COOLDOWN_SECS);
            if now.duration_since(last) < cooldown {
                let wait_secs = (cooldown - now.duration_since(last)).as_secs().max(1);
                return Err(CommandError::RateLimited(format!(
                    "Please wait {}s before starting sign-in again.",
                    wait_secs
                )));
            }
        }
        guard.last_oauth_start = Some(now);
        Ok(())
    }

    /// Enforces a minimum interval between outbound website favicon fetches.
    pub fn check_and_mark_favicon_fetch(&self) -> Result<(), CommandError> {
        let mut guard = self
            .rate_limits
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        let now = Instant::now();
        if let Some(last) = guard.last_favicon_fetch {
            let cooldown = Duration::from_millis(FAVICON_FETCH_COOLDOWN_MS);
            if now.duration_since(last) < cooldown {
                return Err(CommandError::RateLimited(
                    "Please wait a moment before fetching another icon.".to_string(),
                ));
            }
        }
        guard.last_favicon_fetch = Some(now);
        Ok(())
    }

    /// Checks whether cloud sync is currently backing off after a provider HTTP 429.
    pub fn check_sync_backoff(&self) -> Result<(), CommandError> {
        let guard = self
            .rate_limits
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        if let Some(until) = guard.sync_backoff_until {
            let now = Instant::now();
            if now < until {
                let wait_secs = until.duration_since(now).as_secs().max(1);
                return Err(CommandError::RateLimited(format!(
                    "Cloud provider rate limit active. Try again in {}s.",
                    wait_secs
                )));
            }
        }
        Ok(())
    }

    /// Arms a temporary cloud sync backoff window after receiving HTTP 429 from a provider.
    pub fn set_sync_backoff_secs(&self, secs: u64) {
        if let Ok(mut guard) = self.rate_limits.lock() {
            let clamped = secs.clamp(5, 120);
            guard.sync_backoff_until = Some(Instant::now() + Duration::from_secs(clamped));
        }
    }

    /// Clears any active cloud sync backoff (e.g. after disconnect or provider switch).
    pub fn clear_sync_backoff(&self) {
        if let Ok(mut guard) = self.rate_limits.lock() {
            guard.sync_backoff_until = None;
        }
    }

    /// Zeroizes and clears any staged pending OAuth/sync configs held in RAM.
    pub fn clear_pending_oauth(&self) {
        if let Ok(mut pending) = self.pending_replace_sync.lock() {
            pending.take();
        }
        if let Ok(mut pending) = self.pending_join_oauth.lock() {
            pending.take();
        }
    }

    pub fn is_sync_in_flight(&self) -> bool {
        self.sync_in_flight.load(Ordering::Acquire)
    }

    pub fn minimize_to_tray(&self) -> bool {
        self.minimize_to_tray.load(Ordering::Acquire)
    }

    pub fn set_minimize_to_tray_flag(&self, enabled: bool) {
        self.minimize_to_tray.store(enabled, Ordering::Release);
    }

    pub(crate) fn write_session(&self) -> Result<RwLockWriteGuard<'_, VaultSession>, CommandError> {
        self.session
            .write()
            .map_err(|e| CommandError::InternalError(e.to_string()))
    }

    // ----------------------------------------------------------------------------
    // 3. check_unlocked_and_cleanup
    // - Checks unlock status and automatically purges expired key from memory.
    //
    // Args:
    //   - None (takes &self).
    //
    // Return:
    //   - Result<bool, CommandError>: True if currently unlocked and valid, false if locked or expired.
    // ----------------------------------------------------------------------------
    pub fn check_unlocked_and_cleanup(&self) -> Result<bool, CommandError> {
        let mut session = self.write_session()?;
        if session.master_key.is_none() {
            return Ok(false);
        }
        if session.last_activity.elapsed() >= session.auto_lock_duration {
            session.lock();
            drop(session);
            self.clear_pending_oauth();
            Ok(false)
        } else {
            Ok(true)
        }
    }

    // ----------------------------------------------------------------------------
    // 4. get_active_session_key
    // - Retrieves an ephemeral zeroizing master key, triggering auto-lock if expired.
    //
    // Args:
    //   - None (takes &self).
    //
    // Return:
    //   - Result<Zeroizing<[u8; 32]>, CommandError>: Active master key or VaultLocked.
    // ----------------------------------------------------------------------------
    pub fn get_active_session_key(&self) -> Result<Zeroizing<[u8; 32]>, CommandError> {
        let mut session = self.write_session()?;
        let was_unlocked = session.master_key.is_some();
        match session.get_key_if_active() {
            Ok(key) => Ok(key),
            Err(err) => {
                drop(session);
                if was_unlocked {
                    self.clear_pending_oauth();
                }
                Err(err)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_vault_session_locked_returns_err_without_panic() {
        let mut session = VaultSession::new(300);
        assert!(matches!(
            session.get_key_if_active(),
            Err(CommandError::VaultLocked)
        ));
        session.unlock(Zeroizing::new([0x77u8; 32]));
        assert_eq!(*session.get_key_if_active().unwrap(), [0x77u8; 32]);
        session.lock();
        assert!(matches!(
            session.get_key_if_active(),
            Err(CommandError::VaultLocked)
        ));
    }

    #[test]
    fn test_oauth_guard_serializes_and_auto_lock_clears_pending_oauth() {
        let conn = Connection::open_in_memory().unwrap();
        let state = AppState::with_timeout(conn, 0);

        // SYNC-09: oauth_in_flight guard blocks concurrent OAuth flows and releases on drop
        {
            let _g1 = state.acquire_oauth_guard().unwrap();
            assert!(matches!(
                state.acquire_oauth_guard(),
                Err(CommandError::OperationInProgress)
            ));
        }
        assert!(state.acquire_oauth_guard().is_ok());

        // SYNC-05: auto-lock expiration must clear staged pending OAuth tokens from RAM
        {
            let mut session = state.write_session().unwrap();
            session.unlock(Zeroizing::new([0x55u8; 32]));
        }
        let dummy_cfg = Zeroizing::new(SyncConfig::OneDrive {
            access_token: "DUMMY_AT".to_string(),
            refresh_token: "DUMMY_RT".to_string(),
            expires_at: 9999,
            client_id: "dummy-cid".to_string(),
            account_email: Some("alice@example.test".to_string()),
        });
        *state.pending_replace_sync.lock().unwrap() = Some(dummy_cfg.clone());
        *state.pending_join_oauth.lock().unwrap() = Some(dummy_cfg);

        // Timeout is 0s so next get_active_session_key triggers auto-lock
        assert!(matches!(
            state.get_active_session_key(),
            Err(CommandError::VaultLocked)
        ));
        assert!(state.pending_replace_sync.lock().unwrap().is_none());
        assert!(state.pending_join_oauth.lock().unwrap().is_none());
    }

    #[test]
    fn test_ensure_window_label_enforces_window_isolation() {
        assert!(ensure_window_label("main", "main").is_ok());
        assert!(ensure_window_label("tray-menu", "tray-menu").is_ok());
        assert!(matches!(
            ensure_window_label("tray-menu", "main"),
            Err(CommandError::InvalidInput(_))
        ));
        assert!(matches!(
            ensure_window_label("main", "tray-menu"),
            Err(CommandError::InvalidInput(_))
        ));
        assert!(ensure_scope_decision(true).is_ok());
        assert!(matches!(
            ensure_scope_decision(false),
            Err(CommandError::InvalidInput(_))
        ));
    }

    #[test]
    fn test_default_capability_omits_unused_fs_and_broad_opener_permissions() {
        let cap_json = include_str!("../../capabilities/default.json");
        assert!(!cap_json.contains("\"fs:allow-read-file\""));
        assert!(!cap_json.contains("\"fs:allow-read-text-file\""));
        assert!(!cap_json.contains("\"fs:allow-write-file\""));
        assert!(!cap_json.contains("\"opener:default\""));
        assert!(cap_json.contains("\"opener:allow-open-url\""));
    }

    #[test]
    fn test_platform_configs_enforce_android_and_windows_hardening() {
        // PLAT-05: Tauri CSP, Windows WebView2 autofill, and Android minSdk alignment
        let tauri_conf = include_str!("../../tauri.conf.json");
        assert!(tauri_conf.contains("frame-ancestors 'none'"));
        assert!(tauri_conf.contains("frame-src 'none'"));
        assert!(tauri_conf.contains("form-action 'none'"));
        assert!(tauri_conf.contains("object-src 'none'"));
        assert!(tauri_conf.contains("\"generalAutofillEnabled\": false"));
        assert!(tauri_conf.contains("\"minSdkVersion\": 26"));

        // Release Cargo profile: no devtools feature, stripped release symbols, abort on panic
        let cargo_toml = include_str!("../../Cargo.toml");
        assert!(!cargo_toml.contains("\"devtools\""));
        assert!(cargo_toml.contains("strip = true"));
        assert!(cargo_toml.contains("panic = \"abort\""));

        // PLAT-02: AndroidManifest disables cloud backup and D2D transfer
        let manifest = include_str!("../../gen/android/app/src/main/AndroidManifest.xml");
        assert!(manifest.contains("android:allowBackup=\"false\""));
        assert!(manifest.contains("android:fullBackupContent=\"@xml/backup_rules\""));
        assert!(manifest.contains("android:dataExtractionRules=\"@xml/data_extraction_rules\""));
        assert!(manifest.contains("android:usesCleartextTraffic=\"${usesCleartextTraffic}\""));

        let d2d_rules = include_str!("../../gen/android/app/src/main/res/xml/data_extraction_rules.xml");
        assert!(d2d_rules.contains("<device-transfer>"));
        assert!(d2d_rules.contains("<exclude domain=\"database\" path=\".\" />"));

        // PLAT-01 & FLAG_SECURE across all Android activities
        let main_activity = include_str!(
            "../../gen/android/app/src/main/java/com/minkwungne/passvisor/MainActivity.kt"
        );
        assert!(main_activity.contains("WindowManager.LayoutParams.FLAG_SECURE"));
        assert!(main_activity.contains("WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)"));
        assert!(main_activity.contains("allowFileAccess = false"));
        assert!(main_activity.contains("allowContentAccess = false"));
        assert!(main_activity.contains("setGeolocationEnabled(false)"));

        let autofill_activity = include_str!(
            "../../gen/android/app/src/main/java/com/minkwungne/passvisor/AutofillAuthActivity.kt"
        );
        assert!(autofill_activity.contains("WindowManager.LayoutParams.FLAG_SECURE"));

        let qr_activity = include_str!(
            "../../gen/android/app/src/main/java/com/minkwungne/passvisor/QrScannerActivity.kt"
        );
        assert!(qr_activity.contains("WindowManager.LayoutParams.FLAG_SECURE"));

        // PLAT-04: Android 8.0+ Keystore unrecoverable key & bounded BiometricPrompt latch
        let bio_mgr = include_str!(
            "../../gen/android/app/src/main/java/com/minkwungne/passvisor/BiometricVaultManager.kt"
        );
        assert!(bio_mgr.contains("UnrecoverableKeyException"));
        assert!(!bio_mgr.contains("latch.await()"));

        // PLAT-07: Android release build hardening & ProGuard log stripping
        let gradle = include_str!("../../gen/android/app/build.gradle.kts");
        assert!(gradle.contains("minSdk = 26"));
        assert!(gradle.contains("isDebuggable = false"));
        assert!(gradle.contains("isJniDebuggable = false"));

        let proguard = include_str!("../../gen/android/app/proguard-rules.pro");
        assert!(proguard.contains("-assumenosideeffects class android.util.Log"));
    }

    #[test]
    fn test_rate_limits_auth_backoff_cooldowns_and_single_flight_guards() {
        let conn = Connection::open_in_memory().unwrap();
        let state = AppState::new(conn);

        // Single-flight guards for health (HIBP) and favicon fetches
        {
            let _hg = state.acquire_health_guard().unwrap();
            assert!(matches!(
                state.acquire_health_guard(),
                Err(CommandError::OperationInProgress)
            ));
        }
        assert!(state.acquire_health_guard().is_ok());

        {
            let _fg = state.acquire_favicon_guard().unwrap();
            assert!(matches!(
                state.acquire_favicon_guard(),
                Err(CommandError::OperationInProgress)
            ));
        }
        assert!(state.acquire_favicon_guard().is_ok());

        // Auth progressive backoff activates at AUTH_BACKOFF_THRESHOLD (5) failures and resets on success
        for _ in 0..(AUTH_BACKOFF_THRESHOLD - 1) {
            state.record_auth_failure();
            assert!(state.check_auth_rate_limit().is_ok());
        }
        state.record_auth_failure();
        assert!(matches!(
            state.check_auth_rate_limit(),
            Err(CommandError::RateLimited(_))
        ));
        state.reset_auth_failures();
        assert!(state.check_auth_rate_limit().is_ok());

        // Recovery key generation, OAuth start, and favicon fetch cooldowns
        assert!(state.check_and_mark_recovery_gen().is_ok());
        assert!(matches!(
            state.check_and_mark_recovery_gen(),
            Err(CommandError::RateLimited(_))
        ));

        assert!(state.check_and_mark_oauth_start().is_ok());
        assert!(matches!(
            state.check_and_mark_oauth_start(),
            Err(CommandError::RateLimited(_))
        ));

        assert!(state.check_and_mark_favicon_fetch().is_ok());
        assert!(matches!(
            state.check_and_mark_favicon_fetch(),
            Err(CommandError::RateLimited(_))
        ));

        // Cloud sync 429 backoff
        assert!(state.check_sync_backoff().is_ok());
        state.set_sync_backoff_secs(15);
        assert!(matches!(
            state.check_sync_backoff(),
            Err(CommandError::RateLimited(_))
        ));
        state.clear_sync_backoff();
        assert!(state.check_sync_backoff().is_ok());
    }
}
