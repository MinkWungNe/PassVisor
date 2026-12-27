// ============================================================================
// File: SyncSettingsModal.tsx
// Description: Modal allowing an unlocked vault to connect or switch its BYOS
//              sync storage provider (Google Drive by default, with Local Folder
//              and WebDAV tucked inside Advanced options).
// ============================================================================

import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Database,
  FolderSync,
  Globe,
  HardDrive,
  KeyRound,
  Trash2,
} from "lucide-react";
import {
  cancelPendingReplaceSync,
  configureSyncLocalFolder,
  configureSyncS3,
  configureSyncWebDav,
  confirmUseLocalVaultForPendingSync,
  replaceLocalVaultWithPendingSync,
  resetAndCreateVaultForPendingSync,
  startGDriveOAuth,
  startOneDriveOAuth,
} from "../../services/tauriApi";
import { pickSyncFolder } from "../../services/fileTransfer";
import { SyncStatus } from "../../types";
import { getErrorCode, getErrorMessage } from "../../utils/error";
import { useFormError } from "../../hooks/useFormError";
import { useI18n } from "../../i18n";
import { Modal } from "../common/Modal";
import { GoogleDriveIcon } from "../common/GoogleDriveIcon";
import { OneDriveIcon } from "../common/OneDriveIcon";
import { SpotlightBorder } from "../common/SpotlightBorder";
import { Input } from "../common/Input";
import { Button } from "../common/Button";
import { FormErrorSlot } from "../common/FormErrorSlot";

type ProviderChoice = "g_drive" | "local_folder" | "web_dav" | "s3_compatible" | "one_drive";

export interface SyncSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentStatus?: SyncStatus | null;
  onConfigured: () => Promise<void> | void;
  onVaultReplaced?: () => Promise<void> | void;
  onVaultResetForSync?: () => Promise<void> | void;
  initialView?: "default" | "remote-empty" | "replace-confirm";
}

