// Makes a picture the person chose small enough to keep: a photo of at most `PHOTO_SIDE` on its longest side, and a small square for
// the list. All of it happens in this window; the file itself is not kept, nor what a camera writes into it, like the place it was
// taken.
import { isPhoto, PHOTO_SIDE, THUMB_MAX, URL_MAX } from "./photos";
import { PHOTOS_MAX } from "./thing";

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

/** The picture made small, or null when this window cannot read the file, like a HEIC photo outside a Mac. */
async function readPicture(file: File): Promise<Picture | null> {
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

const NAME_SHOWN = 32;
/** A long name keeps its end, where cameras write the number and the kind. */
const shorten = (name: string): string => (name.length > NAME_SHOWN ? `${name.slice(0, NAME_SHOWN - 13)}…${name.slice(-12)}` : name);

/** Reads what was chosen, up to `room` pictures. `left` says in a sentence or two what was left out, and what to do about it. */
export async function readPictures(files: readonly File[], room: number): Promise<{ pictures: Picture[]; left: string[] }> {
  const pictures: Picture[] = [], cannot: string[] = [];
  let over = 0;
  for (const file of files) {
    if (pictures.length >= room) { over++; continue; }
    const picture = await readPicture(file);
    if (picture) pictures.push(picture); else cannot.push(file.name);
  }
  const [first, ...others] = cannot, named = first ? `“${shorten(first)}”` : "The picture";
  return { pictures, left: [
    ...(cannot.length ? [`${named}${others.length ? ` and ${others.length} more` : ""} cannot be opened here. Try a JPEG or PNG, or paste a screenshot.`] : []),
    ...(over ? [`A thing can have ${PHOTOS_MAX} photos, so ${over} ${over === 1 ? "was" : "were"} left out.`] : []),
  ] };
}

/** Pictures among what was pasted, and files of a kind this window has no name for, like HEIC. Pasted text is left to the field. */
export const pastedPictures = (e: ClipboardEvent): File[] => [...(e.clipboardData?.files ?? [])].filter((f) => !f.type || f.type.startsWith("image/"));

/** A kept photo as the bytes of a JPEG file. */
export const jpegOf = (url: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(url.slice(url.indexOf(",") + 1)), (c) => c.charCodeAt(0));
