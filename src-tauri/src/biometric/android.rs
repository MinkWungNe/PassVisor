// ============================================================================
// File: android.rs
// Description: JNI bridge invoking Kotlin BiometricVaultManager on Android to
//              wrap/unwrap the 32-byte master key strictly in native memory via
//              AndroidKeyStore AES-256-GCM + BiometricPrompt CryptoObject.
// ============================================================================

use jni::objects::{JByteArray, JClass, JObject, JValue};
use jni::JNIEnv;
use zeroize::{Zeroize, Zeroizing};

use super::{
    key_alias_for_vault, BiometricAvailability, BiometricBackend, BiometricContext, BiometricError,
    WrappedKeyOutput,
};

const MANAGER_CLASS: &str = "com.minkwungne.passvisor.BiometricVaultManager";

// BiometricManager.BIOMETRIC_SUCCESS == 0
const BIOMETRIC_SUCCESS: i32 = 0;
const BIOMETRIC_ERROR_NONE_ENROLLED: i32 = 11;
const BIOMETRIC_ERROR_NO_HARDWARE: i32 = 12;
const BIOMETRIC_ERROR_SECURITY_UPDATE_REQUIRED: i32 = 15;

/// Android Keystore + BiometricPrompt Class 3 backend.
pub struct AndroidBiometricBackend;

