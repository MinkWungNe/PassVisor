// ============================================================================
// File: error.rs
// Description: Centralized Tauri IPC command error enumeration with structured
//              JSON serialization for typed frontend error handling.
// ============================================================================

use serde::ser::SerializeStruct;
use serde::Serialize;
use thiserror::Error;

use crate::crypto::CryptoError;
use crate::db::DbError;
use crate::sync::SyncError;

/// High-level IPC command error variants returned to the frontend.
#[derive(Debug, Error)]
pub enum CommandError {
    #[error("Vault is not initialized yet")]
    VaultUninitialized,

    #[error("Vault has already been initialized")]
    VaultAlreadyInitialized,

    #[error("Vault is currently locked")]
    VaultLocked,

    #[error("Invalid master password")]
    InvalidMasterPassword,

    #[error("Entry not found: {0}")]
    EntryNotFound(String),

    #[error("Database operation failed: {0}")]
    DatabaseError(String),

    #[error("Cryptographic operation failed: {0}")]
    CryptoError(String),

    #[error("Invalid input: {0}")]
    InvalidInput(String),

    #[error("Another authentication operation is already in progress")]
    OperationInProgress,

    #[error("Hardware biometric unlock is unavailable: {0}")]
    BiometricUnavailable(String),

    #[error("Biometric verification was cancelled")]
    BiometricCancelled,

    #[error("Biometric credentials were invalidated: {0}")]
    BiometricInvalidated(String),

    #[error("Cloud sync is not configured")]
    SyncNotConfigured,

    #[error("{0}")]
    SyncVaultMismatch(String),

    #[error("{0}")]
    SyncRemoteEmpty(String),

    #[error("{0}")]
    KeyVersionRotatedRemotely(String),

    #[error("No PassVisor sync vault found at that location")]
    SyncRemoteNotFound,

    #[error("Sync provider authorization expired: {0}")]
    SyncAuthExpired(String),

    #[error("Sync authorization was cancelled")]
    SyncAuthCancelled,

    #[error("Sync provider error: {0}")]
    SyncProviderError(String),

    #[error("Sync network error: {0}")]
    SyncNetworkError(String),

    #[error("Sync is already in progress")]
    SyncInProgress,

    #[error("{0}")]
    RateLimited(String),

    #[error("Internal runtime task failed: {0}")]
    InternalError(String),
}

// ----------------------------------------------------------------------------
// 1. CommandError::code
// - Maps each CommandError variant to its uppercase machine-readable error code.
//
// Args:
//   - &self: CommandError variant reference.
//
// Return:
//   - &'static str: Uppercase snake_case error code for frontend branching.
// ----------------------------------------------------------------------------
impl CommandError {
    /// Returns the uppercase machine-readable error code string.
    pub fn code(&self) -> &'static str {
        match self {
            Self::VaultUninitialized => "VAULT_UNINITIALIZED",
            Self::VaultAlreadyInitialized => "VAULT_ALREADY_INITIALIZED",
            Self::VaultLocked => "VAULT_LOCKED",
            Self::InvalidMasterPassword => "INVALID_MASTER_PASSWORD",
            Self::EntryNotFound(_) => "ENTRY_NOT_FOUND",
            Self::DatabaseError(_) => "DATABASE_ERROR",
            Self::CryptoError(_) => "CRYPTO_ERROR",
            Self::InvalidInput(_) => "INVALID_INPUT",
            Self::OperationInProgress => "OPERATION_IN_PROGRESS",
            Self::BiometricUnavailable(_) => "BIOMETRIC_UNAVAILABLE",
            Self::BiometricCancelled => "BIOMETRIC_CANCELLED",
            Self::BiometricInvalidated(_) => "BIOMETRIC_INVALIDATED",
            Self::SyncNotConfigured => "SYNC_NOT_CONFIGURED",
            Self::SyncVaultMismatch(_) => "SYNC_VAULT_MISMATCH",
            Self::SyncRemoteEmpty(_) => "SYNC_REMOTE_EMPTY",
            Self::KeyVersionRotatedRemotely(_) => "KEY_VERSION_ROTATED_REMOTELY",
            Self::SyncRemoteNotFound => "SYNC_REMOTE_NOT_FOUND",
            Self::SyncAuthExpired(_) => "SYNC_AUTH_EXPIRED",
            Self::SyncAuthCancelled => "SYNC_AUTH_CANCELLED",
            Self::SyncProviderError(_) => "SYNC_PROVIDER_ERROR",
            Self::SyncNetworkError(_) => "SYNC_NETWORK_ERROR",
            Self::SyncInProgress => "SYNC_IN_PROGRESS",
            Self::RateLimited(_) => "RATE_LIMITED",
            Self::InternalError(_) => "INTERNAL_ERROR",
        }
    }
}

