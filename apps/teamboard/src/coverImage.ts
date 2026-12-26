// Makes a picture somebody chose small enough for a cover (covers.ts), all of it in this window. Only what is drawn here is kept: not the
// file, nor what a camera writes into it, like the place it was taken.
import { isPicture } from "./covers";

export const COVER_ACCEPT = "image/*,.heic,.heif";
/** Larger files are not opened: a window that runs out of memory would take the board with it. */
export const FILE_MAX = 50 * 1024 * 1024;
/** A card shows a wide band. A taller picture loses its lower and upper edge, a wider one its sides. */
const TALLEST = 16 / 9, WIDEST = 3;
/** Width and quality, tried in order until the picture is light enough. */
const STEPS = [[560, 0.72], [560, 0.58], [480, 0.58], [480, 0.46], [400, 0.46], [320, 0.42], [240, 0.38]] as const;

export const NOT_A_PICTURE = "That is not a picture. Choose a JPEG or PNG.";
export const TOO_BIG = "That picture is over 50 MB. Choose a smaller one.";
export const CANNOT_OPEN = "This picture cannot be opened here. Try a JPEG or PNG, or paste a screenshot.";

/** The part of a picture that is kept: x, y, width, height. Heads are more often above the middle than below, so a tall one keeps more of its top. */
export function cropOf(width: number, height: number): readonly [number, number, number, number] {
  const ratio = width / height;
  if (ratio < TALLEST) { const h = width / TALLEST; return [0, (height - h) * 0.35, width, h]; }
  if (ratio > WIDEST) { const w = height * WIDEST; return [(width - w) / 2, 0, w, height]; }
  return [0, 0, width, height];
}

/** The pictures among files that were pasted or dropped. A kind this window has no name for, like HEIC, is tried. */
export const picturesIn = (files: ArrayLike<File> | null | undefined): File[] => Array.from(files ?? []).filter((f) => !f.type || f.type.startsWith("image/"));

interface Source { image: CanvasImageSource; width: number; height: number; done: () => void }
/** The picture as the browser reads it, turned the way it was taken. */
async function open(file: Blob): Promise<Source | null> {
  try {
    const b = await createImageBitmap(file, { imageOrientation: "from-image" });
    return { image: b, width: b.width, height: b.height, done: () => b.close() };
  } catch { /* an <img> reads some kinds that this does not, like drawings, and HEIC on a Mac */ }
  const url = URL.createObjectURL(file), img = new Image();
  const read = await new Promise<boolean>((ok) => { img.onload = () => ok(true); img.onerror = () => ok(false); img.src = url; });
  if (read && img.naturalWidth && img.naturalHeight) return { image: img, width: img.naturalWidth, height: img.naturalHeight, done: () => URL.revokeObjectURL(url) };
  URL.revokeObjectURL(url);
  return null;
}

/** The picture as a cover keeps it, or in words why it cannot be one. */
export async function coverPicture(file: File): Promise<{ src: string } | { why: string }> {
  if (file.type && !file.type.startsWith("image/")) return { why: NOT_A_PICTURE };
  if (file.size > FILE_MAX) return { why: TOO_BIG };
  const from = await open(file).catch(() => null);
  if (!from) return { why: CANNOT_OPEN };
  try {
    const [x, y, w, h] = cropOf(from.width, from.height);
    for (const [side, quality] of STEPS) {
      const k = Math.min(1, side / w), canvas = document.createElement("canvas"), ctx = canvas.getContext("2d");
      canvas.width = Math.max(1, Math.round(w * k)); canvas.height = Math.max(1, Math.round(h * k));
      if (!ctx) break;
      ctx.fillStyle = "white"; // JPEG has no transparency: a cut-out picture must not turn black
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(from.image, x, y, w, h, 0, 0, canvas.width, canvas.height);
      const src = canvas.toDataURL("image/jpeg", quality);
      if (isPicture(src)) return { src };
    }
  } catch { /* a drawing that brings in other files may not be read back */ }
  finally { from.done(); }
  return { why: CANNOT_OPEN };
}