// ----------------------------------------------------------------------------
// 1. with_android_bridge
// - Executes a JNI callback against `BiometricVaultManager` and maps bridge
//   errors into typed `BiometricError` variants.
//
// Args:
//   - f: Callback receiving `JNIEnv`, Android `Context`, and `BiometricVaultManager` class.
//
// Return:
//   - Result<T, BiometricError>: Callback output or mapped biometric error.
// ----------------------------------------------------------------------------
fn with_android_bridge<F, T>(f: F) -> Result<T, BiometricError>
where
    F: FnOnce(&mut JNIEnv<'_>, &JObject<'_>, &JClass<'_>) -> Result<T, BiometricError>,
{
    let mut inner_err: Option<BiometricError> = None;
    let res = crate::android_jni::with_android_class(MANAGER_CLASS, |env, ctx, cls| {
        f(env, ctx, cls).map_err(|e| {
            inner_err = Some(e);
            String::new()
        })
    });
    match res {
        Ok(v) => Ok(v),
        Err(_) if inner_err.is_some() => Err(inner_err.unwrap()),
        Err(msg) if msg.contains("context is not initialized") => {
            Err(BiometricError::Unavailable(msg))
        }
        Err(msg) => Err(BiometricError::Failed(msg)),
    }
}

// ----------------------------------------------------------------------------
// 2. read_biometric_result
// - Extracts status, error message, and byte payload from a Kotlin `BiometricResult`,
//   immediately zeroing the Java-side `byte[]` after copying into Rust.
//
// Args:
//   - env: Active mutable `JNIEnv`.
//   - result_obj: Java `BiometricResult` object returned by Kotlin.
//
// Return:
//   - Result<(String, Option<Vec<u8>>, Option<String>), BiometricError>: Status, payload bytes, and error message.
// ----------------------------------------------------------------------------
fn read_biometric_result(
    env: &mut JNIEnv<'_>,
    result_obj: JObject<'_>,
) -> Result<(String, Option<Vec<u8>>, Option<String>), BiometricError> {
    let status = crate::android_jni::call_opt_string_getter(env, &result_obj, "getStatus")
        .map_err(BiometricError::Failed)?
        .unwrap_or_default();
    let error_msg =
        crate::android_jni::call_opt_string_getter(env, &result_obj, "getErrorMessage")
            .map_err(BiometricError::Failed)?;

    let data_obj = env
        .call_method(&result_obj, "getData", "()[B", &[])
        .and_then(|v| v.l())
        .map_err(|e| BiometricError::Failed(format!("Failed to read data bytes: {}", e)))?;
    let data = if data_obj.is_null() {
        None
    } else {
        let jarr = JByteArray::from(data_obj);
        let bytes = env
            .convert_byte_array(&jarr)
            .map_err(|e| BiometricError::Failed(format!("Failed to copy JNI bytes: {}", e)))?;
        // Overwrite Java-side byte[] buffer immediately after copying to Rust.
        let zeros = vec![0i8; bytes.len()];
        let _ = env.set_byte_array_region(&jarr, 0, &zeros);
        Some(bytes)
    };

    Ok((status, data, error_msg))
}

fn map_status_error(status: &str, err_msg: Option<String>) -> BiometricError {
    let msg = err_msg.unwrap_or_else(|| "Biometric authentication failed".to_string());
    match status {
        "CANCELLED" => BiometricError::Cancelled,
        "INVALIDATED" => BiometricError::KeyInvalidated(msg),
        "UNAVAILABLE" => BiometricError::Unavailable(msg),
        _ => BiometricError::Failed(msg),
    }
}

impl BiometricBackend for AndroidBiometricBackend {
    fn platform_id(&self) -> &'static str {
        "android"
    }

    fn slot_type(&self) -> &'static str {
        "android_biometric"
    }

    // ----------------------------------------------------------------------------
    // 3. check_availability
    // - Queries Android `BiometricManager` for Class 3 hardware and enrollment state.
    //
    // Args:
    //   - &self: Backend instance.
    //
    // Return:
    //   - BiometricAvailability: Availability flag and optional unavailability reason.
    // ----------------------------------------------------------------------------
    fn check_availability(&self) -> BiometricAvailability {
        let res = with_android_bridge(|env, ctx, manager_class| {
            let code = env
                .call_static_method(
                    manager_class,
                    "checkAvailability",
                    "(Landroid/content/Context;)I",
                    &[JValue::Object(ctx)],
                )
                .and_then(|v| v.i())
                .map_err(|e| BiometricError::Failed(e.to_string()))?;
            Ok(code)
        });

        match res {
            Ok(BIOMETRIC_SUCCESS) => BiometricAvailability {
                available: true,
                reason: None,
            },
            Ok(BIOMETRIC_ERROR_NONE_ENROLLED) => BiometricAvailability {
                available: false,
                reason: Some("not_configured".to_string()),
            },
            Ok(BIOMETRIC_ERROR_NO_HARDWARE) | Ok(BIOMETRIC_ERROR_SECURITY_UPDATE_REQUIRED) => {
                BiometricAvailability {
                    available: false,
                    reason: Some("unavailable".to_string()),
                }
            }
            _ => BiometricAvailability {
                available: false,
                reason: Some("unavailable".to_string()),
            },
        }
    }

    // ----------------------------------------------------------------------------
    // 4. wrap_master_key
    // - Prompts for Android biometric auth and wraps the 32-byte master key using
    //   an AndroidKeyStore AES-256-GCM key, wiping the JNI input array afterward.
    //
    // Args:
    //   - &self: Backend instance.
    //   - ctx: Biometric prompt strings and vault identifier.
    //   - master_key: 32-byte vault master key to wrap.
    //
    // Return:
    //   - Result<WrappedKeyOutput, BiometricError>: Wrapped key blob and keystore metadata.
    // ----------------------------------------------------------------------------
    fn wrap_master_key(
        &self,
        ctx: &BiometricContext,
        master_key: &[u8; 32],
    ) -> Result<WrappedKeyOutput, BiometricError> {
        let alias = key_alias_for_vault(&ctx.vault_id);
        with_android_bridge(|env, _, manager_class| {
            let j_alias = env
                .new_string(&alias)
                .map_err(|e| BiometricError::Failed(e.to_string()))?;
            let j_title = env
                .new_string(&ctx.prompt_title)
                .map_err(|e| BiometricError::Failed(e.to_string()))?;
            let j_subtitle = env
                .new_string(&ctx.prompt_subtitle)
                .map_err(|e| BiometricError::Failed(e.to_string()))?;
            let j_cancel = env
                .new_string(&ctx.prompt_cancel)
                .map_err(|e| BiometricError::Failed(e.to_string()))?;
            let j_key = env
                .byte_array_from_slice(master_key)
                .map_err(|e| BiometricError::Failed(e.to_string()))?;

            let call_res = env.call_static_method(
                manager_class,
                "wrapMasterKey",
                "(Ljava/lang/String;[BLjava/lang/String;Ljava/lang/String;Ljava/lang/String;)Lcom/minkwungne/passvisor/BiometricResult;",
                &[
                    JValue::Object(&j_alias),
                    JValue::Object(&j_key),
                    JValue::Object(&j_title),
                    JValue::Object(&j_subtitle),
                    JValue::Object(&j_cancel),
                ],
            );

            // Wipe the temporary JNI input array regardless of outcome.
            let zeros = [0i8; 32];
            let _ = env.set_byte_array_region(&j_key, 0, &zeros);

            let result_obj = call_res
                .and_then(|v| v.l())
                .map_err(|e| BiometricError::Failed(format!("wrapMasterKey JNI error: {}", e)))?;

            let (status, data, err_msg) = read_biometric_result(env, result_obj)?;
            if status != "OK" {
                return Err(map_status_error(&status, err_msg));
            }
            let wrapped = data.ok_or_else(|| {
                BiometricError::Failed("Android Keystore returned empty wrapped key".to_string())
            })?;

            Ok(WrappedKeyOutput {
                wrapped_key: wrapped,
                metadata: format!(r#"{{"provider":"android_keystore","key_alias":"{}"}}"#, alias),
            })
        })
    }

    // ----------------------------------------------------------------------------
    // 5. unwrap_master_key
    // - Prompts for Android biometric auth and unwraps the 32-byte master key
    //   into zeroized native memory.
    //
    // Args:
    //   - &self: Backend instance.
    //   - ctx: Biometric prompt strings and vault identifier.
    //   - wrapped_key: Previously wrapped master key bytes.
    //   - _metadata: Stored slot metadata JSON (unused on Android).
    //
    // Return:
    //   - Result<Zeroizing<[u8; 32]>, BiometricError>: Unwrapped 32-byte master key.
    // ----------------------------------------------------------------------------
    fn unwrap_master_key(
        &self,
        ctx: &BiometricContext,
        wrapped_key: &[u8],
        _metadata: &str,
    ) -> Result<Zeroizing<[u8; 32]>, BiometricError> {
        let alias = key_alias_for_vault(&ctx.vault_id);
        with_android_bridge(|env, _, manager_class| {
            let j_alias = env
                .new_string(&alias)
                .map_err(|e| BiometricError::Failed(e.to_string()))?;
            let j_title = env
                .new_string(&ctx.prompt_title)
                .map_err(|e| BiometricError::Failed(e.to_string()))?;
            let j_subtitle = env
                .new_string(&ctx.prompt_subtitle)
                .map_err(|e| BiometricError::Failed(e.to_string()))?;
            let j_cancel = env
                .new_string(&ctx.prompt_cancel)
                .map_err(|e| BiometricError::Failed(e.to_string()))?;
            let j_wrapped = env
                .byte_array_from_slice(wrapped_key)
                .map_err(|e| BiometricError::Failed(e.to_string()))?;

            let result_obj = env
                .call_static_method(
                    manager_class,
                    "unwrapMasterKey",
                    "(Ljava/lang/String;[BLjava/lang/String;Ljava/lang/String;Ljava/lang/String;)Lcom/minkwungne/passvisor/BiometricResult;",
                    &[
                        JValue::Object(&j_alias),
                        JValue::Object(&j_wrapped),
                        JValue::Object(&j_title),
                        JValue::Object(&j_subtitle),
                        JValue::Object(&j_cancel),
                    ],
                )
                .and_then(|v| v.l())
                .map_err(|e| BiometricError::Failed(format!("unwrapMasterKey JNI error: {}", e)))?;

            let (status, mut data, err_msg) = read_biometric_result(env, result_obj)?;
            if status != "OK" {
                return Err(map_status_error(&status, err_msg));
            }

            let raw = data.as_mut().ok_or_else(|| {
                BiometricError::KeyInvalidated("No master key bytes returned".to_string())
            })?;
            if raw.len() != 32 {
                raw.zeroize();
                return Err(BiometricError::KeyInvalidated(
                    "Invalid master key length returned from AndroidKeyStore".to_string(),
                ));
            }

            let mut out = Zeroizing::new([0u8; 32]);
            out.copy_from_slice(raw);
            raw.zeroize();
            Ok(out)
        })
    }

    // ----------------------------------------------------------------------------
    // 6. delete_os_key
    // - Best-effort deletion of the vault's AES key alias from AndroidKeyStore.
    //
    // Args:
    //   - &self: Backend instance.
    //   - ctx: Biometric context identifying the vault.
    //   - _metadata: Stored slot metadata JSON (unused on Android).
    //
    // Return:
    //   - Result<(), BiometricError>: Always returns `Ok(())`.
    // ----------------------------------------------------------------------------
    fn delete_os_key(&self, ctx: &BiometricContext, _metadata: &str) -> Result<(), BiometricError> {
        let alias = key_alias_for_vault(&ctx.vault_id);
        let _ = with_android_bridge(|env, _, manager_class| {
            let j_alias = env
                .new_string(&alias)
                .map_err(|e| BiometricError::Failed(e.to_string()))?;
            let _ = env.call_static_method(
                manager_class,
                "deleteKey",
                "(Ljava/lang/String;)Z",
                &[JValue::Object(&j_alias)],
            );
            Ok(())
        });
        Ok(())
    }
}
