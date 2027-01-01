// ============================================================================
// File: SecurityAuditView.tsx
// Description: Offline Vault Health dashboard analyzing weak, reused, stale,
//              and unprotected logins with strict opt-in HIBP k-Anonymity check.
// ============================================================================

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  HelpCircle,
  Lock,
  RefreshCw,
  Repeat,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Calendar,
} from "lucide-react";
import { BreachCheckReport, VaultHealthItem, VaultHealthReport } from "../../types";
import { analyzeVaultHealth, checkVaultBreaches } from "../../services/tauriApi";
import { useI18n } from "../../i18n";
import { useRubberBand } from "../../hooks/useRubberBand";
import { RubberBandGlowBars } from "../common/RubberBandGlowBars";
import { Button } from "../common/Button";
import { SpotlightBorder } from "../common/SpotlightBorder";
import { Tooltip } from "../common/Tooltip";
import { getCategoryIcon } from "../common/categoryIcon";

type IssueKind = "weak" | "reused" | "stale" | "missing_2fa" | "breached" | "expired" | "expiring_soon";
type FilterTab = "all" | IssueKind;

interface FlattenedIssue {
  kind: IssueKind;
  item: VaultHealthItem;
}

export interface SecurityAuditViewProps {
  isUnlocked: boolean;
  onOpenEntry: (entryId: string) => void;
  onClose?: () => void;
  isMobile?: boolean;
}

