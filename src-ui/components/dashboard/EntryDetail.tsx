// ============================================================================
// File: EntryDetail.tsx
// Description: Decrypted entry inspection pane featuring a Hero Identity Header,
//              Unified Seamless Field List, automated password strength analysis,
//              1-click secure copy with feedback, and tactile obsidian elevation.
// ============================================================================

import React, { useEffect, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Tooltip } from "../common/Tooltip";
import {
  Copy,
  Check,
  Eye,
  EyeOff,
  Star,
  Edit3,
  Trash2,
  ExternalLink,
  ShieldCheck,
  Clock,
  Plus,
  Sparkles,
  Globe,
  User,
  Hash,
  Lock,
  RotateCcw,
  History,
  ChevronDown,
  Smartphone,
  Calendar,
  CopyPlus,
  Paperclip,
  Download,
  KeyRound,
} from "lucide-react";
import { AttachmentMeta, getEntryCategories, getEntryTemplate, isBuiltinTemplate, PasskeySummary, VaultEntry, CustomField } from "../../types";
import { EntryIcon } from "../common/EntryIcon";
import { LabelIcon } from "../common/LabelIcon";
import { getLabelStyle, LABEL_COLOR_TOKENS, useLabelStylesVersion } from "../../services/labelStyles";
import { calculatePasswordStrength } from "../../services/passwordGen";
import {
  addEntryAttachment,
  deleteEntryAttachment,
  deleteEntryPasskey,
  exportEntryAttachment,
  isTauri,
  listEntryAttachments,
  listEntryPasskeys,
} from "../../services/tauriApi";
import { useI18n } from "../../i18n";
import { useRubberBand } from "../../hooks/useRubberBand";
import { RubberBandGlowBars } from "../common/RubberBandGlowBars";
import { TotpFieldView } from "./TotpFieldView";
import { getTrashDaysLeft } from "../../utils/trash";
import { logSafeError } from "../../utils/error";
import logoBlack from "../../../assets/brand/PassVisor_Logo-Detail-Black.svg";
import logoWhite from "../../../assets/brand/PassVisor_Logo-Detail-White.svg";

export interface EntryDetailProps {
  entry: VaultEntry | null;
  onEdit: (entry: VaultEntry) => void;
  onDelete: (id: string) => void;
  onToggleFavorite: (id: string) => void;
  onCopy: (text: string, fieldId?: string, isSensitive?: boolean) => void;
  copiedFieldId: string | null;
  onAddNew?: () => void;
  onOpenGenerator?: () => void;
  isMobile?: boolean;
  isTrashed?: boolean;
  deletedAt?: number | null;
  onRestore?: (id: string) => void;
  onPurge?: (id: string) => void;
  onDuplicate?: (id: string) => void;
  onToast?: (msg: string, variant?: "success" | "error") => void;
}

const NON_PASSWORD_CONCEALED_ID_RE =
  /^(cvv|cvc|cvn|cid|csc|pin|atm_?pin|puk|otp|passcode|card_number|account_number|id_number)$/i;
const NON_PASSWORD_CONCEALED_LABEL_RE =
  /(?:^|[\s_\-/])(cvv|cvc|cvn|cid|csc|pin|puk|otp|passcode)(?:$|[\s_\-/])|security\s*code|card\s*code|mã\s*bảo\s*mật|mã\s*pin|mã\s*cvv|mã\s*thẻ|số\s*pin/i;

export function shouldEvaluatePasswordStrength(field: CustomField): boolean {
  if (field.field_type !== "concealed") return false;
  if (NON_PASSWORD_CONCEALED_ID_RE.test((field.id ?? "").trim())) return false;
  if (NON_PASSWORD_CONCEALED_LABEL_RE.test((field.label ?? "").trim())) return false;
  return true;
}

export function parseSafeHttpUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed);
  const candidate = hasScheme ? trimmed : `https://${trimmed}`;

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

// ----------------------------------------------------------------------------
// Helper: Field Semantic Icon Mapper
// ----------------------------------------------------------------------------
function getFieldIcon(field: CustomField, size = 14) {
  switch (field.field_type) {
    case "url":
      return <Globe size={size} />;

    case "concealed":
      return <Lock size={size} />;

    case "pin":
      return <KeyRound size={size} />;

    case "totp":
      return <ShieldCheck size={size} />;

    case "date":
      return <Calendar size={size} />;
  }

  const lbl = field.label.toLowerCase();
  if (lbl.includes("user") || lbl.includes("email") || lbl.includes("login") || lbl.includes("account")) {
    return <User size={size} />;
  }
  return <Hash size={size} />;
}

