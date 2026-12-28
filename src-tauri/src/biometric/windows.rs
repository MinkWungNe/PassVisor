// ============================================================================
// File: windows.rs
// Description: Windows Hello biometric verification (WinRT UserConsentVerifier)
//              paired with TPM 2.0 CNG key wrapping and DPAPI fallback.
// ============================================================================

use std::ffi::c_void;
use std::ptr;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use windows::core::{factory, HSTRING, PCWSTR};
use windows::Security::Credentials::UI::{
    UserConsentVerificationResult, UserConsentVerifier, UserConsentVerifierAvailability,
};
use windows::Win32::Foundation::{
    LocalFree, HLOCAL, HWND, NTE_BAD_KEYSET, NTE_NO_KEY, S_FALSE, S_OK,
};
use windows::Win32::Security::Cryptography::{
    CryptProtectData, CryptUnprotectData, NCryptCreatePersistedKey, NCryptDecrypt,
    NCryptDeleteKey, NCryptEncrypt, NCryptFinalizeKey, NCryptFreeObject, NCryptOpenKey,
    NCryptOpenStorageProvider, NCryptSetProperty, BCRYPT_OAEP_PADDING_INFO,
    BCRYPT_SHA256_ALGORITHM, CERT_KEY_SPEC, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    MS_PLATFORM_CRYPTO_PROVIDER, NCRYPT_FLAGS, NCRYPT_HANDLE, NCRYPT_KEY_HANDLE,
    NCRYPT_LENGTH_PROPERTY, NCRYPT_OVERWRITE_KEY_FLAG, NCRYPT_PAD_OAEP_FLAG, NCRYPT_PROV_HANDLE,
    NCRYPT_RSA_ALGORITHM,
};
use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED};
use windows::Win32::System::WinRT::IUserConsentVerifierInterop;
use windows_future::IAsyncOperation;
use zeroize::{Zeroize, Zeroizing};

use super::{
    key_alias_for_vault, BiometricAvailability, BiometricBackend, BiometricContext, BiometricError,
    WrappedKeyOutput,
};

const PROVIDER_TPM_CNG: &str = "windows_tpm_cng";
const PROVIDER_DPAPI: &str = "windows_dpapi";

#[derive(Debug, Clone, Serialize, Deserialize)]
struct WindowsSlotMetadata {
    provider: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    key_name: Option<String>,
    #[serde(default)]
    v: u32,
}

/// Windows Hello + TPM CNG / DPAPI biometric backend.
pub struct WindowsBiometricBackend;

/// RAII COM apartment guard ensuring `CoUninitialize` balances `CoInitializeEx`.
struct ComGuard {
    should_uninit: bool,
}

impl ComGuard {
    fn init() -> Self {
        let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
        let should_uninit = hr == S_OK || hr == S_FALSE;
        Self { should_uninit }
    }
}

impl Drop for ComGuard {
    fn drop(&mut self) {
        if self.should_uninit {
            unsafe { CoUninitialize() };
        }
    }
}

struct NCryptHandleGuard(NCRYPT_HANDLE);

impl Drop for NCryptHandleGuard {
    fn drop(&mut self) {
        if self.0 .0 != 0 {
            let _ = unsafe { NCryptFreeObject(self.0) };
        }
    }
}

fn to_wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn build_dpapi_entropy(vault_id: &str, device_id: &str) -> Zeroizing<Vec<u8>> {
    let mut hasher = Sha256::new();
    hasher.update(b"passvisor:dpapi:v1:");
    hasher.update(vault_id.as_bytes());
    hasher.update(b":");
    hasher.update(device_id.as_bytes());
    Zeroizing::new(hasher.finalize().to_vec())
}

