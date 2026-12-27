// ============================================================================
// File: windows.rs
// Description: Windows WebAuthn API (`webauthn.dll`) dynamic FFI backend for
//              FIDO2 `hmac-secret` hardware security key registration and
//              Zero-Knowledge vault unlock (Windows 10 1903+ / Windows 11).
// ============================================================================

use std::ffi::c_void;
use std::ptr;

use rand::RngCore;
use windows::core::{s, w, PCWSTR};
use windows::Win32::Foundation::{FreeLibrary, HMODULE, HWND};
use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
use zeroize::Zeroizing;

use super::{
    Fido2AssertionCandidate, Fido2AssertionOutput, HardwareKeyAvailability, HardwareKeyBackend,
    HardwareKeyError, RegisteredFido2Key, FIDO2_RP_ID, FIDO2_RP_NAME,
};

const WEBAUTHN_API_VERSION_CURRENT: u32 = 1;
const WEBAUTHN_RP_ENTITY_INFORMATION_CURRENT_VERSION: u32 = 1;
const WEBAUTHN_USER_ENTITY_INFORMATION_CURRENT_VERSION: u32 = 1;
const WEBAUTHN_CLIENT_DATA_CURRENT_VERSION: u32 = 1;
const WEBAUTHN_COSE_CREDENTIAL_PARAMETER_CURRENT_VERSION: u32 = 1;
const WEBAUTHN_CREDENTIAL_CURRENT_VERSION: u32 = 1;
const WEBAUTHN_AUTHENTICATOR_MAKE_CREDENTIAL_OPTIONS_VERSION_3: u32 = 3;
const WEBAUTHN_AUTHENTICATOR_GET_ASSERTION_OPTIONS_VERSION_5: u32 = 5;
const WEBAUTHN_CRED_WITH_HMAC_SECRET_SALT_CURRENT_VERSION: u32 = 1;

const WEBAUTHN_COSE_ALGORITHM_ECDSA_P256_WITH_SHA256: i32 = -7;
const WEBAUTHN_AUTHENTICATOR_ATTACHMENT_CROSS_PLATFORM: u32 = 2;
const WEBAUTHN_USER_VERIFICATION_REQUIREMENT_PREFERRED: u32 = 2;
const WEBAUTHN_ATTESTATION_CONVEYANCE_PREFERENCE_NONE: u32 = 1;

// HRESULT error codes returned by webauthn.dll
const NTE_USER_CANCELLED: i32 = 0x80090036_u32 as i32;
const HRESULT_ERROR_CANCELLED: i32 = 0x800704C7_u32 as i32;

#[repr(C)]
struct WebAuthnRpEntityInfo {
    dw_version: u32,
    pwsz_id: *const u16,
    pwsz_name: *const u16,
    pwsz_icon: *const u16,
}

#[repr(C)]
struct WebAuthnUserEntityInfo {
    dw_version: u32,
    cb_id: u32,
    pb_id: *const u8,
    pwsz_name: *const u16,
    pwsz_icon: *const u16,
    pwsz_display_name: *const u16,
}

#[repr(C)]
struct WebAuthnClientData {
    dw_version: u32,
    cb_client_data_json: u32,
    pb_client_data_json: *const u8,
    pwsz_hash_alg_id: *const u16,
}

#[repr(C)]
struct WebAuthnCoseCredentialParameter {
    dw_version: u32,
    pwsz_credential_type: *const u16,
    l_alg: i32,
}

#[repr(C)]
struct WebAuthnCoseCredentialParameters {
    c_credential_parameters: u32,
    p_credential_parameters: *const WebAuthnCoseCredentialParameter,
}

#[repr(C)]
struct WebAuthnCredential {
    dw_version: u32,
    cb_id: u32,
    pb_id: *const u8,
    pwsz_credential_type: *const u16,
}

#[repr(C)]
struct WebAuthnCredentials {
    c_credentials: u32,
    p_credentials: *const WebAuthnCredential,
}

#[repr(C)]
struct WebAuthnExtension {
    pwsz_extension_identifier: *const u16,
    cb_extension: u32,
    pv_extension: *const c_void,
}

#[repr(C)]
struct WebAuthnExtensions {
    c_extensions: u32,
    p_extensions: *const WebAuthnExtension,
}

#[repr(C)]
struct WebAuthnHmacSecretSalt {
    cb_first: u32,
    pb_first: *const u8,
    cb_second: u32,
    pb_second: *const u8,
}

