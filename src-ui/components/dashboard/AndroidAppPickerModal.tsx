// ============================================================================
// File: AndroidAppPickerModal.tsx
// Description: Android-only searchable launcher app picker allowing everyday users
//              to link installed apps to a login card without typing package IDs.
// ============================================================================

import React, { useEffect, useMemo, useState } from "react";
import { Check, Smartphone } from "lucide-react";
import { InstalledAndroidApp } from "../../types";
import { listInstalledAndroidApps } from "../../services/tauriApi";
import { useI18n } from "../../i18n";
import { Modal } from "../common/Modal";
import { SearchBar } from "../common/SearchBar";
import { Button } from "../common/Button";

export interface AndroidAppPickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedPackages: string[];
  onTogglePackage: (packageName: string, appLabel?: string) => void;
  onAppsLoaded?: (apps: InstalledAndroidApp[]) => void;
}

// ----------------------------------------------------------------------------
// 1. AndroidAppPickerModal
// - Searchable modal listing installed Android apps to link package IDs to a login card.
//
// Args:
//   - isOpen: Controls modal visibility and triggers app list loading.
//   - onClose: Callback invoked when dismissing the modal.
//   - selectedPackages: Currently linked Android package names.
//   - onTogglePackage: Adds or removes a package from the linked selection.
//   - onAppsLoaded: Optional callback receiving the loaded installed app list.
//
// Return:
//   - React.ReactElement: Rendered searchable Android app picker modal.
// ----------------------------------------------------------------------------
export const AndroidAppPickerModal: React.FC<AndroidAppPickerModalProps> = ({
  isOpen,
  onClose,
  selectedPackages,
  onTogglePackage,
  onAppsLoaded,
}) => {
  const { t } = useI18n();
  const [apps, setApps] = useState<InstalledAndroidApp[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!isOpen) {
      setQuery("");
      return;
    }
    let active = true;
    setIsLoading(true);
    listInstalledAndroidApps()
      .then((list) => {
        if (!active) return;
        setApps(list);
        onAppsLoaded?.(list);
      })
      .catch(() => {
        if (active) setApps([]);
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, onAppsLoaded]);

  const filteredApps = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return apps;
    return apps.filter(
      (app) =>
        app.label.toLowerCase().includes(q) ||
        app.package_name.toLowerCase().includes(q)
    );
  }, [apps, query]);

  const selectedSet = useMemo(
    () => new Set(selectedPackages.map((p) => p.toLowerCase())),
    [selectedPackages]
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={t("form.androidAppsPickerTitle")}
      maxWidth="md"
      footer={
        <div className="flex justify-end">
          <Button type="button" variant="primary" size="sm" onClick={onClose}>
            {selectedPackages.length > 0
              ? t("common.doneCount", { count: selectedPackages.length })
              : t("common.done")}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3 text-left">
        <SearchBar
          value={query}
          onChange={setQuery}
          placeholder={t("form.androidAppsSearchPlaceholder")}
          clearAriaLabel={t("list.clearSearch")}
          isMobile={true}
        />

        <div className="max-h-72 overflow-y-auto flex flex-col gap-1.5 pr-0.5">
          {isLoading ? (
            <p className="py-8 text-center text-xs text-zinc-500 dark:text-zinc-400">
              {t("form.androidAppsLoading")}
            </p>
          ) : filteredApps.length === 0 ? (
            <p className="py-8 text-center text-xs text-zinc-500 dark:text-zinc-400">
              {t("form.androidAppsEmpty")}
            </p>
          ) : (
            filteredApps.map((app) => {
              const isSelected = selectedSet.has(app.package_name.toLowerCase());
              return (
                <button
                  key={app.package_name}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => onTogglePackage(app.package_name, app.label)}
                  className={`flex items-center justify-between gap-3 p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                    isSelected
                      ? "border-zinc-900 dark:border-zinc-100 bg-zinc-100 dark:bg-zinc-800"
                      : "border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950/60 hover:border-zinc-300 dark:hover:border-zinc-700"
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    {app.icon_data_url ? (
                      <img
                        src={app.icon_data_url}
                        alt=""
                        className="w-8 h-8 rounded-lg object-contain shrink-0 bg-zinc-100 dark:bg-zinc-900"
                      />
                    ) : (
                      <div className="w-8 h-8 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex items-center justify-center text-zinc-500 shrink-0">
                        <Smartphone size={15} />
                      </div>
                    )}
                    <div className="flex flex-col min-w-0 flex-1">
                      <span className="text-xs font-semibold text-zinc-950 dark:text-white truncate">
                        {app.label}
                      </span>
                      <span className="text-[10px] font-mono text-zinc-500 dark:text-zinc-400 truncate">
                        {app.package_name}
                      </span>
                    </div>
                  </div>
                  <span
                    className={`w-5 h-5 rounded-full flex items-center justify-center border shrink-0 transition-colors ${
                      isSelected
                        ? "bg-zinc-900 border-zinc-900 text-white dark:bg-zinc-100 dark:border-zinc-100 dark:text-zinc-950"
                        : "border-zinc-300 dark:border-zinc-700 text-transparent"
                    }`}
                  >
                    <Check size={12} strokeWidth={2.5} />
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </Modal>
  );
};