// ----------------------------------------------------------------------------
// 1. request_windows_hello
// - Invokes Windows Hello UI verification bound to the parent HWND when present.
// ----------------------------------------------------------------------------
fn request_windows_hello(ctx: &BiometricContext) -> Result<(), BiometricError> {
    let _com = ComGuard::init();

    let message = if ctx.prompt_subtitle.trim().is_empty() {
        ctx.prompt_title.clone()
    } else if ctx.prompt_title.trim().is_empty() {
        ctx.prompt_subtitle.clone()
    } else {
        format!("{}\n{}", ctx.prompt_title, ctx.prompt_subtitle)
    };
    let hmsg = HSTRING::from(message.as_str());

    let op: IAsyncOperation<UserConsentVerificationResult> = match ctx.window_handle {
        Some(raw_hwnd) if raw_hwnd != 0 => {
            let interop: IUserConsentVerifierInterop =
                factory::<UserConsentVerifier, IUserConsentVerifierInterop>()
                    .map_err(|e| BiometricError::Unavailable(e.to_string()))?;
            let hwnd = HWND(raw_hwnd as *mut c_void);
            unsafe {
                interop
                    .RequestVerificationForWindowAsync(hwnd, &hmsg)
                    .map_err(|e| BiometricError::Failed(e.to_string()))?
            }
        }
        _ => UserConsentVerifier::RequestVerificationAsync(&hmsg)
            .map_err(|e| BiometricError::Unavailable(e.to_string()))?,
    };

    let result = op
        .join()
        .map_err(|e| BiometricError::Failed(e.to_string()))?;

    match result {
        UserConsentVerificationResult::Verified => Ok(()),
        UserConsentVerificationResult::Canceled => Err(BiometricError::Cancelled),
        UserConsentVerificationResult::DeviceNotPresent
        | UserConsentVerificationResult::NotConfiguredForUser
        | UserConsentVerificationResult::DisabledByPolicy => {
            Err(BiometricError::Unavailable(
                "Windows Hello is not available or not configured".to_string(),
            ))
        }
        UserConsentVerificationResult::DeviceBusy => Err(BiometricError::Failed(
            "Windows Hello verification device is busy".to_string(),
        )),
        UserConsentVerificationResult::RetriesExhausted => Err(BiometricError::Failed(
            "Too many failed Windows Hello attempts".to_string(),
        )),
        other => Err(BiometricError::Failed(format!(
            "Windows Hello returned status code {}",
            other.0
        ))),
    }
}

// ----------------------------------------------------------------------------
// 2. tpm_wrap_key / tpm_unwrap_key / tpm_delete_key
// - Uses Microsoft Platform Crypto Provider (TPM 2.0 KSP) with RSA-2048 OAEP-SHA256.
// ----------------------------------------------------------------------------
fn tpm_wrap_key(key_name: &str, master_key: &[u8; 32]) -> Result<Vec<u8>, String> {
    unsafe {
        let mut prov = NCRYPT_PROV_HANDLE::default();
        NCryptOpenStorageProvider(&mut prov, MS_PLATFORM_CRYPTO_PROVIDER, 0)
            .map_err(|e| format!("TPM provider open failed: {}", e))?;
        let _prov_guard = NCryptHandleGuard(NCRYPT_HANDLE(prov.0));

        let key_wide = to_wide_null(key_name);
        let mut key = NCRYPT_KEY_HANDLE::default();
        NCryptCreatePersistedKey(
            prov,
            &mut key,
            NCRYPT_RSA_ALGORITHM,
            PCWSTR(key_wide.as_ptr()),
            CERT_KEY_SPEC(0),
            NCRYPT_OVERWRITE_KEY_FLAG,
        )
        .map_err(|e| format!("TPM key creation failed: {}", e))?;
        let _key_guard = NCryptHandleGuard(NCRYPT_HANDLE(key.0));

        let key_bits: u32 = 2048;
        NCryptSetProperty(
            NCRYPT_HANDLE(key.0),
            NCRYPT_LENGTH_PROPERTY,
            &key_bits.to_le_bytes(),
            NCRYPT_FLAGS(0),
        )
        .map_err(|e| format!("TPM key length property failed: {}", e))?;

        NCryptFinalizeKey(key, NCRYPT_FLAGS(0))
            .map_err(|e| format!("TPM key finalization failed: {}", e))?;

        let padding = BCRYPT_OAEP_PADDING_INFO {
            pszAlgId: BCRYPT_SHA256_ALGORITHM,
            pbLabel: ptr::null_mut(),
            cbLabel: 0,
        };
        let mut out_len: u32 = 0;
        NCryptEncrypt(
            key,
            Some(master_key),
            Some((&padding as *const BCRYPT_OAEP_PADDING_INFO).cast()),
            None,
            &mut out_len,
            NCRYPT_PAD_OAEP_FLAG,
        )
        .map_err(|e| format!("TPM encrypt size query failed: {}", e))?;

        let mut encrypted = vec![0u8; out_len as usize];
        let mut written: u32 = 0;
        NCryptEncrypt(
            key,
            Some(master_key),
            Some((&padding as *const BCRYPT_OAEP_PADDING_INFO).cast()),
            Some(encrypted.as_mut_slice()),
            &mut written,
            NCRYPT_PAD_OAEP_FLAG,
        )
        .map_err(|e| format!("TPM encrypt failed: {}", e))?;

        encrypted.truncate(written as usize);
        Ok(encrypted)
    }
}

