// ============================================================================
// File: SecurityAuditView.tsx
// Description: Offline Vault Health dashboard analyzing weak, reused, stale,
//              and unprotected logins with strict opt-in HIBP k-Anonymity check.
// ============================================================================

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  Clock,
  Lock,
  RefreshCw,
  Repeat,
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
  const [isPrivacyNoteOpen, setIsPrivacyNoteOpen] = useState(false);
  const [activeFilter, setActiveFilter] = useState<FilterTab>("all");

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
    try {
      const res = await checkVaultBreaches();
      setBreachReport(res);
    } catch (err) {
      console.error("Failed to check HIBP breaches:", err);
      setBreachError(t("health.hibpOfflineError"));
    } finally {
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
          <span className={neutralChip}>
            <ShieldAlert size={11} className="text-rose-600 dark:text-rose-400 shrink-0" />
            {t("health.badgeWeak", { entropy: entry.item.entropy ?? 0 })}
          </span>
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

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-zinc-50 dark:bg-zinc-950 text-left transition-colors duration-150">
      {/* Desktop Header (fixed above rubber-band scroll container) */}
      {!isMobile && (
        <header className="h-[72px] shrink-0 px-6 border-b border-zinc-200 dark:border-zinc-800 bg-white/70 dark:bg-zinc-900/60 flex items-center">
          <div className="max-w-4xl w-full mx-auto flex items-center justify-between gap-4">
            <div className="min-w-0">
              <h1 className="text-lg font-bold tracking-tight text-zinc-900 dark:text-white truncate">
                {t("health.title")}
              </h1>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 truncate">
                {t("health.subtitle")}
              </p>
            </div>

            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void runLocalAudit()}
              isLoading={isLoading}
              icon={<RefreshCw size={13} />}
              className="shrink-0"
            >
              <span>{t("health.refresh")}</span>
            </Button>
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
            {/* Summary Score Card */}
            <div className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-4">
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

                <div className="flex flex-col gap-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    {t("health.scoreLabel")}
                  </span>
                  <h3 className="text-base font-bold text-zinc-950 dark:text-white">
                    {statusLabel}
                  </h3>
                  <div className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                    <span>{t("health.statsEntries", { count: report?.total_entries ?? 0 })}</span>
                    <span>•</span>
                    <span>
                      {t("health.statsPasswords", { count: report?.passwords_analyzed ?? 0 })}
                    </span>
                  </div>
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

            {/* Friendly Opt-in Leaked Password Check Card (Rule 6 Action Card + Rule 4/8 neutral surface) */}
            <div className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex-1 min-w-0 flex flex-col gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-zinc-100 dark:bg-zinc-800 border border-zinc-200/80 dark:border-zinc-700/80 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
                    <ShieldCheck size={18} />
                  </div>
                  <div className="flex flex-col gap-0.5 min-w-0">
                    <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      {t("health.hibpTitle")}
                    </span>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                      {t("health.hibpDesc")}
                    </p>
                  </div>
                </div>

                {/* Plain-language Privacy Reassurance Hairline Row (Rule 8: no nested card) */}
                <div className="pt-2.5 border-t border-zinc-200/80 dark:border-zinc-800/80 flex flex-col gap-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-600 dark:text-zinc-300">
                      <Lock size={12} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <span>{t("health.hibpPrivacyBadge")}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsPrivacyNoteOpen((prev) => !prev)}
                      aria-expanded={isPrivacyNoteOpen}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200 transition-colors cursor-pointer"
                    >
                      <span>{t("health.hibpHowItWorks")}</span>
                      <ChevronDown
                        size={12}
                        className={`transition-transform duration-150 ${
                          isPrivacyNoteOpen ? "rotate-180" : ""
                        }`}
                      />
                    </button>
                  </div>
                  {isPrivacyNoteOpen && (
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-relaxed pt-1">
                      {t("health.hibpHowItWorksBody")}
                    </p>
                  )}
                </div>

                {breachError && (
                  <div className="pt-2.5 border-t border-zinc-200/80 dark:border-zinc-800/80 text-zinc-700 dark:text-zinc-300 text-xs flex items-center gap-2">
                    <AlertTriangle size={14} className="shrink-0 text-amber-500 dark:text-amber-400" />
                    <span>{breachError}</span>
                  </div>
                )}

                {breachReport && !breachError && (
                  <div className="pt-2.5 border-t border-zinc-200/80 dark:border-zinc-800/80 text-xs text-zinc-800 dark:text-zinc-200 flex items-center gap-2">
                    {breachReport.breached.length === 0 ? (
                      <>
                        <CheckCircle2 size={14} className="shrink-0 text-emerald-500 dark:text-emerald-400" />
                        <span>
                          {t("health.hibpResultClean", {
                            count: breachReport.checked_passwords,
                          })}
                        </span>
                      </>
                    ) : (
                      <>
                        <AlertTriangle size={14} className="shrink-0 text-rose-500 dark:text-rose-400" />
                        <span>
                          {t("health.hibpResultFound", {
                            found: breachReport.breached.length,
                            count: breachReport.checked_passwords,
                          })}
                        </span>
                      </>
                    )}
                  </div>
                )}
              </div>

              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => void handleCheckBreaches()}
                isLoading={isCheckingBreaches}
                icon={<ShieldAlert size={13} />}
                className="shrink-0 w-full sm:w-auto"
              >
                <span>
                  {isCheckingBreaches ? t("health.hibpChecking") : t("health.hibpBtn")}
                </span>
              </Button>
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
                  <div
                    key={group.entry_id}
                    className="relative group spotlight-card p-3.5 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800/90 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3"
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
                              • {group.field_labels.join(", ")}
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

                    <button
                      type="button"
                      onClick={() => onOpenEntry(group.entry_id)}
                      className="flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-700 transition-colors cursor-pointer shrink-0"
                    >
                      <span>{t("health.openCard")}</span>
                      <ArrowUpRight size={13} />
                    </button>
                  </div>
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
