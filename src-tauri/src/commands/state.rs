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

/// Shared application state managed by Tauri across IPC threads.
pub struct AppState {
    pub db: Arc<Mutex<Connection>>,
    pub db_path: Option<PathBuf>,
    pub session: RwLock<VaultSession>,
    pub storage_mode: StorageMode,
    kdf_in_flight: AtomicBool,
    sync_in_flight: AtomicBool,
    minimize_to_tray: AtomicBool,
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
            minimize_to_tray: AtomicBool::new(false),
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
        session.get_key_if_active()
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
}