fn tpm_unwrap_key(key_name: &str, wrapped_key: &[u8]) -> Result<Zeroizing<[u8; 32]>, BiometricError> {
    unsafe {
        let mut prov = NCRYPT_PROV_HANDLE::default();
        NCryptOpenStorageProvider(&mut prov, MS_PLATFORM_CRYPTO_PROVIDER, 0).map_err(|e| {
            BiometricError::KeyInvalidated(format!("TPM storage provider unavailable: {}", e))
        })?;
        let _prov_guard = NCryptHandleGuard(NCRYPT_HANDLE(prov.0));

        let key_wide = to_wide_null(key_name);
        let mut key = NCRYPT_KEY_HANDLE::default();
        NCryptOpenKey(
            prov,
            &mut key,
            PCWSTR(key_wide.as_ptr()),
            CERT_KEY_SPEC(0),
            NCRYPT_FLAGS(0),
        )
        .map_err(|e| {
            if e.code() == NTE_BAD_KEYSET || e.code() == NTE_NO_KEY {
                BiometricError::KeyInvalidated("TPM biometric key no longer exists".to_string())
            } else {
                BiometricError::KeyInvalidated(format!("Failed to open TPM key: {}", e))
            }
        })?;
        let _key_guard = NCryptHandleGuard(NCRYPT_HANDLE(key.0));

        let padding = BCRYPT_OAEP_PADDING_INFO {
            pszAlgId: BCRYPT_SHA256_ALGORITHM,
            pbLabel: ptr::null_mut(),
            cbLabel: 0,
        };
        let mut out_len: u32 = 0;
        NCryptDecrypt(
            key,
            Some(wrapped_key),
            Some((&padding as *const BCRYPT_OAEP_PADDING_INFO).cast()),
            None,
            &mut out_len,
            NCRYPT_PAD_OAEP_FLAG,
        )
        .map_err(|e| {
            BiometricError::KeyInvalidated(format!("TPM decrypt size query failed: {}", e))
        })?;

        let mut plaintext = Zeroizing::new(vec![0u8; out_len as usize]);
        let mut written: u32 = 0;
        NCryptDecrypt(
            key,
            Some(wrapped_key),
            Some((&padding as *const BCRYPT_OAEP_PADDING_INFO).cast()),
            Some(plaintext.as_mut_slice()),
            &mut written,
            NCRYPT_PAD_OAEP_FLAG,
        )
        .map_err(|e| BiometricError::KeyInvalidated(format!("TPM decrypt failed: {}", e)))?;

        plaintext.truncate(written as usize);
        if plaintext.len() != 32 {
            return Err(BiometricError::KeyInvalidated(
                "Unwrapped master key length mismatch".to_string(),
            ));
        }

        let mut out = Zeroizing::new([0u8; 32]);
        out.copy_from_slice(&plaintext);
        Ok(out)
    }
}

fn tpm_delete_key(key_name: &str) {
    unsafe {
        let mut prov = NCRYPT_PROV_HANDLE::default();
        if NCryptOpenStorageProvider(&mut prov, MS_PLATFORM_CRYPTO_PROVIDER, 0).is_err() {
            return;
        }
        let _prov_guard = NCryptHandleGuard(NCRYPT_HANDLE(prov.0));

        let key_wide = to_wide_null(key_name);
        let mut key = NCRYPT_KEY_HANDLE::default();
        if NCryptOpenKey(
            prov,
            &mut key,
            PCWSTR(key_wide.as_ptr()),
            CERT_KEY_SPEC(0),
            NCRYPT_FLAGS(0),
        )
        .is_ok()
        {
            // NCryptDeleteKey deletes and frees the key handle on success.
            if NCryptDeleteKey(key, 0).is_err() {
                let _ = NCryptFreeObject(NCRYPT_HANDLE(key.0));
            }
        }
    }
}

