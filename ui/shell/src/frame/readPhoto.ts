// Theme from a photo: read a picked or dropped photo into a small canvas on this device and hand back its pixels. The file is
// opened through a blob URL that is revoked as soon as it is drawn; the canvas is never attached to the page and is dropped
// with the pixels. Nothing is uploaded, and nothing of the photo is kept: the caller keeps only the colours it derives.
import { SAMPLE_SIDE } from "../state/materials";

/** Larger than this is refused before it is opened (a photo of that size is not needed for a palette). */
export const MAX_PHOTO_BYTES = 40 * 1024 * 1024;

export type PhotoRead = { ok: true; pixels: Uint8ClampedArray } | { ok: false; reason: string };

export const NOT_A_PICTURE = "This file is not a picture Mini can read. Try a JPEG, PNG, HEIC or WebP photo.";
export const TOO_LARGE = "This photo is too large to read here. Try one under 40 MB.";

export async function readPhoto(file: File, doc: Document = document): Promise<PhotoRead> {
  if (!file.type.startsWith("image/")) return { ok: false, reason: NOT_A_PICTURE };
  if (file.size > MAX_PHOTO_BYTES) return { ok: false, reason: TOO_LARGE };
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    const w0 = img.naturalWidth, h0 = img.naturalHeight;
    if (!w0 || !h0) return { ok: false, reason: NOT_A_PICTURE };
    const k = Math.min(1, SAMPLE_SIDE / Math.max(w0, h0));
    const w = Math.max(1, Math.round(w0 * k)), h = Math.max(1, Math.round(h0 * k));
    const canvas = doc.createElement("canvas");
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return { ok: false, reason: NOT_A_PICTURE };
    ctx.drawImage(img, 0, 0, w, h);
    return { ok: true, pixels: ctx.getImageData(0, 0, w, h).data };
  } catch {
    return { ok: false, reason: NOT_A_PICTURE };
  } finally {
    URL.revokeObjectURL(url);
  }
}
