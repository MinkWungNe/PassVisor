// ============================================================================
// File: entryIcon.ts
// Description: Client-side raster icon sanitizer and 64x64 normalizer for
//              custom vault entry icons (strictly blocks SVG/XSS, caps at 16 KB).
// ============================================================================

export const MAX_ICON_DATA_URL_BYTES = 16 * 1024;
export const MAX_UPLOAD_ICON_FILE_BYTES = 2 * 1024 * 1024;
const TARGET_ICON_SIZE = 64;
const FALLBACK_ICON_SIZE = 48;

const SAFE_ICON_PREFIX_RE = /^data:image\/(webp|png|jpeg);base64,[A-Za-z0-9+/=]+$/;

// ----------------------------------------------------------------------------
// 1. isSafeEntryIconDataUrl
// - Validates that an entry icon string is a safe, bounded raster data URL.
// ----------------------------------------------------------------------------
export function isSafeEntryIconDataUrl(icon?: string | null): icon is string {
  if (!icon || icon.length > 24 * 1024) return false;
  return SAFE_ICON_PREFIX_RE.test(icon);
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      if (img.naturalWidth <= 0 || img.naturalHeight <= 0) {
        reject(new Error("Invalid image dimensions."));
        return;
      }
      resolve(img);
    };
    img.onerror = () => reject(new Error("Failed to decode image."));
    img.src = src;
  });
}

function renderCenteredSquare(img: HTMLImageElement, size: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas 2D context unavailable.");
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  // Preserve full icon aspect ratio inside a square canvas without clipping logos
  const scale = Math.min(size / img.naturalWidth, size / img.naturalHeight);
  const drawW = Math.max(1, Math.round(img.naturalWidth * scale));
  const drawH = Math.max(1, Math.round(img.naturalHeight * scale));
  const dx = Math.floor((size - drawW) / 2);
  const dy = Math.floor((size - drawH) / 2);
  ctx.clearRect(0, 0, size, size);
  ctx.drawImage(img, dx, dy, drawW, drawH);
  return canvas;
}

function encodeBoundedIcon(img: HTMLImageElement): string {
  const attempts: Array<{ size: number; mime: string; quality?: number }> = [
    { size: TARGET_ICON_SIZE, mime: "image/webp", quality: 0.85 },
    { size: TARGET_ICON_SIZE, mime: "image/png" },
    { size: FALLBACK_ICON_SIZE, mime: "image/webp", quality: 0.75 },
    { size: FALLBACK_ICON_SIZE, mime: "image/png" },
    { size: FALLBACK_ICON_SIZE, mime: "image/jpeg", quality: 0.8 },
  ];

  for (const { size, mime, quality } of attempts) {
    const canvas = renderCenteredSquare(img, size);
    const dataUrl = quality !== undefined ? canvas.toDataURL(mime, quality) : canvas.toDataURL(mime);
    if (isSafeEntryIconDataUrl(dataUrl) && dataUrl.length <= MAX_ICON_DATA_URL_BYTES) {
      return dataUrl;
    }
  }

  throw new Error("Icon image is too large even after resizing.");
}

// ----------------------------------------------------------------------------
// 2. normalizeIconFromFile
// - Validates an uploaded raster image file and normalizes it into a <=16KB
//   64x64 WebP/PNG data URL (strips EXIF and rejects SVG).
// ----------------------------------------------------------------------------
export async function normalizeIconFromFile(file: File): Promise<string> {
  const mime = (file.type || "").toLowerCase();
  const nameLower = file.name.toLowerCase();
  if (mime === "image/svg+xml" || nameLower.endsWith(".svg")) {
    throw new Error("ICON_ERR_SVG");
  }
  if (file.size === 0 || file.size > MAX_UPLOAD_ICON_FILE_BYTES) {
    throw new Error("ICON_ERR_SIZE");
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(objectUrl);
    return encodeBoundedIcon(img);
  } catch {
    throw new Error("ICON_ERR_DECODE");
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

// ----------------------------------------------------------------------------
// 3. normalizeIconFromDataUrl
// - Re-encodes a raster data URL fetched by Rust into a clean 64x64 <=16KB
//   WebP/PNG data URL.
// ----------------------------------------------------------------------------
export async function normalizeIconFromDataUrl(rawDataUrl: string): Promise<string> {
  if (!rawDataUrl.startsWith("data:image/") || rawDataUrl.startsWith("data:image/svg")) {
    throw new Error("Unsupported icon format.");
  }
  const img = await loadImageElement(rawDataUrl);
  return encodeBoundedIcon(img);
}