// ----------------------------------------------------------------------------
// 3. dpapi_wrap_key / dpapi_unwrap_key
// - User-scoped Windows DPAPI fallback bound to optional app/vault/device entropy.
// ----------------------------------------------------------------------------
fn dpapi_wrap_key(
    vault_id: &str,
    device_id: &str,
    master_key: &[u8; 32],
) -> Result<Vec<u8>, BiometricError> {
    let entropy = build_dpapi_entropy(vault_id, device_id);
    let data_in = CRYPT_INTEGER_BLOB {
        cbData: master_key.len() as u32,
        pbData: master_key.as_ptr() as *mut u8,
    };
    let entropy_blob = CRYPT_INTEGER_BLOB {
        cbData: entropy.len() as u32,
        pbData: entropy.as_ptr() as *mut u8,
    };
    let mut data_out = CRYPT_INTEGER_BLOB::default();
    let desc = to_wide_null("PassVisor Biometric Key Slot");

    unsafe {
        CryptProtectData(
            &data_in,
            PCWSTR(desc.as_ptr()),
            Some(&entropy_blob),
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut data_out,
        )
        .map_err(|e| BiometricError::Failed(format!("DPAPI encryption failed: {}", e)))?;

        let wrapped = if data_out.pbData.is_null() || data_out.cbData == 0 {
            Vec::new()
        } else {
            std::slice::from_raw_parts(data_out.pbData, data_out.cbData as usize).to_vec()
        };
        if !data_out.pbData.is_null() {
            let _ = LocalFree(Some(HLOCAL(data_out.pbData.cast())));
        }

        if wrapped.is_empty() {
            return Err(BiometricError::Failed(
                "DPAPI produced an empty payload".to_string(),
            ));
        }
        Ok(wrapped)
    }
}

fn dpapi_unwrap_key(
    vault_id: &str,
    device_id: &str,
    wrapped_key: &[u8],
) -> Result<Zeroizing<[u8; 32]>, BiometricError> {
    let entropy = build_dpapi_entropy(vault_id, device_id);
    let data_in = CRYPT_INTEGER_BLOB {
        cbData: wrapped_key.len() as u32,
        pbData: wrapped_key.as_ptr() as *mut u8,
    };
    let entropy_blob = CRYPT_INTEGER_BLOB {
        cbData: entropy.len() as u32,
        pbData: entropy.as_ptr() as *mut u8,
    };
    let mut data_out = CRYPT_INTEGER_BLOB::default();

    unsafe {
        CryptUnprotectData(
            &data_in,
            None,
            Some(&entropy_blob),
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut data_out,
        )
        .map_err(|e| BiometricError::KeyInvalidated(format!("DPAPI decryption failed: {}", e)))?;

        let mut key_out = Zeroizing::new([0u8; 32]);
        let result = if data_out.pbData.is_null() {
            Err(BiometricError::KeyInvalidated(
                "Unwrapped DPAPI payload is empty".to_string(),
            ))
        } else {
            let len = data_out.cbData as usize;
            let slice = std::slice::from_raw_parts_mut(data_out.pbData, len);
            let copy_res = if len == 32 {
                key_out.copy_from_slice(slice);
                Ok(())
            } else {
                Err(BiometricError::KeyInvalidated(
                    "Unwrapped DPAPI payload has invalid length".to_string(),
                ))
            };
            slice.zeroize();
            copy_res
        };

        if !data_out.pbData.is_null() {
            let _ = LocalFree(Some(HLOCAL(data_out.pbData.cast())));
        }

        result?;
        Ok(key_out)
    }
}