#[repr(C)]
struct WebAuthnCredWithHmacSecretSalt {
    cb_cred_id: u32,
    pb_cred_id: *const u8,
    p_hmac_secret_salt: *const WebAuthnHmacSecretSalt,
}

#[repr(C)]
struct WebAuthnHmacSecretSaltValues {
    p_global_hmac_salt: *const WebAuthnHmacSecretSalt,
    c_cred_with_hmac_salt_list: u32,
    p_cred_with_hmac_salt_list: *const WebAuthnCredWithHmacSecretSalt,
}

#[repr(C)]
struct WebAuthnMakeCredentialOptions {
    dw_version: u32,
    dw_timeout_milliseconds: u32,
    credential_list: WebAuthnCredentials,
    extensions: WebAuthnExtensions,
    dw_authenticator_attachment: u32,
    b_require_resident_key: i32,
    dw_user_verification_requirement: u32,
    dw_attestation_conveyance_preference: u32,
    dw_flags: u32,
    p_cancellation_id: *const c_void,
    p_exclude_credential_list: *const c_void,
}

#[repr(C)]
struct WebAuthnGetAssertionOptions {
    dw_version: u32,
    dw_timeout_milliseconds: u32,
    credential_list: WebAuthnCredentials,
    extensions: WebAuthnExtensions,
    dw_authenticator_attachment: u32,
    dw_user_verification_requirement: u32,
    dw_flags: u32,
    pwsz_u2f_app_id: *const u16,
    pb_u2f_app_id: *const i32,
    p_cancellation_id: *const c_void,
    p_allow_credential_list: *const c_void,
    dw_cred_large_blob_operation: u32,
    cb_cred_large_blob: u32,
    pb_cred_large_blob: *const u8,
    p_hmac_secret_salt_values: *const WebAuthnHmacSecretSaltValues,
}

#[repr(C)]
struct WebAuthnCredentialAttestation {
    dw_version: u32,
    pwsz_format_type: *const u16,
    cb_authenticator_data: u32,
    pb_authenticator_data: *const u8,
    cb_attestation: u32,
    pb_attestation: *const u8,
    dw_attestation_decode_type: u32,
    pv_attestation_decode: *const c_void,
    cb_attestation_object: u32,
    pb_attestation_object: *const u8,
    cb_credential_id: u32,
    pb_credential_id: *const u8,
}

#[repr(C)]
struct WebAuthnAssertion {
    dw_version: u32,
    cb_authenticator_data: u32,
    pb_authenticator_data: *const u8,
    cb_signature: u32,
    pb_signature: *const u8,
    credential: WebAuthnCredential,
    cb_user_id: u32,
    pb_user_id: *const u8,
    extensions: WebAuthnExtensions,
    dw_cred_large_blob_status: u32,
    cb_cred_large_blob: u32,
    pb_cred_large_blob: *const u8,
    p_hmac_secret: *const WebAuthnHmacSecretSalt,
}

type FnGetApiVersion = unsafe extern "system" fn() -> u32;
type FnMakeCredential = unsafe extern "system" fn(
    HWND,
    *const WebAuthnRpEntityInfo,
    *const WebAuthnUserEntityInfo,
    *const WebAuthnCoseCredentialParameters,
    *const WebAuthnClientData,
    *const WebAuthnMakeCredentialOptions,
    *mut *mut WebAuthnCredentialAttestation,
) -> i32;
type FnGetAssertion = unsafe extern "system" fn(
    HWND,
    *const u16,
    *const WebAuthnClientData,
    *const WebAuthnGetAssertionOptions,
    *mut *mut WebAuthnAssertion,
) -> i32;
type FnFreeAttestation = unsafe extern "system" fn(*mut WebAuthnCredentialAttestation);
type FnFreeAssertion = unsafe extern "system" fn(*mut WebAuthnAssertion);

struct WebAuthnDll {
    module: HMODULE,
    get_api_version: FnGetApiVersion,
    make_credential: FnMakeCredential,
    get_assertion: FnGetAssertion,
    free_attestation: FnFreeAttestation,
    free_assertion: FnFreeAssertion,
}

impl Drop for WebAuthnDll {
    fn drop(&mut self) {
        if !self.module.is_invalid() {
            let _ = unsafe { FreeLibrary(self.module) };
        }
    }
}