// ----------------------------------------------------------------------------
// 1. SyncSettingsModal
// - Modal for connecting or switching BYOS sync providers and handling remote vault replacement.
//
// Args:
//   - isOpen: Controls modal visibility and initializes provider form state.
//   - onClose: Callback invoked when closing the modal.
//   - currentStatus: Active SyncStatus used to preselect the current provider.
//   - onConfigured: Callback invoked after a sync provider is successfully connected.
//   - onVaultReplaced: Optional callback invoked when replacing the local vault from remote sync.
//
// Return:
//   - React.ReactElement: Rendered sync provider configuration modal.
// ----------------------------------------------------------------------------
export const SyncSettingsModal: React.FC<SyncSettingsModalProps> = ({
  isOpen,
  onClose,
  currentStatus,
  onConfigured,
  onVaultReplaced,
  onVaultResetForSync,
  initialView = "default",
}) => {
  const { t } = useI18n();
  const [provider, setProvider] = useState<ProviderChoice>("g_drive");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [folderPath, setFolderPath] = useState("");
  const [webdavUrl, setWebdavUrl] = useState("");
  const [webdavUser, setWebdavUser] = useState("");
  const [webdavPass, setWebdavPass] = useState("");
  const [s3Endpoint, setS3Endpoint] = useState("");
  const [s3Region, setS3Region] = useState("auto");
  const [s3Bucket, setS3Bucket] = useState("");
  const [s3Prefix, setS3Prefix] = useState("");
  const [s3AccessKey, setS3AccessKey] = useState("");
  const [s3SecretKey, setS3SecretKey] = useState("");
  const [s3PathStyle, setS3PathStyle] = useState(true);
  const [isReplaceConfirm, setIsReplaceConfirm] = useState(false);
  const [replacePassword, setReplacePassword] = useState("");
  const [isRemoteEmptyChoice, setIsRemoteEmptyChoice] = useState(false);
  const [isCreateFreshVault, setIsCreateFreshVault] = useState(false);
  const [newVaultPassword, setNewVaultPassword] = useState("");
  const [confirmNewVaultPassword, setConfirmNewVaultPassword] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const { error, isShaking, triggerError, clearError } = useFormError();
  const wasOpenRef = useRef(false);
  const currentStatusRef = useRef(currentStatus);
  currentStatusRef.current = currentStatus;

  useEffect(() => {
    const justOpened = isOpen && !wasOpenRef.current;
    wasOpenRef.current = isOpen;

    if (justOpened) {
      const status = currentStatusRef.current;
      clearError();
      setIsBusy(false);
      setIsReplaceConfirm(initialView === "replace-confirm");
      setReplacePassword("");
      setIsRemoteEmptyChoice(initialView === "remote-empty");
      setIsCreateFreshVault(false);
      setNewVaultPassword("");
      setConfirmNewVaultPassword("");
      if (status?.provider_type === "local_folder") {
        setProvider("local_folder");
        setShowAdvanced(true);
        setFolderPath(status.provider_label ?? "");
      } else if (status?.provider_type === "web_dav") {
        setProvider("web_dav");
        setShowAdvanced(true);
        setWebdavUrl(status.provider_label ?? "");
      } else if (status?.provider_type === "s3_compatible") {
        setProvider("s3_compatible");
        setShowAdvanced(true);
      } else if (status?.provider_type === "one_drive") {
        setProvider("one_drive");
        setShowAdvanced(false);
      } else {
        setProvider("g_drive");
        setShowAdvanced(false);
      }
    } else if (!isOpen) {
      setWebdavPass("");
      setS3SecretKey("");
      setIsReplaceConfirm(false);
      setReplacePassword("");
      setIsRemoteEmptyChoice(false);
      setIsCreateFreshVault(false);
      setNewVaultPassword("");
      setConfirmNewVaultPassword("");
    }
  }, [isOpen, clearError]);

  const handleModalClose = () => {
    if (isReplaceConfirm || isRemoteEmptyChoice || isCreateFreshVault) {
      cancelPendingReplaceSync().catch(() => {});
    }
    onClose();
  };

  const handleCancelReplace = () => {
    cancelPendingReplaceSync().catch(() => {});
    setIsReplaceConfirm(false);
    setReplacePassword("");
    setIsRemoteEmptyChoice(false);
    setIsCreateFreshVault(false);
    setNewVaultPassword("");
    setConfirmNewVaultPassword("");
    clearError();
  };

  const handleBrowseFolder = async () => {
    clearError();
    try {
      const picked = await pickSyncFolder();
      if (picked) setFolderPath(picked);
    } catch (err: unknown) {
      triggerError(getErrorMessage(err, t("sync.errGeneric")));
    }
  };

  // --------------------------------------------------------------------------
  // Handler: handleSubmit
  // - Configures the selected sync provider and transitions to replace confirmation on mismatch.
  // --------------------------------------------------------------------------
  const handleSubmit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    clearError();
    setIsBusy(true);
    try {
      switch (provider) {
        case "local_folder":
          await configureSyncLocalFolder(folderPath.trim());
          break;

        case "web_dav": {
          const pwd = webdavPass;
          setWebdavPass("");
          await configureSyncWebDav(webdavUrl.trim(), webdavUser.trim(), pwd);
          break;
        }

        case "s3_compatible": {
          const secret = s3SecretKey;
          setS3SecretKey("");
          await configureSyncS3({
            endpoint: s3Endpoint.trim(),
            region: s3Region.trim() || "auto",
            bucket: s3Bucket.trim(),
            prefix: s3Prefix.trim() || null,
            accessKeyId: s3AccessKey.trim(),
            secretAccessKey: secret,
            forcePathStyle: s3PathStyle,
          });
          break;
        }

        case "one_drive":
          await startOneDriveOAuth(null);
          break;

        case "g_drive":
          await startGDriveOAuth(null, null);
          break;
      }
      onClose();
      void Promise.resolve(onConfigured()).catch(() => {});
    } catch (err: unknown) {
      const code = getErrorCode(err);
      if (code === "SYNC_VAULT_MISMATCH") {
        setIsReplaceConfirm(true);
        setReplacePassword("");
        clearError();
      } else if (code === "SYNC_REMOTE_EMPTY") {
        setIsRemoteEmptyChoice(true);
        setIsCreateFreshVault(false);
        setNewVaultPassword("");
        setConfirmNewVaultPassword("");
        clearError();
      } else if (code === "SYNC_AUTH_EXPIRED" || code === "SYNC_AUTH_CANCELLED") {
        triggerError(t("sync.errAuthExpired"));
      } else {
        triggerError(getErrorMessage(err, t("sync.errGeneric")));
      }
    } finally {
      setIsBusy(false);
    }
  };

  // --------------------------------------------------------------------------
  // Handler: handleConfirmReplace
  // - Verifies the remote vault master password and replaces the local vault with pending sync data.
  // --------------------------------------------------------------------------
  const handleConfirmReplace = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!replacePassword) return;
    clearError();
    setIsBusy(true);

    const pwd = replacePassword;
    setReplacePassword("");

    try {
      await replaceLocalVaultWithPendingSync(pwd);
      onClose();
      void Promise.resolve((onVaultReplaced ?? onConfigured)()).catch(() => {});
    } catch (err: unknown) {
      const code = getErrorCode(err);
      if (code === "INVALID_MASTER_PASSWORD") {
        triggerError(t("sync.errWrongPassword"));
      } else if (code === "SYNC_AUTH_EXPIRED" || code === "SYNC_AUTH_CANCELLED") {
        triggerError(t("sync.errAuthExpired"));
      } else {
        triggerError(getErrorMessage(err, t("sync.errGeneric")));
      }
    } finally {
      setIsBusy(false);
    }
  };

  // --------------------------------------------------------------------------
  // Handler: handleUseLocalForPending
  // - Commits the staged empty remote provider to back up the current local vault.
  // --------------------------------------------------------------------------
  const handleUseLocalForPending = async () => {
    clearError();
    setIsBusy(true);
    try {
      await confirmUseLocalVaultForPendingSync();
      onClose();
      void Promise.resolve(onConfigured()).catch(() => {});
    } catch (err: unknown) {
      triggerError(getErrorMessage(err, t("sync.errGeneric")));
    } finally {
      setIsBusy(false);
    }
  };

  // --------------------------------------------------------------------------
  // Handler: handleCreateFreshVaultForPending
  // - Atomically wipes local vault, creates a new vault with new password, and binds staged remote.
  // --------------------------------------------------------------------------
  const handleCreateFreshVaultForPending = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    clearError();
    if (newVaultPassword.length < 8) {
      triggerError(t("sync.errPasswordTooShort"));
      return;
    }
    if (newVaultPassword !== confirmNewVaultPassword) {
      triggerError(t("sync.errPasswordMismatch"));
      return;
    }

    setIsBusy(true);
    const pwd = newVaultPassword;
    setNewVaultPassword("");
    setConfirmNewVaultPassword("");
    try {
      await resetAndCreateVaultForPendingSync(pwd);
      onClose();
      void Promise.resolve(
        (onVaultResetForSync ?? onVaultReplaced ?? onConfigured)()
      ).catch(() => {});
    } catch (err: unknown) {
      triggerError(getErrorMessage(err, t("sync.errGeneric")));
    } finally {
      setIsBusy(false);
    }
  };

  const canSubmit =
    provider === "local_folder"
      ? folderPath.trim().length > 0
      : provider === "web_dav"
      ? webdavUrl.trim().length > 0 && webdavUser.trim().length > 0 && webdavPass.length > 0
      : provider === "s3_compatible"
      ? s3Endpoint.trim().length > 0 &&
        s3Bucket.trim().length > 0 &&
        s3AccessKey.trim().length > 0 &&
        s3SecretKey.length > 0
      : true;

  return (
    <Modal isOpen={isOpen} onClose={handleModalClose} title={t("sync.modalTitle")} maxWidth="md">
      {isReplaceConfirm ? (
        <form onSubmit={handleConfirmReplace} className="flex flex-col gap-4 text-left">
          <div className="flex flex-col items-center text-center pt-1 pb-3.5 px-2 border-b border-zinc-200/80 dark:border-zinc-800/80">
            <AlertTriangle
              size={24}
              strokeWidth={1.75}
              className="text-amber-500 dark:text-amber-400 mb-2"
            />
            <h4 className="text-sm font-semibold tracking-tight text-zinc-950 dark:text-white">
              {t("sync.replaceTitle")}
            </h4>
            <p className="text-xs leading-relaxed text-zinc-500 dark:text-zinc-400 mt-1">
              {t("sync.replaceWarning")}
            </p>
          </div>

          <Input
            label={t("sync.replacePasswordLabel")}
            isPassword
            spotlight
            autoFocus
            value={replacePassword}
            onChange={(e) => {
              setReplacePassword(e.target.value);
              if (error) clearError();
            }}
            placeholder={t("sync.replacePasswordPlaceholder")}
            disabled={isBusy}
          />

          <FormErrorSlot error={error} />

          <div className="flex justify-between gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleCancelReplace}
              disabled={isBusy}
            >
              {t("common.back")}
            </Button>
            <Button
              type="submit"
              variant="danger"
              size="sm"
              isLoading={isBusy}
              disabled={!replacePassword}
              shake={isShaking}
              icon={<KeyRound size={13} />}
            >
              <span>{t("sync.replaceSubmitBtn")}</span>
            </Button>
          </div>
        </form>
      ) : isCreateFreshVault ? (
        <form onSubmit={handleCreateFreshVaultForPending} className="flex flex-col gap-4 text-left">
          <div className="flex flex-col items-center text-center pt-1 pb-3.5 px-2 border-b border-zinc-200/80 dark:border-zinc-800/80">
            <AlertTriangle
              size={24}
              strokeWidth={1.75}
              className="text-rose-500 dark:text-rose-400 mb-2"
            />
            <h4 className="text-sm font-semibold tracking-tight text-zinc-950 dark:text-white">
              {t("sync.remoteEmptyCreateTitle")}
            </h4>
            <p className="text-xs leading-relaxed text-zinc-500 dark:text-zinc-400 mt-1">
              {t("sync.remoteEmptyCreateWarn")}
            </p>
          </div>

          <Input
            label={t("sync.remoteEmptyNewPwdLabel")}
            isPassword
            spotlight
            autoFocus
            value={newVaultPassword}
            onChange={(e) => {
              setNewVaultPassword(e.target.value);
              if (error) clearError();
            }}
            placeholder={t("sync.remoteEmptyNewPwdPlaceholder")}
            disabled={isBusy}
          />

          <Input
            label={t("sync.remoteEmptyConfirmPwdLabel")}
            isPassword
            spotlight
            value={confirmNewVaultPassword}
            onChange={(e) => {
              setConfirmNewVaultPassword(e.target.value);
              if (error) clearError();
            }}
            placeholder={t("sync.remoteEmptyConfirmPwdPlaceholder")}
            disabled={isBusy}
          />

          <FormErrorSlot error={error} />

          <div className="flex justify-between gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                setIsCreateFreshVault(false);
                setNewVaultPassword("");
                setConfirmNewVaultPassword("");
                clearError();
              }}
              disabled={isBusy}
            >
              {t("common.back")}
            </Button>
            <Button
              type="submit"
              variant="danger"
              size="sm"
              isLoading={isBusy}
              disabled={!newVaultPassword || !confirmNewVaultPassword}
              shake={isShaking}
              icon={<Trash2 size={13} />}
            >
              <span>{t("sync.remoteEmptyCreateSubmitBtn")}</span>
            </Button>
          </div>
        </form>
      ) : isRemoteEmptyChoice ? (
        <div className="flex flex-col gap-4 text-left">
          <div className="flex flex-col items-center text-center pt-1 pb-3.5 px-2 border-b border-zinc-200/80 dark:border-zinc-800/80">
            <AlertTriangle
              size={24}
              strokeWidth={1.75}
              className="text-amber-500 dark:text-amber-400 mb-2"
            />
            <h4 className="text-sm font-semibold tracking-tight text-zinc-950 dark:text-white">
              {t("sync.remoteEmptyTitle")}
            </h4>
            <p className="text-xs leading-relaxed text-zinc-500 dark:text-zinc-400 mt-1">
              {t("sync.remoteEmptyDesc")}
            </p>
          </div>

          <div className="flex flex-col gap-2.5 p-0.5">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleUseLocalForPending()}
              className="group spotlight-card relative w-full p-3.5 rounded-xl border border-zinc-200/90 dark:border-zinc-800/90 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800/70 hover:border-zinc-300 dark:hover:border-zinc-700 transition-colors flex items-center gap-3.5 text-left cursor-pointer disabled:opacity-50 shadow-xs dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.03)]"
            >
              <SpotlightBorder radius={12} glowSize={160} />
              <HardDrive
                size={18}
                strokeWidth={1.75}
                className="text-zinc-700 dark:text-zinc-200 shrink-0"
              />
              <div className="flex-1 flex flex-col gap-0.5 min-w-0">
                <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                  {t("sync.remoteEmptyUseLocalTitle")}
                </span>
                <span className="text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
                  {t("sync.remoteEmptyUseLocalDesc")}
                </span>
              </div>
              <ChevronRight
                size={15}
                className="text-zinc-400 dark:text-zinc-500 group-hover:text-zinc-700 dark:group-hover:text-zinc-300 transition-colors shrink-0"
              />
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={() => {
                clearError();
                setIsCreateFreshVault(true);
              }}
              className="group spotlight-card relative w-full p-3.5 rounded-xl border border-zinc-200/90 dark:border-zinc-800/90 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800/70 hover:border-zinc-300 dark:hover:border-zinc-700 transition-colors flex items-center gap-3.5 text-left cursor-pointer disabled:opacity-50 shadow-xs dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.03)]"
              style={{ "--glow-color": "rgb(244 63 94)" } as React.CSSProperties}
            >
              <SpotlightBorder radius={12} glowSize={160} />
              <Trash2
                size={18}
                strokeWidth={1.75}
                className="text-rose-500 dark:text-rose-400 shrink-0"
              />
              <div className="flex-1 flex flex-col gap-0.5 min-w-0">
                <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                  {t("sync.remoteEmptyCreateNewTitle")}
                </span>
                <span className="text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
                  {t("sync.remoteEmptyCreateNewDesc")}
                </span>
              </div>
              <ChevronRight
                size={15}
                className="text-zinc-400 dark:text-zinc-500 group-hover:text-rose-500 dark:group-hover:text-rose-400 transition-colors shrink-0"
              />
            </button>
          </div>

          <FormErrorSlot error={error} />

          <div className="flex justify-start">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleCancelReplace}
              disabled={isBusy}
            >
              {t("common.cancel")}
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="flex flex-col gap-3.5 text-left">
        {/* Primary Consumer Providers: Google Drive & OneDrive */}
        <div className="flex flex-col gap-2 p-0.5">
          <button
            type="button"
            onClick={() => {
              setProvider("g_drive");
              clearError();
            }}
            className={`spotlight-card relative w-full rounded-2xl border p-3.5 text-left transition-colors cursor-pointer ${
              provider === "g_drive"
                ? "border-zinc-900 dark:border-zinc-100 bg-zinc-50 dark:bg-zinc-950/70"
                : "border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/50 hover:border-zinc-300 dark:hover:border-zinc-700"
            }`}
          >
            <SpotlightBorder radius={16} glowSize={160} />
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-white dark:bg-zinc-800/90 border border-zinc-200/80 dark:border-zinc-700/60 flex items-center justify-center shrink-0">
                  <GoogleDriveIcon size={18} />
                </div>
                <span className="text-sm font-semibold text-zinc-950 dark:text-white">
                  {t("sync.providerGdrive")}
                </span>
              </div>
              <span
                className={`w-5 h-5 rounded-full flex items-center justify-center border transition-colors shrink-0 ${
                  provider === "g_drive"
                    ? "bg-zinc-900 border-zinc-900 text-white dark:bg-zinc-100 dark:border-zinc-100 dark:text-zinc-950"
                    : "border-zinc-300 dark:border-zinc-700 text-transparent"
                }`}
              >
                <Check size={12} strokeWidth={2.5} />
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setProvider("one_drive");
              clearError();
            }}
            className={`spotlight-card relative w-full rounded-2xl border p-3.5 text-left transition-colors cursor-pointer ${
              provider === "one_drive"
                ? "border-zinc-900 dark:border-zinc-100 bg-zinc-50 dark:bg-zinc-950/70"
                : "border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/50 hover:border-zinc-300 dark:hover:border-zinc-700"
            }`}
          >
            <SpotlightBorder radius={16} glowSize={160} />
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-white dark:bg-zinc-800/90 border border-zinc-200/80 dark:border-zinc-700/60 flex items-center justify-center shrink-0">
                  <OneDriveIcon size={18} />
                </div>
                <span className="text-sm font-semibold text-zinc-950 dark:text-white">
                  OneDrive
                </span>
              </div>
              <span
                className={`w-5 h-5 rounded-full flex items-center justify-center border transition-colors shrink-0 ${
                  provider === "one_drive"
                    ? "bg-zinc-900 border-zinc-900 text-white dark:bg-zinc-100 dark:border-zinc-100 dark:text-zinc-950"
                    : "border-zinc-300 dark:border-zinc-700 text-transparent"
                }`}
              >
                <Check size={12} strokeWidth={2.5} />
              </span>
            </div>
          </button>
        </div>

        {/* Collapsible Advanced Options (Self-hosted / Technical) — flat, zero nested cards */}
        <div className="flex flex-col gap-3 border-t border-zinc-200/80 dark:border-zinc-800/80 pt-3">
          <button
            type="button"
            aria-expanded={showAdvanced}
            onClick={() => setShowAdvanced((v) => !v)}
            className="flex items-center justify-between w-full px-0.5 text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 transition-colors cursor-pointer"
          >
            <span>{t("sync.advancedOptions")}</span>
            <ChevronDown
              size={14}
              className={`transition-transform duration-200 ${showAdvanced ? "rotate-180" : ""}`}
            />
          </button>

          {showAdvanced && (
            <div className="flex flex-col gap-3">
              <div className="grid grid-cols-3 gap-2 p-0.5">
                {(
                  [
                    { id: "local_folder" as ProviderChoice, label: t("sync.providerLocal"), icon: FolderSync },
                    { id: "web_dav" as ProviderChoice, label: "WebDAV", icon: Globe },
                    { id: "s3_compatible" as ProviderChoice, label: "S3 / R2", icon: Database },
                  ]
                ).map((opt) => {
                  const Icon = opt.icon;
                  const active = provider === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setProvider(opt.id);
                        clearError();
                      }}
                      className={`spotlight-card relative flex items-center justify-center gap-1.5 py-2 px-2 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                        active
                          ? "bg-zinc-100 dark:bg-zinc-800 border-zinc-900 dark:border-zinc-100 text-zinc-950 dark:text-white"
                          : "bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:border-zinc-300 dark:hover:border-zinc-700"
                      }`}
                    >
                      <SpotlightBorder radius={12} glowSize={110} />
                      <Icon size={13} className="shrink-0" />
                      <span className="truncate">{opt.label}</span>
                    </button>
                  );
                })}
              </div>

              {provider === "local_folder" && (
                <div className="flex flex-col gap-2">
                  <div className="flex items-end gap-2">
                    <div className="flex-1 min-w-0">
                      <Input
                        label={t("sync.folderLabel")}
                        value={folderPath}
                        onChange={(e) => {
                          setFolderPath(e.target.value);
                          if (error) clearError();
                        }}
                        placeholder={t("sync.folderPlaceholder")}
                        disabled={isBusy}
                      />
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      size="md"
                      onClick={() => void handleBrowseFolder()}
                      disabled={isBusy}
                    >
                      {t("sync.pickFolderBtn")}
                    </Button>
                  </div>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    {t("sync.folderHint")}
                  </p>
                </div>
              )}

              {provider === "web_dav" && (
                <div className="flex flex-col gap-3">
                  <Input
                    label={t("sync.webdavUrlLabel")}
                    value={webdavUrl}
                    onChange={(e) => {
                      setWebdavUrl(e.target.value);
                      if (error) clearError();
                    }}
                    placeholder={t("sync.webdavUrlPlaceholder")}
                    disabled={isBusy}
                  />
                  <Input
                    label={t("sync.webdavUserLabel")}
                    value={webdavUser}
                    onChange={(e) => {
                      setWebdavUser(e.target.value);
                      if (error) clearError();
                    }}
                    placeholder={t("sync.webdavUserPlaceholder")}
                    disabled={isBusy}
                  />
                  <Input
                    label={t("sync.webdavPassLabel")}
                    isPassword
                    value={webdavPass}
                    onChange={(e) => {
                      setWebdavPass(e.target.value);
                      if (error) clearError();
                    }}
                    placeholder={t("sync.webdavPassPlaceholder")}
                    disabled={isBusy}
                  />
                </div>
              )}

              {provider === "s3_compatible" && (
                <div className="flex flex-col gap-2.5">
                  <Input
                    label={t("sync.s3EndpointLabel")}
                    value={s3Endpoint}
                    onChange={(e) => {
                      setS3Endpoint(e.target.value);
                      if (error) clearError();
                    }}
                    placeholder={t("sync.s3EndpointPlaceholder")}
                    disabled={isBusy}
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <Input
                      label={t("sync.s3BucketLabel")}
                      value={s3Bucket}
                      onChange={(e) => {
                        setS3Bucket(e.target.value);
                        if (error) clearError();
                      }}
                      placeholder={t("sync.s3BucketPlaceholder")}
                      disabled={isBusy}
                    />
                    <Input
                      label={t("sync.s3RegionLabel")}
                      value={s3Region}
                      onChange={(e) => {
                        setS3Region(e.target.value);
                        if (error) clearError();
                      }}
                      placeholder={t("sync.s3RegionPlaceholder")}
                      disabled={isBusy}
                    />
                  </div>
                  <Input
                    label={t("sync.s3PrefixLabel")}
                    value={s3Prefix}
                    onChange={(e) => setS3Prefix(e.target.value)}
                    placeholder={t("sync.s3PrefixPlaceholder")}
                    disabled={isBusy}
                  />
                  <Input
                    label={t("sync.s3AccessKeyLabel")}
                    value={s3AccessKey}
                    onChange={(e) => {
                      setS3AccessKey(e.target.value);
                      if (error) clearError();
                    }}
                    placeholder={t("sync.s3AccessKeyPlaceholder")}
                    disabled={isBusy}
                  />
                  <Input
                    label={t("sync.s3SecretKeyLabel")}
                    isPassword
                    value={s3SecretKey}
                    onChange={(e) => {
                      setS3SecretKey(e.target.value);
                      if (error) clearError();
                    }}
                    placeholder={t("sync.s3SecretKeyPlaceholder")}
                    disabled={isBusy}
                  />
                  <label className="flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={s3PathStyle}
                      onChange={(e) => setS3PathStyle(e.target.checked)}
                      disabled={isBusy}
                      className="rounded border-zinc-300 dark:border-zinc-700"
                    />
                    <span>{t("sync.s3PathStyleLabel")}</span>
                  </label>
                </div>
              )}

            </div>
          )}
        </div>

        <FormErrorSlot error={error} />

        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={handleModalClose} disabled={isBusy}>
            {t("common.cancel")}
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="sm"
            isLoading={isBusy}
            disabled={!canSubmit}
            shake={isShaking}
          >
            {isBusy
              ? t("sync.connecting")
              : provider === "g_drive"
              ? t("sync.gdriveSignInBtn")
              : provider === "one_drive"
              ? t("sync.onedriveSignInBtn")
              : t("sync.connectAndSyncBtn")}
          </Button>
        </div>
      </form>
      )}
    </Modal>
  );
};