// ----------------------------------------------------------------------------
// 1. SecurityAuditView
// - Offline vault health dashboard auditing weak, reused, stale, expired, and breached passwords.
//
// Args:
//   - isUnlocked: Whether the vault is unlocked and eligible for analysis.
//   - onOpenEntry: Navigates to a flagged vault card by entry ID.
//   - onClose: Optional close callback for mobile viewports.
//   - isMobile: Adjusts header and scroll gesture handling for mobile layout.
//
// Return:
//   - React.ReactElement: Rendered security audit dashboard view.
// ----------------------------------------------------------------------------
export const SecurityAuditView: React.FC<SecurityAuditViewProps> = ({
  isUnlocked,
  onOpenEntry,
  isMobile = false,
}) => {
  const { t } = useI18n();
  const [report, setReport] = useState<VaultHealthReport | null>(null);
  const [breachReport, setBreachReport] = useState<BreachCheckReport | null>(null);
  const [breachError, setBreachError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isCheckingBreaches, setIsCheckingBreaches] = useState(false);
  const [showBreachSpinner, setShowBreachSpinner] = useState(false);
  const [breachResultTick, setBreachResultTick] = useState(0);
  const [isPrivacyNoteOpen, setIsPrivacyNoteOpen] = useState(false);
  const [activeFilter, setActiveFilter] = useState<FilterTab>("all");
  const privacyPopoverRef = useRef<HTMLDivElement | null>(null);
  const spinnerDelayRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (spinnerDelayRef.current) clearTimeout(spinnerDelayRef.current);
    };
  }, []);

  useEffect(() => {
    if (!isPrivacyNoteOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (privacyPopoverRef.current && !privacyPopoverRef.current.contains(e.target as Node)) {
        setIsPrivacyNoteOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsPrivacyNoteOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isPrivacyNoteOpen]);

  const { scrollRef, innerRef, startGlowRef, endGlowRef, handlers } = useRubberBand({
    axis: "y",
    enableWheel: !isMobile,
    enableTouch: isMobile,
  });

  // --------------------------------------------------------------------------
  // Handler: runLocalAudit
  // - Executes offline vault health analysis and updates the local audit report state.
  // --------------------------------------------------------------------------
  const runLocalAudit = useCallback(async () => {
    if (!isUnlocked) {
      setReport(null);
      setBreachReport(null);
      setBreachError(null);
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    try {
      const next = await analyzeVaultHealth();
      setReport(next);
    } catch (err) {
      console.error("Failed to analyze vault health:", err);
    } finally {
      setIsLoading(false);
    }
  }, [isUnlocked]);

  useEffect(() => {
    void runLocalAudit();
  }, [runLocalAudit]);

  // --------------------------------------------------------------------------
  // Handler: handleCheckBreaches
  // - Runs an opt-in HIBP k-Anonymity breach check across vault passwords.
  // --------------------------------------------------------------------------
  const handleCheckBreaches = async () => {
    if (!isUnlocked || isCheckingBreaches) return;
    setIsCheckingBreaches(true);
    setBreachError(null);
    if (spinnerDelayRef.current) clearTimeout(spinnerDelayRef.current);
    spinnerDelayRef.current = setTimeout(() => {
      setShowBreachSpinner(true);
    }, 180);
    try {
      const res = await checkVaultBreaches();
      setBreachReport(res);
      setBreachResultTick((n) => n + 1);
    } catch (err) {
      console.error("Failed to check HIBP breaches:", err);
      setBreachError(t("health.hibpOfflineError"));
      setBreachResultTick((n) => n + 1);
    } finally {
      if (spinnerDelayRef.current) {
        clearTimeout(spinnerDelayRef.current);
        spinnerDelayRef.current = null;
      }
      setShowBreachSpinner(false);
      setIsCheckingBreaches(false);
    }
  };

  const allIssues = useMemo<FlattenedIssue[]>(() => {
    const out: FlattenedIssue[] = [];
    if (breachReport) {
      for (const item of breachReport.breached) {
        out.push({ kind: "breached", item });
      }
    }
    if (report) {
      for (const item of report.weak) {
        out.push({ kind: "weak", item });
      }
      for (const item of report.reused) {
        out.push({ kind: "reused", item });
      }
      for (const item of report.stale) {
        out.push({ kind: "stale", item });
      }
      for (const item of report.missing_2fa) {
        out.push({ kind: "missing_2fa", item });
      }
      for (const item of report.expired ?? []) {
        out.push({ kind: "expired", item });
      }
      for (const item of report.expiring_soon ?? []) {
        out.push({ kind: "expiring_soon", item });
      }
    }
    return out;
  }, [report, breachReport]);

  const filteredIssues = useMemo(() => {
    if (activeFilter === "all") return allIssues;
    return allIssues.filter((entry) => entry.kind === activeFilter);
  }, [allIssues, activeFilter]);

  const score = report?.score ?? 100;
  const circumference = 2 * Math.PI * 26;
  const strokeDashoffset = circumference * (1 - score / 100);
  const scoreStrokeClass =
    score >= 80
      ? "text-emerald-500"
      : score >= 50
      ? "text-amber-500"
      : "text-rose-500";
  const statusLabel =
    score >= 80
      ? t("health.statusExcellent")
      : score >= 50
      ? t("health.statusFair")
      : t("health.statusAtRisk");

  const tabs: Array<{ id: FilterTab; label: string; count: number }> = [
    { id: "all", label: t("health.filterAll"), count: allIssues.length },
    { id: "weak", label: t("health.filterWeak"), count: report?.weak.length ?? 0 },
    { id: "reused", label: t("health.filterReused"), count: report?.reused.length ?? 0 },
    { id: "stale", label: t("health.filterStale"), count: report?.stale.length ?? 0 },
    {
      id: "missing_2fa",
      label: t("health.filterMissing2fa"),
      count: report?.missing_2fa.length ?? 0,
    },
    {
      id: "breached",
      label: t("health.filterBreached"),
      count: breachReport?.breached.length ?? 0,
    },
    {
      id: "expired",
      label: t("audit.expired"),
      count: report?.expired?.length ?? 0,
    },
    {
      id: "expiring_soon",
      label: t("audit.expiringSoon"),
      count: report?.expiring_soon?.length ?? 0,
    },
  ];

  // --------------------------------------------------------------------------
  // Handler: renderIssueBadge
  // - Renders the localized severity badge for a specific flattened health issue.
  // --------------------------------------------------------------------------
  const renderIssueBadge = (entry: FlattenedIssue) => {
    const neutralChip =
      "inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-zinc-100 dark:bg-zinc-800/80 text-zinc-700 dark:text-zinc-300 border border-zinc-200/90 dark:border-zinc-700/80";
    switch (entry.kind) {
      case "weak":
        return (
          <Tooltip
            content={`${entry.item.entropy ?? 0} bits`}
            placement="top"
            disabled={entry.item.entropy == null}
          >
            <span className={neutralChip}>
              <ShieldAlert size={11} className="text-rose-600 dark:text-rose-400 shrink-0" />
              {t("health.badgeWeak")}
            </span>
          </Tooltip>
        );
      case "reused":
        return (
          <span className={neutralChip}>
            <Repeat size={11} className="text-amber-600 dark:text-amber-400 shrink-0" />
            {t("health.badgeReused", { count: entry.item.reuse_group_size ?? 2 })}
          </span>
        );
      case "stale":
        return (
          <span className={neutralChip}>
            <Clock size={11} className="text-amber-600 dark:text-amber-400 shrink-0" />
            {t("health.badgeStale", { days: entry.item.age_days ?? 180 })}
          </span>
        );
      case "missing_2fa":
        return (
          <span className={neutralChip}>
            <ShieldCheck size={11} className="text-zinc-500 dark:text-zinc-400 shrink-0" />
            {t("health.badgeMissing2fa")}
          </span>
        );
      case "breached":
        return (
          <span className={neutralChip}>
            <AlertTriangle size={11} className="text-rose-600 dark:text-rose-400 shrink-0" />
            {t("health.badgeBreached", { count: entry.item.breach_count ?? 1 })}
          </span>
        );
      case "expired":
        return (
          <span className={neutralChip}>
            <Calendar size={11} className="text-rose-600 dark:text-rose-400 shrink-0" />
            {t("audit.expiredDaysAgo", { days: Math.abs(entry.item.days_until_expiry ?? 0) })}
          </span>
        );
      case "expiring_soon":
        return (
          <span className={neutralChip}>
            <Calendar size={11} className="text-amber-600 dark:text-amber-400 shrink-0" />
            {(entry.item.days_until_expiry ?? 0) <= 0
              ? t("audit.expiresToday")
              : t("audit.expiresInDays", { days: entry.item.days_until_expiry ?? 0 })}
          </span>
        );
    }
  };

  const visibleTabs = tabs.filter(
    (tab) => tab.id === "all" || tab.count > 0 || activeFilter === tab.id
  );

  // Group issues by entry_id so an entry with multiple findings renders as one card.
  const groupedIssues = useMemo(() => {
    const map = new Map<
      string,
      {
        entry_id: string;
        entry_title: string;
        entry_category: string;
        field_labels: string[];
        issues: FlattenedIssue[];
      }
    >();
    for (const issue of filteredIssues) {
      const id = issue.item.entry_id;
      const existing = map.get(id);
      if (existing) {
        existing.issues.push(issue);
        if (issue.item.field_label && !existing.field_labels.includes(issue.item.field_label)) {
          existing.field_labels.push(issue.item.field_label);
        }
      } else {
        map.set(id, {
          entry_id: id,
          entry_title: issue.item.entry_title,
          entry_category: issue.item.entry_category,
          field_labels: issue.item.field_label ? [issue.item.field_label] : [],
          issues: [issue],
        });
      }
    }
    return Array.from(map.values());
  }, [filteredIssues]);

  const totalFlaggedEntries = useMemo(() => {
    const ids = new Set<string>();
    for (const issue of allIssues) {
      ids.add(issue.item.entry_id);
    }
    return ids.size;
  }, [allIssues]);

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-zinc-50 dark:bg-zinc-950 text-left transition-colors duration-150">
      {/* Desktop Header (fixed above rubber-band scroll container) */}
      {!isMobile && (
        <header className="h-[60px] shrink-0 px-6 border-b border-zinc-200 dark:border-zinc-800 bg-white/70 dark:bg-zinc-900/60 flex items-center">
          <div className="max-w-4xl w-full mx-auto flex items-center justify-between gap-4">
            <h1 className="text-base font-bold tracking-tight text-zinc-900 dark:text-white truncate">
              {t("health.title")}
            </h1>

            <Tooltip content={t("health.refresh")} placement="left">
              <button
                type="button"
                aria-label={t("health.refresh")}
                disabled={isLoading}
                onClick={() => void runLocalAudit()}
                className="w-8 h-8 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50 shrink-0"
              >
                <RefreshCw size={14} className={isLoading ? "animate-spin" : ""} />
              </button>
            </Tooltip>
          </div>
        </header>
      )}

      <div className="relative flex-1 min-h-0 overflow-hidden">
        <RubberBandGlowBars axis="y" startRef={startGlowRef} endRef={endGlowRef} />

        <div
          ref={scrollRef}
          {...handlers}
          className="h-full overflow-y-auto overscroll-y-contain px-5 sm:px-6"
        >
          <div
            ref={innerRef}
            className="flex flex-col transition-transform duration-150 ease-out will-change-transform"
          >
            <div className="py-5 sm:py-6 pb-10 flex flex-col gap-5 max-w-4xl w-full mx-auto">
            {/* Unified Hero Summary Card: Health Score + Opt-in Leaked Password Check */}
            <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 shadow-xs grid grid-cols-1 md:grid-cols-[minmax(240px,38%)_1fr] divide-y md:divide-y-0 md:divide-x divide-zinc-200/80 dark:divide-zinc-800/80">
              {/* Left: Vault Health Score */}
              <div className="p-4 sm:p-5 flex flex-col sm:flex-row md:flex-col lg:flex-row sm:items-center md:items-start lg:items-center justify-between gap-4 min-w-0">
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="relative w-16 h-16 shrink-0 flex items-center justify-center">
                    <svg className="w-16 h-16 -rotate-90" viewBox="0 0 64 64" aria-hidden="true">
                      <circle
                        cx="32"
                        cy="32"
                        r="26"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="5"
                        className="text-zinc-200 dark:text-zinc-800"
                      />
                      <circle
                        cx="32"
                        cy="32"
                        r="26"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="5"
                        strokeLinecap="round"
                        strokeDasharray={circumference}
                        strokeDashoffset={strokeDashoffset}
                        className={`${scoreStrokeClass} transition-all duration-500`}
                      />
                    </svg>
                    <span className="absolute text-sm font-bold font-mono tabular-nums text-zinc-900 dark:text-white">
                      {score}
                    </span>
                  </div>

                  <div className="flex flex-col gap-0.5 min-w-0">
                    <h3 className="text-base font-bold text-zinc-950 dark:text-white truncate">
                      {statusLabel}
                    </h3>
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
                      <span>{t("health.statsEntries", { count: report?.total_entries ?? 0 })}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {t("health.statsPasswords", { count: report?.passwords_analyzed ?? 0 })}
                      </span>
                    </div>
                    {totalFlaggedEntries > 0 && (
                      <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400 tabular-nums mt-0.5">
                        {t("health.statsToReview", { count: totalFlaggedEntries })}
                      </span>
                    )}
                  </div>
                </div>

                {isMobile && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => void runLocalAudit()}
                    isLoading={isLoading}
                    icon={<RefreshCw size={13} />}
                  >
                    <span>{t("health.refresh")}</span>
                  </Button>
                )}
              </div>

              {/* Right: Opt-in Leaked Password Check */}
              <div className="relative p-4 sm:p-5 flex items-center justify-between gap-3 min-w-0">
                {/* Left: Hero Heading + Single In-place Status Line (zero layout shift) */}
                <div className="flex items-center gap-3.5 min-w-0 flex-1">
                  <div
                    className={`flex items-center justify-center shrink-0 transition-colors duration-200 ${
                      breachError
                        ? "text-amber-600 dark:text-amber-400"
                        : breachReport
                          ? breachReport.breached.length === 0
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-rose-600 dark:text-rose-400"
                          : "text-zinc-600 dark:text-zinc-300"
                    }`}
                  >
                    {breachError || (breachReport && breachReport.breached.length > 0) ? (
                      <ShieldAlert size={36} strokeWidth={2.2} />
                    ) : breachReport ? (
                      <ShieldCheck size={36} strokeWidth={2.2} />
                    ) : (
                      <Shield size={36} strokeWidth={2.2} />
                    )}
                  </div>
                  <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                    <h3 className="text-base font-bold tracking-tight text-zinc-950 dark:text-white truncate">
                      {t("health.hibpTitle")}
                    </h3>
                    {breachError ? (
                      <Tooltip content={breachError} placement="bottom">
                        <span
                          key={`err-${breachResultTick}`}
                          className="text-xs font-medium text-amber-600 dark:text-amber-400 truncate animate-fade-in"
                        >
                          {breachError}
                        </span>
                      </Tooltip>
                    ) : breachReport ? (
                      breachReport.breached.length === 0 ? (
                        <Tooltip
                          content={t("health.hibpResultClean", {
                            count: breachReport.checked_passwords,
                          })}
                          placement="bottom"
                        >
                          <span
                            key={`clean-${breachResultTick}`}
                            className="text-xs font-medium text-emerald-600 dark:text-emerald-400 tabular-nums truncate animate-fade-in"
                          >
                            {t("health.hibpResultClean", {
                              count: breachReport.checked_passwords,
                            })}
                          </span>
                        </Tooltip>
                      ) : (
                        <Tooltip
                          content={t("health.hibpResultFound", {
                            found: breachReport.breached.length,
                            count: breachReport.checked_passwords,
                          })}
                          placement="bottom"
                        >
                          <span
                            key={`found-${breachResultTick}`}
                            className="text-xs font-medium text-rose-600 dark:text-rose-400 tabular-nums truncate animate-fade-in"
                          >
                            {t("health.hibpResultFound", {
                              found: breachReport.breached.length,
                              count: breachReport.checked_passwords,
                            })}
                          </span>
                        </Tooltip>
                      )
                    ) : (
                      <span className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                        {t("health.hibpEyebrow")}
                      </span>
                    )}
                  </div>
                </div>

                {/* Right: Question-mark Privacy Popover + CTA */}
                <div className="flex items-center gap-2 shrink-0">
                  <div ref={privacyPopoverRef} className="relative shrink-0">
                    <Tooltip
                      content={t("health.hibpHowItWorks")}
                      placement="top"
                      disabled={isPrivacyNoteOpen}
                    >
                      <button
                        type="button"
                        onClick={() => setIsPrivacyNoteOpen((prev) => !prev)}
                        aria-expanded={isPrivacyNoteOpen}
                        aria-haspopup="dialog"
                        aria-label={t("health.hibpHowItWorks")}
                        className={`touch-target-compact p-1.5 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                          isPrivacyNoteOpen
                            ? "text-zinc-950 dark:text-white bg-zinc-200/70 dark:bg-zinc-800"
                            : "text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800/70"
                        }`}
                      >
                        <HelpCircle size={17} strokeWidth={2} />
                      </button>
                    </Tooltip>

                    {isPrivacyNoteOpen && (
                      <div
                        role="dialog"
                        aria-label={t("health.hibpHowItWorks")}
                        className="absolute right-0 top-[calc(100%+8px)] z-50 w-72 sm:w-80 p-3.5 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 shadow-2xl flex flex-col gap-2 text-left animate-pop-in"
                      >
                        <div className="flex items-start gap-2 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                          <Lock
                            size={13}
                            className="shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400"
                          />
                          <span>{t("health.hibpPrivacyBadge")}</span>
                        </div>
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-relaxed">
                          {t("health.hibpHowItWorksBody")}
                        </p>
                      </div>
                    )}
                  </div>

                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={() => void handleCheckBreaches()}
                    disabled={showBreachSpinner}
                    className="relative shrink-0 active:!scale-100 active:bg-zinc-800 dark:active:bg-zinc-200"
                  >
                    <span className={showBreachSpinner ? "opacity-0" : ""}>
                      {t("health.hibpBtn")}
                    </span>
                    {showBreachSpinner && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-0 flex items-center justify-center"
                      >
                        <span className="inline-block w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" />
                      </span>
                    )}
                  </Button>
                </div>
              </div>
            </div>

            {/* Filter Tabs (only All + non-zero categories) */}
            {visibleTabs.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {visibleTabs.map((tab) => {
                  const isActive = activeFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => setActiveFilter(tab.id)}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
                        isActive
                          ? "bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 border-zinc-900 dark:border-zinc-100 shadow-xs"
                          : "bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 border-zinc-200 dark:border-zinc-800 hover:text-zinc-950 dark:hover:text-zinc-100"
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span
                        className={`text-[10px] font-mono font-semibold tabular-nums ${
                          isActive ? "opacity-80" : "text-zinc-400 dark:text-zinc-500"
                        }`}
                      >
                        {tab.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Issue List */}
            {groupedIssues.length === 0 ? (
              <div className="p-8 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-center flex flex-col items-center gap-2">
                <div className="w-11 h-11 rounded-2xl bg-zinc-100 dark:bg-zinc-800 border border-zinc-200/80 dark:border-zinc-700/80 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 size={22} />
                </div>
                <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  {allIssues.length === 0 ? t("health.allClearTitle") : t("health.noFilterIssues")}
                </p>
                {allIssues.length === 0 && (
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-sm">
                    {t("health.allClearSubtitle")}
                  </p>
                )}
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {groupedIssues.map((group) => (
                  <button
                    key={group.entry_id}
                    type="button"
                    onClick={() => onOpenEntry(group.entry_id)}
                    aria-label={`${t("health.openCard")}: ${group.entry_title}`}
                    className="relative group spotlight-card w-full text-left p-3.5 rounded-2xl bg-white dark:bg-zinc-900 hover:bg-zinc-50/90 dark:hover:bg-zinc-800/60 border border-zinc-200/90 dark:border-zinc-800/90 hover:border-zinc-300 dark:hover:border-zinc-700 shadow-xs flex items-center justify-between gap-3 transition-colors cursor-pointer active:scale-[0.995]"
                  >
                    <SpotlightBorder radius={16} />
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-zinc-100 dark:bg-zinc-800 border border-zinc-200/70 dark:border-zinc-700/60 flex items-center justify-center text-zinc-600 dark:text-zinc-300 shrink-0">
                        {getCategoryIcon(group.entry_category, 16)}
                      </div>
                      <div className="flex flex-col min-w-0 gap-1.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                            {group.entry_title}
                          </span>
                          {group.field_labels.length > 0 && (
                            <span className="text-[11px] text-zinc-400 dark:text-zinc-500 truncate">
                              · {group.field_labels.join(", ")}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {group.issues.map((issue, i) => (
                            <React.Fragment key={`${issue.kind}-${i}`}>
                              {renderIssueBadge(issue)}
                            </React.Fragment>
                          ))}
                        </div>
                      </div>
                    </div>

                    <ArrowUpRight
                      size={15}
                      aria-hidden="true"
                      className="text-zinc-400 dark:text-zinc-500 group-hover:text-zinc-900 dark:group-hover:text-zinc-100 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all shrink-0"
                    />
                  </button>
                ))}
              </div>
            )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
