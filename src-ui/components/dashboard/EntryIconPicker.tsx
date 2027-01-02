// ============================================================================
// File: EntryIconPicker.tsx
// Description: Interactive popover for customizing a vault entry's icon via
//              Stage Preview, Segmented Control (From web | Upload), drag-and-drop
//              upload, and zero-jump inline status/error feedback.
// ============================================================================

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, Globe, ImagePlus, Loader2, Pencil, Upload } from "lucide-react";
import { EntryIcon } from "../common/EntryIcon";
import { Tooltip } from "../common/Tooltip";
import { fetchWebsiteFavicon } from "../../services/tauriApi";
import {
  isSafeEntryIconDataUrl,
  normalizeIconFromDataUrl,
  normalizeIconFromFile,
} from "../../utils/entryIcon";
import { useI18n } from "../../i18n";

type PickerTab = "web" | "upload";

export interface EntryIconPickerProps {
  template: string;
  icon?: string | null;
  suggestedUrl?: string;
  onChange: (nextIcon: string | null) => void;
  sizeClass?: string;
  fallbackSize?: number;
  disabled?: boolean;
}

// ----------------------------------------------------------------------------
// 1. EntryIconPicker
// - Clickable entry icon button with a portaled 3-tier popover (Stage Preview,
//   Segmented Control, and fixed-height Website Fetch / Upload Dropzone).
// ----------------------------------------------------------------------------
export const EntryIconPicker: React.FC<EntryIconPickerProps> = ({
  template,
  icon,
  suggestedUrl = "",
  onChange,
  sizeClass = "w-8 h-8 rounded-lg",
  fallbackSize = 16,
  disabled = false,
}) => {
  const { t } = useI18n();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const fetchingRef = useRef(false);
  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<PickerTab>("web");
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [urlInput, setUrlInput] = useState("");
  const [isFetching, setIsFetching] = useState(false);
  const [webFailed, setWebFailed] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const hasCustomIcon = isSafeEntryIconDataUrl(icon);

  useEffect(() => {
    if (!isOpen) return;
    setUrlInput((prev) => prev || suggestedUrl.trim());
    setWebFailed(false);
    setUploadError(null);
    setIsDraggingFile(false);

    const updatePos = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const width = 300;
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
      const top = Math.min(rect.bottom + 8, window.innerHeight - 250);
      setPos({ top, left });
    };
    updatePos();

    const handleOutside = (e: PointerEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) {
        return;
      }
      setIsOpen(false);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", handleOutside);
    document.addEventListener("keydown", handleKey, true);
    window.addEventListener("resize", updatePos);
    window.addEventListener("scroll", updatePos, true);
    return () => {
      document.removeEventListener("pointerdown", handleOutside);
      document.removeEventListener("keydown", handleKey, true);
      window.removeEventListener("resize", updatePos);
      window.removeEventListener("scroll", updatePos, true);
    };
  }, [isOpen, suggestedUrl]);

  const handleFetchFavicon = async () => {
    const trimmed = urlInput.trim();
    if (!trimmed || fetchingRef.current || isFetching) return;
    fetchingRef.current = true;
    setIsFetching(true);
    setWebFailed(false);
    try {
      const rawDataUrl = await fetchWebsiteFavicon(trimmed);
      const normalized = await normalizeIconFromDataUrl(rawDataUrl);
      onChange(normalized);
      setIsOpen(false);
    } catch {
      setWebFailed(true);
    } finally {
      fetchingRef.current = false;
      setIsFetching(false);
    }
  };

  const processUploadFile = async (file: File) => {
    setUploadError(null);
    try {
      const normalized = await normalizeIconFromFile(file);
      onChange(normalized);
      setIsOpen(false);
    } catch (err) {
      const code = err instanceof Error ? err.message : "";
      if (code === "ICON_ERR_SVG") {
        setUploadError(t("icon.errSvg"));
      } else if (code === "ICON_ERR_SIZE") {
        setUploadError(t("icon.errSize"));
      } else {
        setUploadError(t("icon.errDecode"));
      }
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    await processUploadFile(file);
  };

  return (
    <>
      <Tooltip content={t("icon.customizeTooltip")} placement="bottom" disabled={isOpen || disabled}>
        <button
          ref={triggerRef}
          type="button"
          disabled={disabled}
          aria-label={t("icon.customizeTooltip")}
          aria-haspopup="dialog"
          aria-expanded={isOpen}
          onClick={() => setIsOpen((v) => !v)}
          className={`group relative ${sizeClass} overflow-hidden flex items-center justify-center shrink-0 shadow-xs transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
            hasCustomIcon
              ? "border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-100"
              : "bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950"
          }`}
        >
          <EntryIcon template={template} icon={icon} fallbackSize={fallbackSize} />
          {isFetching ? (
            <span
              aria-hidden="true"
              className="absolute inset-0 bg-zinc-950/55 text-white flex items-center justify-center"
            >
              <Loader2 size={14} className="animate-spin" />
            </span>
          ) : (
            <span
              aria-hidden="true"
              className="absolute inset-0 bg-black/50 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity duration-150"
            >
              {hasCustomIcon ? <Pencil size={13} /> : <ImagePlus size={14} />}
            </span>
          )}
        </button>
      </Tooltip>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/x-icon,.ico"
        className="hidden"
        onChange={(e) => void handleFileChange(e)}
      />

      {isOpen &&
        pos &&
        createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label={t("icon.pickerTitle")}
            style={{ top: pos.top, left: pos.left }}
            className="fixed z-[95] w-[300px] rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700/90 shadow-2xl p-3.5 flex flex-col gap-3 text-left animate-pop-in"
          >
            {/* Tier 1: Compact Header (trigger icon above acts as live preview) */}
            <div className="flex items-center justify-between gap-2 min-w-0">
              <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                {t("icon.pickerTitle")}
              </span>
              {hasCustomIcon && (
                <button
                  type="button"
                  onClick={() => {
                    onChange(null);
                    setIsOpen(false);
                  }}
                  className="px-2 py-0.5 rounded-lg text-[11px] font-medium text-zinc-500 hover:text-rose-600 hover:bg-rose-500/10 dark:text-zinc-400 dark:hover:text-rose-400 transition-colors cursor-pointer shrink-0"
                >
                  {t("icon.removeBtn")}
                </button>
              )}
            </div>

            {/* Tier 2: Segmented Mode Switcher */}
            <div
              role="tablist"
              aria-label={t("icon.pickerTitle")}
              className="grid grid-cols-2 gap-1 p-0.5 rounded-xl bg-zinc-100 dark:bg-zinc-800/80 border border-zinc-200/70 dark:border-zinc-700/60"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "web"}
                onClick={() => {
                  setActiveTab("web");
                  setUploadError(null);
                }}
                className={`h-7 rounded-[9px] text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  activeTab === "web"
                    ? "bg-white dark:bg-zinc-900 text-zinc-950 dark:text-white shadow-2xs"
                    : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200"
                }`}
              >
                <Globe size={12} />
                <span>{t("icon.tabWeb")}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "upload"}
                onClick={() => {
                  setActiveTab("upload");
                  setWebFailed(false);
                }}
                className={`h-7 rounded-[9px] text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  activeTab === "upload"
                    ? "bg-white dark:bg-zinc-900 text-zinc-950 dark:text-white shadow-2xs"
                    : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200"
                }`}
              >
                <Upload size={12} />
                <span>{t("icon.tabUpload")}</span>
              </button>
            </div>

            {/* Tier 3: Active Mode Body (fixed-height rhythm, zero layout jump) */}
            {activeTab === "web" ? (
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={urlInput}
                    onChange={(e) => {
                      setUrlInput(e.target.value);
                      if (webFailed) setWebFailed(false);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void handleFetchFavicon();
                      }
                    }}
                    placeholder={t("icon.urlPlaceholder")}
                    aria-label={t("icon.fromWebsiteLabel")}
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    className="flex-1 min-w-0 h-8 px-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-xs text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-500 focus:outline-none focus:border-zinc-800 dark:focus:border-zinc-400"
                  />
                  <button
                    type="button"
                    disabled={isFetching || !urlInput.trim()}
                    onClick={() => void handleFetchFavicon()}
                    className="h-8 px-3 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed shrink-0"
                  >
                    {t("icon.fetchBtn")}
                  </button>
                </div>

                {/* Single dedicated inline status/error slot — no boxed badge jump */}
                <div className="min-h-[32px] flex items-start">
                  {webFailed ? (
                    <p
                      role="alert"
                      className="text-[11px] leading-snug text-rose-600 dark:text-rose-400"
                    >
                      <span>{t("icon.fetchFailed")} </span>
                      <button
                        type="button"
                        onClick={() => {
                          setWebFailed(false);
                          setActiveTab("upload");
                        }}
                        className="inline-flex items-center gap-0.5 font-semibold text-zinc-900 dark:text-zinc-100 underline underline-offset-2 hover:opacity-80 cursor-pointer"
                      >
                        <span>{t("icon.switchToUpload")}</span>
                        <ArrowRight size={11} className="shrink-0" />
                      </button>
                    </p>
                  ) : (
                    <p className="text-[11px] leading-snug text-zinc-500 dark:text-zinc-400">
                      {t("icon.directPrivacyNote")}
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <div
                role="button"
                tabIndex={0}
                onClick={() => fileInputRef.current?.click()}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDraggingFile(true);
                }}
                onDragLeave={() => setIsDraggingFile(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDraggingFile(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file) void processUploadFile(file);
                }}
                className={`rounded-xl border border-dashed px-3 py-4 flex flex-col items-center justify-center gap-1.5 text-center transition-colors cursor-pointer ${
                  isDraggingFile
                    ? "border-zinc-900 dark:border-zinc-100 bg-zinc-100 dark:bg-zinc-800/80"
                    : uploadError
                      ? "border-rose-300 dark:border-rose-800 bg-rose-50/40 dark:bg-rose-950/20"
                      : "border-zinc-300 dark:border-zinc-700 bg-zinc-50/70 dark:bg-zinc-950/50 hover:border-zinc-400 dark:hover:border-zinc-600 hover:bg-zinc-100/70 dark:hover:bg-zinc-900"
                }`}
              >
                <Upload size={16} className="text-zinc-500 dark:text-zinc-400" />
                <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                  {t("icon.dropzoneTitle")}
                </span>
                {uploadError ? (
                  <span role="alert" className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                    {uploadError}
                  </span>
                ) : (
                  <span className="text-[10px] text-zinc-500 dark:text-zinc-400">
                    {t("icon.dropzoneLimit")}
                  </span>
                )}
              </div>
            )}
          </div>,
          document.body
        )}
    </>
  );
};
