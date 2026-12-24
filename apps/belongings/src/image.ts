// Makes a picture the person chose small enough to keep: a photo of at most `PHOTO_SIDE` on its longest side, and a small square for
// the list. All of it happens in this window; the file itself is not kept, nor what a camera writes into it, like the place it was
// taken.
import { isPhoto, PHOTO_SIDE, THUMB_MAX, URL_MAX } from "./photos";

export interface Picture { photo: string; thumb: string }
export const ACCEPT = "image/*,.heic,.heif";

/** Tried in order until the picture is light enough. */
const PHOTO_STEPS = [[PHOTO_SIDE, 0.82], [PHOTO_SIDE, 0.68], [PHOTO_SIDE, 0.52], [1100, 0.6], [900, 0.5], [700, 0.45]] as const;
const THUMB_STEPS = [[112, 0.72], [112, 0.5], [88, 0.5], [64, 0.45]] as const;

type Source = { image: CanvasImageSource; width: number; height: number; done: () => void };

/** The picture as the browser reads it, turned the way it was taken. */
async function open(file: Blob): Promise<Source | null> {
  try {
    const b = await createImageBitmap(file, { imageOrientation: "from-image" });
    return { image: b, width: b.width, height: b.height, done: () => b.close() };
  } catch { /* an <img> reads some kinds that this does not, like drawings and HEIC on a Mac */ }
  const url = URL.createObjectURL(file), img = new Image();
  const read = await new Promise<boolean>((ok) => { img.onload = () => ok(true); img.onerror = () => ok(false); img.src = url; });
  if (read && img.naturalWidth && img.naturalHeight) return { image: img, width: img.naturalWidth, height: img.naturalHeight, done: () => URL.revokeObjectURL(url) };
  URL.revokeObjectURL(url);
  return null;
}

/** Draws the part (x, y, w, h) of the picture at `width` by `height`, as a JPEG address. */
function draw(from: Source, [x, y, w, h]: readonly [number, number, number, number], width: number, height: number, quality: number): string {
  const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  if (!ctx) return "";
  ctx.fillStyle = "white"; // JPEG has no transparency: a cut-out picture must not turn black
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(from.image, x, y, w, h, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", quality);
}

export async function readPicture(file: File): Promise<Picture> {
  const named = file.name ? `“${file.name}”` : "This picture";
  const cannot = () => new Error(`${named} cannot be read as a picture. Try a JPEG or PNG, or take a screenshot of it and paste that.`);
  if (file.type && !file.type.startsWith("image/")) throw new Error(`${named} is not a picture. Choose a photo or an image file.`);
  const from = await open(file);
  if (!from) throw cannot();
  try {
    const { width, height } = from, long = Math.max(width, height), short = Math.min(width, height);
    const first = <T,>(steps: readonly T[], make: (step: T) => string, max: number) => { for (const s of steps) { const url = make(s); if (isPhoto(url, max)) return url; } return ""; };
    const photo = first(PHOTO_STEPS, ([side, q]) => { const k = Math.min(1, side / long); return draw(from, [0, 0, width, height], width * k, height * k, q); }, URL_MAX);
    const thumb = first(THUMB_STEPS, ([side, q]) => draw(from, [(width - short) / 2, (height - short) / 2, short, short], side, side, q), THUMB_MAX);
    if (!photo || !thumb) throw cannot();
    return { photo, thumb };
  } finally { from.done(); }
}

/** Pictures among what was pasted. Text pasted in a field is left to the field. */
export const pastedPictures = (e: ClipboardEvent): File[] => [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));

/** A kept photo as the bytes of a JPEG file. */
export const jpegOf = (url: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(url.slice(url.indexOf(",") + 1)), (c) => c.charCodeAt(0));
