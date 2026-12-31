// ============================================================================
// File: QrScannerModal.tsx
// Description: Adaptive 2FA QR scanner supporting native Android CameraX +
//              ZXing (QrScannerActivity), desktop getUserMedia + jsQR, and
//              image file upload fallback with strict media-track cleanup.
// ============================================================================

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Camera, ImageUp, RefreshCw } from "lucide-react";
import { isTauri, parseTotpUri, scanAndroidQrCode } from "../../services/tauriApi";
import { isAndroidPlatform } from "../../utils/platform";
import { useI18n } from "../../i18n";
import { Modal } from "../common/Modal";
import { Button } from "../common/Button";
import { Input } from "../common/Input";

export interface QrScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onScanned: (totpUri: string) => void;
}

// ----------------------------------------------------------------------------
// 1. isNativeMobileTauri
// - Checks whether the app is running inside the native Android Tauri runtime.
//
// Args:
//   - None.
//
// Return:
//   - boolean: True when both Tauri IPC and Android platform are active.
// ----------------------------------------------------------------------------
function isNativeMobileTauri(): boolean {
  return isTauri() && isAndroidPlatform();
}

// ----------------------------------------------------------------------------
// 2. QrScannerModal
// - Adaptive 2FA QR scanner supporting Android native camera, desktop webcam, and image upload.
//
// Args:
//   - isOpen: Controls modal visibility and camera lifecycle.
//   - onClose: Callback invoked when dismissing the scanner modal.
//   - onScanned: Callback invoked with a validated otpauth://totp/ URI.
//
// Return:
//   - React.ReactElement: Rendered QR scanner modal dialog.
// ----------------------------------------------------------------------------
export const QrScannerModal: React.FC<QrScannerModalProps> = ({
  isOpen,
  onClose,
  onScanned,
}) => {
  const { t } = useI18n();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraSessionRef = useRef(0);
  const validatingRef = useRef(false);
  const nativeScanInFlightRef = useRef(false);
  const onCloseRef = useRef(onClose);
  const onScannedRef = useRef(onScanned);
  const tRef = useRef(t);
  onCloseRef.current = onClose;
  onScannedRef.current = onScanned;
  tRef.current = t;

  const [status, setStatus] = useState<"loading" | "streaming" | "denied" | "native">("loading");
  const [error, setError] = useState<string | null>(null);
  const [manualUri, setManualUri] = useState("");

  // --------------------------------------------------------------------------
  // Handler: stopCamera
  // - Clears the frame-polling interval, canvas buffer, and MediaStream tracks.
  // --------------------------------------------------------------------------
  const stopCamera = useCallback(() => {
    cameraSessionRef.current += 1;
    validatingRef.current = false;
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (canvasRef.current) {
      canvasRef.current.width = 0;
      canvasRef.current.height = 0;
    }
  }, []);

  // --------------------------------------------------------------------------
  // Handler: validateAndAccept
  // - Verifies a decoded string is a valid TOTP URI before notifying the caller.
  // --------------------------------------------------------------------------
  const validateAndAccept = useCallback(
    async (rawText: string, sessionId?: number) => {
      const trimmed = rawText.trim();
      if (!trimmed.toLowerCase().startsWith("otpauth://totp/")) {
        if (sessionId === undefined || sessionId === cameraSessionRef.current) {
          setError(tRef.current("qr.invalidQr"));
        }
        return false;
      }
      try {
        await parseTotpUri(trimmed);
        if (sessionId !== undefined && sessionId !== cameraSessionRef.current) {
          return false;
        }
        stopCamera();
        onScannedRef.current(trimmed);
        onCloseRef.current();
        return true;
      } catch {
        if (sessionId === undefined || sessionId === cameraSessionRef.current) {
          setError(tRef.current("qr.invalidQr"));
        }
        return false;
      }
    },
    [stopCamera]
  );

  const startDesktopCamera = useCallback(async () => {
    stopCamera();
    const sessionId = ++cameraSessionRef.current;
    setError(null);
    setStatus("loading");

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== "function"
    ) {
      setStatus("denied");
      return;
    }

    try {
      const { default: jsQR } = await import("jsqr");
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
      });
      if (sessionId !== cameraSessionRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      if (sessionId !== cameraSessionRef.current) {
        stopCamera();
        return;
      }
      setStatus("streaming");

      timerRef.current = window.setInterval(() => {
        if (validatingRef.current) return;
        const video = videoRef.current;
        const canvas = canvasRef.current;
        if (!video || !canvas || video.readyState < 2 || video.videoWidth === 0) return;

        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) return;

        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const decoded = jsQR(imgData.data, imgData.width, imgData.height);
        if (decoded?.data) {
          validatingRef.current = true;
          void validateAndAccept(decoded.data, sessionId).finally(() => {
            validatingRef.current = false;
          });
        }
      }, 150);
    } catch {
      setStatus("denied");
    }
  }, [stopCamera, validateAndAccept]);

  const startNativeMobileScan = useCallback(async () => {
    if (nativeScanInFlightRef.current) return;
    nativeScanInFlightRef.current = true;
    const sessionId = ++cameraSessionRef.current;
    setError(null);
    setStatus("native");
    try {
      const result = await scanAndroidQrCode(
        tRef.current("qr.modalTitle"),
        tRef.current("qr.nativeHint"),
        tRef.current("qr.scanSuccess"),
        tRef.current("qr.invalidQr")
      );
      if (sessionId !== cameraSessionRef.current) {
        return;
      }
      if (result.status === "OK" && result.content) {
        const ok = await validateAndAccept(result.content, sessionId);
        if (!ok && sessionId === cameraSessionRef.current) {
          setStatus("denied");
        }
      } else if (result.status === "CANCELLED") {
        onCloseRef.current();
      } else {
        setStatus("denied");
      }
    } catch {
      if (sessionId === cameraSessionRef.current) {
        setStatus("denied");
      }
    } finally {
      nativeScanInFlightRef.current = false;
    }
  }, [validateAndAccept]);

  useEffect(() => {
    if (!isOpen) {
      stopCamera();
      setError(null);
      setManualUri("");
      return;
    }

    if (isNativeMobileTauri()) {
      void startNativeMobileScan();
    } else {
      void startDesktopCamera();
    }

    return () => {
      stopCamera();
    };
  }, [isOpen, startDesktopCamera, startNativeMobileScan, stopCamera]);

  // --------------------------------------------------------------------------
  // Handler: handleImageUpload
  // - Decodes a QR code from a user-selected image file using an offscreen canvas and jsQR.
  // --------------------------------------------------------------------------
  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(null);

    const MAX_QR_IMAGE_BYTES = 15 * 1024 * 1024;
    const MAX_QR_DIMENSION = 1600;
    if (file.size > MAX_QR_IMAGE_BYTES) {
      setError(t("qr.invalidQr"));
      return;
    }

    const canvas = canvasRef.current ?? document.createElement("canvas");
    let objectUrl: string | null = null;
    try {
      objectUrl = URL.createObjectURL(file);
      const [{ default: jsQR }, img] = await Promise.all([
        import("jsqr"),
        new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = reject;
          el.src = objectUrl!;
        }),
      ]);

      const scale = Math.min(1, MAX_QR_DIMENSION / Math.max(img.width || 1, img.height || 1));
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) {
        setError(t("qr.invalidQr"));
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const decoded = jsQR(data.data, data.width, data.height);
      if (!decoded?.data) {
        setError(t("qr.invalidQr"));
        return;
      }
      await validateAndAccept(decoded.data);
    } catch {
      setError(t("qr.invalidQr"));
    } finally {
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
      canvas.width = 0;
      canvas.height = 0;
    }
  };

  // On Android native Tauri, don't flash a "Loading camera..." modal behind the native CameraX activity.
  const shouldShowModal = isOpen && (!isNativeMobileTauri() || status === "denied" || Boolean(error));

  const handleManualUriSubmit = (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!manualUri.trim()) return;
    void validateAndAccept(manualUri);
  };

  return (
    <Modal
      isOpen={shouldShowModal}
      onClose={onClose}
      title={t("qr.modalTitle")}
      maxWidth="sm"
      footer={
        <div className="flex items-center justify-between gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => fileInputRef.current?.click()}
          >
            <ImageUp size={14} />
            <span>{t("qr.uploadImage")}</span>
          </Button>

          <div className="flex items-center gap-2">
            {status === "denied" && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() =>
                  void (isNativeMobileTauri() ? startNativeMobileScan() : startDesktopCamera())
                }
              >
                <RefreshCw size={13} />
                <span>{t("qr.retryCamera")}</span>
              </Button>
            )}
            <Button type="button" variant="secondary" size="sm" onClick={onClose}>
              {t("common.cancel")}
            </Button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-3.5">
        <div className="relative aspect-square w-full max-w-[280px] mx-auto rounded-2xl overflow-hidden bg-zinc-950 border border-zinc-800 flex items-center justify-center">
          <video
            ref={videoRef}
            playsInline
            muted
            className={`w-full h-full object-cover ${status === "streaming" ? "block" : "hidden"}`}
          />
          <canvas ref={canvasRef} className="hidden" />

          {status === "streaming" && (
            <div className="pointer-events-none absolute inset-6 border-2 border-white/60 rounded-2xl shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
          )}

          {status !== "streaming" && (
            <div className="p-4 text-center flex flex-col items-center gap-2.5 text-zinc-400">
              <Camera size={28} aria-hidden="true" className="text-zinc-500" />
              <p className="text-xs leading-relaxed">
                {status === "denied" ? t("qr.cameraDenied") : t("qr.cameraLoading")}
              </p>
            </div>
          )}
        </div>

        <p className="text-[11px] text-center text-zinc-500 dark:text-zinc-400">
          {t("qr.hint")}
        </p>

        {status === "denied" && !isNativeMobileTauri() && (
          <form onSubmit={handleManualUriSubmit} className="flex items-end gap-2 pt-1">
            <div className="flex-1 min-w-0">
              <Input
                label={t("qr.pasteUriLabel")}
                value={manualUri}
                onChange={(e) => {
                  setManualUri(e.target.value);
                  if (error) setError(null);
                }}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder={t("qr.pasteUriPlaceholder")}
              />
            </div>
            <Button type="submit" variant="primary" size="md" disabled={!manualUri.trim()}>
              {t("qr.pasteUriSubmit")}
            </Button>
          </form>
        )}

        {error && (
          <p role="alert" className="text-xs text-center font-medium text-rose-600 dark:text-rose-400">
            {error}
          </p>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          aria-hidden="true"
          tabIndex={-1}
          className="hidden"
          onChange={handleImageUpload}
        />
      </div>
    </Modal>
  );
};
