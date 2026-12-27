// ============================================================================
// File: ErrorBoundary.tsx
// Description: Defensive React Error Boundary isolating render exceptions in
//              vault cards or root shell with a clean, canvas-native layout.
// ============================================================================

import React from "react";
import { Lock, OctagonAlert, RotateCcw } from "lucide-react";
import { Button } from "./Button";
import { getErrorCode, logSafeError } from "../../utils/error";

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
  faultDetail: string | null;
}

type BoundaryLocale = "en" | "vi";

const COPY: Record<
  BoundaryLocale,
  {
    rootTitle: string;
    rootDescription: string;
    paneTitle: string;
    paneDescription: string;
    reloadBtn: string;
    retryBtn: string;
    lockBtn: string;
  }
> = {
  en: {
    rootTitle: "Critical interface fault",
    rootDescription:
      "PassVisor halted this window to protect your session after an unrecoverable display error. Your encrypted vault was not modified — reload to restore a clean state.",
    paneTitle: "Item display halted",
    paneDescription:
      "This item could not be rendered safely due to a display fault. Your encrypted vault was not modified and other items remain unaffected.",
    reloadBtn: "Reload PassVisor",
    retryBtn: "Retry display",
    lockBtn: "Lock Vault",
  },
  vi: {
    rootTitle: "Lỗi nghiêm trọng giao diện",
    rootDescription:
      "PassVisor đã dừng cửa sổ này để bảo vệ phiên làm việc sau lỗi hiển thị không thể phục hồi. Kho mã hóa không bị ảnh hưởng — hãy tải lại để khôi phục trạng thái an toàn.",
    paneTitle: "Tạm dừng hiển thị mục này",
    paneDescription:
      "Không thể hiển thị mục này an toàn do lỗi xử lý dữ liệu. Kho mã hóa không bị ảnh hưởng và các mục khác vẫn hoạt động bình thường.",
    reloadBtn: "Tải lại PassVisor",
    retryBtn: "Thử hiển thị lại",
    lockBtn: "Khóa Kho",
  },
};

function detectLocale(): BoundaryLocale {
  if (typeof window === "undefined") return "en";
  try {
    const saved = window.localStorage.getItem("passvisor_lang");
    if (saved === "vi" || saved === "en") return saved;
  } catch {
    // Ignore storage access errors
  }
  return typeof navigator !== "undefined" && navigator.language.toLowerCase().startsWith("vi")
    ? "vi"
    : "en";
}

function extractSafeFaultDetail(error: unknown): string | null {
  const code = getErrorCode(error);
  if (code && /^[A-Z0-9_:-]{1,32}$/.test(code)) {
    return code;
  }
  if (error instanceof Error && /^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(error.name)) {
    return error.name;
  }
  return null;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, faultDetail: null };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { hasError: true, faultDetail: extractSafeFaultDetail(error) };
  }

  componentDidCatch(error: Error): void {
    logSafeError(`ErrorBoundary(${this.props.scope ?? "pane"}) caught render error:`, error);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, faultDetail: null });
    }
  }

  private handleReset = (): void => {
    if (this.props.scope === "root" && typeof window !== "undefined") {
      window.location.reload();
      return;
    }
    this.setState({ hasError: false, faultDetail: null });
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const isRoot = this.props.scope === "root";
    const copy = COPY[detectLocale()];
    const title = this.props.title ?? (isRoot ? copy.rootTitle : copy.paneTitle);
    const description =
      this.props.description ?? (isRoot ? copy.rootDescription : copy.paneDescription);
    const retryLabel = this.props.retryLabel ?? (isRoot ? copy.reloadBtn : copy.retryBtn);
    const lockLabel = this.props.lockLabel ?? copy.lockBtn;
    const baseCode = isRoot ? "ERR_WINDOW_RENDER" : "ERR_ITEM_RENDER";
    const faultCode = this.state.faultDetail
      ? `${baseCode} (${this.state.faultDetail})`
      : baseCode;

    return (
      <div
        role="alert"
        aria-live="assertive"
        className={`flex-1 flex flex-col items-center justify-center bg-zinc-50/60 dark:bg-zinc-950 text-zinc-950 dark:text-zinc-100 select-none ${
          isRoot
            ? "h-full w-full min-h-0 border-t-2 border-rose-600 dark:border-rose-500 px-6 py-10"
            : "min-h-0 px-6 py-10"
        }`}
      >
        <div className="w-full max-w-lg mx-auto flex flex-col items-center text-center">
          <OctagonAlert
            size={isRoot ? 40 : 36}
            strokeWidth={1.65}
            aria-hidden="true"
            className="text-rose-600 dark:text-rose-500 mb-4 shrink-0"
          />

          <h2
            className={`${
              isRoot ? "text-xl" : "text-lg"
            } font-bold tracking-[-0.02em] text-zinc-950 dark:text-white leading-snug text-balance`}
          >
            {title}
          </h2>

          <p className="mt-2.5 max-w-[46ch] text-[13px] text-zinc-600 dark:text-zinc-400 leading-relaxed text-pretty">
            {description}
          </p>

          <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-2.5 w-full sm:w-auto">
            {isRoot ? (
              <Button
                type="button"
                variant="danger"
                size="md"
                onClick={this.handleReset}
                icon={<RotateCcw size={14} />}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-0"
              >
                <span>{retryLabel}</span>
              </Button>
            ) : (
              <>
                {this.props.onLock && (
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    onClick={this.props.onLock}
                    icon={<Lock size={13} />}
                    className="w-full sm:w-auto min-h-[44px] sm:min-h-0"
                  >
                    <span>{lockLabel}</span>
                  </Button>
                )}
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={this.handleReset}
                  icon={<RotateCcw size={13} />}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-0"
                >
                  <span>{retryLabel}</span>
                </Button>
              </>
            )}
          </div>

          <div className="mt-7 inline-flex items-center justify-center gap-2 text-xs font-mono font-medium tabular-nums text-zinc-700 dark:text-zinc-300">
            <span
              aria-hidden="true"
              className="w-1.5 h-1.5 rounded-full bg-rose-600 dark:bg-rose-500 shrink-0"
            />
            <span>{faultCode}</span>
          </div>
        </div>
      </div>
    );
  }
}
