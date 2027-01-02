// ============================================================================
// File: SettingsView.tsx
// Description: Adaptive Settings view with full scrollable layout on Desktop
//              and a clean 2-level Master->Detail navigation menu on Mobile.
// ============================================================================

import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Moon,
  Sun,
  Clock,
  Info,
  Languages,
  KeyRound,
  DatabaseBackup,
  ShieldAlert,
  Fingerprint,
  Smartphone,
  Cloud,
  RefreshCw,
  Unplug,
  ChevronRight,
  Check,
  Copy,
  Download,
  Globe,
  Monitor,
  Shield,
  Trash2,
  ExternalLink,
  Search,
  X,
} from "lucide-react";
import { isTauri } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ThemeMode, ThemeTransitionOrigin } from "../../hooks/useTheme";
import { useRubberBand } from "../../hooks/useRubberBand";
import { Language, TranslationKey, useI18n } from "../../i18n";
import {
  disableBiometricUnlock,
  disconnectSync,
  enableBiometricUnlock,
  generateRecoveryKey,
  getAndroidAutofillStatus,
  getAutoLockTimeout,
  getAutoStartStatus,
  getBiometricStatus,
  getBrowserExtensionStatus,
  getHardwareKeyStatus,
  getMinimizeToTray,
  getRecoveryKeyStatus,
  getSyncStatus,
  listHardwareKeys,
  openAndroidAutofillSettings,
  registerBrowserHost,
  registerHardwareKey,
  removeHardwareKey,
  revokeRecoveryKey,
  setAutoLockTimeout,
  setAutoStart,
  setMinimizeToTray,
  unregisterBrowserHost,
} from "../../services/tauriApi";
import {
  AndroidAutofillStatus,
  AutoStartStatus,
  BiometricStatus,
  BrowserExtensionStatus,
  HardwareKeyStatus,
  HardwareKeySummary,
  RecoveryKeyStatus,
  SyncStatus,
} from "../../types";
import { RubberBandGlowBars } from "../common/RubberBandGlowBars";
import { SpotlightBorder } from "../common/SpotlightBorder";
import { SegmentedControl } from "../common/SegmentedControl";
import { Button } from "../common/Button";
import { Input } from "../common/Input";
import { Modal } from "../common/Modal";
import { FormErrorSlot } from "../common/FormErrorSlot";
import { UpdateAvailableModal } from "../common/UpdateAvailableModal";
import {
  type AppUpdateInfo,
  checkAppUpdate,
  getAutoCheckUpdates,
  hasAndroidPlayUpdater,
  setAutoCheckUpdates,
  setIgnoredUpdateVersion,
  triggerAndroidPlayUpdateCheck,
} from "../../services/updater";
import { getErrorCode, getErrorMessage } from "../../utils/error";
import { isAndroidPlatform } from "../../utils/platform";
import {
  filterSettingsSearchItems,
  MAX_SETTINGS_SEARCH_CHARS,
  normalizeSettingsSearchText,
  SettingsSearchItem,
} from "../../utils/settingsSearch";
import { saveTextFile } from "../../services/fileTransfer";
import { ChangePasswordModal } from "./ChangePasswordModal";
import { BackupImportModal } from "./BackupImportModal";
import { SyncSettingsModal } from "./SyncSettingsModal";
import { DeleteCloudVaultModal, DeleteLocalVaultModal } from "./DeleteVaultModals";
import { SyncProviderIcon } from "../common/SyncProviderIcon";
import logoBlack from "../../../assets/brand/PassVisor_Logo-Detail-Black.svg";
import logoWhite from "../../../assets/brand/PassVisor_Logo-Detail-White.svg";

export type MobileSettingsSection =
  | "appearance"
  | "security"
  | "autofill"
  | "sync"
  | "data"
  | "about";

type DesktopSettingsSection =
  | "appearance"
  | "security"
  | "desktop"
  | "sync"
  | "data"
  | "about";

const AUTO_LOCK_PRESETS: Array<{ secs: number; labelKey: TranslationKey }> = [
  { secs: 60, labelKey: "settings.timeout1m" },
  { secs: 300, labelKey: "settings.timeout5m" },
  { secs: 900, labelKey: "settings.timeout15m" },
  { secs: 1800, labelKey: "settings.timeout30m" },
];

export interface SettingsViewProps {
  theme: ThemeMode;
  onThemeChange: (theme: ThemeMode, origin?: ThemeTransitionOrigin) => void;
  onClose: () => void;
  onCopy?: (text: string, fieldId?: string, isSensitive?: boolean) => Promise<boolean> | void;
  onNotify?: (message: string, type?: "info" | "error") => void;
  onVaultChanged?: () => Promise<void> | void;
  onVaultDeleted?: () => Promise<void> | void;
  onOpenSecurityAudit?: () => void;
  syncStatus?: SyncStatus | null;
  isSyncing?: boolean;
  onSyncNow?: () => Promise<void> | void;
  onRefreshSyncStatus?: () => Promise<void> | void;
  isMobile?: boolean;
  mobileSection?: MobileSettingsSection | null;
  onMobileSectionChange?: (section: MobileSettingsSection | null) => void;
}