impl WebAuthnDll {
    // ----------------------------------------------------------------------------
    // 1. load
    // - Dynamically loads `webauthn.dll`, resolves required FFI symbols, and
    //   verifies the Windows WebAuthn API version.
    //
    // Args:
    //   - None
    //
    // Return:
    //   - Result<Self, HardwareKeyError>: Loaded DLL handle and function pointers.
    // ----------------------------------------------------------------------------
    fn load() -> Result<Self, HardwareKeyError> {
        struct ModuleGuard(HMODULE);
        impl Drop for ModuleGuard {
            fn drop(&mut self) {
                if !self.0.is_invalid() {
                    let _ = unsafe { FreeLibrary(self.0) };
                }
            }
        }

        let module = unsafe { LoadLibraryW(w!("webauthn.dll")) }
            .map_err(|_| HardwareKeyError::Unavailable("webauthn.dll not available".to_string()))?;
        let mut module_guard = ModuleGuard(module);

        let resolve = |name: windows::core::PCSTR| -> Result<*const (), HardwareKeyError> {
            let proc = unsafe { GetProcAddress(module_guard.0, name) };
            proc.map(|f| f as *const ()).ok_or_else(|| {
                HardwareKeyError::Unavailable("Required webauthn.dll symbol missing".to_string())
            })
        };

        let get_api_version = unsafe {
            std::mem::transmute::<*const (), FnGetApiVersion>(resolve(s!(
                "WebAuthNGetApiVersionNumber"
            ))?)
        };
        let make_credential = unsafe {
            std::mem::transmute::<*const (), FnMakeCredential>(resolve(s!(
                "WebAuthNAuthenticatorMakeCredential"
            ))?)
        };
        let get_assertion = unsafe {
            std::mem::transmute::<*const (), FnGetAssertion>(resolve(s!(
                "WebAuthNAuthenticatorGetAssertion"
            ))?)
        };
        let free_attestation = unsafe {
            std::mem::transmute::<*const (), FnFreeAttestation>(resolve(s!(
                "WebAuthNFreeCredentialAttestation"
            ))?)
        };
        let free_assertion = unsafe {
            std::mem::transmute::<*const (), FnFreeAssertion>(resolve(s!(
                "WebAuthNFreeAssertion"
            ))?)
        };

        // Transfer ownership of the loaded DLL handle into WebAuthnDll.
        let owned_module = std::mem::replace(&mut module_guard.0, HMODULE(std::ptr::null_mut()));
        let dll = Self {
            module: owned_module,
            get_api_version,
            make_credential,
            get_assertion,
            free_attestation,
            free_assertion,
        };

        let ver = unsafe { (dll.get_api_version)() };
        if ver < WEBAUTHN_API_VERSION_CURRENT {
            return Err(HardwareKeyError::Unavailable(
                "Windows WebAuthn API version is too old".to_string(),
            ));
        }

        Ok(dll)
    }
}

fn to_wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn map_hresult(hr: i32) -> HardwareKeyError {
    if hr == NTE_USER_CANCELLED || hr == HRESULT_ERROR_CANCELLED {
        HardwareKeyError::Cancelled
    } else {
        HardwareKeyError::Failed(format!("Windows WebAuthn error (0x{:08X})", hr as u32))
    }
}

fn build_client_data(typ: &str) -> Vec<u8> {
    let mut challenge = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut challenge);
    let challenge_b64 = crate::sync::encoding::base64url_encode(&challenge);
    format!(
        r#"{{"type":"{}","challenge":"{}","origin":"https://{}"}}"#,
        typ, challenge_b64, FIDO2_RP_ID
    )
    .into_bytes()
}

pub struct WindowsWebAuthnBackend;

