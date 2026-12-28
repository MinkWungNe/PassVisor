# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

-keepattributes *Annotation*
-keepclassmembers class com.minkwungne.passvisor.MainActivity$InsetsBridge {
    public *;
}
-keepclassmembers class com.minkwungne.passvisor.MainActivity$ClipboardBridge {
    public *;
}
-keep class com.minkwungne.passvisor.BiometricVaultManager {
    *;
}
-keep class com.minkwungne.passvisor.BiometricResult {
    *;
}
-keep class com.minkwungne.passvisor.AutofillNativeBridge {
    *;
}
-keep class com.minkwungne.passvisor.AutofillSettingsHelper {
    *;
}
-keep class com.minkwungne.passvisor.PassVisorAutofillService {
    *;
}
-keep class com.minkwungne.passvisor.PassVisorCredentialProviderService {
    *;
}
-keep class com.minkwungne.passvisor.AutofillAuthActivity {
    *;
}
-keep class com.minkwungne.passvisor.GoogleDriveAuthManager {
    *;
}
-keep class com.minkwungne.passvisor.GoogleAuthResult {
    *;
}
-keep class com.minkwungne.passvisor.QrScannerManager {
    *;
}
-keep class com.minkwungne.passvisor.QrScanResult {
    *;
}
-keep class com.minkwungne.passvisor.QrScannerActivity {
    *;
}
-if class androidx.credentials.CredentialManager
-keep class androidx.credentials.playservices.** { *; }
-keep class com.google.android.libraries.identity.googleid.** { *; }

# Strip verbose/debug/info logcat calls from release builds
-assumenosideeffects class android.util.Log {
    public static boolean isLoggable(java.lang.String, int);
    public static int v(...);
    public static int d(...);
    public static int i(...);
}

# Uncomment this to preserve the line number information for
# debugging stack traces.
#-keepattributes SourceFile,LineNumberTable

# If you keep the line number information, uncomment this to
# hide the original source file name.
#-renamesourcefileattribute SourceFile