// ----------------------------------------------------------------------------
// 1. SettingsView
// - Adaptive settings workspace managing theme, language, security, sync, backup, and desktop options.
//
// Args:
//   - theme: Active ThemeMode selection.
//   - onThemeChange: Updates the active application theme.
//   - onClose: Callback to dismiss settings when applicable.
//   - onCopy: Optional clipboard helper for copying generated recovery keys.
//   - onNotify: Displays status or error toast notifications.
//   - onVaultChanged: Refreshes vault data after backup imports or sync replacement.
//   - onOpenSecurityAudit: Opens the Security Audit view from mobile settings.
//   - syncStatus: Current BYOS sync status snapshot from parent state.
//   - isSyncing: Indicates whether a sync operation is currently in flight.
//   - onSyncNow: Triggers an immediate vault sync cycle.
//   - onRefreshSyncStatus: Refreshes sync status metadata from the backend.
//   - isMobile: Switches between full desktop scroll view and 2-level mobile menu.
//   - mobileSection: Controlled active section in mobile master-detail mode.
//   - onMobileSectionChange: Callback updating the active mobile settings section.
//
// Return:
//   - React.ReactElement: Rendered settings view and its nested configuration modals.
// ----------------------------------------------------------------------------
export const SettingsView: React.FC<SettingsViewProps> = ({
  theme,
  onThemeChange,
  onCopy,
  onNotify,
  onVaultChanged,
  onVaultDeleted,
  onOpenSecurityAudit,
  syncStatus: propSyncStatus,
  isSyncing = false,
  onSyncNow,
  onRefreshSyncStatus,
  isMobile = false,
  mobileSection: controlledMobileSection,
  onMobileSectionChange,
}) => {
  const { lang, setLang, t } = useI18n();
  const [activeDesktopSection, setActiveDesktopSection] =
    useState<DesktopSettingsSection>("appearance");
  const [settingsSearchQuery, setSettingsSearchQuery] = useState("");
  const [activeSearchResultIdx, setActiveSearchResultIdx] = useState(0);
  const [highlightedSettingId, setHighlightedSettingId] = useState<string | null>(null);
  const pendingJumpSettingIdRef = useRef<string | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settingsSearchInputRef = useRef<HTMLInputElement | null>(null);
  const desktopSearchBoxRef = useRef<HTMLDivElement | null>(null);
  const [timeoutSecs, setTimeoutSecs] = useState<number>(300);
  const [biometricStatus, setBiometricStatus] = useState<BiometricStatus | null>(null);
  const [isBioBusy, setIsBioBusy] = useState(false);
  const [autofillStatus, setAutofillStatus] = useState<AndroidAutofillStatus | null>(null);
  const [localSyncStatus, setLocalSyncStatus] = useState<SyncStatus | null>(null);
  const [isSyncModalOpen, setIsSyncModalOpen] = useState(false);
  const [isDisconnectConfirmOpen, setIsDisconnectConfirmOpen] = useState(false);
  const [isDeleteCloudOpen, setIsDeleteCloudOpen] = useState(false);
  const [isSyncActionBusy, setIsSyncActionBusy] = useState(false);
  const syncActionRef = useRef(false);
  const [isChangePwdOpen, setIsChangePwdOpen] = useState(false);
  const [isBackupModalOpen, setIsBackupModalOpen] = useState(false);
  const [isDeleteVaultOpen, setIsDeleteVaultOpen] = useState(false);
  const [recoveryStatus, setRecoveryStatus] = useState<RecoveryKeyStatus | null>(null);
  const [isRecoveryBusy, setIsRecoveryBusy] = useState(false);
  const recoveryBusyRef = useRef(false);
  const [recoveryConfirmAction, setRecoveryConfirmAction] = useState<"regenerate" | "revoke" | null>(
    null
  );
  const [generatedKey, setGeneratedKey] = useState<string | null>(null);
  const [recoveryAckChecked, setRecoveryAckChecked] = useState(false);
  const [hasCopiedRecovery, setHasCopiedRecovery] = useState(false);
  const [hasDownloadedRecovery, setHasDownloadedRecovery] = useState(false);
  const [minimizeToTray, setMinimizeToTrayState] = useState(false);
  const [isTrayBusy, setIsTrayBusy] = useState(false);
  const [autoStartStatus, setAutoStartStatus] = useState<AutoStartStatus | null>(null);
  const [isAutoStartBusy, setIsAutoStartBusy] = useState(false);
  const autoStartBusyRef = useRef(false);
  const [extStatus, setExtStatus] = useState<BrowserExtensionStatus | null>(null);
  const [extIdInput, setExtIdInput] = useState("");
  const [isExtBusy, setIsExtBusy] = useState(false);
  const [hwKeyStatus, setHwKeyStatus] = useState<HardwareKeyStatus | null>(null);
  const [hwKeys, setHwKeys] = useState<HardwareKeySummary[]>([]);
  const [isHwKeyModalOpen, setIsHwKeyModalOpen] = useState(false);
  const [hwKeyLabel, setHwKeyLabel] = useState("");
  const [hwKeyMasterPwd, setHwKeyMasterPwd] = useState("");
  const [hwKeyError, setHwKeyError] = useState<string | null>(null);
  const [isHwKeyBusy, setIsHwKeyBusy] = useState(false);
  const hwKeyFormId = useId();
  const recoveryWarnId = useId();
  const recoveryConfirmDescId = useId();
  const recoveryConfirmCancelRef = useRef<HTMLButtonElement | null>(null);
  const disconnectDescId = useId();
  const disconnectCancelRef = useRef<HTMLButtonElement | null>(null);
  const [autoCheckUpdates, setAutoCheckUpdatesState] = useState<boolean>(() =>
    getAutoCheckUpdates()
  );
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const updateCheckRef = useRef(false);
  const lastUpdateCheckAtRef = useRef(0);
  const [foundUpdate, setFoundUpdate] = useState<AppUpdateInfo | null>(null);
  const [internalMobileSection, setInternalMobileSection] =
    useState<MobileSettingsSection | null>(null);

  const activeMobileSection =
    controlledMobileSection !== undefined ? controlledMobileSection : internalMobileSection;
  const setActiveMobileSection = (sec: MobileSettingsSection | null) => {
    if (onMobileSectionChange) {
      onMobileSectionChange(sec);
    } else {
      setInternalMobileSection(sec);
    }
  };

  const { scrollRef, innerRef, startGlowRef, endGlowRef, handlers } = useRubberBand({
    axis: "y",
    enableWheel: !isMobile,
    enableTouch: isMobile,
  });

  useEffect(() => {
    let active = true;
    getAutoLockTimeout()
      .then((secs) => {
        if (active) setTimeoutSecs(secs);
      })
      .catch(() => {});
    if (!propSyncStatus) {
      getSyncStatus?.()
        .then((st) => {
          if (active) setLocalSyncStatus(st);
        })
        .catch(() => {});
    }
    const refreshBiometric = () => {
      getBiometricStatus()
        .then((bio) => {
          if (active) setBiometricStatus(bio);
        })
        .catch(() => {});
    };
    const refreshAutofill = () => {
      getAndroidAutofillStatus()
        .then((af) => {
          if (active) setAutofillStatus(af);
        })
        .catch(() => {});
    };
    refreshBiometric();
    refreshAutofill();
    getRecoveryKeyStatus()
      .then((rk) => {
        if (active) setRecoveryStatus(rk);
      })
      .catch(() => {});
    getHardwareKeyStatus()
      .then((st) => {
        if (active) setHwKeyStatus(st);
      })
      .catch(() => {});
    listHardwareKeys()
      .then((list) => {
        if (active) setHwKeys(list);
      })
      .catch(() => {});
    if (!isMobile && !isAndroidPlatform()) {
      getMinimizeToTray()
        .then((enabled) => {
          if (active) setMinimizeToTrayState(enabled);
        })
        .catch(() => {});
      getAutoStartStatus()
        .then((st) => {
          if (active) setAutoStartStatus(st);
        })
        .catch(() => {});
      getBrowserExtensionStatus()
        .then((st) => {
          if (active) {
            setExtStatus(st);
            if (st.extension_id) setExtIdInput(st.extension_id);
          }
        })
        .catch(() => {});
    }
    const handleFocus = () => {
      refreshBiometric();
      refreshAutofill();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        refreshBiometric();
        refreshAutofill();
      }
    };
    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      active = false;
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [propSyncStatus, isMobile]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  }, [activeMobileSection, scrollRef]);

  const effectiveSyncStatus = propSyncStatus ?? localSyncStatus;
  const effectiveSyncing = isSyncing || isSyncActionBusy || Boolean(effectiveSyncStatus?.is_syncing);

  const syncProviderName = (type?: SyncStatus["provider_type"]) => {
    switch (type) {
      case "local_folder":
        return t("sync.providerLocal");

      case "web_dav":
        return t("sync.providerWebdav");

      case "g_drive":
        return t("sync.providerGdrive");

      case "s3_compatible":
        return t("sync.providerS3");

      case "one_drive":
        return t("sync.providerOnedrive");

      default:
        return t("sync.providerNone");
    }
  };

  const handleRefreshSync = async () => {
    await onRefreshSyncStatus?.();
    if (!propSyncStatus) {
      try {
        const next = await getSyncStatus();
        setLocalSyncStatus(next);
      } catch {
        // ignore in settings view
      }
    }
  };

  const handleTriggerSync = async () => {
    if (syncActionRef.current || effectiveSyncing) return;
    if (onSyncNow) {
      syncActionRef.current = true;
      try {
        await onSyncNow();
      } finally {
        syncActionRef.current = false;
      }
      return;
    }
    syncActionRef.current = true;
    setIsSyncActionBusy(true);
    try {
      await handleRefreshSync();
    } finally {
      syncActionRef.current = false;
      setIsSyncActionBusy(false);
    }
  };

  // --------------------------------------------------------------------------
  // Handler: handleConfirmDisconnect
  // - Disconnects the configured BYOS sync provider and refreshes sync status.
  // --------------------------------------------------------------------------
  const handleConfirmDisconnect = async () => {
    if (syncActionRef.current || isSyncActionBusy) return;
    syncActionRef.current = true;
    setIsSyncActionBusy(true);
    try {
      const next = await disconnectSync();
      setLocalSyncStatus(next);
      setIsDisconnectConfirmOpen(false);
      await onRefreshSyncStatus?.();
      onNotify?.(t("sync.disconnectedToast"), "info");
    } catch {
      onNotify?.(t("sync.errGeneric"), "error");
    } finally {
      syncActionRef.current = false;
      setIsSyncActionBusy(false);
    }
  };

  const handleOpenAutofillSettings = async () => {
    try {
      const opened = await openAndroidAutofillSettings();
      if (!opened) {
        onNotify?.(t("settings.autofillOpenError"), "error");
      }
    } catch {
      onNotify?.(t("settings.autofillOpenError"), "error");
    }
  };

  // --------------------------------------------------------------------------
  // Handler: handleToggleBiometric
  // - Enables or disables OS biometric unlock with user verification prompt handling.
  // --------------------------------------------------------------------------
  const handleToggleBiometric = async () => {
    if (!biometricStatus || !biometricStatus.available || isBioBusy) return;
    setIsBioBusy(true);
    try {
      if (biometricStatus.enabled) {
        const next = await disableBiometricUnlock();
        setBiometricStatus(next);
        onNotify?.(t("settings.bioDisabledToast"), "info");
      } else {
        const next = await enableBiometricUnlock({
          promptTitle: t("settings.bioPromptEnableTitle"),
          promptSubtitle: t("settings.bioPromptEnableSubtitle"),
          promptCancel: t("common.cancel"),
        });
        setBiometricStatus(next);
        onNotify?.(t("settings.bioEnabledToast"), "info");
      }
    } catch (err: unknown) {
      const code =
        typeof err === "object" && err !== null && "code" in err
          ? String((err as { code: unknown }).code)
          : undefined;
      if (code === "BIOMETRIC_CANCELLED") {
        return;
      }
      onNotify?.(
        biometricStatus.enabled ? t("settings.bioDisableError") : t("settings.bioEnableError"),
        "error"
      );
    } finally {
      setIsBioBusy(false);
    }
  };

  // --------------------------------------------------------------------------
  // Handler: handleGenerateRecoveryKey
  // - Generates a new recovery key and displays it once for user backup acknowledgment.
  // --------------------------------------------------------------------------
  const handleGenerateRecoveryKey = async () => {
    if (recoveryBusyRef.current || isRecoveryBusy) return;
    recoveryBusyRef.current = true;
    setIsRecoveryBusy(true);
    try {
      const res = await generateRecoveryKey();
      setGeneratedKey(res.recovery_key);
      setRecoveryAckChecked(false);
      setHasCopiedRecovery(false);
      setHasDownloadedRecovery(false);
      setRecoveryStatus({ enabled: true, hint: res.hint, created_at: res.created_at });
      setRecoveryConfirmAction(null);
    } catch (err: unknown) {
      if (getErrorCode(err) === "RATE_LIMITED") {
        onNotify?.(t("sync.errRateLimited"), "error");
      } else {
        onNotify?.(t("recovery.errGenerate"), "error");
      }
    } finally {
      recoveryBusyRef.current = false;
      setIsRecoveryBusy(false);
    }
  };

  const handleRevokeRecoveryKey = async () => {
    if (recoveryBusyRef.current || isRecoveryBusy) return;
    recoveryBusyRef.current = true;
    setIsRecoveryBusy(true);
    try {
      await revokeRecoveryKey();
      setRecoveryStatus({ enabled: false, hint: null, created_at: null });
      setRecoveryConfirmAction(null);
      onNotify?.(t("recovery.revokedToast"), "info");
    } catch {
      onNotify?.(t("recovery.errRevoke"), "error");
    } finally {
      recoveryBusyRef.current = false;
      setIsRecoveryBusy(false);
    }
  };

  const handleCopyRecoveryKey = async () => {
    if (!generatedKey) return;
    if (onCopy) {
      const ok = await onCopy(generatedKey, "recovery-key", true);
      if (ok !== false) {
        setHasCopiedRecovery(true);
      }
      return;
    }
    if (window.AndroidClipboard) {
      if (window.AndroidClipboard.writeText(generatedKey, true)) {
        setHasCopiedRecovery(true);
        onNotify?.(t("recovery.copiedToast"), "info");
      }
      return;
    }
    try {
      await navigator.clipboard.writeText(generatedKey);
      setHasCopiedRecovery(true);
      onNotify?.(t("recovery.copiedToast"), "info");
    } catch {
      onNotify?.(t("recovery.errGenerate"), "error");
    }
  };

  const handleDownloadRecoveryKey = async () => {
    if (!generatedKey) return;
    const text = [
      "PassVisor Recovery Key",
      `Created: ${new Date().toISOString()}`,
      "",
      generatedKey,
      "",
      "Keep this file somewhere safe (like paper or a USB drive).",
      "Anyone with this key can reset your Master Password.",
      "",
    ].join("\n");
    try {
      await saveTextFile("passvisor-recovery-key.txt", text);
      setHasDownloadedRecovery(true);
    } catch {
      onNotify?.(t("recovery.errGenerate"), "error");
    }
  };

  const handleToggleTray = async () => {
    setIsTrayBusy(true);
    const next = !minimizeToTray;
    try {
      await setMinimizeToTray(next);
      setMinimizeToTrayState(next);
      onNotify?.(next ? t("tray.enabledToast") : t("tray.disabledToast"), "info");
    } catch {
      onNotify?.(t("tray.errSave"), "error");
    } finally {
      setIsTrayBusy(false);
    }
  };

  const handleToggleAutoStart = async () => {
    if (!autoStartStatus?.supported || autoStartBusyRef.current || isAutoStartBusy) return;
    autoStartBusyRef.current = true;
    setIsAutoStartBusy(true);
    const next = !autoStartStatus.enabled;
    try {
      const updated = await setAutoStart(next);
      setAutoStartStatus(updated);
      onNotify?.(
        updated.enabled ? t("autostart.enabledToast") : t("autostart.disabledToast"),
        "info"
      );
    } catch {
      onNotify?.(t("autostart.errSave"), "error");
    } finally {
      autoStartBusyRef.current = false;
      setIsAutoStartBusy(false);
    }
  };

  // --------------------------------------------------------------------------
  // Handler: handleRegisterExtension
  // - Validates a Chrome extension ID and registers the native messaging host manifest.
  // --------------------------------------------------------------------------
  const handleRegisterExtension = async () => {
    const cleaned = extIdInput.trim().toLowerCase();
    if (!/^[a-p]{32}$/.test(cleaned)) {
      onNotify?.(t("ext.errInvalidId"), "error");
      return;
    }
    setIsExtBusy(true);
    try {
      const next = await registerBrowserHost(cleaned);
      setExtStatus(next);
      onNotify?.(t("ext.registeredToast"), "info");
    } catch {
      onNotify?.(t("ext.errAction"), "error");
    } finally {
      setIsExtBusy(false);
    }
  };

  const handleUnregisterExtension = async () => {
    setIsExtBusy(true);
    try {
      const next = await unregisterBrowserHost();
      setExtStatus(next);
      onNotify?.(t("ext.unregisteredToast"), "info");
    } catch {
      onNotify?.(t("ext.errAction"), "error");
    } finally {
      setIsExtBusy(false);
    }
  };

  // --------------------------------------------------------------------------
  // Handler: handleSelectTimeout
  // - Persists the selected auto-lock inactivity timeout in seconds.
  // --------------------------------------------------------------------------
  const handleSelectTimeout = async (secs: number) => {
    setTimeoutSecs(secs);
    try {
      await setAutoLockTimeout(secs);
    } catch (err) {
      console.error("Failed to update auto-lock timeout:", err);
    }
  };

  const themeSummary =
    theme === "system"
      ? t("settings.themeSystem")
      : theme === "light"
      ? t("settings.themeLight")
      : t("settings.themeDark");
  const langSummary = lang === "vi" ? "Tiếng Việt" : "English";
  const timeoutPreset = AUTO_LOCK_PRESETS.find((p) => p.secs === timeoutSecs);
  const timeoutSummary = timeoutPreset ? t(timeoutPreset.labelKey) : `${Math.round(timeoutSecs / 60)}m`;

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) {
        clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  const searchIndex = useMemo<SettingsSearchItem[]>(() => {
    const items: SettingsSearchItem[] = [
      {
        id: "theme",
        section: "appearance",
        sectionLabel: t("settings.menuAppearance"),
        title: t("settings.themeHeading"),
        description: t("settings.themeHintSystem"),
        keywords: ["theme", "dark", "light", "system", "mode", "giao dien", "chu de", "sang", "toi"],
      },
      {
        id: "language",
        section: "appearance",
        sectionLabel: t("settings.menuAppearance"),
        title: t("settings.langHeading"),
        description: t("settings.langHint"),
        keywords: ["language", "english", "vietnamese", "ngon ngu", "tieng viet", "tieng anh"],
      },
      {
        id: "timeout",
        section: "security",
        sectionLabel: t("settings.menuSecurity"),
        title: t("settings.timeoutTitle"),
        description: t("settings.timeoutDesc"),
        keywords: ["auto lock", "timeout", "idle", "lock", "khoa tu dong", "thoi gian cho", "bao mat"],
      },
      {
        id: "change-password",
        section: "security",
        sectionLabel: t("settings.menuSecurity"),
        title: t("settings.changePwdTitle"),
        description: t("settings.changePwdDesc"),
        keywords: ["master password", "change password", "password", "doi mat khau", "mat khau chinh"],
      },
      {
        id: "biometric",
        section: "security",
        sectionLabel: t("settings.menuSecurity"),
        title: t("settings.bioTitle"),
        description: isMobile ? t("settings.bioDescMobile") : t("settings.bioDesc"),
        keywords: ["biometric", "windows hello", "fingerprint", "face id", "van tay", "sinh trac hoc", "mo khoa nhanh"],
      },
      {
        id: "recovery",
        section: "security",
        sectionLabel: t("settings.menuSecurity"),
        title: t("recovery.cardTitle"),
        description: t("recovery.cardDesc"),
        keywords: ["recovery key", "emergency", "backup key", "khoa khoi phuc", "khan cap"],
      },
    ];

    if (!isMobile || hwKeyStatus?.available) {
      items.push({
        id: "hardware-key",
        section: "security",
        sectionLabel: t("settings.menuSecurity"),
        title: t("hwkey.title"),
        description: t("hwkey.desc"),
        keywords: ["hardware key", "yubikey", "fido2", "usb", "security key", "khoa phan cung", "khoa cung"],
      });
    }

    if (!isMobile) {
      items.push({
        id: "tray",
        section: "desktop",
        sectionLabel: t("settings.menuDesktop"),
        title: t("tray.toggleLabel"),
        description: t("tray.cardDesc"),
        keywords: ["tray", "minimize", "system tray", "khay he thong", "thu nho", "desktop"],
      });
      if (autoStartStatus?.supported) {
        items.push({
          id: "auto-start",
          section: "desktop",
          sectionLabel: t("settings.menuDesktop"),
          title: t("autostart.toggleLabel"),
          description: t("autostart.cardDesc"),
          keywords: [
            "autostart",
            "auto start",
            "startup",
            "boot",
            "login",
            "windows startup",
            "khoi dong cung",
            "tu khoi dong",
            "tu dong mo",
          ],
        });
      }
      if (extStatus?.supported) {
        items.push({
          id: "browser-extension",
          section: "desktop",
          sectionLabel: t("settings.menuDesktop"),
          title: t("ext.cardTitle"),
          description: t("ext.cardDesc"),
          keywords: ["extension", "browser", "chrome", "edge", "firefox", "autofill", "tien ich", "trinh duyet"],
        });
      }
    }

    if (autofillStatus?.supported) {
      items.push({
        id: "autofill",
        section: isMobile ? "autofill" : "security",
        sectionLabel: isMobile ? t("settings.menuAutofill") : t("settings.menuSecurity"),
        title: t("settings.autofillTitle"),
        description: t("settings.autofillDesc"),
        keywords: ["autofill", "android", "tu dong dien"],
      });
    }

    items.push(
      {
        id: "sync",
        section: "sync",
        sectionLabel: t("settings.menuSync"),
        title: t("sync.cardTitle"),
        description: t("sync.settingsHeading"),
        keywords: [
          "sync",
          "cloud",
          "google drive",
          "onedrive",
          "webdav",
          "s3",
          "local folder",
          "byos",
          "delete cloud",
          "delta",
          "dong bo",
          "dam may",
          "xoa cloud",
          "xoa dam may",
        ],
      },
      {
        id: "backup",
        section: "data",
        sectionLabel: t("settings.menuDataHealth"),
        title: t("settings.backupExportTitle"),
        description: t("settings.backupExportDesc"),
        keywords: [
          "backup",
          "export",
          "import",
          "pvbackup",
          "csv",
          "json",
          "bitwarden",
          "1password",
          "keepass",
          "chrome",
          "sao luu",
          "nhap",
          "xuat",
        ],
      },
      {
        id: "delete-vault",
        section: "data",
        sectionLabel: t("settings.menuDataHealth"),
        title: t("settings.deleteVaultTitle"),
        description: t("settings.deleteVaultDesc"),
        keywords: ["delete vault", "wipe", "reset", "danger", "xoa vault", "xoa du lieu"],
      },
      ...(isMobile && onOpenSecurityAudit
        ? [
            {
              id: "security-audit",
              section: "data" as const,
              sectionLabel: t("settings.menuDataHealth"),
              title: t("health.title"),
              description: t("health.subtitle"),
              keywords: [
                "audit",
                "health",
                "breach",
                "weak",
                "reused",
                "hibp",
                "suc khoe",
                "kiem tra",
                "ro ri",
              ],
            },
          ]
        : []),
      {
        id: "about",
        section: "about",
        sectionLabel: t("settings.menuAbout"),
        title: t("settings.aboutHeading"),
        description: t("settings.privacyPolicy"),
        keywords: ["about", "version", "license", "privacy", "argon2id", "xchacha20", "phien ban", "thong tin", "chinh sach"],
      },
      {
        id: "updates",
        section: "about",
        sectionLabel: t("settings.menuAbout"),
        title: t("updater.sectionTitle"),
        description: t("updater.autoCheckDesc"),
        keywords: ["update", "check updates", "upgrade", "version", "cap nhat", "phien ban moi"],
      }
    );

    return items;
  }, [
    t,
    isMobile,
    onOpenSecurityAudit,
    hwKeyStatus?.available,
    autoStartStatus?.supported,
    extStatus?.supported,
    autofillStatus?.supported,
  ]);

  const hasSettingsSearch = normalizeSettingsSearchText(settingsSearchQuery).length > 0;
  const searchResults = useMemo(
    () => (hasSettingsSearch ? filterSettingsSearchItems(searchIndex, settingsSearchQuery) : []),
    [hasSettingsSearch, searchIndex, settingsSearchQuery]
  );

  useEffect(() => {
    setActiveSearchResultIdx(0);
  }, [settingsSearchQuery]);

  useEffect(() => {
    if (isMobile || !hasSettingsSearch) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (desktopSearchBoxRef.current && !desktopSearchBoxRef.current.contains(e.target as Node)) {
        setSettingsSearchQuery("");
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [isMobile, hasSettingsSearch]);

  const triggerHighlightScroll = (settingId: string) => {
    const scroller = scrollRef.current;
    const targetEl = scroller?.querySelector<HTMLElement>(`[data-setting-id="${settingId}"]`) ?? null;
    if (targetEl && typeof targetEl.scrollIntoView === "function") {
      targetEl.scrollIntoView({ behavior: "smooth", block: "center" });
    } else if (scroller) {
      scroller.scrollTop = 0;
    }
    setHighlightedSettingId(settingId);
    if (highlightTimerRef.current) {
      clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedSettingId(null);
    }, 1400);
  };

  useEffect(() => {
    const pendingId = pendingJumpSettingIdRef.current;
    if (!pendingId) return;
    pendingJumpSettingIdRef.current = null;
    const frame = window.requestAnimationFrame(() => {
      triggerHighlightScroll(pendingId);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeDesktopSection, activeMobileSection]);

  const handleSelectSearchResult = (item: SettingsSearchItem) => {
    setSettingsSearchQuery("");
    if (item.id === "security-audit" && onOpenSecurityAudit) {
      onOpenSecurityAudit();
      return;
    }
    if (isMobile) {
      const targetMobile = (item.section === "desktop" ? "security" : item.section) as MobileSettingsSection;
      if (activeMobileSection === targetMobile) {
        triggerHighlightScroll(item.id);
      } else {
        pendingJumpSettingIdRef.current = item.id;
        setActiveMobileSection(targetMobile);
      }
    } else {
      const targetDesktop = (item.section === "autofill" ? "security" : item.section) as DesktopSettingsSection;
      if (activeDesktopSection === targetDesktop) {
        triggerHighlightScroll(item.id);
      } else {
        pendingJumpSettingIdRef.current = item.id;
        setActiveDesktopSection(targetDesktop);
      }
    }
  };

  const highlightRing = (settingId: string) =>
    highlightedSettingId === settingId
      ? "ring-2 ring-zinc-900/25 dark:ring-zinc-100/30 border-zinc-400 dark:border-zinc-500 transition-[box-shadow,border-color] duration-300 motion-reduce:transition-none"
      : "transition-[box-shadow,border-color] duration-300 motion-reduce:transition-none";

  const renderSettingsSearchInput = (compactDesktop: boolean) => (
    <div className="spotlight-card relative w-full rounded-xl">
      <SpotlightBorder radius={12} glowSize={120} />
      <Search
        size={13}
        aria-hidden="true"
        className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 z-[1] text-zinc-400 dark:text-zinc-500"
      />
      <input
        ref={settingsSearchInputRef}
        type="text"
        role="combobox"
        aria-label={t("settings.searchAria")}
        aria-expanded={hasSettingsSearch}
        aria-autocomplete="list"
        value={settingsSearchQuery}
        maxLength={MAX_SETTINGS_SEARCH_CHARS}
        onChange={(e) => setSettingsSearchQuery(e.target.value.slice(0, MAX_SETTINGS_SEARCH_CHARS))}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            if (settingsSearchQuery) {
              e.preventDefault();
              e.stopPropagation();
              setSettingsSearchQuery("");
            }
            return;
          }
          if (!hasSettingsSearch || searchResults.length === 0) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActiveSearchResultIdx((prev) => (prev + 1) % searchResults.length);
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActiveSearchResultIdx((prev) => (prev - 1 + searchResults.length) % searchResults.length);
          } else if (e.key === "Enter") {
            e.preventDefault();
            const picked = searchResults[activeSearchResultIdx] ?? searchResults[0];
            if (picked) handleSelectSearchResult(picked);
          }
        }}
        placeholder={t("settings.searchPlaceholder")}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        className={`w-full ${
          compactDesktop ? "h-8 text-xs pl-8 pr-7 rounded-xl" : "h-9 text-xs pl-8 pr-8 rounded-xl"
        } bg-zinc-50 dark:bg-zinc-950/80 border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-500 focus:outline-none focus:border-zinc-400 dark:focus:border-zinc-600 transition-colors`}
      />
      {settingsSearchQuery && (
        <button
          type="button"
          onClick={() => {
            setSettingsSearchQuery("");
            settingsSearchInputRef.current?.focus();
          }}
          aria-label={t("settings.searchClear")}
          className="absolute right-1.5 top-1/2 -translate-y-1/2 z-[1] w-5 h-5 rounded-md flex items-center justify-center text-zinc-400 hover:text-zinc-700 dark:text-zinc-500 dark:hover:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
        >
          <X size={12} />
        </button>
      )}
    </div>
  );

  const renderSettingsSearchResults = (mobileStyle: boolean) => {
    if (searchResults.length === 0) {
      return (
        <div
          data-testid="settings-search-empty"
          className="p-3 rounded-xl border border-zinc-200/80 dark:border-zinc-800 bg-white/70 dark:bg-zinc-900/60 text-center flex flex-col items-center gap-1.5"
        >
          <p className="text-xs text-zinc-500 dark:text-zinc-400">{t("settings.searchNoMatch")}</p>
          <button
            type="button"
            onClick={() => {
              setSettingsSearchQuery("");
              settingsSearchInputRef.current?.focus();
            }}
            className="text-[11px] font-semibold text-zinc-800 dark:text-zinc-200 underline underline-offset-2 hover:opacity-80 cursor-pointer"
          >
            {t("settings.searchClear")}
          </button>
        </div>
      );
    }

    return (
      <div
        role="listbox"
        aria-label={t("settings.searchAria")}
        className={`flex flex-col ${mobileStyle ? "gap-2" : "gap-1 w-full"}`}
      >
        {searchResults.map((item, idx) => {
          const isHighlighted = idx === activeSearchResultIdx;
          return (
            <button
              key={item.id}
              type="button"
              role="option"
              aria-selected={isHighlighted}
              onMouseEnter={() => setActiveSearchResultIdx(idx)}
              onClick={() => handleSelectSearchResult(item)}
              className={`w-full text-left flex flex-col gap-0.5 rounded-xl transition-colors cursor-pointer ${
                mobileStyle ? "px-3.5 py-2.5 border border-zinc-200 dark:border-zinc-800" : "px-2.5 py-2"
              } ${
                isHighlighted
                  ? "bg-zinc-100 dark:bg-zinc-800 text-zinc-950 dark:text-white"
                  : "bg-transparent hover:bg-zinc-100/80 dark:hover:bg-zinc-800/60 text-zinc-700 dark:text-zinc-300"
              }`}
            >
              <span className="text-xs font-semibold truncate">{item.title}</span>
              <span className="text-[10px] text-zinc-500 dark:text-zinc-400 truncate">
                {item.sectionLabel}
              </span>
            </button>
          );
        })}
      </div>
    );
  };

  const handleThemePick = (next: ThemeMode, e: React.MouseEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const hasPointerCoords = e.clientX !== 0 || e.clientY !== 0;
    onThemeChange(next, {
      x: hasPointerCoords ? e.clientX : rect.left + rect.width / 2,
      y: hasPointerCoords ? e.clientY : rect.top + rect.height / 2,
    });
  };

  const renderAppearanceSection = () => (
    <div className="flex flex-col gap-6">
      {/* Appearance Theme */}
      <div
        data-setting-id="theme"
        className={`flex flex-col gap-3 rounded-2xl ${
          highlightedSettingId === "theme" ? "p-2 -m-2 bg-zinc-100/70 dark:bg-zinc-900/70 ring-2 ring-zinc-900/20 dark:ring-zinc-100/25" : ""
        }`}
      >
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
          <Moon size={14} />
          <span>{t("settings.themeHeading")}</span>
        </div>

        <SegmentedControl<ThemeMode>
          ariaLabel={t("settings.themeHeading")}
          size="md"
          spotlightGlowSize={110}
          value={theme}
          onChange={(next, e) => handleThemePick(next, e)}
          optionClassName="gap-1.5 sm:gap-2 px-2 sm:px-3 min-w-0"
          options={[
            {
              value: "light",
              label: (
                <>
                  <Sun size={15} className="shrink-0" />
                  <span className="truncate">{t("settings.themeLight")}</span>
                </>
              ),
            },
            {
              value: "dark",
              label: (
                <>
                  <Moon size={15} className="shrink-0" />
                  <span className="truncate">{t("settings.themeDark")}</span>
                </>
              ),
            },
            {
              value: "system",
              label: (
                <>
                  <span className="w-3.5 h-3.5 shrink-0 rounded-full border border-current flex items-center justify-center text-[9px] font-bold">
                    A
                  </span>
                  <span className="truncate">{t("settings.themeSystem")}</span>
                </>
              ),
            },
          ]}
        />
        <p className="text-[11px] text-zinc-500 px-1">
          {theme === "system"
            ? t("settings.themeHintSystem")
            : theme === "light"
            ? t("settings.themeHintLight")
            : t("settings.themeHintDark")}
        </p>
      </div>

      {/* Display Language */}
      <div
        data-setting-id="language"
        className={`flex flex-col gap-3 rounded-2xl ${
          highlightedSettingId === "language" ? "p-2 -m-2 bg-zinc-100/70 dark:bg-zinc-900/70 ring-2 ring-zinc-900/20 dark:ring-zinc-100/25" : ""
        }`}
      >
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
          <Languages size={14} />
          <span>{t("settings.langHeading")}</span>
        </div>

        <SegmentedControl<Language>
          ariaLabel={t("settings.langHeading")}
          size="md"
          spotlightGlowSize={130}
          value={lang}
          onChange={(next) => setLang(next)}
          options={[
            { value: "en", label: "English" },
            { value: "vi", label: "Tiếng Việt" },
          ]}
        />
        <p className="text-[11px] text-zinc-500 px-1">{t("settings.langHint")}</p>
      </div>
    </div>
  );

  const renderSecuritySection = (includeInlineDesktopExtras: boolean) => (
    <div className="flex flex-col gap-3">
      {!isMobile && (
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
          <Clock size={14} />
          <span>{t("settings.securityHeading")}</span>
        </div>
      )}

      <div
        data-setting-id="timeout"
        className={`p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex flex-col gap-3 shadow-xs ${highlightRing("timeout")}`}
      >
        <div className="flex flex-col gap-1">
          <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            {t("settings.timeoutTitle")}
          </span>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            {t("settings.timeoutDesc")}
          </p>
        </div>
        <SegmentedControl<number>
          ariaLabel={t("settings.timeoutTitle")}
          size="sm"
          spotlightGlowSize={90}
          value={timeoutSecs}
          onChange={(secs) => void handleSelectTimeout(secs)}
          optionClassName="px-1.5 sm:px-2 min-w-0"
          options={AUTO_LOCK_PRESETS.map((preset) => ({
            value: preset.secs,
            label: <span className="truncate">{t(preset.labelKey)}</span>,
          }))}
        />
      </div>

      <div
        data-setting-id="change-password"
        className={`p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 shadow-xs ${highlightRing("change-password")} ${
          isMobile ? "flex flex-col gap-3" : "flex items-center justify-between gap-4"
        }`}
      >
        <div className="flex flex-col gap-0.5 min-w-0">
          <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            {t("settings.changePwdTitle")}
          </span>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
            {t("settings.changePwdDesc")}
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          size={isMobile ? "md" : "sm"}
          onClick={() => setIsChangePwdOpen(true)}
          className={isMobile ? "w-full" : "shrink-0"}
        >
          <KeyRound size={14} />
          <span>{t("settings.changePwdBtn")}</span>
        </Button>
      </div>

      <div
        data-setting-id="biometric"
        className={`p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex flex-col gap-3 shadow-xs ${highlightRing("biometric")}`}
      >
        <div
          className={
            isMobile ? "flex flex-col gap-3" : "flex items-center justify-between gap-4"
          }
        >
          <div className="flex flex-col gap-0.5 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {t("settings.bioTitle")}
              </span>
              {biometricStatus?.available && (
                <span
                  className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    biometricStatus.enabled
                      ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                      : "bg-zinc-200 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400"
                  }`}
                >
                  {biometricStatus.enabled
                    ? t("settings.bioEnabledBadge")
                    : t("settings.bioDisabledBadge")}
                </span>
              )}
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
              {isMobile ? t("settings.bioDescMobile") : t("settings.bioDesc")}
            </p>
          </div>
          {biometricStatus?.available && !biometricStatus.blocked_by_portable && (
            <Button
              type="button"
              variant="secondary"
              size={isMobile ? "md" : "sm"}
              isLoading={isBioBusy}
              onClick={() => void handleToggleBiometric()}
              icon={<Fingerprint size={14} />}
              className={isMobile ? "w-full" : "shrink-0"}
            >
              <span>
                {biometricStatus.enabled
                  ? t("settings.bioDisableBtn")
                  : t("settings.bioEnableBtn")}
              </span>
            </Button>
          )}
        </div>
        {biometricStatus?.blocked_by_portable ? (
          <div className="border-t border-zinc-200/80 dark:border-zinc-800/80 pt-2.5 flex items-start gap-2 text-[11px] text-zinc-600 dark:text-zinc-400 leading-relaxed">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0 mt-1.5" />
            <p>{t("settings.bioPortableNote")}</p>
          </div>
        ) : (
          biometricStatus &&
          !biometricStatus.available && (
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 bg-zinc-100 dark:bg-zinc-950/70 border border-zinc-200 dark:border-zinc-800 rounded-xl px-3 py-2 leading-relaxed">
              {isMobile ? t("settings.bioUnavailableNoteMobile") : t("settings.bioUnavailableNote")}
            </p>
          )
        )}
      </div>

      <div
        data-setting-id="recovery"
        className={`p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex flex-col gap-3 shadow-xs ${highlightRing("recovery")}`}
      >
        <div
          className={
            isMobile ? "flex flex-col gap-3" : "flex items-center justify-between gap-4"
          }
        >
          <div className="flex flex-col gap-0.5 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {t("recovery.cardTitle")}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-medium border border-zinc-200 dark:border-zinc-700/80 bg-zinc-100 dark:bg-zinc-800/80 text-zinc-700 dark:text-zinc-300">
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    recoveryStatus?.enabled
                      ? "bg-emerald-500"
                      : "bg-zinc-400 dark:bg-zinc-500"
                  }`}
                />
                <span>
                  {recoveryStatus?.enabled
                    ? t("recovery.statusEnabled", { hint: recoveryStatus.hint ?? "----" })
                    : t("recovery.statusDisabled")}
                </span>
              </span>
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
              {t("recovery.cardDesc")}
            </p>
          </div>
          <div className={isMobile ? "flex flex-col gap-2" : "flex items-center gap-2 shrink-0"}>
            <Button
              type="button"
              variant="secondary"
              size={isMobile ? "md" : "sm"}
              isLoading={isRecoveryBusy}
              onClick={() => {
                if (recoveryStatus?.enabled) {
                  setRecoveryConfirmAction("regenerate");
                } else {
                  void handleGenerateRecoveryKey();
                }
              }}
              icon={<Shield size={14} />}
              className={isMobile ? "w-full" : ""}
            >
              <span>
                {recoveryStatus?.enabled ? t("recovery.regenerateBtn") : t("recovery.generateBtn")}
              </span>
            </Button>
            {recoveryStatus?.enabled && (
              <Button
                type="button"
                variant="secondary"
                size={isMobile ? "md" : "sm"}
                disabled={isRecoveryBusy}
                onClick={() => setRecoveryConfirmAction("revoke")}
                className={`text-red-600 dark:text-red-400 hover:bg-red-500/10 ${
                  isMobile ? "w-full" : ""
                }`}
              >
                <span>{t("recovery.revokeBtn")}</span>
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Physical Security Keys (Desktop Windows 10/11) */}
      {(!isMobile || hwKeyStatus?.available) && (
        <div
          data-setting-id="hardware-key"
          className={`p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 shadow-xs ${highlightRing("hardware-key")} ${
            isMobile
              ? "flex flex-col gap-3"
              : "flex flex-col sm:flex-row sm:items-center justify-between gap-4"
          }`}
        >
          <div className="flex-1 min-w-0 flex flex-col gap-2">
            <div className="flex flex-col gap-0.5 min-w-0">
              <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {t("hwkey.title")}
              </span>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                {hwKeyStatus?.available ? t("hwkey.desc") : t("hwkey.unavailable")}
              </p>
            </div>

            {hwKeyStatus?.available &&
              (hwKeys.length === 0 ? (
                <p className="text-xs text-zinc-400 dark:text-zinc-500">{t("hwkey.empty")}</p>
              ) : (
                <div className="flex flex-col divide-y divide-zinc-200/80 dark:divide-zinc-800/80 border-t border-zinc-200/80 dark:border-zinc-800/80 pt-1">
                  {hwKeys.map((k) => (
                    <div key={k.id} className="py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-zinc-900 dark:text-zinc-100 truncate">
                          {k.label}
                        </div>
                        <div className="text-[11px] text-zinc-400 dark:text-zinc-500">
                          {new Date(k.created_at * 1000).toLocaleDateString()}
                        </div>
                      </div>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={isHwKeyBusy}
                        onClick={async () => {
                          setIsHwKeyBusy(true);
                          try {
                            await removeHardwareKey(k.id);
                            setHwKeys((prev) => prev.filter((item) => item.id !== k.id));
                            onNotify?.(t("hwkey.removedToast"), "info");
                          } catch (err) {
                            onNotify?.(getErrorMessage(err, t("lock.hardwareKeyFailed")), "error");
                          } finally {
                            setIsHwKeyBusy(false);
                          }
                        }}
                        className="text-red-600 dark:text-red-400 hover:bg-red-500/10 shrink-0"
                      >
                        {t("hwkey.removeBtn")}
                      </Button>
                    </div>
                  ))}
                </div>
              ))}
          </div>

          {hwKeyStatus?.available && (
            <Button
              type="button"
              variant="secondary"
              size={isMobile ? "md" : "sm"}
              onClick={() => {
                setHwKeyLabel("");
                setHwKeyMasterPwd("");
                setIsHwKeyModalOpen(true);
              }}
              icon={<KeyRound size={14} />}
              className={isMobile ? "w-full shrink-0" : "shrink-0"}
            >
              <span>{t("hwkey.addBtn")}</span>
            </Button>
          )}
        </div>
      )}

      {includeInlineDesktopExtras && autofillStatus?.supported && renderAutofillCard()}
    </div>
  );

  const renderDesktopIntegrationSection = () => (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
        <Monitor size={14} />
        <span>{t("settings.menuDesktop")}</span>
      </div>

      <div
        data-setting-id="tray"
        className={`p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-4 shadow-xs ${highlightRing("tray")}`}
      >
        <div className="flex flex-col gap-0.5 min-w-0">
          <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            {t("tray.toggleLabel")}
          </span>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
            {t("tray.cardDesc")}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={minimizeToTray}
          aria-label={t("tray.toggleLabel")}
          disabled={isTrayBusy}
          onClick={() => void handleToggleTray()}
          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:opacity-50 ${
            minimizeToTray
              ? "bg-zinc-900 dark:bg-zinc-100"
              : "bg-zinc-200 dark:bg-zinc-700"
          }`}
        >
          <span
            className={`inline-block h-4 w-4 transform rounded-full bg-white dark:bg-zinc-950 transition-transform ${
              minimizeToTray ? "translate-x-6" : "translate-x-1"
            }`}
          />
        </button>
      </div>

      {autoStartStatus?.supported && (
        <div
          data-setting-id="auto-start"
          className={`p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex flex-col gap-2.5 shadow-xs ${highlightRing("auto-start")}`}
        >
          <div className="flex items-center justify-between gap-4">
            <div className="flex flex-col gap-0.5 min-w-0">
              <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {t("autostart.toggleLabel")}
              </span>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                {t("autostart.cardDesc")}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={autoStartStatus.enabled}
              aria-label={t("autostart.toggleLabel")}
              disabled={isAutoStartBusy}
              onClick={() => void handleToggleAutoStart()}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:opacity-50 ${
                autoStartStatus.enabled
                  ? "bg-zinc-900 dark:bg-zinc-100"
                  : "bg-zinc-200 dark:bg-zinc-700"
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white dark:bg-zinc-950 transition-transform ${
                  autoStartStatus.enabled ? "translate-x-6" : "translate-x-1"
                }`}
              />
            </button>
          </div>
          {autoStartStatus.is_portable && (
            <div className="border-t border-zinc-200/80 dark:border-zinc-800/80 pt-2.5 flex items-start gap-2 text-[11px] text-zinc-600 dark:text-zinc-400 leading-relaxed">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0 mt-1.5" />
              <p>{t("autostart.portableNote")}</p>
            </div>
          )}
        </div>
      )}

      {extStatus?.supported && (
        <div
          data-setting-id="browser-extension"
          className={`p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex flex-col gap-3 shadow-xs ${highlightRing("browser-extension")}`}
        >
          <div className="flex flex-col gap-0.5">
            <div className="flex items-center gap-2 flex-wrap">
              <Globe size={14} className="text-zinc-500 dark:text-zinc-400" />
              <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {t("ext.cardTitle")}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-medium border border-zinc-200 dark:border-zinc-700/80 bg-zinc-100 dark:bg-zinc-800/80 text-zinc-700 dark:text-zinc-300">
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    extStatus.registered
                      ? "bg-emerald-500"
                      : "bg-zinc-400 dark:bg-zinc-500"
                  }`}
                />
                <span>
                  {extStatus.registered ? t("ext.statusRegistered") : t("ext.statusUnregistered")}
                </span>
              </span>
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
              {t("ext.cardDesc")}
            </p>
          </div>

          {extStatus.is_portable && (
            <div className="border-t border-zinc-200/80 dark:border-zinc-800/80 pt-2.5 flex items-start gap-2 text-[11px] text-zinc-600 dark:text-zinc-400 leading-relaxed">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0 mt-1.5" />
              <p>{t("ext.portableNote")}</p>
            </div>
          )}

          {extStatus.registered ? (
            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <div className="flex-1 min-w-0 h-9 px-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950/60 flex items-center">
                <span className="font-mono text-xs text-zinc-700 dark:text-zinc-300 truncate select-all">
                  {extStatus.extension_id || extIdInput}
                </span>
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                isLoading={isExtBusy}
                onClick={() => void handleUnregisterExtension()}
                className="shrink-0 text-red-600 dark:text-red-400 hover:bg-red-500/10"
              >
                {t("ext.unregisterBtn")}
              </Button>
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <div className="flex-1 min-w-0">
                <Input
                  value={extIdInput}
                  onChange={(e) => setExtIdInput(e.target.value)}
                  placeholder={t("ext.idPlaceholder")}
                  aria-label={t("ext.idLabel")}
                  className="font-mono text-xs"
                />
              </div>
              <Button
                type="button"
                variant="primary"
                size="sm"
                isLoading={isExtBusy}
                onClick={() => void handleRegisterExtension()}
                className="shrink-0"
              >
                {t("ext.registerBtn")}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );

  const renderAutofillCard = () => (
    <div
      data-setting-id="autofill"
      className={`p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 shadow-xs ${highlightRing("autofill")} ${
        isMobile ? "flex flex-col gap-3" : "flex items-center justify-between gap-4"
      }`}
    >
      <div className="flex flex-col gap-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            {t("settings.autofillTitle")}
          </span>
          {autofillStatus && (
            <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10px] font-semibold bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 border border-zinc-200/80 dark:border-zinc-700/80">
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  autofillStatus.enabled ? "bg-emerald-500" : "bg-zinc-400 dark:bg-zinc-500"
                }`}
              />
              <span>
                {autofillStatus.enabled
                  ? t("settings.autofillEnabledBadge")
                  : t("settings.autofillDisabledBadge")}
              </span>
            </span>
          )}
        </div>
        <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
          {t("settings.autofillDesc")}
        </p>
      </div>
      <Button
        type="button"
        variant={autofillStatus?.enabled ? "secondary" : "primary"}
        size={isMobile ? "md" : "sm"}
        onClick={() => void handleOpenAutofillSettings()}
        className={isMobile ? "w-full" : "shrink-0"}
      >
        <Smartphone size={14} />
        <span>{t("settings.autofillOpenBtn")}</span>
      </Button>
    </div>
  );

  const renderHealthCard = () => (
    <div
      className={`p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 shadow-xs ${
        isMobile ? "flex flex-col gap-3" : "flex items-center justify-between gap-4"
      }`}
    >
      <div className="flex flex-col gap-0.5 min-w-0">
        <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
          {t("settings.healthTitle")}
        </span>
        <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
          {t("settings.healthDesc")}
        </p>
      </div>
      <Button
        type="button"
        variant="secondary"
        size={isMobile ? "md" : "sm"}
        onClick={onOpenSecurityAudit}
        className={isMobile ? "w-full" : "shrink-0"}
      >
        <ShieldAlert size={14} />
        <span>{t("settings.healthBtn")}</span>
      </Button>
    </div>
  );

  const renderSyncSection = () => (
    <div className="flex flex-col gap-3">
      {!isMobile && (
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
          <Cloud size={14} />
          <span>{t("sync.settingsHeading")}</span>
        </div>
      )}

      <div
        data-setting-id="sync"
        className={`p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 shadow-xs ${highlightRing("sync")} ${
          !effectiveSyncStatus?.configured && !isMobile
            ? "flex items-center justify-between gap-4"
            : "flex flex-col gap-3"
        }`}
      >
        <div className="flex flex-col gap-1 min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              {t("sync.cardTitle")}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10px] font-semibold bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 border border-zinc-200/80 dark:border-zinc-700/80">
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  effectiveSyncing
                    ? "bg-sky-500"
                    : effectiveSyncStatus?.last_error
                    ? "bg-rose-500"
                    : effectiveSyncStatus?.configured
                    ? "bg-emerald-500"
                    : "bg-zinc-400 dark:bg-zinc-500"
                }`}
              />
              <span>
                {effectiveSyncing
                  ? t("sync.statusSyncing")
                  : effectiveSyncStatus?.last_error
                  ? t("sync.statusError")
                  : effectiveSyncStatus?.configured
                  ? t("sync.statusConnected")
                  : t("sync.statusDisconnected")}
              </span>
            </span>
          </div>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
            {t("sync.cardDesc")}
          </p>
        </div>

        {effectiveSyncStatus?.configured && (
          <div className="pt-2.5 border-t border-zinc-200/80 dark:border-zinc-800/80 flex items-start gap-3 text-xs">
            <div
              data-testid="sync-provider-icon-badge"
              className="w-9 h-9 rounded-xl bg-zinc-50 dark:bg-zinc-950/70 border border-zinc-200/80 dark:border-zinc-800 flex items-center justify-center shrink-0 mt-0.5"
            >
              <SyncProviderIcon providerType={effectiveSyncStatus.provider_type} size={18} />
            </div>
            <div className="flex-1 min-w-0 flex flex-col gap-0.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                  {syncProviderName(effectiveSyncStatus.provider_type)}
                </span>
                {effectiveSyncStatus.pending_changes > 0 && (
                  <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400 shrink-0">
                    {t("sync.pendingCount", { count: effectiveSyncStatus.pending_changes })}
                  </span>
                )}
              </div>
              {effectiveSyncStatus.provider_label && (
                <span className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate font-mono">
                  {effectiveSyncStatus.provider_label}
                </span>
              )}
              <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                {effectiveSyncStatus.last_synced_at
                  ? t("sync.lastSynced", {
                      time: new Date(effectiveSyncStatus.last_synced_at * 1000).toLocaleString(),
                    })
                  : t("sync.neverSynced")}
              </span>
            </div>
          </div>
        )}

        {effectiveSyncStatus?.last_error && (
          <div className="border-y border-zinc-200/80 dark:border-zinc-800/80 py-2 flex items-start gap-2 text-[11px] text-zinc-700 dark:text-zinc-300 break-words">
            <span className="w-1.5 h-1.5 rounded-full bg-rose-500 shrink-0 mt-1.5" />
            <span>{effectiveSyncStatus.last_error}</span>
          </div>
        )}

        <div
          className={
            isMobile
              ? "flex flex-col gap-2 pt-0.5"
              : !effectiveSyncStatus?.configured
              ? "shrink-0"
              : "flex flex-wrap items-center gap-2 pt-0.5"
          }
        >
          {effectiveSyncStatus?.configured && (
            <Button
              type="button"
              variant="primary"
              size={isMobile ? "md" : "sm"}
              isLoading={effectiveSyncing}
              onClick={() => void handleTriggerSync()}
              icon={<RefreshCw size={14} />}
              className={isMobile ? "w-full" : ""}
            >
              <span>{t("sync.syncNowBtn")}</span>
            </Button>
          )}
          <Button
            type="button"
            variant={effectiveSyncStatus?.configured ? "secondary" : "primary"}
            size={isMobile ? "md" : "sm"}
            onClick={() => setIsSyncModalOpen(true)}
            className={isMobile ? "w-full" : ""}
          >
            <Cloud size={14} />
            <span>
              {effectiveSyncStatus?.configured ? t("sync.switchBtn") : t("sync.configureBtn")}
            </span>
          </Button>
          {effectiveSyncStatus?.configured && (
            <>
              <Button
                type="button"
                variant="secondary"
                size={isMobile ? "md" : "sm"}
                disabled={effectiveSyncing}
                onClick={() => setIsDisconnectConfirmOpen(true)}
                className={isMobile ? "w-full" : ""}
              >
                <Unplug size={14} />
                <span>{t("sync.disconnectBtn")}</span>
              </Button>
              <Button
                type="button"
                variant="danger"
                size={isMobile ? "md" : "sm"}
                disabled={effectiveSyncing}
                onClick={() => setIsDeleteCloudOpen(true)}
                icon={<Trash2 size={14} />}
                className={isMobile ? "w-full mt-1" : "sm:ml-auto"}
              >
                <span>{t("sync.deleteCloudBtn")}</span>
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );

  const renderDataSection = (includeHealthOnMobile: boolean) => (
    <div className="flex flex-col gap-3">
      {!isMobile && (
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
          <DatabaseBackup size={14} />
          <span>{t("settings.dataHeading")}</span>
        </div>
      )}

      <div
        data-setting-id="backup"
        className={`p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 shadow-xs ${highlightRing("backup")} ${
          isMobile ? "flex flex-col gap-3" : "flex items-center justify-between gap-4"
        }`}
      >
        <div className="flex flex-col gap-0.5 min-w-0">
          <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            {t("settings.backupExportTitle")}
          </span>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
            {t("settings.backupExportDesc")}
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          size={isMobile ? "md" : "sm"}
          onClick={() => setIsBackupModalOpen(true)}
          className={isMobile ? "w-full" : "shrink-0"}
        >
          <DatabaseBackup size={14} />
          <span>{t("settings.backupManageBtn")}</span>
        </Button>
      </div>

      <div
        data-setting-id="delete-vault"
        className={`p-5 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex shadow-xs ${highlightRing("delete-vault")} ${
          isMobile
            ? "flex-col items-stretch gap-4"
            : "items-center justify-between gap-4"
        }`}
      >
        <div className="min-w-0">
          <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            {t("settings.deleteVaultTitle")}
          </h4>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 leading-relaxed">
            {t("settings.deleteVaultDesc")}
          </p>
        </div>
        <Button
          type="button"
          variant="danger"
          size={isMobile ? "md" : "sm"}
          onClick={() => setIsDeleteVaultOpen(true)}
          icon={<Trash2 size={14} />}
          className={isMobile ? "w-full" : "shrink-0"}
        >
          <span>{t("settings.deleteVaultBtn")}</span>
        </Button>
      </div>

      {includeHealthOnMobile && onOpenSecurityAudit && renderHealthCard()}
    </div>
  );

  const renderAboutSection = () => (
    <div className="flex flex-col gap-3">
      {!isMobile && (
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
          <Info size={14} />
          <span>{t("settings.aboutHeading")}</span>
        </div>
      )}

      <div
        data-setting-id="about"
        className={`p-5 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex flex-col gap-4 shadow-xs ${highlightRing("about")}`}
      >
        <div className="flex items-center gap-3.5">
          <img
            src={logoBlack}
            alt="PassVisor"
            draggable={false}
            className="w-11 h-11 block dark:hidden object-contain translate-x-0.5 shrink-0 select-none pointer-events-none"
          />
          <img
            src={logoWhite}
            alt="PassVisor"
            draggable={false}
            className="w-11 h-11 hidden dark:block object-contain translate-x-0.5 shrink-0 select-none pointer-events-none"
          />
          <div>
            <h4 className="text-base font-bold tracking-tight text-zinc-950 dark:text-white">
              PassVisor
            </h4>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {t("app.tagline")}
            </p>
          </div>
        </div>

        <div className="divide-y divide-zinc-200/80 dark:divide-zinc-800/80 border-t border-zinc-200/80 dark:border-zinc-800/80 text-xs">
          <div className="py-2.5 flex items-center justify-between gap-4">
            <span className="text-zinc-500 dark:text-zinc-400">{t("settings.versionLabel")}</span>
            <span className="font-mono font-medium text-zinc-800 dark:text-zinc-200">{__APP_VERSION__}</span>
          </div>
          <div className="py-2.5 flex items-center justify-between gap-4">
            <span className="text-zinc-500 dark:text-zinc-400">{t("settings.devBy")}</span>
            <span className="font-medium text-zinc-800 dark:text-zinc-200 text-right">MinkWungNe Studio</span>
          </div>
          <div className="py-2.5 flex items-center justify-between gap-4">
            <span className="text-zinc-500 dark:text-zinc-400">{t("settings.cryptoLabel")}</span>
            <span className="font-mono text-zinc-700 dark:text-zinc-300 text-right">XChaCha20-Poly1305 • Argon2id</span>
          </div>
          <div className="py-2.5 flex items-center justify-between gap-4">
            <span className="text-zinc-500 dark:text-zinc-400">{t("settings.licenseLabel")}</span>
            <span className="font-medium text-zinc-700 dark:text-zinc-300 text-right">{t("settings.licenseValue")}</span>
          </div>
          <div className="pt-2.5 flex items-center justify-between gap-4">
            <span className="text-zinc-500 dark:text-zinc-400">{t("settings.privacyPolicy")}</span>
            <button
              type="button"
              onClick={async () => {
                const url =
                  lang === "vi"
                    ? "https://passvisor.github.io/vi/privacy"
                    : "https://passvisor.github.io/privacy";
                try {
                  if (isTauri()) {
                    await openUrl(url);
                  } else {
                    window.open(url, "_blank", "noopener,noreferrer");
                  }
                } catch {
                  window.open(url, "_blank", "noopener,noreferrer");
                }
              }}
              className="inline-flex items-center gap-1.5 font-medium text-zinc-900 dark:text-zinc-100 hover:underline cursor-pointer"
            >
              <span>{t("settings.viewOnline")}</span>
              <ExternalLink size={12} />
            </button>
          </div>
        </div>
      </div>

      {/* Software Updates card */}
      <div className="p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex flex-col gap-3 shadow-xs">
        <div className="flex items-center justify-between gap-4">
          <div className="flex flex-col gap-0.5 min-w-0">
            <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              {t("updater.autoCheckTitle")}
            </span>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
              {t("updater.autoCheckDesc")}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={autoCheckUpdates}
            aria-label={t("updater.autoCheckTitle")}
            onClick={() => {
              const next = !autoCheckUpdates;
              setAutoCheckUpdatesState(next);
              setAutoCheckUpdates(next);
            }}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
              autoCheckUpdates
                ? "bg-zinc-900 dark:bg-zinc-100"
                : "bg-zinc-200 dark:bg-zinc-700"
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white dark:bg-zinc-950 transition-transform ${
                autoCheckUpdates ? "translate-x-6" : "translate-x-1"
              }`}
            />
          </button>
        </div>

        <div
          data-setting-id="updates"
          className={`pt-2.5 border-t border-zinc-200/80 dark:border-zinc-800/80 flex items-center justify-between gap-3 rounded-lg ${
            highlightedSettingId === "updates" ? "px-2 py-1.5 -mx-2 bg-zinc-100 dark:bg-zinc-800/80" : ""
          }`}
        >
          <span className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
            {t("updater.sectionTitle")}
          </span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            isLoading={isCheckingUpdate}
            icon={<RefreshCw size={13} />}
            onClick={async () => {
              if (updateCheckRef.current || isCheckingUpdate) return;
              const now = Date.now();
              if (now - lastUpdateCheckAtRef.current < 5000) return;
              lastUpdateCheckAtRef.current = now;
              if (hasAndroidPlayUpdater()) {
                triggerAndroidPlayUpdateCheck(true);
                return;
              }
              updateCheckRef.current = true;
              setIsCheckingUpdate(true);
              try {
                const info = await checkAppUpdate();
                if (info.available) {
                  setFoundUpdate(info);
                } else {
                  onNotify?.(t("updater.upToDateToast"), "info");
                }
              } catch {
                onNotify?.(t("updater.errCheckFailed"), "error");
              } finally {
                updateCheckRef.current = false;
                setIsCheckingUpdate(false);
              }
            }}
          >
            <span>{isCheckingUpdate ? t("updater.checkingBtn") : t("updater.checkNowBtn")}</span>
          </Button>
        </div>
      </div>
    </div>
  );

  const mobileMenuItems: Array<{
    id: MobileSettingsSection;
    title: string;
    subtitle: string;
    icon: React.ComponentType<{ size?: number; className?: string }>;
    badge?: { text: string; tone: "emerald" | "rose" | "sky" | "neutral" };
  }> = [
    {
      id: "appearance",
      title: t("settings.menuAppearance"),
      subtitle: `${themeSummary} • ${langSummary}`,
      icon: Sun,
    },
    {
      id: "security",
      title: t("settings.menuSecurity"),
      subtitle: biometricStatus?.available
        ? `${t("settings.timeoutTitle")} ${timeoutSummary} · ${
            biometricStatus.enabled ? t("settings.bioSummaryOn") : t("settings.bioSummaryOff")
          }`
        : `${t("settings.timeoutTitle")} ${timeoutSummary}`,
      icon: Fingerprint,
    },
    ...(autofillStatus?.supported
      ? [
          {
            id: "autofill" as MobileSettingsSection,
            title: t("settings.menuAutofill"),
            subtitle: autofillStatus.enabled
              ? t("settings.autofillEnabledBadge")
              : t("settings.autofillDisabledBadge"),
            icon: Smartphone,
            badge: {
              text: autofillStatus.enabled
                ? t("settings.autofillEnabledBadge")
                : t("settings.autofillDisabledBadge"),
              tone: autofillStatus.enabled ? ("emerald" as const) : ("neutral" as const),
            },
          },
        ]
      : []),
    {
      id: "sync",
      title: t("settings.menuSync"),
      subtitle: effectiveSyncStatus?.configured
        ? syncProviderName(effectiveSyncStatus.provider_type)
        : t("sync.cardTitle"),
      icon: effectiveSyncStatus?.configured
        ? ({ size = 17, className = "" }) => (
            <SyncProviderIcon
              providerType={effectiveSyncStatus.provider_type}
              size={size}
              className={className}
            />
          )
        : Cloud,
      badge: {
        text: effectiveSyncing
          ? t("sync.statusSyncing")
          : effectiveSyncStatus?.last_error
          ? t("sync.statusError")
          : effectiveSyncStatus?.configured
          ? t("sync.statusConnected")
          : t("sync.statusDisconnected"),
        tone: effectiveSyncing
          ? "sky"
          : effectiveSyncStatus?.last_error
          ? "rose"
          : effectiveSyncStatus?.configured
          ? "emerald"
          : "neutral",
      },
    },
    {
      id: "data",
      title: t("settings.menuDataHealth"),
      subtitle: t("settings.menuDataHealthDesc"),
      icon: DatabaseBackup,
    },
    {
      id: "about",
      title: t("settings.menuAbout"),
      subtitle: `v${__APP_VERSION__}`,
      icon: Info,
    },
  ];

  const desktopNavItems: Array<{
    id: DesktopSettingsSection;
    label: string;
    icon: React.ComponentType<{ size?: number; className?: string }>;
  }> = [
    { id: "appearance", label: t("settings.menuAppearance"), icon: Sun },
    { id: "security", label: t("settings.menuSecurity"), icon: Fingerprint },
    { id: "desktop", label: t("settings.menuDesktop"), icon: Monitor },
    { id: "sync", label: t("settings.menuSync"), icon: Cloud },
    { id: "data", label: t("settings.dataHeading"), icon: DatabaseBackup },
    { id: "about", label: t("settings.menuAbout"), icon: Info },
  ];

  const badgeDotClass = (tone: "emerald" | "rose" | "sky" | "neutral") => {
    switch (tone) {
      case "emerald":
        return "bg-emerald-500";
      case "rose":
        return "bg-rose-500";
      case "sky":
        return "bg-sky-500";
      case "neutral":
        return "bg-zinc-400 dark:bg-zinc-500";
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-zinc-50 dark:bg-zinc-950 text-left transition-colors duration-150">
      {/* Top Header (Desktop only; mirrors the 2-column grid so Search aligns with the cards' primary scan axis) */}
      {!isMobile && (
        <header className="relative z-30 h-[60px] shrink-0 px-6 border-b border-zinc-200 dark:border-zinc-800 bg-white/80 dark:bg-zinc-900/75 flex items-center">
          <div className="max-w-4xl w-full mx-auto flex items-center gap-6">
            <h1 className="md:w-[196px] shrink-0 text-base font-bold tracking-tight text-zinc-900 dark:text-white truncate">
              {t("settings.title")}
            </h1>
            <div ref={desktopSearchBoxRef} className="relative flex-1 max-w-sm">
              {renderSettingsSearchInput(true)}
              {hasSettingsSearch && (
                <div className="absolute inset-x-0 top-[calc(100%+6px)] z-50 w-full rounded-2xl overflow-hidden bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700/90 shadow-2xl animate-pop-in">
                  <div className="max-h-72 overflow-y-auto overscroll-y-contain p-1.5 scrollbar-compact">
                    {renderSettingsSearchResults(false)}
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>
      )}

      <div className="relative flex-1 min-h-0 overflow-hidden">
        <RubberBandGlowBars axis="y" startRef={startGlowRef} endRef={endGlowRef} />

        <div
          ref={scrollRef}
          {...handlers}
          className="h-full overflow-y-auto overscroll-y-contain"
        >
          <div
            ref={innerRef}
            className="flex flex-col transition-transform duration-150 ease-out will-change-transform"
          >

          {isMobile ? (
            activeMobileSection === null ? (
              /* Mobile Level 1: Search pinned at top, followed by Security Audit + Settings Menu */
              <div className="p-4 pb-8 flex flex-col gap-2.5 max-w-2xl">
                {renderSettingsSearchInput(false)}

                {hasSettingsSearch ? (
                  renderSettingsSearchResults(true)
                ) : (
                  <>
                {onOpenSecurityAudit && (
                  <button
                    type="button"
                    onClick={onOpenSecurityAudit}
                    className="w-full p-3.5 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3 text-left shadow-xs active:scale-[0.99] transition-transform cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <div className="w-9 h-9 rounded-xl bg-zinc-100 dark:bg-zinc-800 border border-zinc-200/80 dark:border-zinc-700/80 flex items-center justify-center text-zinc-700 dark:text-zinc-200 shrink-0">
                        <ShieldAlert size={17} />
                      </div>
                      <div className="flex flex-col min-w-0 flex-1">
                        <span className="text-sm font-semibold text-zinc-950 dark:text-white truncate">
                          {t("health.title")}
                        </span>
                        <span className="text-xs text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                          {t("health.subtitle")}
                        </span>
                      </div>
                    </div>
                    <ChevronRight size={16} className="text-zinc-400 dark:text-zinc-500 shrink-0" />
                  </button>
                )}

                {mobileMenuItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActiveMobileSection(item.id)}
                      className="w-full p-3.5 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3 text-left shadow-xs active:scale-[0.99] transition-transform cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div className="w-9 h-9 rounded-xl bg-zinc-100 dark:bg-zinc-800 border border-zinc-200/80 dark:border-zinc-700/80 flex items-center justify-center text-zinc-700 dark:text-zinc-200 shrink-0">
                          <Icon size={17} />
                        </div>
                        <div className="flex flex-col min-w-0 flex-1">
                          <span className="text-sm font-semibold text-zinc-950 dark:text-white truncate">
                            {item.title}
                          </span>
                          <span className="text-xs text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                            {item.subtitle}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {item.badge && (
                          <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10px] font-semibold bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 border border-zinc-200/80 dark:border-zinc-700/80">
                            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${badgeDotClass(item.badge.tone)}`} />
                            <span>{item.badge.text}</span>
                          </span>
                        )}
                        <ChevronRight size={16} className="text-zinc-400 dark:text-zinc-500" />
                      </div>
                    </button>
                  );
                })}
                  </>
                )}
              </div>
            ) : (
              /* Mobile Level 2: Dedicated Sub-Page per Section */
              <div className="p-4 pb-10 flex flex-col gap-6 max-w-2xl animate-view-fade">
                {activeMobileSection === "appearance" && renderAppearanceSection()}
                {activeMobileSection === "security" && renderSecuritySection(false)}
                {activeMobileSection === "autofill" && autofillStatus?.supported && (
                  <div className="flex flex-col gap-3">{renderAutofillCard()}</div>
                )}
                {activeMobileSection === "sync" && renderSyncSection()}
                {activeMobileSection === "data" && renderDataSection(false)}
                {activeMobileSection === "about" && renderAboutSection()}
              </div>
            )
          ) : (
            /* Desktop 2-Column Section Layout (stays 2-column even at half-screen desktop widths >= 768px) */
            <div className="px-6 py-5 sm:py-6 pb-10">
              <div className="max-w-4xl w-full mx-auto flex flex-col md:flex-row items-start gap-6">
              <nav
                aria-label={t("settings.title")}
                className="w-full md:w-[196px] shrink-0 md:sticky md:top-6 flex flex-wrap md:flex-col gap-1.5 md:gap-1"
              >
                {desktopNavItems.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeDesktopSection === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveDesktopSection(item.id);
                        scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
                      }}
                      aria-current={isActive ? "page" : undefined}
                      className={`spotlight-card relative flex items-center gap-2.5 h-9 px-3 rounded-xl text-xs font-medium border transition-colors whitespace-nowrap shrink-0 md:w-full cursor-pointer ${
                        isActive
                          ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white border-zinc-200 dark:border-zinc-700 shadow-xs"
                          : "bg-transparent border-transparent text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 hover:bg-zinc-200/60 dark:hover:bg-zinc-900"
                      }`}
                    >
                      <SpotlightBorder radius={12} glowSize={120} />
                      <Icon
                        size={15}
                        className={`shrink-0 ${
                          isActive
                            ? "text-zinc-950 dark:text-white"
                            : "text-zinc-500 dark:text-zinc-400"
                        }`}
                      />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </nav>

              <div className="flex-1 min-w-0 w-full flex flex-col gap-6">
                {activeDesktopSection === "appearance" && renderAppearanceSection()}
                {activeDesktopSection === "security" && renderSecuritySection(true)}
                {activeDesktopSection === "desktop" && renderDesktopIntegrationSection()}
                {activeDesktopSection === "sync" && renderSyncSection()}
                {activeDesktopSection === "data" && renderDataSection(false)}
                {activeDesktopSection === "about" && renderAboutSection()}
              </div>
              </div>
            </div>
          )}
        </div>
        </div>
      </div>

      <ChangePasswordModal
        isOpen={isChangePwdOpen}
        onClose={() => setIsChangePwdOpen(false)}
        onSuccess={() => {
          onNotify?.(t("settings.changePwdSuccess"), "info");
          void onVaultChanged?.();
          void getBiometricStatus()
            .then((bio) => setBiometricStatus(bio))
            .catch(() => {});
          void getRecoveryKeyStatus()
            .then((rk) => setRecoveryStatus(rk))
            .catch(() => {});
        }}
      />

      <Modal
        isOpen={isHwKeyModalOpen}
        onClose={() => {
          if (!isHwKeyBusy) {
            setIsHwKeyModalOpen(false);
            setHwKeyMasterPwd("");
            setHwKeyError(null);
          }
        }}
        title={t("hwkey.modalTitle")}
        maxWidth="sm"
        variant="security"
        dismissible={!isHwKeyBusy}
        footer={
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={isHwKeyBusy}
              onClick={() => {
                setIsHwKeyModalOpen(false);
                setHwKeyMasterPwd("");
                setHwKeyError(null);
              }}
            >
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              form={hwKeyFormId}
              variant="primary"
              size="sm"
              isLoading={isHwKeyBusy}
              disabled={!hwKeyLabel.trim() || !hwKeyMasterPwd}
              icon={<KeyRound size={13} />}
            >
              <span>{t("hwkey.submitBtn")}</span>
            </Button>
          </div>
        }
      >
        <form
          id={hwKeyFormId}
          onSubmit={async (e) => {
            e.preventDefault();
            if (!hwKeyLabel.trim() || !hwKeyMasterPwd) return;
            setHwKeyError(null);
            setIsHwKeyBusy(true);
            const pwd = hwKeyMasterPwd;
            setHwKeyMasterPwd("");
            try {
              const created = await registerHardwareKey(pwd, hwKeyLabel.trim());
              setHwKeys((prev) => [...prev, created]);
              setIsHwKeyModalOpen(false);
              setHwKeyError(null);
              onNotify?.(t("hwkey.registeredToast"), "info");
            } catch (err) {
              const msg = getErrorMessage(err, t("lock.hardwareKeyFailed"));
              setHwKeyError(msg);
              onNotify?.(msg, "error");
            } finally {
              setIsHwKeyBusy(false);
            }
          }}
          className="flex flex-col gap-3.5 text-left"
        >
          <Input
            label={t("hwkey.labelInput")}
            value={hwKeyLabel}
            onChange={(e) => {
              setHwKeyLabel(e.target.value);
              if (hwKeyError) setHwKeyError(null);
            }}
            placeholder={t("hwkey.labelPlaceholder")}
            disabled={isHwKeyBusy}
            autoFocus
          />
          <Input
            label={t("hwkey.passwordLabel")}
            isPassword
            value={hwKeyMasterPwd}
            onChange={(e) => {
              setHwKeyMasterPwd(e.target.value);
              if (hwKeyError) setHwKeyError(null);
            }}
            placeholder="••••••••••••"
            disabled={isHwKeyBusy}
          />
          <FormErrorSlot error={hwKeyError} />
        </form>
      </Modal>

      <Modal
        isOpen={Boolean(generatedKey)}
        onClose={() => {
          if (recoveryAckChecked) {
            setGeneratedKey(null);
            setRecoveryAckChecked(false);
            setHasCopiedRecovery(false);
            setHasDownloadedRecovery(false);
          }
        }}
        title={t("recovery.modalTitle")}
        maxWidth="md"
        variant="security"
        dismissible={recoveryAckChecked}
        ariaDescribedBy={recoveryWarnId}
        footer={
          <div className="flex justify-end">
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={!recoveryAckChecked}
              onClick={() => {
                setGeneratedKey(null);
                setRecoveryAckChecked(false);
                setHasCopiedRecovery(false);
                setHasDownloadedRecovery(false);
              }}
            >
              {t("recovery.doneBtn")}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-3 text-left">
          <p
            id={recoveryWarnId}
            className="text-xs font-medium text-red-600 dark:text-red-400 leading-relaxed"
          >
            {t("recovery.modalWarn")}
          </p>
          <div className="p-3 rounded-xl bg-zinc-100 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 font-mono text-xs break-all select-all text-zinc-900 dark:text-zinc-100 leading-relaxed">
            {generatedKey}
          </div>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              icon={hasCopiedRecovery ? <Check size={14} className="text-emerald-600 dark:text-emerald-400" /> : <Copy size={14} />}
              onClick={() => void handleCopyRecoveryKey()}
              className="flex-1 h-10 sm:h-auto"
            >
              {hasCopiedRecovery ? t("recovery.copiedBtn") : t("recovery.copyBtn")}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              icon={hasDownloadedRecovery ? <Check size={14} className="text-emerald-600 dark:text-emerald-400" /> : <Download size={14} />}
              onClick={() => void handleDownloadRecoveryKey()}
              className="flex-1 h-10 sm:h-auto"
            >
              {hasDownloadedRecovery ? t("recovery.downloadedBtn") : t("recovery.downloadBtn")}
            </Button>
          </div>
          <label className="touch-target flex items-center gap-2.5 py-1.5 text-xs text-zinc-600 dark:text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={recoveryAckChecked}
              onChange={(e) => setRecoveryAckChecked(e.target.checked)}
              className="w-4 h-4 rounded border-zinc-300 dark:border-zinc-700"
            />
            <span>{t("recovery.savedCheck")}</span>
          </label>
        </div>
      </Modal>

      <SyncSettingsModal
        isOpen={isSyncModalOpen}
        onClose={() => setIsSyncModalOpen(false)}
        currentStatus={effectiveSyncStatus}
        onConfigured={async () => {
          onNotify?.(t("sync.connectedToast"), "info");
          await handleRefreshSync();
          void handleTriggerSync();
        }}
        onVaultReplaced={async () => {
          await handleRefreshSync();
          await onVaultChanged?.();
          void getBiometricStatus()
            .then((bio) => setBiometricStatus(bio))
            .catch(() => {});
          onNotify?.(t("sync.replaceSuccessToast"), "info");
        }}
        onVaultResetForSync={async () => {
          onNotify?.(t("sync.remoteEmptyCreatedToast"), "info");
          await handleRefreshSync();
          await onVaultChanged?.();
          void getBiometricStatus()
            .then((bio) => setBiometricStatus(bio))
            .catch(() => {});
          void handleTriggerSync();
        }}
      />

      <DeleteLocalVaultModal
        isOpen={isDeleteVaultOpen}
        onClose={() => setIsDeleteVaultOpen(false)}
        onDeleted={onVaultDeleted}
      />

      <DeleteCloudVaultModal
        isOpen={isDeleteCloudOpen}
        onClose={() => setIsDeleteCloudOpen(false)}
        providerType={effectiveSyncStatus?.provider_type}
        providerName={syncProviderName(effectiveSyncStatus?.provider_type)}
        providerLabel={effectiveSyncStatus?.provider_label}
        onDeleted={async (next) => {
          setLocalSyncStatus(next);
          await onRefreshSyncStatus?.();
          onNotify?.(t("sync.deleteCloudSuccessToast"), "info");
        }}
      />

      <Modal
        isOpen={recoveryConfirmAction !== null}
        onClose={() => {
          if (!isRecoveryBusy) setRecoveryConfirmAction(null);
        }}
        title={
          recoveryConfirmAction === "revoke"
            ? t("recovery.revokeTitle")
            : t("recovery.regenerateTitle")
        }
        maxWidth="sm"
        variant={recoveryConfirmAction === "revoke" ? "danger" : "security"}
        dismissible={!isRecoveryBusy}
        ariaDescribedBy={recoveryConfirmDescId}
        initialFocusRef={recoveryConfirmCancelRef}
        footer={
          <div className="flex justify-end gap-2">
            <Button
              ref={recoveryConfirmCancelRef}
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setRecoveryConfirmAction(null)}
              disabled={isRecoveryBusy}
            >
              {t("common.cancel")}
            </Button>
            <Button
              type="button"
              variant={recoveryConfirmAction === "revoke" ? "danger" : "primary"}
              size="sm"
              isLoading={isRecoveryBusy}
              onClick={() => {
                if (recoveryConfirmAction === "revoke") {
                  void handleRevokeRecoveryKey();
                } else {
                  void handleGenerateRecoveryKey();
                }
              }}
            >
              {recoveryConfirmAction === "revoke"
                ? t("recovery.revokeBtn")
                : t("recovery.regenerateBtn")}
            </Button>
          </div>
        }
      >
        <p
          id={recoveryConfirmDescId}
          className={`text-xs font-semibold leading-relaxed text-pretty ${
            recoveryConfirmAction === "revoke"
              ? "text-red-600 dark:text-red-400"
              : "text-amber-600 dark:text-amber-400"
          }`}
        >
          {recoveryConfirmAction === "revoke"
            ? t("recovery.revokeConfirm")
            : t("recovery.regenerateConfirm")}
        </p>
      </Modal>

      <Modal
        isOpen={isDisconnectConfirmOpen}
        onClose={() => {
          if (!isSyncActionBusy) setIsDisconnectConfirmOpen(false);
        }}
        title={t("sync.disconnectTitle")}
        maxWidth="sm"
        variant="danger"
        dismissible={!isSyncActionBusy}
        ariaDescribedBy={disconnectDescId}
        initialFocusRef={disconnectCancelRef}
        footer={
          <div className="flex justify-end gap-2">
            <Button
              ref={disconnectCancelRef}
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setIsDisconnectConfirmOpen(false)}
              disabled={isSyncActionBusy}
            >
              {t("common.cancel")}
            </Button>
            <Button
              type="button"
              variant="danger"
              size="sm"
              isLoading={isSyncActionBusy}
              onClick={() => void handleConfirmDisconnect()}
            >
              {t("sync.disconnectBtn")}
            </Button>
          </div>
        }
      >
        <p id={disconnectDescId} className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
          {t("sync.disconnectConfirm")}
        </p>
      </Modal>

      <BackupImportModal
        isOpen={isBackupModalOpen}
        onClose={() => setIsBackupModalOpen(false)}
        onNotify={(msg, type) => onNotify?.(msg, type)}
        onImported={() => onVaultChanged?.()}
      />

      <UpdateAvailableModal
        isOpen={Boolean(foundUpdate)}
        updateInfo={foundUpdate}
        onClose={() => setFoundUpdate(null)}
        onSkipVersion={(ver) => setIgnoredUpdateVersion(ver)}
        onNotify={onNotify}
      />
    </div>
  );
};