impl HardwareKeyBackend for WindowsWebAuthnBackend {
    fn platform_id(&self) -> &'static str {
        "windows"
    }

    // ----------------------------------------------------------------------------
    // 2. check_availability
    // - Verifies whether `webauthn.dll` can be loaded on the current Windows host.
    //
    // Args:
    //   - &self: Backend instance.
    //
    // Return:
    //   - HardwareKeyAvailability: Availability status and optional error reason.
    // ----------------------------------------------------------------------------
    fn check_availability(&self) -> HardwareKeyAvailability {
        match WebAuthnDll::load() {
            Ok(_) => HardwareKeyAvailability {
                available: true,
                reason: None,
            },
            Err(e) => HardwareKeyAvailability {
                available: false,
                reason: Some(e.to_string()),
            },
        }
    }

    // ----------------------------------------------------------------------------
    // 3. register_hmac_key
    // - Invokes `WebAuthNAuthenticatorMakeCredential` with the `hmac-secret`
    //   extension and immediately runs an assertion to derive the initial 32-byte secret.
    //
    // Args:
    //   - &self: Backend instance.
    //   - window_handle: Optional parent HWND for the Windows Security prompt.
    //   - user_id: Random user handle bytes for WebAuthn registration.
    //   - label: User-facing label for the hardware key.
    //   - hmac_salt: 32-byte salt used to derive the initial `hmac-secret`.
    //
    // Return:
    //   - Result<RegisteredFido2Key, HardwareKeyError>: Credential ID and 32-byte secret.
    // ----------------------------------------------------------------------------
    fn register_hmac_key(
        &self,
        window_handle: Option<isize>,
        user_id: &[u8],
        label: &str,
        hmac_salt: &[u8; 32],
    ) -> Result<RegisteredFido2Key, HardwareKeyError> {
        let dll = WebAuthnDll::load()?;
        let hwnd = HWND(window_handle.unwrap_or(0) as *mut c_void);

        let rp_id_w = to_wide_null(FIDO2_RP_ID);
        let rp_name_w = to_wide_null(FIDO2_RP_NAME);
        let user_name_w = to_wide_null(label);
        let cred_type_w = to_wide_null("public-key");
        let hash_alg_w = to_wide_null("SHA-256");
        let hmac_ext_id_w = to_wide_null("hmac-secret");

        let rp_info = WebAuthnRpEntityInfo {
            dw_version: WEBAUTHN_RP_ENTITY_INFORMATION_CURRENT_VERSION,
            pwsz_id: rp_id_w.as_ptr(),
            pwsz_name: rp_name_w.as_ptr(),
            pwsz_icon: ptr::null(),
        };

        let user_info = WebAuthnUserEntityInfo {
            dw_version: WEBAUTHN_USER_ENTITY_INFORMATION_CURRENT_VERSION,
            cb_id: user_id.len() as u32,
            pb_id: user_id.as_ptr(),
            pwsz_name: user_name_w.as_ptr(),
            pwsz_icon: ptr::null(),
            pwsz_display_name: user_name_w.as_ptr(),
        };

        let cose_param = WebAuthnCoseCredentialParameter {
            dw_version: WEBAUTHN_COSE_CREDENTIAL_PARAMETER_CURRENT_VERSION,
            pwsz_credential_type: cred_type_w.as_ptr(),
            l_alg: WEBAUTHN_COSE_ALGORITHM_ECDSA_P256_WITH_SHA256,
        };
        let cose_params = WebAuthnCoseCredentialParameters {
            c_credential_parameters: 1,
            p_credential_parameters: &cose_param,
        };

        let client_data_bytes = build_client_data("webauthn.create");
        let client_data = WebAuthnClientData {
            dw_version: WEBAUTHN_CLIENT_DATA_CURRENT_VERSION,
            cb_client_data_json: client_data_bytes.len() as u32,
            pb_client_data_json: client_data_bytes.as_ptr(),
            pwsz_hash_alg_id: hash_alg_w.as_ptr(),
        };

        let enable_hmac: i32 = 1;
        let ext = WebAuthnExtension {
            pwsz_extension_identifier: hmac_ext_id_w.as_ptr(),
            cb_extension: std::mem::size_of::<i32>() as u32,
            pv_extension: &enable_hmac as *const i32 as *const c_void,
        };

        let options = WebAuthnMakeCredentialOptions {
            dw_version: WEBAUTHN_AUTHENTICATOR_MAKE_CREDENTIAL_OPTIONS_VERSION_3,
            dw_timeout_milliseconds: 60_000,
            credential_list: WebAuthnCredentials {
                c_credentials: 0,
                p_credentials: ptr::null(),
            },
            extensions: WebAuthnExtensions {
                c_extensions: 1,
                p_extensions: &ext,
            },
            dw_authenticator_attachment: WEBAUTHN_AUTHENTICATOR_ATTACHMENT_CROSS_PLATFORM,
            b_require_resident_key: 0,
            dw_user_verification_requirement: WEBAUTHN_USER_VERIFICATION_REQUIREMENT_PREFERRED,
            dw_attestation_conveyance_preference: WEBAUTHN_ATTESTATION_CONVEYANCE_PREFERENCE_NONE,
            dw_flags: 0,
            p_cancellation_id: ptr::null(),
            p_exclude_credential_list: ptr::null(),
        };

        let mut attestation_ptr: *mut WebAuthnCredentialAttestation = ptr::null_mut();
        let hr = unsafe {
            (dll.make_credential)(
                hwnd,
                &rp_info,
                &user_info,
                &cose_params,
                &client_data,
                &options,
                &mut attestation_ptr,
            )
        };
        if hr < 0 {
            return Err(map_hresult(hr));
        }
        if attestation_ptr.is_null() {
            return Err(HardwareKeyError::Failed(
                "Windows WebAuthn returned null attestation".to_string(),
            ));
        }

        let credential_id = unsafe {
            let att = &*attestation_ptr;
            let bytes = if att.pb_credential_id.is_null() || att.cb_credential_id == 0 {
                Vec::new()
            } else {
                std::slice::from_raw_parts(att.pb_credential_id, att.cb_credential_id as usize)
                    .to_vec()
            };
            (dll.free_attestation)(attestation_ptr);
            bytes
        };

        if credential_id.is_empty() {
            return Err(HardwareKeyError::Failed(
                "Security key returned an empty credential ID".to_string(),
            ));
        }

        // Immediately perform a GetAssertion with `hmac_salt` to derive the 32-byte hmac-secret
        let assertion = self.get_hmac_secret(
            window_handle,
            &[Fido2AssertionCandidate {
                slot_id: String::new(),
                credential_id: credential_id.clone(),
                hmac_salt: *hmac_salt,
            }],
        )?;

        Ok(RegisteredFido2Key {
            credential_id,
            hmac_secret: assertion.hmac_secret,
        })
    }

    // ----------------------------------------------------------------------------
    // 4. get_hmac_secret
    // - Invokes `WebAuthNAuthenticatorGetAssertion` with per-credential salts to
    //   retrieve the 32-byte `hmac-secret` output from an enrolled security key.
    //
    // Args:
    //   - &self: Backend instance.
    //   - window_handle: Optional parent HWND for the Windows Security prompt.
    //   - candidates: Enrolled FIDO2 credential IDs and their corresponding salts.
    //
    // Return:
    //   - Result<Fido2AssertionOutput, HardwareKeyError>: Matched credential ID and 32-byte secret.
    // ----------------------------------------------------------------------------
    fn get_hmac_secret(
        &self,
        window_handle: Option<isize>,
        candidates: &[Fido2AssertionCandidate],
    ) -> Result<Fido2AssertionOutput, HardwareKeyError> {
        if candidates.is_empty() {
            return Err(HardwareKeyError::Failed(
                "No hardware security keys registered".to_string(),
            ));
        }

        let dll = WebAuthnDll::load()?;
        let hwnd = HWND(window_handle.unwrap_or(0) as *mut c_void);

        let rp_id_w = to_wide_null(FIDO2_RP_ID);
        let cred_type_w = to_wide_null("public-key");
        let hash_alg_w = to_wide_null("SHA-256");

        let client_data_bytes = build_client_data("webauthn.get");
        let client_data = WebAuthnClientData {
            dw_version: WEBAUTHN_CLIENT_DATA_CURRENT_VERSION,
            cb_client_data_json: client_data_bytes.len() as u32,
            pb_client_data_json: client_data_bytes.as_ptr(),
            pwsz_hash_alg_id: hash_alg_w.as_ptr(),
        };

        let creds: Vec<WebAuthnCredential> = candidates
            .iter()
            .map(|c| WebAuthnCredential {
                dw_version: WEBAUTHN_CREDENTIAL_CURRENT_VERSION,
                cb_id: c.credential_id.len() as u32,
                pb_id: c.credential_id.as_ptr(),
                pwsz_credential_type: cred_type_w.as_ptr(),
            })
            .collect();

        let salts: Vec<WebAuthnHmacSecretSalt> = candidates
            .iter()
            .map(|c| WebAuthnHmacSecretSalt {
                cb_first: c.hmac_salt.len() as u32,
                pb_first: c.hmac_salt.as_ptr(),
                cb_second: 0,
                pb_second: ptr::null(),
            })
            .collect();

        let cred_salts: Vec<WebAuthnCredWithHmacSecretSalt> = candidates
            .iter()
            .enumerate()
            .map(|(idx, c)| WebAuthnCredWithHmacSecretSalt {
                cb_cred_id: c.credential_id.len() as u32,
                pb_cred_id: c.credential_id.as_ptr(),
                p_hmac_secret_salt: &salts[idx],
            })
            .collect();

        let _ = WEBAUTHN_CRED_WITH_HMAC_SECRET_SALT_CURRENT_VERSION;
        let salt_values = WebAuthnHmacSecretSaltValues {
            p_global_hmac_salt: &salts[0],
            c_cred_with_hmac_salt_list: cred_salts.len() as u32,
            p_cred_with_hmac_salt_list: cred_salts.as_ptr(),
        };

        let options = WebAuthnGetAssertionOptions {
            dw_version: WEBAUTHN_AUTHENTICATOR_GET_ASSERTION_OPTIONS_VERSION_5,
            dw_timeout_milliseconds: 60_000,
            credential_list: WebAuthnCredentials {
                c_credentials: creds.len() as u32,
                p_credentials: creds.as_ptr(),
            },
            extensions: WebAuthnExtensions {
                c_extensions: 0,
                p_extensions: ptr::null(),
            },
            dw_authenticator_attachment: WEBAUTHN_AUTHENTICATOR_ATTACHMENT_CROSS_PLATFORM,
            dw_user_verification_requirement: WEBAUTHN_USER_VERIFICATION_REQUIREMENT_PREFERRED,
            dw_flags: 0,
            pwsz_u2f_app_id: ptr::null(),
            pb_u2f_app_id: ptr::null(),
            p_cancellation_id: ptr::null(),
            p_allow_credential_list: ptr::null(),
            dw_cred_large_blob_operation: 0,
            cb_cred_large_blob: 0,
            pb_cred_large_blob: ptr::null(),
            p_hmac_secret_salt_values: &salt_values,
        };

        let mut assertion_ptr: *mut WebAuthnAssertion = ptr::null_mut();
        let hr = unsafe {
            (dll.get_assertion)(
                hwnd,
                PCWSTR(rp_id_w.as_ptr()).as_ptr(),
                &client_data,
                &options,
                &mut assertion_ptr,
            )
        };
        if hr < 0 {
            return Err(map_hresult(hr));
        }
        if assertion_ptr.is_null() {
            return Err(HardwareKeyError::Failed(
                "Windows WebAuthn returned null assertion".to_string(),
            ));
        }

        let res = unsafe {
            let a = &*assertion_ptr;
            let matched_cred_id = if a.credential.pb_id.is_null() || a.credential.cb_id == 0 {
                candidates[0].credential_id.clone()
            } else {
                std::slice::from_raw_parts(a.credential.pb_id, a.credential.cb_id as usize).to_vec()
            };

            let secret_res = if a.p_hmac_secret.is_null() {
                Err(HardwareKeyError::UnsupportedExtension)
            } else {
                let hs = &*a.p_hmac_secret;
                if hs.pb_first.is_null() || hs.cb_first < 32 {
                    Err(HardwareKeyError::UnsupportedExtension)
                } else {
                    let slice = std::slice::from_raw_parts(hs.pb_first, 32);
                    let mut out = Zeroizing::new([0u8; 32]);
                    out.copy_from_slice(slice);
                    Ok(out)
                }
            };

            (dll.free_assertion)(assertion_ptr);
            secret_res.map(|hmac_secret| Fido2AssertionOutput {
                credential_id: matched_cred_id,
                hmac_secret,
            })
        };

        res
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::mem::{align_of, size_of};

    #[test]
    fn test_webauthn_ffi_fn_pointer_sizes_match_raw_ptr() {
        assert_eq!(size_of::<FnGetApiVersion>(), size_of::<*const ()>());
        assert_eq!(size_of::<FnMakeCredential>(), size_of::<*const ()>());
        assert_eq!(size_of::<FnGetAssertion>(), size_of::<*const ()>());
        assert_eq!(size_of::<FnFreeAttestation>(), size_of::<*const ()>());
        assert_eq!(size_of::<FnFreeAssertion>(), size_of::<*const ()>());

        assert_eq!(align_of::<FnGetApiVersion>(), align_of::<*const ()>());
        assert_eq!(align_of::<FnMakeCredential>(), align_of::<*const ()>());
        assert_eq!(align_of::<FnGetAssertion>(), align_of::<*const ()>());
        assert_eq!(align_of::<FnFreeAttestation>(), align_of::<*const ()>());
        assert_eq!(align_of::<FnFreeAssertion>(), align_of::<*const ()>());
    }

    #[test]
    fn test_map_hresult_cancelled_vs_failed() {
        assert!(matches!(map_hresult(NTE_USER_CANCELLED), HardwareKeyError::Cancelled));
        assert!(matches!(map_hresult(HRESULT_ERROR_CANCELLED), HardwareKeyError::Cancelled));
        assert!(matches!(map_hresult(-1), HardwareKeyError::Failed(_)));
    }
}
