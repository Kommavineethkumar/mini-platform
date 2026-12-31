// Makes a photo the person chose small enough to keep, in two sizes, and says on which day it was taken. All of it happens in this
// window. The file itself is not kept, nor what a camera writes into it, like the place it was taken: drawing it anew leaves that out.
import { addDays, dayOf, localDay } from "./days";
import { isPicture, LARGE_MAX, SMALL_MAX, TICKET_LARGE_MAX, type Picture } from "./journalStore";

export interface Shot extends Picture { ratio: number }
export const ACCEPT = "image/*,.heic,.heif";
/** Longest side and quality, tried in order until the picture is light enough. */
const LARGE = [[1600, 0.82], [1600, 0.68], [1400, 0.6], [1100, 0.55], [800, 0.5]] as const;
/** A ticket: the lines of a code on it must stay apart. */
const TICKET = [[2400, 0.88], [2000, 0.85], [1800, 0.8], [1600, 0.75], [1400, 0.6], [1100, 0.5]] as const;
const SMALL = [[520, 0.74], [520, 0.55], [400, 0.5], [280, 0.45]] as const;

type Source = { image: CanvasImageSource; width: number; height: number; done: () => void };
/** The photo as this window reads it, turned the way it was taken. */
async function open(file: Blob): Promise<Source | null> {
  try {
    const b = await createImageBitmap(file, { imageOrientation: "from-image" });
    return { image: b, width: b.width, height: b.height, done: () => b.close() };
  } catch { /* an <img> reads some kinds that this does not, like HEIC on a Mac */ }
  const url = URL.createObjectURL(file), img = new Image(), done = () => URL.revokeObjectURL(url);
  const read = await new Promise<boolean>((ok) => { img.onload = () => ok(true); img.onerror = () => ok(false); img.src = url; });
  if (read && img.naturalWidth && img.naturalHeight) return { image: img, width: img.naturalWidth, height: img.naturalHeight, done };
  done();
  return null;
}
/** A page that was photographed whole is far longer than a screen is: by its long side alone the code on it would shrink to nothing. */
const LONG = 2.2, AREA_MAX = 14_000_000;
/** The size it is drawn in. `side`: the longest one, or what that is of a picture as long as a screen, where `long` may go beyond it. */
export function sizeOf({ width, height }: { width: number; height: number }, side: number, long = false): { width: number; height: number } {
  const most = Math.max(width, height), k = Math.min(1, side / (long ? Math.min(most, Math.min(width, height) * LONG) : most), long ? Math.sqrt(AREA_MAX / (width * height)) : 1);
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}
function draw(from: Source, side: number, quality: number, long: boolean): string {
  const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d");
  if (!ctx) return "";
  Object.assign(canvas, sizeOf(from, side, long));
  ctx.fillStyle = "white"; // JPEG has no transparency: a cut-out picture must not turn black
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(from.image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", quality);
}
/** The photo in both sizes, or null when this window cannot read the file. */
export async function readShot(file: Blob, ticket = false): Promise<Shot | null> {
  const from = await open(file);
  if (!from) return null;
  try {
    const light = (steps: readonly (readonly [number, number])[], max: number, long = false): string => { for (const [side, q] of steps) { const url = draw(from, side, q, long); if (isPicture(url, max)) return url; } return ""; };
    const large = ticket ? light(TICKET, TICKET_LARGE_MAX, true) || light(TICKET, TICKET_LARGE_MAX) : light(LARGE, LARGE_MAX), small = light(SMALL, SMALL_MAX);
    return large && small ? { large, small, ratio: Math.round((from.width / from.height) * 1000) / 1000 } : null;
  } finally { from.done(); }
}

/** As much of a file as its camera writes the date in. */
const HEAD = 256 * 1024;
const STAMP = /(\d{4}):(\d\d):(\d\d) \d\d:\d\d:\d\d/g;
/** The day in what a camera wrote at the start of a file. There can be several: when it was taken, and when it was changed since. */
export function stampedDay(head: string, today: string): string | null {
  const days = [...head.matchAll(STAMP)].flatMap(([, y, m, d]) => { const day = dayOf(Number(y), Number(m), Number(d)); return day && Number(y) > 1990 && day <= addDays(today, 1) ? [day] : []; });
  return days.sort()[0] ?? null;
}
/** The day a photo was taken, from the camera, else from the file. */
export async function takenOn(file: File, today: string): Promise<string | null> {
  const bytes = new Uint8Array(await file.slice(0, HEAD).arrayBuffer());
  return stampedDay(new TextDecoder("latin1").decode(bytes), today) ?? (file.lastModified ? localDay(file.lastModified) : null);
}

/** Whether files are being dragged. */
export const carries = (e: DragEvent): boolean => [...(e.dataTransfer?.types ?? [])].includes("Files");
/** Pictures among what was pasted. Pasted text is left to the field. */
export const pastedPictures = (e: ClipboardEvent): File[] => [...(e.clipboardData?.files ?? [])].filter((f) => !f.type || f.type.startsWith("image/"));
export const jpegOf = (url: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(url.slice(url.indexOf(",") + 1)), (c) => c.charCodeAt(0));