// ----------------------------------------------------------------------------
// 2. Serialize for CommandError
// - Serializes CommandError as a `{ code, message }` JSON object for Tauri IPC.
// ----------------------------------------------------------------------------
impl Serialize for CommandError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        let mut state = serializer.serialize_struct("CommandError", 2)?;
        state.serialize_field("code", self.code())?;
        state.serialize_field("message", &self.to_string())?;
        state.end()
    }
}

// ----------------------------------------------------------------------------
// 3. From<DbError> for CommandError
// - Converts database-layer errors into typed IPC CommandError variants.
// ----------------------------------------------------------------------------
impl From<DbError> for CommandError {
    fn from(err: DbError) -> Self {
        match err {
            DbError::VaultUninitialized => Self::VaultUninitialized,
            DbError::VaultAlreadyInitialized => Self::VaultAlreadyInitialized,
            DbError::InvalidMasterPassword => Self::InvalidMasterPassword,
            DbError::EntryNotFound(id) => Self::EntryNotFound(id),
            DbError::InvalidCategoryName(msg)
            | DbError::CategoryAlreadyExists(msg)
            | DbError::InvalidBackupFormat(msg)
            | DbError::InvalidOperation(msg) => {
                Self::InvalidInput(msg)
            }
            DbError::CryptoError(e) => Self::CryptoError(e.to_string()),
            other => Self::DatabaseError(other.to_string()),
        }
    }
}

// ----------------------------------------------------------------------------
// 4. From<CryptoError> for CommandError
// - Converts cryptographic-layer errors into typed IPC CommandError variants.
// ----------------------------------------------------------------------------
impl From<CryptoError> for CommandError {
    fn from(err: CryptoError) -> Self {
        match err {
            CryptoError::InvalidTotpInput(msg) | CryptoError::InvalidRecoveryKey(msg) => {
                Self::InvalidInput(msg)
            }
            other => Self::CryptoError(other.to_string()),
        }
    }
}

// ----------------------------------------------------------------------------
// 5. From<SyncError> for CommandError
// - Converts cloud sync errors into typed IPC CommandError variants.
// ----------------------------------------------------------------------------
impl From<SyncError> for CommandError {
    fn from(err: SyncError) -> Self {
        match err {
            SyncError::Database(e) => Self::from(e),
            SyncError::Sqlite(e) => Self::DatabaseError(e.to_string()),
            SyncError::Crypto(msg) => Self::CryptoError(msg),
            SyncError::InvalidFormat(msg) | SyncError::InvalidConfig(msg) => Self::InvalidInput(msg),
            SyncError::VaultMismatch(msg) => Self::SyncVaultMismatch(msg),
            SyncError::MasterPasswordChangedRemotely(msg) => Self::KeyVersionRotatedRemotely(msg),
            SyncError::RemoteNotFound => Self::SyncRemoteNotFound,
            SyncError::VaultAlreadyInitialized => Self::VaultAlreadyInitialized,
            SyncError::InvalidMasterPassword => Self::InvalidMasterPassword,
            SyncError::AuthExpired(msg) => Self::SyncAuthExpired(msg),
            SyncError::AuthCancelled => Self::SyncAuthCancelled,
            SyncError::Network(msg) => Self::SyncNetworkError(msg),
            SyncError::Provider(msg) => Self::SyncProviderError(msg),
            SyncError::RateLimited(msg) => Self::RateLimited(msg),
        }
    }
}
