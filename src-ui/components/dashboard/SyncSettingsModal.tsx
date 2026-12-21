// ============================================================================
// File: SyncSettingsModal.tsx
// Description: Modal allowing an unlocked vault to connect or switch its BYOS
//              sync storage provider (Google Drive by default, with Local Folder
//              and WebDAV tucked inside Advanced options).
// ============================================================================

import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  FolderSync,
  Globe,
  KeyRound,
} from "lucide-react";
import {
  cancelPendingReplaceSync,
  configureSyncLocalFolder,
  configureSyncWebDav,
  replaceLocalVaultWithPendingSync,
  startGDriveOAuth,
} from "../../services/tauriApi";
import { pickSyncFolder } from "../../services/fileTransfer";
import { SyncStatus } from "../../types";
import { getErrorCode, getErrorMessage } from "../../utils/error";
import { useFormError } from "../../hooks/useFormError";
import { useI18n } from "../../i18n";
import { Modal } from "../common/Modal";
import { GoogleDriveIcon } from "../common/GoogleDriveIcon";
import { Input } from "../common/Input";
import { Button } from "../common/Button";
import { FormErrorSlot } from "../common/FormErrorSlot";

type ProviderChoice = "g_drive" | "local_folder" | "web_dav";

export interface SyncSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentStatus?: SyncStatus | null;
  onConfigured: () => Promise<void> | void;
  onVaultReplaced?: () => Promise<void> | void;
}

export const SyncSettingsModal: React.FC<SyncSettingsModalProps> = ({
  isOpen,
  onClose,
  currentStatus,
  onConfigured,
  onVaultReplaced,
}) => {
  const { t } = useI18n();
  const [provider, setProvider] = useState<ProviderChoice>("g_drive");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [folderPath, setFolderPath] = useState("");
  const [webdavUrl, setWebdavUrl] = useState("");
  const [webdavUser, setWebdavUser] = useState("");
  const [webdavPass, setWebdavPass] = useState("");
  const [isReplaceConfirm, setIsReplaceConfirm] = useState(false);
  const [replacePassword, setReplacePassword] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const { error, isShaking, triggerError, clearError } = useFormError();

  useEffect(() => {
    if (isOpen) {
      clearError();
      setIsBusy(false);
      setIsReplaceConfirm(false);
      setReplacePassword("");
      if (currentStatus?.provider_type === "local_folder") {
        setProvider("local_folder");
        setShowAdvanced(true);
        setFolderPath(currentStatus.provider_label ?? "");
      } else if (currentStatus?.provider_type === "web_dav") {
        setProvider("web_dav");
        setShowAdvanced(true);
        setWebdavUrl(currentStatus.provider_label ?? "");
      } else {
        setProvider("g_drive");
        setShowAdvanced(false);
      }
    } else {
      setWebdavPass("");
      setIsReplaceConfirm(false);
      setReplacePassword("");
    }
  }, [isOpen, currentStatus, clearError]);

  const handleModalClose = () => {
    if (isReplaceConfirm) {
      cancelPendingReplaceSync().catch(() => {});
    }
    onClose();
  };

  const handleCancelReplace = () => {
    cancelPendingReplaceSync().catch(() => {});
    setIsReplaceConfirm(false);
    setReplacePassword("");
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

  const handleSubmit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    clearError();
    setIsBusy(true);
    try {
      if (provider === "local_folder") {
        await configureSyncLocalFolder(folderPath.trim());
      } else if (provider === "web_dav") {
        const pwd = webdavPass;
        setWebdavPass("");
        await configureSyncWebDav(webdavUrl.trim(), webdavUser.trim(), pwd);
      } else {
        await startGDriveOAuth(null, null);
      }
      await onConfigured();
      onClose();
    } catch (err: unknown) {
      const code = getErrorCode(err);
      if (code === "SYNC_VAULT_MISMATCH") {
        setIsReplaceConfirm(true);
        setReplacePassword("");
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

  const handleConfirmReplace = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!replacePassword) return;
    clearError();
    setIsBusy(true);

    const pwd = replacePassword;
    setReplacePassword("");

    try {
      await replaceLocalVaultWithPendingSync(pwd);
      await (onVaultReplaced ?? onConfigured)();
      onClose();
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

  const canSubmit =
    provider === "local_folder"
      ? folderPath.trim().length > 0
      : provider === "web_dav"
      ? webdavUrl.trim().length > 0 && webdavUser.trim().length > 0 && webdavPass.length > 0
      : true;

  return (
    <Modal isOpen={isOpen} onClose={handleModalClose} title={t("sync.modalTitle")} maxWidth="md">
      {isReplaceConfirm ? (
        <form onSubmit={handleConfirmReplace} className="flex flex-col gap-3.5 text-left">
          <div className="border-y border-zinc-200/80 dark:border-zinc-800/80 py-3 flex items-start gap-2.5">
            <AlertTriangle
              size={15}
              className="text-amber-500 dark:text-amber-400 shrink-0 mt-0.5"
            />
            <div className="flex flex-col gap-1 min-w-0">
              <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                {t("sync.replaceTitle")}
              </span>
              <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                {t("sync.replaceWarning")}
              </p>
            </div>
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
      ) : (
        <form onSubmit={handleSubmit} className="flex flex-col gap-3.5 text-left">
        {/* Primary Recommended Provider: Google Drive */}
        <button
          type="button"
          onClick={() => {
            setProvider("g_drive");
            clearError();
          }}
          className={`w-full rounded-2xl border p-3.5 text-left transition-colors cursor-pointer ${
            provider === "g_drive"
              ? "border-zinc-900 dark:border-zinc-100 bg-zinc-50 dark:bg-zinc-950/70"
              : "border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/50 hover:border-zinc-300 dark:hover:border-zinc-700"
          }`}
        >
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

        {/* Collapsible Advanced Options */}
        <div className="flex flex-col gap-2.5">
          <button
            type="button"
            aria-expanded={showAdvanced}
            onClick={() => setShowAdvanced((v) => !v)}
            className="flex items-center justify-between w-full px-1 py-1 text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 transition-colors cursor-pointer"
          >
            <span>{t("sync.advancedOptions")}</span>
            <ChevronDown
              size={14}
              className={`transition-transform duration-200 ${showAdvanced ? "rotate-180" : ""}`}
            />
          </button>

          {showAdvanced && (
            <div className="flex flex-col gap-3 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/80 dark:bg-zinc-950/60 p-3">
              <div className="p-1 rounded-xl bg-zinc-200/80 dark:bg-zinc-900 border border-zinc-300/70 dark:border-zinc-800 grid grid-cols-2 gap-1">
                {(
                  [
                    { id: "local_folder" as ProviderChoice, label: t("sync.providerLocal"), icon: FolderSync },
                    { id: "web_dav" as ProviderChoice, label: "WebDAV", icon: Globe },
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
                      className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                        active
                          ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white shadow-xs"
                          : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200"
                      }`}
                    >
                      <Icon size={14} className="shrink-0" />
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
              : t("sync.connectAndSyncBtn")}
          </Button>
        </div>
      </form>
      )}
    </Modal>
  );
};