function getDateExpiryStatus(value: string): "expired" | "soon" | null {
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  const targetMs = Date.parse(`${trimmed}T23:59:59Z`);
  if (Number.isNaN(targetMs)) return null;
  const diffDays = Math.floor((targetMs - Date.now()) / 86_400_000);
  if (diffDays < 0) return "expired";
  if (diffDays <= 30) return "soon";
  return null;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

// ----------------------------------------------------------------------------
// 1. EntryDetail Component
// ----------------------------------------------------------------------------
export const EntryDetail: React.FC<EntryDetailProps> = ({
  entry,
  onEdit,
  onDelete,
  onToggleFavorite,
  onCopy,
  copiedFieldId,
  onAddNew,
  onOpenGenerator,
  isMobile = false,
  isTrashed = false,
  deletedAt = null,
  onRestore,
  onPurge,
  onDuplicate,
  onToast,
}) => {
  const { t } = useI18n();
  useLabelStylesVersion();
  const [revealedFields, setRevealedFields] = useState<Record<string, boolean>>({});
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [revealedHistory, setRevealedHistory] = useState<Record<number, boolean>>({});
  const [attachments, setAttachments] = useState<AttachmentMeta[]>([]);
  const [isAttBusy, setIsAttBusy] = useState(false);
  const attBusyRef = useRef(false);
  const [passkeys, setPasskeys] = useState<PasskeySummary[]>([]);
  const [isPasskeyBusy, setIsPasskeyBusy] = useState(false);
  const passkeyBusyRef = useRef(false);
  const copiedNotes = copiedFieldId === "entry_notes";
  const {
    scrollRef,
    innerRef,
    startGlowRef,
    endGlowRef,
    handlers: rubberBandHandlers,
  } = useRubberBand({
    axis: "y",
    enableWheel: !isMobile,
    enableTouch: isMobile,
  });

  useEffect(() => {
    setRevealedFields({});
    setIsHistoryOpen(false);
    setRevealedHistory({});
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
    if (!entry?.id || isTrashed) {
      setAttachments([]);
      setPasskeys([]);
      return;
    }
    let active = true;
    listEntryAttachments(entry.id)
      .then((list) => {
        if (active) setAttachments(list);
      })
      .catch(() => {
        if (active) setAttachments([]);
      });
    listEntryPasskeys(entry.id)
      .then((list) => {
        if (active) setPasskeys(list);
      })
      .catch(() => {
        if (active) setPasskeys([]);
      });
    return () => {
      active = false;
    };
  }, [entry?.id, isTrashed, scrollRef]);

  const pickBrowserFile = (): Promise<File | null> =>
    new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.onchange = () => resolve(input.files?.[0] ?? null);
      input.oncancel = () => resolve(null);
      input.click();
    });

  const handleAddAttachment = async () => {
    if (!entry || attBusyRef.current || isAttBusy) return;
    attBusyRef.current = true;
    setIsAttBusy(true);
    try {
      if (isTauri()) {
        const { open } = await import("@tauri-apps/plugin-dialog");
        const selected = await open({ multiple: false, directory: false });
        if (!selected || Array.isArray(selected)) return;
        const added = await addEntryAttachment(entry.id, selected);
        setAttachments((prev) => [added, ...prev]);
        onToast?.(t("att.addedToast"), "success");
      } else {
        const file = await pickBrowserFile();
        if (!file) return;
        const added = await addEntryAttachment(entry.id, file.name, file.name, file);
        setAttachments((prev) => [added, ...prev]);
        onToast?.(t("att.addedToast"), "success");
      }
    } catch {
      onToast?.(t("att.errAction"), "error");
    } finally {
      attBusyRef.current = false;
      setIsAttBusy(false);
    }
  };

  const handleDownloadAttachment = async (att: AttachmentMeta) => {
    if (attBusyRef.current || isAttBusy) return;
    attBusyRef.current = true;
    setIsAttBusy(true);
    try {
      if (isTauri()) {
        const { save } = await import("@tauri-apps/plugin-dialog");
        const dest = await save({ defaultPath: att.filename });
        if (!dest) return;
        await exportEntryAttachment(att.id, dest);
        onToast?.(t("att.savedToast"), "success");
      } else {
        await exportEntryAttachment(att.id, att.filename);
        onToast?.(t("att.savedToast"), "success");
      }
    } catch {
      onToast?.(t("att.errAction"), "error");
    } finally {
      attBusyRef.current = false;
      setIsAttBusy(false);
    }
  };

  const handleDeleteAttachment = async (attId: string) => {
    if (attBusyRef.current || isAttBusy) return;
    attBusyRef.current = true;
    setIsAttBusy(true);
    try {
      const ok = await deleteEntryAttachment(attId);
      if (ok) {
        setAttachments((prev) => prev.filter((a) => a.id !== attId));
        onToast?.(t("att.deletedToast"), "success");
      }
    } catch {
      onToast?.(t("att.errAction"), "error");
    } finally {
      attBusyRef.current = false;
      setIsAttBusy(false);
    }
  };

  const toggleReveal = (fieldId: string) => {
    setRevealedFields((prev) => ({ ...prev, [fieldId]: !prev[fieldId] }));
  };

  const toggleHistoryOpen = () => {
    setIsHistoryOpen((prev) => {
      if (prev) setRevealedHistory({});
      return !prev;
    });
  };

  const toggleRevealHistory = (idx: number) => {
    setRevealedHistory((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  const handleOpenExternalUrl = async (safeUrl: string) => {
    try {
      if (isTauri()) {
        await openUrl(safeUrl);
      } else {
        window.open(safeUrl, "_blank", "noopener,noreferrer");
      }
    } catch (err) {
      logSafeError("Failed to open external URL:", err);
    }
  };

  const formatDate = (timestampSec: number) => {
    return new Date(timestampSec * 1000).toLocaleString();
  };

  const strengthLabelKey = (label: string) => {
    switch (label) {
      case "Very Weak":
        return t("strength.veryWeak");
      case "Weak":
        return t("strength.weak");
      case "Fair":
        return t("strength.fair");
      case "Strong":
        return t("strength.strong");
      case "Very Strong":
        return t("strength.veryStrong");
      default:
        return t("strength.empty");
    }
  };

  const strengthTextClass = (label: string) => {
    switch (label) {
      case "Very Weak":
        return "text-rose-600/90 dark:text-rose-400";
      case "Weak":
        return "text-orange-600/90 dark:text-orange-400";
      case "Fair":
        return "text-amber-600/90 dark:text-amber-400";
      case "Strong":
      case "Very Strong":
        return "text-emerald-600 dark:text-emerald-400";
      default:
        return "text-zinc-500 dark:text-zinc-400";
    }
  };

  // --------------------------------------------------------------------------
  // Empty State: No Entry Selected
  // --------------------------------------------------------------------------
  if (!entry) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center bg-zinc-50/60 dark:bg-zinc-950 text-zinc-500 p-8 text-center select-none transition-colors duration-150">
        <img
          src={logoBlack}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="w-[68px] h-[68px] mb-4 block dark:hidden select-none pointer-events-none"
        />
        <img
          src={logoWhite}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="w-[68px] h-[68px] mb-4 hidden dark:block select-none pointer-events-none"
        />
        <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">{t("detail.emptyTitle")}</p>
        <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 max-w-xs leading-relaxed">
          {t("detail.emptySubtitle")}
        </p>

        {/* Keyboard shortcut hint badges */}
        <div className="flex items-center gap-2 mt-4 text-[11px] font-mono text-zinc-400 dark:text-zinc-500">
          <span className="px-2 py-0.5 rounded-md bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
            {t("detail.shortcutNew")}
          </span>
          <span className="px-2 py-0.5 rounded-md bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
            {t("detail.shortcutSearch")}
          </span>
        </div>

        {(onAddNew || onOpenGenerator) && (
          <div className="flex items-center gap-2.5 mt-6">
            {onAddNew && (
              <button
                type="button"
                onClick={onAddNew}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 shadow-xs transition-all duration-150 cursor-pointer active:scale-95"
              >
                <Plus size={14} />
                <span>{t("list.newItem")}</span>
              </button>
            )}
            {onOpenGenerator && (
              <button
                type="button"
                onClick={onOpenGenerator}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white hover:bg-zinc-50 dark:hover:bg-zinc-800/80 shadow-xs transition-all duration-150 cursor-pointer active:scale-95"
              >
                <Sparkles size={14} />
                <span>{t("gen.title")}</span>
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  // --------------------------------------------------------------------------
  // Main View: Selected Entry Details
  // --------------------------------------------------------------------------
  return (
    <div className="flex-1 min-h-0 bg-zinc-50/60 dark:bg-zinc-950 flex flex-col h-full overflow-hidden text-left select-text transition-colors duration-150">
      {/* 1. Hero Identity Header (fixed above rubber-band scroll container) */}
      <div className="p-4 sm:px-6 sm:py-0 sm:h-[88px] shrink-0 border-b border-zinc-200 dark:border-zinc-800 bg-white/70 dark:bg-zinc-900/60 flex flex-col justify-center">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3.5 sm:gap-3 min-w-0">
          {/* Identity Icon & Title Group */}
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="w-11 h-11 rounded-2xl overflow-hidden bg-zinc-100 dark:bg-zinc-800 border border-zinc-200/90 dark:border-zinc-700/80 flex items-center justify-center text-zinc-700 dark:text-zinc-200 shrink-0 shadow-xs">
              <EntryIcon
                template={getEntryTemplate(entry)}
                icon={entry.icon}
                fallbackSize={20}
                paddingClass="p-1.5"
              />
            </div>
            <div className="flex flex-col min-w-0 flex-1">
              <h2
                title={entry.title}
                className="text-xl font-bold text-zinc-950 dark:text-white tracking-tight break-words sm:truncate leading-tight"
              >
                {entry.title}
              </h2>
              <div className="flex items-center gap-x-2 gap-y-1 mt-1.5 flex-wrap sm:flex-nowrap sm:overflow-hidden">
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-lg bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-700 uppercase tracking-wider whitespace-nowrap shrink-0">
                  {getEntryTemplate(entry)}
                </span>
                {getEntryCategories(entry)
                  .filter((c) => !isBuiltinTemplate(c))
                  .map((lbl) => {
                    const tokens = LABEL_COLOR_TOKENS[getLabelStyle(lbl).color];
                    return (
                      <span
                        key={lbl}
                        className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-lg border whitespace-nowrap shrink-0 ${tokens.chip}`}
                      >
                        <LabelIcon labelName={lbl} size={10} />
                        <span>{lbl}</span>
                      </span>
                    );
                  })}
                <span className="flex items-center gap-1 text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums whitespace-nowrap truncate">
                  <Clock size={11} className="shrink-0" />
                  <span className="truncate">{t("detail.updatedAt", { date: formatDate(entry.updated_at) })}</span>
                </span>
              </div>
            </div>
          </div>

          {/* Action Toolbar */}
          <div className="flex items-center gap-2 sm:gap-1.5 select-none shrink-0 w-full sm:w-auto">
            {isTrashed ? (
              <>
                {onRestore && (
                  <button
                    type="button"
                    onClick={() => onRestore(entry.id)}
                    className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 rounded-xl text-xs font-semibold border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 shadow-2xs transition-all cursor-pointer active:scale-[0.98]"
                  >
                    <RotateCcw size={13} />
                    <span>{t("trash.restore")}</span>
                  </button>
                )}
                {onPurge && (
                  <button
                    type="button"
                    onClick={() => onPurge(entry.id)}
                    className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 rounded-xl text-xs font-semibold border border-transparent bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 transition-all cursor-pointer active:scale-[0.98]"
                  >
                    <Trash2 size={13} />
                    <span>{t("trash.deleteForever")}</span>
                  </button>
                )}
              </>
            ) : (
              <>
                <Tooltip content={entry.is_favorite ? t("detail.removeFav") : t("detail.addFav")} placement="top">
                  <button
                    type="button"
                    onClick={() => onToggleFavorite(entry.id)}
                    aria-label={entry.is_favorite ? t("detail.removeFav") : t("detail.addFav")}
                    className="p-2.5 sm:p-2 shrink-0 rounded-xl border border-zinc-200/70 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 shadow-2xs hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                  >
                    <Star
                      size={16}
                      className={
                        entry.is_favorite
                          ? "text-amber-500 dark:text-amber-400 fill-current"
                          : ""
                      }
                    />
                  </button>
                </Tooltip>
                <Tooltip content={t("detail.edit")} placement="top">
                  <button
                    type="button"
                    onClick={() => onEdit(entry)}
                    aria-label={t("detail.edit")}
                    className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 px-3 sm:px-2 lg:px-3 py-2 sm:py-1.5 rounded-xl text-xs font-semibold border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white hover:bg-zinc-50 dark:hover:bg-zinc-800 shadow-2xs transition-all cursor-pointer active:scale-[0.98]"
                  >
                    <Edit3 size={14} className="text-zinc-500 dark:text-zinc-400 shrink-0" />
                    <span className="sm:hidden lg:inline">{t("detail.edit")}</span>
                  </button>
                </Tooltip>
                {onDuplicate && (
                  <Tooltip content={t("entry.duplicate")} placement="top">
                    <button
                      type="button"
                      onClick={() => onDuplicate(entry.id)}
                      aria-label={t("entry.duplicate")}
                      className="p-2.5 sm:p-2 shrink-0 rounded-xl border border-zinc-200/70 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 shadow-2xs hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                    >
                      <CopyPlus size={15} />
                    </button>
                  </Tooltip>
                )}
                <Tooltip content={t("detail.delete")} placement="top">
                  <button
                    type="button"
                    onClick={() => onDelete(entry.id)}
                    aria-label={t("detail.delete")}
                    className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 px-3 sm:px-2 lg:px-3 py-2 sm:py-1.5 rounded-xl text-xs font-semibold border border-transparent bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 transition-all cursor-pointer active:scale-[0.98]"
                  >
                    <Trash2 size={14} className="shrink-0" />
                    <span className="sm:hidden lg:inline">{t("detail.delete")}</span>
                  </button>
                </Tooltip>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Scrollable Detail Content with scoped rubber-band glow */}
      <div className="relative flex-1 min-h-0 overflow-hidden">
        <RubberBandGlowBars axis="y" startRef={startGlowRef} endRef={endGlowRef} />

        <div
          ref={scrollRef}
          {...rubberBandHandlers}
          className="h-full overflow-y-auto overscroll-y-contain"
        >
          <div
            ref={innerRef}
            className="flex flex-col pb-[calc(2rem+env(safe-area-inset-bottom))] sm:pb-8 transition-transform duration-150 ease-out will-change-transform"
          >
      {/* Trashed Entry Banner */}
      {isTrashed && (
        <div className="mx-4 sm:mx-6 mt-4 py-2.5 border-y border-zinc-200/80 dark:border-zinc-800/80 text-zinc-700 dark:text-zinc-300 flex items-center gap-2 text-xs">
          <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
          <span>{t("trash.banner", { days: getTrashDaysLeft(deletedAt) })}</span>
        </div>
      )}

      {/* 2. Unified Seamless Field List Container */}
      <div className="p-4 sm:p-6 flex flex-col gap-4 w-full max-w-4xl mx-auto">
        {entry.fields.length > 0 && (
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between px-1">
              <span className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider">
                {t("detail.fieldsHeading", {
                  count: entry.fields.filter((f) => f.field_type !== "divider").length,
                })}
              </span>
            </div>

            <div className="flex flex-col gap-2">
              {entry.fields.map((field) => {
                if (field.field_type === "divider") {
                  return (
                    <div
                      key={field.id}
                      role="separator"
                      aria-orientation="horizontal"
                      data-testid={`field-divider-${field.id}`}
                      className="spotlight-card w-4/5 mx-auto py-2.5 flex items-center justify-center select-none"
                    >
                      <div className="relative w-full h-px bg-zinc-300/90 dark:bg-zinc-700/90 rounded-full">
                        <span
                          aria-hidden="true"
                          className="divider-spotlight-line pointer-events-none absolute inset-0 rounded-full"
                        />
                      </div>
                    </div>
                  );
                }
                const isTotp = field.field_type === "totp";
                const isConcealed =
                  field.field_type === "concealed" || field.field_type === "pin";
                const isRevealed = Boolean(revealedFields[field.id]);
                const isCopied = copiedFieldId === field.id;
                const isUrl = field.field_type === "url";
                const safeUrl = isUrl ? parseSafeHttpUrl(field.value) : null;
                const strength =
                  shouldEvaluatePasswordStrength(field) && field.value
                    ? calculatePasswordStrength(field.value)
                    : null;

                return (
                  <div
                    key={field.id}
                    className="p-3.5 sm:p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800/90 shadow-xs dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] flex flex-col gap-2 transition-colors"
                  >
                    {/* Field label row with restrained right-aligned strength micro-meter */}
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <span className="text-zinc-400 dark:text-zinc-500 shrink-0">
                          {getFieldIcon(field, 13)}
                        </span>
                        <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-300 truncate">
                          {field.label}
                        </span>
                        {field.field_type === "date" && field.value && (() => {
                          const status = getDateExpiryStatus(field.value);
                          if (!status) return null;
                          return (
                            <span
                              className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-md border whitespace-nowrap shrink-0 ${
                                status === "expired"
                                  ? "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30"
                                  : "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30"
                              }`}
                            >
                              {status === "expired" ? t("date.expired") : t("date.expiringSoon")}
                            </span>
                          );
                        })()}
                      </div>

                      {strength && (
                        <div
                          data-testid={`strength-meter-${field.id}`}
                          className="flex items-center gap-1.5 shrink-0 whitespace-nowrap select-none"
                        >
                          <span className="text-[11px] tabular-nums font-mono text-zinc-400 dark:text-zinc-500">
                            {t("detail.charsCount", { count: field.value.length })}
                          </span>
                          <span
                            aria-hidden="true"
                            className="inline-flex items-center gap-0.5"
                          >
                            {[1, 2, 3, 4].map((tier) => (
                              <span
                                key={tier}
                                className={`w-2 h-[3px] rounded-full transition-colors ${
                                  tier <= strength.score
                                    ? strength.colorClass
                                    : "bg-zinc-200 dark:bg-zinc-800"
                                }`}
                              />
                            ))}
                          </span>
                          <span
                            className={`text-[11px] font-medium ${strengthTextClass(strength.label)}`}
                          >
                            {strengthLabelKey(strength.label)}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Bottom Row: Live TOTP Authenticator OR Field Value Inset Box with inline icon actions */}
                    {isTotp ? (
                      <TotpFieldView field={field} isCopied={isCopied} onCopy={onCopy} />
                    ) : (
                      <div className="flex items-center justify-between gap-2 pl-3 pr-1.5 py-1.5 min-h-[40px] rounded-xl bg-zinc-50 dark:bg-zinc-950/80 border border-zinc-200/60 dark:border-zinc-800/60 shadow-2xs">
                        <div className="min-w-0 flex-1 font-mono text-xs sm:text-sm text-zinc-900 dark:text-zinc-100 break-all select-text">
                          {isConcealed && !isRevealed ? (
                            <span className="tracking-widest text-zinc-400 dark:text-zinc-500 font-sans">
                              ••••••••••••••••
                            </span>
                          ) : (
                            <span>
                              {field.value || (
                                <em className="text-zinc-400 dark:text-zinc-500 font-sans text-xs">
                                  {t("detail.none")}
                                </em>
                              )}
                            </span>
                          )}
                        </div>

                        {(isConcealed || safeUrl || field.value) && (
                          <div className="flex items-center gap-0.5 shrink-0 select-none">
                            {isConcealed && (
                              <Tooltip content={isRevealed ? t("detail.conceal") : t("detail.reveal")} placement="top">
                                <button
                                  type="button"
                                  onClick={() => toggleReveal(field.id)}
                                  aria-label={isRevealed ? t("detail.conceal") : t("detail.reveal")}
                                  className="touch-target-compact w-7 h-7 flex items-center justify-center rounded-lg text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                                >
                                  {isRevealed ? <EyeOff size={14} /> : <Eye size={14} />}
                                </button>
                              </Tooltip>
                            )}

                            {safeUrl && (
                              <Tooltip content={t("detail.openLinkAria")} placement="top">
                                <button
                                  type="button"
                                  onClick={() => void handleOpenExternalUrl(safeUrl)}
                                  aria-label={t("detail.openLinkAria")}
                                  className="touch-target-compact w-7 h-7 flex items-center justify-center rounded-lg text-zinc-500 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white hover:bg-zinc-200/70 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                                >
                                  <ExternalLink size={14} />
                                </button>
                              </Tooltip>
                            )}

                            {field.value && (
                              <Tooltip content={isCopied ? t("detail.copied") : t("detail.copy")} placement="top">
                                <button
                                  type="button"
                                  onClick={() => onCopy(field.value, field.id, isConcealed)}
                                  aria-label={`${isCopied ? t("detail.copied") : t("detail.copy")} ${field.label}`}
                                  className={`touch-target-compact w-7 h-7 flex items-center justify-center rounded-lg transition-colors cursor-pointer ${
                                    isCopied
                                      ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                                      : "text-zinc-500 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white hover:bg-zinc-200/70 dark:hover:bg-zinc-800"
                                  }`}
                                >
                                  {isCopied ? <Check size={14} /> : <Copy size={14} />}
                                </button>
                              </Tooltip>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* 3. Secure Notes Scratchpad */}
        {entry.notes && (
          <div className="p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800/90 shadow-xs dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider">
                {t("detail.notesHeading")}
              </span>
              <Tooltip content={copiedNotes ? t("detail.copied") : t("detail.copy")} placement="top">
                <button
                  type="button"
                  onClick={() => onCopy(entry.notes!, "entry_notes", true)}
                  aria-label={copiedNotes ? t("detail.copied") : t("detail.copy")}
                  className={`touch-target w-7 h-7 flex items-center justify-center rounded-lg transition-colors cursor-pointer ${
                    copiedNotes
                      ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                      : "text-zinc-500 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white hover:bg-zinc-200/70 dark:hover:bg-zinc-800"
                  }`}
                >
                  {copiedNotes ? <Check size={14} /> : <Copy size={14} />}
                </button>
              </Tooltip>
            </div>
            <div className="p-3 rounded-xl bg-zinc-50 dark:bg-zinc-950/80 border border-zinc-200/60 dark:border-zinc-800/60 text-xs sm:text-sm text-zinc-800 dark:text-zinc-200 whitespace-pre-wrap font-sans leading-relaxed select-text shadow-2xs">
              {entry.notes}
            </div>
          </div>
        )}

        {/* 3b. Linked Android Applications */}
        {(entry.android_packages?.length ?? 0) > 0 && (
          <div className="p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800/90 shadow-xs dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] flex flex-col gap-2.5">
            <div className="flex items-center gap-2 text-[11px] font-semibold text-zinc-500 uppercase tracking-wider">
              <Smartphone size={12} />
              <span>{t("detail.androidAppsHeading")}</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {entry.android_packages!.map((pkg) => {
                const pkgFieldId = `android_pkg_${pkg}`;
                const isCopied = copiedFieldId === pkgFieldId;
                return (
                  <button
                    key={pkg}
                    type="button"
                    onClick={() => onCopy(pkg, pkgFieldId, false)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-mono border transition-colors cursor-pointer ${
                      isCopied
                        ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400"
                        : "bg-zinc-50 dark:bg-zinc-950/80 border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:border-zinc-400 dark:hover:border-zinc-600"
                    }`}
                  >
                    <span>{pkg}</span>
                    {isCopied ? <Check size={11} /> : <Copy size={11} className="opacity-60" />}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* 3b2. Encrypted Passkeys (WebAuthn / FIDO2) */}
        {!isTrashed && passkeys.length > 0 && (
          <div className="p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800/90 shadow-xs dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] flex flex-col gap-2.5">
            <div className="flex items-center gap-2 text-[11px] font-semibold text-zinc-500 uppercase tracking-wider">
              <KeyRound size={12} />
              <span>{t("passkey.sectionTitle")}</span>
              <span className="font-mono text-[10px] text-zinc-400">({passkeys.length})</span>
            </div>
            <div className="flex flex-col divide-y divide-zinc-200/70 dark:divide-zinc-800/70">
              {passkeys.map((pk) => (
                <div
                  key={pk.credential_id}
                  className="py-2 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex flex-col gap-0.5">
                    <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                      {pk.rp_id}
                      {pk.user_name ? ` — ${pk.user_name}` : ""}
                    </div>
                    <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      {pk.last_used_at
                        ? t("passkey.lastUsed", {
                            date: new Date(pk.last_used_at * 1000).toLocaleDateString(),
                          })
                        : t("passkey.created", {
                            date: new Date(pk.created_at * 1000).toLocaleDateString(),
                          })}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={isPasskeyBusy}
                    onClick={async () => {
                      if (!entry || passkeyBusyRef.current || isPasskeyBusy) return;
                      passkeyBusyRef.current = true;
                      setIsPasskeyBusy(true);
                      try {
                        await deleteEntryPasskey(entry.id, pk.credential_id);
                        setPasskeys((prev) =>
                          prev.filter((item) => item.credential_id !== pk.credential_id)
                        );
                        onToast?.(t("passkey.deletedToast"), "success");
                      } catch (err) {
                        logSafeError("Failed to delete passkey:", err);
                        onToast?.(t("backup.errGeneric"), "error");
                      } finally {
                        passkeyBusyRef.current = false;
                        setIsPasskeyBusy(false);
                      }
                    }}
                    className="touch-target h-8 sm:h-auto px-2.5 sm:px-2 py-1 rounded-lg text-[11px] font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    {t("passkey.deleteBtn")}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 3c. Encrypted Attachments (collapsed hairline row when empty; Rule 8 flat rows when populated) */}
        {!isTrashed && (
          attachments.length === 0 ? (
            <div className="py-2.5 px-1 border-t border-zinc-200/80 dark:border-zinc-800/80 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <Paperclip size={14} className="shrink-0 text-zinc-400 dark:text-zinc-500" />
                <div className="flex flex-col min-w-0">
                  <span className="text-xs font-medium text-zinc-600 dark:text-zinc-300 truncate">
                    {t("att.empty")}
                  </span>
                  <span className="text-[10px] text-zinc-400 dark:text-zinc-500 truncate">
                    {t("att.maxSizeHint")}
                  </span>
                </div>
              </div>
              <button
                type="button"
                disabled={isAttBusy}
                onClick={handleAddAttachment}
                className="touch-target h-8 shrink-0 whitespace-nowrap flex items-center gap-1 px-2.5 rounded-lg text-[11px] font-semibold bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-700 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Plus size={12} className="shrink-0" />
                <span>{t("att.add")}</span>
              </button>
            </div>
          ) : (
            <div className="p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800/90 shadow-xs dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0 text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider">
                  <Paperclip size={12} className="shrink-0" />
                  <span className="truncate">{t("att.title")}</span>
                  <span className="font-mono text-[10px] text-zinc-400 dark:text-zinc-500 shrink-0">({attachments.length})</span>
                </div>
                <button
                  type="button"
                  disabled={isAttBusy}
                  onClick={handleAddAttachment}
                  className="touch-target h-8 shrink-0 whitespace-nowrap flex items-center gap-1 px-2.5 rounded-lg text-[11px] font-semibold bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-700 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Plus size={12} className="shrink-0" />
                  <span>{t("att.add")}</span>
                </button>
              </div>
              <div className="divide-y divide-zinc-200/70 dark:divide-zinc-800/70 border-t border-zinc-200/70 dark:border-zinc-800/70">
                {attachments.map((att) => (
                  <div
                    key={att.id}
                    className="flex items-center justify-between gap-2 py-2.5 first:pt-2.5 last:pb-0"
                  >
                    <div className="flex flex-col min-w-0">
                      <span className="text-xs font-medium text-zinc-800 dark:text-zinc-200 truncate">
                        {att.filename}
                      </span>
                      <span className="text-[10px] font-mono text-zinc-400 dark:text-zinc-500">
                        {formatBytes(att.size_bytes)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <Tooltip content={t("att.download")} placement="top">
                        <button
                          type="button"
                          disabled={isAttBusy}
                          onClick={() => handleDownloadAttachment(att)}
                          aria-label={`${t("att.download")} ${att.filename}`}
                          className="touch-target-compact w-8 h-8 sm:w-auto sm:h-auto flex items-center justify-center sm:p-1.5 rounded-lg text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 hover:bg-zinc-200/60 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                        >
                          <Download size={13} />
                        </button>
                      </Tooltip>
                      <Tooltip content={t("att.delete")} placement="top">
                        <button
                          type="button"
                          disabled={isAttBusy}
                          onClick={() => handleDeleteAttachment(att.id)}
                          aria-label={`${t("att.delete")} ${att.filename}`}
                          className="touch-target-compact w-8 h-8 sm:w-auto sm:h-auto flex items-center justify-center sm:p-1.5 rounded-lg text-zinc-500 dark:text-zinc-400 hover:text-rose-500 dark:hover:text-rose-400 hover:bg-rose-500/10 dark:hover:bg-rose-500/15 transition-colors cursor-pointer"
                        >
                          <Trash2 size={13} />
                        </button>
                      </Tooltip>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )
        )}

        {/* 4. Collapsible Password History */}
        {(entry.password_history?.length ?? 0) > 0 && (
          <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800/90 shadow-xs dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] overflow-hidden">
            <button
              type="button"
              onClick={toggleHistoryOpen}
              aria-expanded={isHistoryOpen}
              className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-zinc-50 dark:hover:bg-zinc-800/50 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2 text-[11px] font-semibold text-zinc-600 dark:text-zinc-300 uppercase tracking-wider">
                <History size={13} className="text-zinc-400 dark:text-zinc-500" />
                <span>{t("detail.passwordHistory", { count: entry.password_history!.length })}</span>
              </div>
              <ChevronDown
                size={15}
                className={`text-zinc-400 dark:text-zinc-500 transition-transform duration-150 ${
                  isHistoryOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            {isHistoryOpen && (
              <div className="px-4 pb-4 pt-1 flex flex-col gap-2 border-t border-zinc-200/60 dark:border-zinc-800/60">
                {entry.password_history!.map((item, idx) => {
                  const historyFieldId = `history_${idx}`;
                  const isItemRevealed = Boolean(revealedHistory[idx]);
                  const isItemCopied = copiedFieldId === historyFieldId;
                  return (
                    <div
                      key={`${item.field_label}-${item.changed_at}-${idx}`}
                      className="p-3 rounded-xl bg-zinc-50 dark:bg-zinc-950/80 border border-zinc-200/70 dark:border-zinc-800/70 flex flex-col gap-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex flex-col min-w-0">
                          <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-300 truncate">
                            {item.field_label}
                          </span>
                          <span className="text-[10px] text-zinc-400 dark:text-zinc-500 tabular-nums">
                            {t("detail.changedAt", { date: formatDate(item.changed_at) })}
                          </span>
                        </div>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <Tooltip
                            content={isItemRevealed ? t("detail.conceal") : t("detail.reveal")}
                            placement="top"
                          >
                            <button
                              type="button"
                              onClick={() => toggleRevealHistory(idx)}
                              aria-label={`${isItemRevealed ? t("detail.conceal") : t("detail.reveal")} ${item.field_label} #${idx + 1}`}
                              className="touch-target-compact w-7 h-7 flex items-center justify-center rounded-lg text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                            >
                              {isItemRevealed ? <EyeOff size={13} /> : <Eye size={13} />}
                            </button>
                          </Tooltip>
                          <Tooltip
                            content={isItemCopied ? t("detail.copied") : t("detail.copy")}
                            placement="top"
                          >
                            <button
                              type="button"
                              onClick={() => onCopy(item.value, historyFieldId, true)}
                              aria-label={`${isItemCopied ? t("detail.copied") : t("detail.copy")} ${item.field_label} #${idx + 1}`}
                              className={`touch-target-compact w-7 h-7 flex items-center justify-center rounded-lg transition-colors cursor-pointer ${
                                isItemCopied
                                  ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                                  : "text-zinc-500 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white hover:bg-zinc-200/70 dark:hover:bg-zinc-800"
                              }`}
                            >
                              {isItemCopied ? <Check size={13} /> : <Copy size={13} />}
                            </button>
                          </Tooltip>
                        </div>
                      </div>
                      <div className="font-mono text-xs text-zinc-900 dark:text-zinc-100 break-all select-text">
                        {isItemRevealed ? (
                          <span>{item.value}</span>
                        ) : (
                          <span className="tracking-widest text-zinc-400 dark:text-zinc-500 font-sans">
                            ••••••••••••
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* 5. Entry Metadata Footer */}
        <div className="pt-2 pb-6 px-1 flex items-center justify-end text-[10px] text-zinc-400 dark:text-zinc-500 select-none border-t border-zinc-200/60 dark:border-zinc-800/60 tabular-nums font-mono">
          <span>{t("detail.createdAt", { date: formatDate(entry.created_at) })}</span>
        </div>
      </div>
          </div>
        </div>
      </div>
    </div>
  );
};
