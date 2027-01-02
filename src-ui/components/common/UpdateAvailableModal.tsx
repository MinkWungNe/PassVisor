// ============================================================================
// File: UpdateAvailableModal.tsx
// Description: Modal presenting an available PassVisor release with options to
//              auto-install (signed Windows Installer), download (Portable),
//              skip this specific version, or remind later.
// ============================================================================

import React, { useEffect, useState } from "react";
import { Download, ExternalLink, RefreshCw, Sparkles } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Modal } from "./Modal";
import { Button } from "./Button";
import { ReleaseNotesMarkdown } from "./ReleaseNotesMarkdown";
import { useI18n } from "../../i18n";
import {
  type AppUpdateInfo,
  type UpdateProgressEvent,
  installAppUpdate,
  listenUpdateProgress,
} from "../../services/updater";
import { isTauri } from "../../services/tauriApi";
import { logSafeError } from "../../utils/error";

interface UpdateAvailableModalProps {
  isOpen: boolean;
  updateInfo: AppUpdateInfo | null;
  onClose: () => void;
  onSkipVersion: (version: string) => void;
  onNotify?: (msg: string, type?: "info" | "error") => void;
}

export const UpdateAvailableModal: React.FC<UpdateAvailableModalProps> = ({
  isOpen,
  updateInfo,
  onClose,
  onSkipVersion,
  onNotify,
}) => {
  const { t } = useI18n();
  const [isInstalling, setIsInstalling] = useState(false);
  const [progress, setProgress] = useState<UpdateProgressEvent | null>(null);
  const [installError, setInstallError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setIsInstalling(false);
      setProgress(null);
      setInstallError(null);
      return;
    }

    let unlisten: (() => void) | null = null;
    void listenUpdateProgress((payload) => {
      setProgress(payload);
    }).then((fn) => {
      unlisten = fn;
    });

    return () => {
      unlisten?.();
    };
  }, [isOpen]);

  if (!updateInfo) return null;

  const progressPct =
    progress && progress.total && progress.total > 0
      ? Math.min(100, Math.round((progress.downloaded / progress.total) * 100))
      : null;

  const handleOpenReleasePage = async () => {
    try {
      if (isTauri()) {
        await openUrl(updateInfo.release_url);
      } else {
        window.open(updateInfo.release_url, "_blank", "noopener,noreferrer");
      }
      onClose();
    } catch (err) {
      logSafeError("UpdateAvailableModal.openRelease", err);
      onNotify?.(t("updater.errCheckFailed"), "error");
    }
  };

  const handlePrimaryAction = async () => {
    if (isInstalling) return;
    if (!updateInfo.can_auto_install) {
      await handleOpenReleasePage();
      return;
    }

    setInstallError(null);
    setIsInstalling(true);
    setProgress({ downloaded: 0, total: null });
    try {
      await installAppUpdate();
    } catch (err) {
      logSafeError("UpdateAvailableModal.install", err);
      setIsInstalling(false);
      setInstallError(t("updater.errInstallFailed"));
    }
  };

  const footer = (
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={isInstalling}
        onClick={() => {
          onSkipVersion(updateInfo.latest_version);
          onClose();
        }}
      >
        {t("updater.skipVersionBtn")}
      </Button>
      <div className="flex items-center justify-end gap-2">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={isInstalling}
          onClick={onClose}
        >
          {t("updater.laterBtn")}
        </Button>
        <Button
          type="button"
          variant="primary"
          size="sm"
          isLoading={isInstalling}
          icon={updateInfo.can_auto_install ? <RefreshCw size={14} /> : <Download size={14} />}
          onClick={() => void handlePrimaryAction()}
        >
          <span>
            {isInstalling
              ? t("updater.installingBtn")
              : updateInfo.can_auto_install
                ? t("updater.installNowBtn")
                : t("updater.downloadBtn")}
          </span>
        </Button>
      </div>
    </div>
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => {
        if (!isInstalling) onClose();
      }}
      title={t("updater.modalTitle")}
      maxWidth="md"
      dismissible={!isInstalling}
      footer={footer}
    >
      <div className="flex flex-col gap-3.5 text-left">
        <div className="flex items-center gap-3 p-3 rounded-xl bg-zinc-50 dark:bg-zinc-950/60 border border-zinc-200 dark:border-zinc-800">
          <div className="w-9 h-9 rounded-xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 flex items-center justify-center shrink-0">
            <Sparkles size={17} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              {t("updater.newVersionHeading", { version: `v${updateInfo.latest_version}` })}
            </div>
            <div className="text-xs text-zinc-500 dark:text-zinc-400 font-mono">
              v{updateInfo.current_version} → v{updateInfo.latest_version}
            </div>
          </div>
        </div>

        {updateInfo.is_portable && (
          <p className="text-xs text-amber-700 dark:text-amber-400 leading-relaxed">
            {t("updater.portableNote")}
          </p>
        )}

        {updateInfo.notes && (
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              {t("updater.whatsNewLabel")}
            </span>
            <div className="max-h-60 overflow-y-auto p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-950/60 border border-zinc-200 dark:border-zinc-800">
              <ReleaseNotesMarkdown content={updateInfo.notes} />
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={() => void handleOpenReleasePage()}
          disabled={isInstalling}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors w-fit cursor-pointer"
        >
          <ExternalLink size={13} />
          <span>{t("updater.viewReleaseNotes")}</span>
        </button>

        {isInstalling && (
          <div className="flex flex-col gap-1.5 pt-1">
            <div className="flex items-center justify-between text-xs text-zinc-600 dark:text-zinc-300">
              <span>{t("updater.downloadingStatus")}</span>
              {progressPct !== null && <span className="font-mono">{progressPct}%</span>}
            </div>
            <div className="w-full h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
              <div
                className="h-full bg-zinc-900 dark:bg-zinc-100 transition-all duration-200"
                style={{ width: `${progressPct ?? 35}%` }}
              />
            </div>
          </div>
        )}

        {installError && (
          <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
            {installError}
          </p>
        )}
      </div>
    </Modal>
  );
};