impl BiometricBackend for WindowsBiometricBackend {
    fn platform_id(&self) -> &'static str {
        "windows"
    }

    fn slot_type(&self) -> &'static str {
        "windows_hello"
    }

    fn check_availability(&self) -> BiometricAvailability {
        let _com = ComGuard::init();
        let Ok(op) = UserConsentVerifier::CheckAvailabilityAsync() else {
            return BiometricAvailability {
                available: false,
                reason: Some("unavailable".to_string()),
            };
        };

        match op.join() {
            Ok(UserConsentVerifierAvailability::Available) => BiometricAvailability {
                available: true,
                reason: None,
            },
            Ok(UserConsentVerifierAvailability::NotConfiguredForUser) => BiometricAvailability {
                available: false,
                reason: Some("not_configured".to_string()),
            },
            Ok(UserConsentVerifierAvailability::DisabledByPolicy) => BiometricAvailability {
                available: false,
                reason: Some("disabled_by_policy".to_string()),
            },
            Ok(UserConsentVerifierAvailability::DeviceBusy) => BiometricAvailability {
                available: false,
                reason: Some("device_busy".to_string()),
            },
            _ => BiometricAvailability {
                available: false,
                reason: Some("unavailable".to_string()),
            },
        }
    }

    fn wrap_master_key(
        &self,
        ctx: &BiometricContext,
        master_key: &[u8; 32],
    ) -> Result<WrappedKeyOutput, BiometricError> {
        // Step 1. Verify Windows Hello user presence before creating/sealing key slot
        request_windows_hello(ctx)?;

        // Step 2. Prefer TPM 2.0 CNG non-exportable RSA OAEP key, falling back to DPAPI
        let alias = key_alias_for_vault(&ctx.vault_id);
        match tpm_wrap_key(&alias, master_key) {
            Ok(wrapped_key) => {
                let meta = serde_json::to_string(&WindowsSlotMetadata {
                    provider: PROVIDER_TPM_CNG.to_string(),
                    key_name: Some(alias),
                    v: 1,
                })
                .map_err(|e| BiometricError::Failed(e.to_string()))?;
                Ok(WrappedKeyOutput {
                    wrapped_key,
                    metadata: meta,
                })
            }
            Err(_tpm_err) => {
                // shortcut: DPAPI fallback is gated only by UserConsentVerifier in-process (entropy lives in vault.db);
                // upgrade to KeyCredentialManager / UI-protected CNG when hardware test matrix covers it.
                #[cfg(debug_assertions)]
                eprintln!("[PassVisor] TPM CNG wrap unavailable, falling back to DPAPI: {_tpm_err}");
                let wrapped_key = dpapi_wrap_key(&ctx.vault_id, &ctx.device_id, master_key)?;
                let meta = serde_json::to_string(&WindowsSlotMetadata {
                    provider: PROVIDER_DPAPI.to_string(),
                    key_name: None,
                    v: 1,
                })
                .map_err(|e| BiometricError::Failed(e.to_string()))?;
                Ok(WrappedKeyOutput {
                    wrapped_key,
                    metadata: meta,
                })
            }
        }
    }

    fn unwrap_master_key(
        &self,
        ctx: &BiometricContext,
        wrapped_key: &[u8],
        metadata: &str,
    ) -> Result<Zeroizing<[u8; 32]>, BiometricError> {
        // Step 1. Require verified Windows Hello prompt prior to any cryptographic unwrap
        request_windows_hello(ctx)?;

        let parsed: WindowsSlotMetadata = serde_json::from_str(metadata).map_err(|_| {
            BiometricError::KeyInvalidated("Unrecognized Windows biometric slot metadata".to_string())
        })?;

        // Step 2. Unwrap according to recorded slot provider
        match parsed.provider.as_str() {
            PROVIDER_TPM_CNG => {
                let key_name = parsed
                    .key_name
                    .unwrap_or_else(|| key_alias_for_vault(&ctx.vault_id));
                tpm_unwrap_key(&key_name, wrapped_key)
            }
            PROVIDER_DPAPI => dpapi_unwrap_key(&ctx.vault_id, &ctx.device_id, wrapped_key),
            _ => Err(BiometricError::KeyInvalidated(
                "Unsupported Windows biometric slot provider".to_string(),
            )),
        }
    }

    fn delete_os_key(&self, ctx: &BiometricContext, metadata: &str) -> Result<(), BiometricError> {
        let key_name = serde_json::from_str::<WindowsSlotMetadata>(metadata)
            .ok()
            .and_then(|m| m.key_name)
            .unwrap_or_else(|| key_alias_for_vault(&ctx.vault_id));
        tpm_delete_key(&key_name);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_dpapi_unwrap_rejects_invalid_length_payload() {
        let vault_id = "dummy-vault-dpapi-test";
        let device_id = "dummy-device-dpapi-test";
        let entropy = build_dpapi_entropy(vault_id, device_id);
        let short_secret = b"short-10-b";
        let data_in = CRYPT_INTEGER_BLOB {
            cbData: short_secret.len() as u32,
            pbData: short_secret.as_ptr() as *mut u8,
        };
        let entropy_blob = CRYPT_INTEGER_BLOB {
            cbData: entropy.len() as u32,
            pbData: entropy.as_ptr() as *mut u8,
        };
        let mut data_out = CRYPT_INTEGER_BLOB::default();
        let desc = to_wide_null("PassVisor DPAPI Test");

        let wrapped = unsafe {
            CryptProtectData(
                &data_in,
                PCWSTR(desc.as_ptr()),
                Some(&entropy_blob),
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut data_out,
            )
            .expect("DPAPI test protect failed");
            let bytes =
                std::slice::from_raw_parts(data_out.pbData, data_out.cbData as usize).to_vec();
            let _ = LocalFree(Some(HLOCAL(data_out.pbData.cast())));
            bytes
        };

        let res = dpapi_unwrap_key(vault_id, device_id, &wrapped);
        assert!(matches!(res, Err(BiometricError::KeyInvalidated(_))));
    }
}
