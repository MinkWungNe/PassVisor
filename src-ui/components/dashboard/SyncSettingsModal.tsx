// ============================================================================
// File: SyncSettingsModal.tsx
// Description: Modal allowing an unlocked vault to connect or switch its BYOS
//              sync storage provider (Google Drive by default, with Local Folder
//              and WebDAV tucked inside Advanced options).
// ============================================================================

import React, { useEffect, useId, useRef, useState } from "react";
import {
  ChevronRight,
  CloudDownload,
  HardDrive,
  KeyRound,
  Trash2,
  UploadCloud,
} from "lucide-react";
import {
  cancelPendingReplaceSync,
  configureSyncLocalFolder,
  configureSyncS3,
  configureSyncWebDav,
  confirmUseLocalVaultForPendingSync,
  overwriteRemoteVaultWithPendingSync,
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
import { SpotlightBorder } from "../common/SpotlightBorder";
import { Input } from "../common/Input";
import { Button } from "../common/Button";
import { FormErrorSlot } from "../common/FormErrorSlot";
import { PasswordStrengthMeter } from "../common/PasswordStrengthMeter";
import { SyncProviderChoice, SyncProviderFields } from "../common/SyncProviderFields";

type ProviderChoice = SyncProviderChoice;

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
  const replaceFormId = useId();
  const createFreshFormId = useId();
  const connectFormId = useId();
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
  const [isMismatchChoice, setIsMismatchChoice] = useState(false);
  const [isReplaceConfirm, setIsReplaceConfirm] = useState(false);
  const [isOverwriteRemoteConfirm, setIsOverwriteRemoteConfirm] = useState(false);
  const [replacePassword, setReplacePassword] = useState("");
  const [isRemoteEmptyChoice, setIsRemoteEmptyChoice] = useState(false);
  const [isCreateFreshVault, setIsCreateFreshVault] = useState(false);
  const [newVaultPassword, setNewVaultPassword] = useState("");
  const [confirmNewVaultPassword, setConfirmNewVaultPassword] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const busyRef = useRef(false);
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
      busyRef.current = false;
      setIsBusy(false);
      setIsMismatchChoice(false);
      setIsReplaceConfirm(initialView === "replace-confirm");
      setIsOverwriteRemoteConfirm(false);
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
      setIsMismatchChoice(false);
      setIsReplaceConfirm(false);
      setIsOverwriteRemoteConfirm(false);
      setReplacePassword("");
      setIsRemoteEmptyChoice(false);
      setIsCreateFreshVault(false);
      setNewVaultPassword("");
      setConfirmNewVaultPassword("");
    }
  }, [isOpen, clearError]);

  const handleModalClose = () => {
    if (
      isMismatchChoice ||
      isReplaceConfirm ||
      isOverwriteRemoteConfirm ||
      isRemoteEmptyChoice ||
      isCreateFreshVault
    ) {
      cancelPendingReplaceSync().catch(() => {});
    }
    onClose();
  };

  const handleCancelReplace = () => {
    cancelPendingReplaceSync().catch(() => {});
    setIsMismatchChoice(false);
    setIsReplaceConfirm(false);
    setIsOverwriteRemoteConfirm(false);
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
    if (busyRef.current) return;
    busyRef.current = true;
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
        setIsMismatchChoice(true);
        setIsReplaceConfirm(false);
        setIsOverwriteRemoteConfirm(false);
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
      busyRef.current = false;
      setIsBusy(false);
    }
  };

  // --------------------------------------------------------------------------
  // Handler: handleConfirmReplace
  // - Verifies the remote vault master password and replaces the local vault with pending sync data.
  // --------------------------------------------------------------------------
  const handleConfirmReplace = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!replacePassword || busyRef.current) return;
    busyRef.current = true;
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
      busyRef.current = false;
      setIsBusy(false);
    }
  };

  // --------------------------------------------------------------------------
  // Handler: handleOverwriteRemoteWithLocal
  // - Deletes the mismatched remote vault and binds the current local vault to overwrite it.
  // --------------------------------------------------------------------------
  const handleOverwriteRemoteWithLocal = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    clearError();
    setIsBusy(true);
    try {
      await overwriteRemoteVaultWithPendingSync();
      onClose();
      void Promise.resolve(onConfigured()).catch(() => {});
    } catch (err: unknown) {
      const code = getErrorCode(err);
      if (code === "SYNC_AUTH_EXPIRED" || code === "SYNC_AUTH_CANCELLED") {
        triggerError(t("sync.errAuthExpired"));
      } else {
        triggerError(getErrorMessage(err, t("sync.errGeneric")));
      }
    } finally {
      busyRef.current = false;
      setIsBusy(false);
    }
  };

  // --------------------------------------------------------------------------
  // Handler: handleUseLocalForPending
  // - Commits the staged empty remote provider to back up the current local vault.
  // --------------------------------------------------------------------------
  const handleUseLocalForPending = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    clearError();
    setIsBusy(true);
    try {
      await confirmUseLocalVaultForPendingSync();
      onClose();
      void Promise.resolve(onConfigured()).catch(() => {});
    } catch (err: unknown) {
      triggerError(getErrorMessage(err, t("sync.errGeneric")));
    } finally {
      busyRef.current = false;
      setIsBusy(false);
    }
  };

  // --------------------------------------------------------------------------
  // Handler: handleCreateFreshVaultForPending
  // - Atomically wipes local vault, creates a new vault with new password, and binds staged remote.
  // --------------------------------------------------------------------------
  const handleCreateFreshVaultForPending = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (busyRef.current) return;
    clearError();
    if (newVaultPassword.length < 8) {
      triggerError(t("sync.errPasswordTooShort"));
      return;
    }
    if (newVaultPassword !== confirmNewVaultPassword) {
      triggerError(t("sync.errPasswordMismatch"));
      return;
    }

    busyRef.current = true;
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
      busyRef.current = false;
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

  const modalTitle = isOverwriteRemoteConfirm
    ? t("sync.overwriteRemoteTitle")
    : isReplaceConfirm || isMismatchChoice
    ? t("sync.replaceTitle")
    : isCreateFreshVault
    ? t("sync.remoteEmptyCreateTitle")
    : isRemoteEmptyChoice
    ? t("sync.remoteEmptyTitle")
    : t("sync.modalTitle");

  const modalVariant =
    isCreateFreshVault || isOverwriteRemoteConfirm
      ? "danger"
      : isReplaceConfirm || isMismatchChoice || isRemoteEmptyChoice
      ? "security"
      : "default";

  const modalFooter = isOverwriteRemoteConfirm ? (
    <div className="flex justify-between gap-2">
      <Button
        type="button"
        variant="secondary"
        size="sm"
        onClick={() => {
          setIsOverwriteRemoteConfirm(false);
          setIsMismatchChoice(true);
          clearError();
        }}
        disabled={isBusy}
      >
        {t("common.back")}
      </Button>
      <Button
        type="button"
        variant="danger"
        size="sm"
        isLoading={isBusy}
        shake={isShaking}
        icon={<UploadCloud size={13} />}
        onClick={() => void handleOverwriteRemoteWithLocal()}
      >
        <span>{t("sync.overwriteRemoteSubmitBtn")}</span>
      </Button>
    </div>
  ) : isReplaceConfirm ? (
    <div className="flex justify-between gap-2">
      <Button
        type="button"
        variant="secondary"
        size="sm"
        onClick={() => {
          if (initialView === "replace-confirm") {
            handleCancelReplace();
          } else {
            setIsReplaceConfirm(false);
            setIsMismatchChoice(true);
            setReplacePassword("");
            clearError();
          }
        }}
        disabled={isBusy}
      >
        {t("common.back")}
      </Button>
      <Button
        type="submit"
        form={replaceFormId}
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
  ) : isMismatchChoice ? (
    <div className="flex justify-end">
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
  ) : isCreateFreshVault ? (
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
        form={createFreshFormId}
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
  ) : isRemoteEmptyChoice ? (
    <div className="flex justify-end">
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
  ) : (
    <div className="flex justify-end gap-2">
      <Button type="button" variant="secondary" size="sm" onClick={handleModalClose} disabled={isBusy}>
        {t("common.cancel")}
      </Button>
      <Button
        type="submit"
        form={connectFormId}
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
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleModalClose}
      title={modalTitle}
      maxWidth="md"
      variant={modalVariant}
      dismissible={!isBusy}
      footer={modalFooter}
    >
      {isOverwriteRemoteConfirm ? (
        <div className="flex flex-col gap-3.5 text-left">
          <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
            {t("sync.overwriteRemoteWarning")}
          </p>
          <FormErrorSlot error={error} />
        </div>
      ) : isMismatchChoice ? (
        <div className="flex flex-col gap-3.5 text-left">
          <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-300 text-pretty">
            {t("sync.replaceChoiceDesc")}
          </p>

          <div className="flex flex-col gap-2.5 p-0.5">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => {
                clearError();
                setIsMismatchChoice(false);
                setIsReplaceConfirm(true);
                setReplacePassword("");
              }}
              className="group spotlight-card relative w-full p-3.5 rounded-xl border border-zinc-200/90 dark:border-zinc-800/90 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800/70 hover:border-zinc-300 dark:hover:border-zinc-700 transition-colors flex items-center gap-3.5 text-left cursor-pointer disabled:opacity-50 shadow-xs dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.03)]"
            >
              <SpotlightBorder radius={12} glowSize={160} />
              <CloudDownload
                size={18}
                strokeWidth={1.75}
                className="text-zinc-700 dark:text-zinc-200 shrink-0"
              />
              <div className="flex-1 flex flex-col gap-0.5 min-w-0">
                <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                  {t("sync.replaceUseRemoteTitle")}
                </span>
                <span className="text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
                  {t("sync.replaceUseRemoteDesc")}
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
                setIsMismatchChoice(false);
                setIsOverwriteRemoteConfirm(true);
              }}
              className="group spotlight-card relative w-full p-3.5 rounded-xl border border-zinc-200/90 dark:border-zinc-800/90 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800/70 hover:border-rose-300/80 dark:hover:border-rose-500/35 transition-colors flex items-center gap-3.5 text-left cursor-pointer disabled:opacity-50 shadow-xs dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.03)]"
              style={{ "--glow-color": "rgb(244 63 94)" } as React.CSSProperties}
            >
              <SpotlightBorder radius={12} glowSize={160} />
              <UploadCloud
                size={18}
                strokeWidth={1.75}
                className="text-rose-500 dark:text-rose-400 shrink-0"
              />
              <div className="flex-1 flex flex-col gap-0.5 min-w-0">
                <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                  {t("sync.replaceOverwriteRemoteTitle")}
                </span>
                <span className="text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
                  {t("sync.replaceOverwriteRemoteDesc")}
                </span>
              </div>
              <ChevronRight
                size={15}
                className="text-zinc-400 dark:text-zinc-500 group-hover:text-rose-500 dark:group-hover:text-rose-400 transition-colors shrink-0"
              />
            </button>
          </div>

          <FormErrorSlot error={error} />
        </div>
      ) : isReplaceConfirm ? (
        <form id={replaceFormId} onSubmit={handleConfirmReplace} className="flex flex-col gap-3.5 text-left">
          <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
            {t("sync.replaceWarning")}
          </p>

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
        </form>
      ) : isCreateFreshVault ? (
        <form id={createFreshFormId} onSubmit={handleCreateFreshVaultForPending} className="flex flex-col gap-3.5 text-left">
          <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
            {t("sync.remoteEmptyCreateWarn")}
          </p>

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

          <PasswordStrengthMeter password={newVaultPassword} className="-mt-1" />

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
        </form>
      ) : isRemoteEmptyChoice ? (
        <div className="flex flex-col gap-3.5 text-left">
          <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-300 text-pretty">
            {t("sync.remoteEmptyDesc")}
          </p>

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
              className="group spotlight-card relative w-full p-3.5 rounded-xl border border-zinc-200/90 dark:border-zinc-800/90 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800/70 hover:border-rose-300/80 dark:hover:border-rose-500/35 transition-colors flex items-center gap-3.5 text-left cursor-pointer disabled:opacity-50 shadow-xs dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.03)]"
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
        </div>
      ) : (
        <form id={connectFormId} onSubmit={handleSubmit} className="flex flex-col gap-3.5 text-left">
          <SyncProviderFields
            provider={provider}
            onProviderChange={setProvider}
            showAdvanced={showAdvanced}
            onToggleAdvanced={() => setShowAdvanced((v) => !v)}
            isBusy={isBusy}
            onClearError={clearError}
            folderPath={folderPath}
            onFolderPathChange={setFolderPath}
            onBrowseFolder={() => void handleBrowseFolder()}
            webdavUrl={webdavUrl}
            onWebdavUrlChange={setWebdavUrl}
            webdavUser={webdavUser}
            onWebdavUserChange={setWebdavUser}
            webdavPass={webdavPass}
            onWebdavPassChange={setWebdavPass}
            s3Endpoint={s3Endpoint}
            onS3EndpointChange={setS3Endpoint}
            s3Bucket={s3Bucket}
            onS3BucketChange={setS3Bucket}
            s3Region={s3Region}
            onS3RegionChange={setS3Region}
            s3Prefix={s3Prefix}
            onS3PrefixChange={setS3Prefix}
            s3AccessKey={s3AccessKey}
            onS3AccessKeyChange={setS3AccessKey}
            s3SecretKey={s3SecretKey}
            onS3SecretKeyChange={setS3SecretKey}
            s3PathStyle={s3PathStyle}
            onS3PathStyleChange={setS3PathStyle}
          />

          <FormErrorSlot error={error} />
        </form>
      )}
    </Modal>
  );
};
