// ============================================================================
// File: ErrorBoundary.tsx
// Description: Defensive React Error Boundary isolating render exceptions in
//              vault cards or root shell to prevent WebView white-screening.
// ============================================================================

import React from "react";
import { AlertTriangle, Lock, RotateCcw } from "lucide-react";
import { logSafeError } from "../../utils/error";

export interface ErrorBoundaryProps {
  children: React.ReactNode;
  scope?: "root" | "pane";
  resetKey?: string | number | null;
  onLock?: () => void;
  title?: string;
  description?: string;
  retryLabel?: string;
  lockLabel?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error): void {
    logSafeError(`ErrorBoundary(${this.props.scope ?? "pane"}) caught render error:`, error);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  private handleReset = (): void => {
    if (this.props.scope === "root" && typeof window !== "undefined") {
      window.location.reload();
      return;
    }
    this.setState({ hasError: false });
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const isRoot = this.props.scope === "root";
    const title = this.props.title ?? "Something went wrong";
    const description =
      this.props.description ??
      (isRoot
        ? "PassVisor encountered an unexpected display error. Reload to recover safely."
        : "This view could not be displayed due to unexpected item data.");
    const retryLabel = this.props.retryLabel ?? (isRoot ? "Reload" : "Try again");
    const lockLabel = this.props.lockLabel ?? "Lock Vault";

    return (
      <div
        role="alert"
        className={`flex-1 flex flex-col items-center justify-center p-6 text-center bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 ${
          isRoot ? "h-full w-full min-h-screen" : "min-h-0"
        }`}
      >
        <div className="max-w-sm w-full p-5 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 shadow-xs flex flex-col items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center">
            <AlertTriangle size={20} aria-hidden="true" />
          </div>
          <div className="flex flex-col gap-1">
            <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">{title}</h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">{description}</p>
          </div>
          <div className="flex items-center justify-center gap-2 pt-1 w-full">
            <button
              type="button"
              onClick={this.handleReset}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 transition-colors cursor-pointer"
            >
              <RotateCcw size={13} aria-hidden="true" />
              <span>{retryLabel}</span>
            </button>
            {this.props.onLock && (
              <button
                type="button"
                onClick={this.props.onLock}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
              >
                <Lock size={13} aria-hidden="true" />
                <span>{lockLabel}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
}
