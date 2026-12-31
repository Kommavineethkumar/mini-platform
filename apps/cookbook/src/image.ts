// Makes a picture the person chose small enough to keep: at most `PHOTO_SIDE` on its longest side, and a small square for the list. All
// of it happens in this window; the file itself is not kept, nor what a camera writes into it, like the place it was taken.
import { isPhoto, PHOTO_BYTES, PHOTO_SIDE, type Picture, THUMB_MAX, URL_MAX } from "./photos";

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

/** The picture made small, or null when this window cannot read it, like a HEIC photo outside a Mac. */
export async function readPicture(file: Blob): Promise<Picture | null> {
  const from = await open(file);
  if (!from) return null;
  try {
    const { width, height } = from, long = Math.max(width, height), short = Math.min(width, height);
    const first = <T,>(steps: readonly T[], make: (step: T) => string, max: number) => { for (const s of steps) { const url = make(s); if (isPhoto(url, max)) return url; } return ""; };
    const photo = first(PHOTO_STEPS, ([side, q]) => { const k = Math.min(1, side / long); return draw(from, [0, 0, width, height], width * k, height * k, q); }, URL_MAX);
    const thumb = first(THUMB_STEPS, ([side, q]) => draw(from, [(width - short) / 2, (height - short) / 2, short, short], side, side, q), THUMB_MAX);
    return photo && thumb ? { photo, thumb } : null;
  } finally { from.done(); }
}

/** What is said of a file that could not be read. */
export const CANNOT = "This picture cannot be opened here. Try a JPEG or PNG, or paste a screenshot.";

/** Pictures among what was pasted, and files of a kind this window has no name for, like HEIC. Pasted text is left to the field. */
export const pastedPictures = (e: ClipboardEvent): File[] => [...(e.clipboardData?.files ?? [])].filter((f) => !f.type || f.type.startsWith("image/"));

/** A kept photo as the bytes of a JPEG file. */
export const jpegOf = (url: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(url.slice(url.indexOf(",") + 1)), (c) => c.charCodeAt(0));

/** Whether a JPEG says where it was taken: the mark of a GPS part among what the camera wrote, or “GPS” in the words a photo program added. A false alarm only costs a new drawing. */
export function saysWhere(b: Uint8Array): boolean {
  for (let i = 2; i + 4 < b.length && b[i] === 0xff && b[i + 1] !== 0xda;) {
    const length = ((b[i + 2] ?? 0) << 8) + (b[i + 3] ?? 0), end = Math.min(b.length, i + 2 + length);
    if (b[i + 1] === 0xe1) for (let k = i + 4; k + 1 < end; k++) if ((b[k] === 0x88 && b[k + 1] === 0x25) || (b[k] === 0x25 && b[k + 1] === 0x88) || (b[k] === 0x47 && b[k + 1] === 0x50 && b[k + 2] === 0x53)) return true;
    if (length < 2) return true;
    i = end;
  }
  return false;
}
/** A picture from a file of recipes. One that Cookbook saved keeps its very bytes; anything else is drawn again, smaller. */
export async function pictureFrom(file: Blob): Promise<Picture | null> {
  const made = await readPicture(file);
  if (!made || file.size > PHOTO_BYTES) return made;
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (saysWhere(bytes)) return made;
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const photo = `data:image/jpeg;base64,${btoa(text)}`;
  return isPhoto(photo, URL_MAX) ? { photo, thumb: made.thumb } : made;
}
