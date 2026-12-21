// ============================================================================
// File: android_jni.rs
// Description: Shared Android JNI bridge helper for loading app Kotlin classes
//              from the active runtime context and reading nullable Java strings.
// ============================================================================

use jni::objects::{JClass, JObject, JString, JValue};
use jni::{JNIEnv, JavaVM};

/// Attaches the current thread to the Android JavaVM, creates a safe local ref
/// to the global Android context without dropping it, and loads `class_name`.
pub(crate) fn with_android_class<F, T>(class_name: &str, f: F) -> Result<T, String>
where
    F: FnOnce(&mut JNIEnv<'_>, &JObject<'_>, &JClass<'_>) -> Result<T, String>,
{
    let android_ctx = ndk_context::android_context();
    let vm_ptr = android_ctx.vm();
    let ctx_ptr = android_ctx.context();
    if vm_ptr.is_null() || ctx_ptr.is_null() {
        return Err("Android runtime context is not initialized".to_string());
    }

    let vm = unsafe { JavaVM::from_raw(vm_ptr.cast()) }
        .map_err(|e| format!("Failed to access JavaVM: {}", e))?;
    let mut env = vm
        .attach_current_thread()
        .map_err(|e| format!("Failed to attach JNI thread: {}", e))?;

    let context_obj = unsafe { JObject::from_raw(ctx_ptr.cast()) };
    // Never destroy the global context jobject wrapped via from_raw.
    let local_context = env
        .new_local_ref(&context_obj)
        .map_err(|e| format!("Failed to retain Android context: {}", e))?;
    std::mem::forget(context_obj);

    let class_loader = env
        .call_method(&local_context, "getClassLoader", "()Ljava/lang/ClassLoader;", &[])
        .and_then(|v| v.l())
        .map_err(|e| format!("Failed to obtain ClassLoader: {}", e))?;

    let j_class_name = env
        .new_string(class_name)
        .map_err(|e| format!("Failed to allocate class name: {}", e))?;

    let loaded_cls_obj = env
        .call_method(
            &class_loader,
            "loadClass",
            "(Ljava/lang/String;)Ljava/lang/Class;",
            &[JValue::Object(&j_class_name)],
        )
        .and_then(|v| v.l())
        .map_err(|e| format!("Failed to load {}: {}", class_name, e))?;

    let class = JClass::from(loaded_cls_obj);
    f(&mut env, &local_context, &class)
}

/// Calls a zero-arg String getter on `obj`, returning `None` when Java returns `null`.
pub(crate) fn call_opt_string_getter(
    env: &mut JNIEnv<'_>,
    obj: &JObject<'_>,
    method: &str,
) -> Result<Option<String>, String> {
    let val_obj = env
        .call_method(obj, method, "()Ljava/lang/String;", &[])
        .and_then(|v| v.l())
        .map_err(|e| format!("Failed to read {}: {}", method, e))?;
    if val_obj.is_null() {
        return Ok(None);
    }
    let s: String = env
        .get_string(&JString::from(val_obj))
        .map_err(|e| format!("Failed to decode {}: {}", method, e))?
        .into();
    Ok(Some(s))
}
