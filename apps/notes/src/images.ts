// Images kept with a note: the pure rules shared by the worker (the actions), the preview and the exports. No imports: it
// is bundled into worker.js.
//
// Where an image lives. Notes has `storage.kv` and nothing else for data: no file or blob capability is declared, and the
// host has none scoped to an app and a workspace. A kv value is JSON of at most 1 MiB, so an image is one value of its
// own, `img:<note id>:<image id>`, holding its bytes as base64. Base64 is a third larger than the bytes, which is what sets
// the cap: 750 KB of image is 1,000,000 characters, and the record around it still fits. The note's text names the image
// as `![words](note-image:<image id>)`, so the text stays small and reads as Markdown; only the preview and the exports
// fetch the bytes. The image belongs to its note: it goes when the note is deleted for good, never before (a version put
// back may name it again).

/** An image as stored. `data` is the file's bytes as base64. */
export interface StoredImage { mime: ImageMime; data: string; bytes: number; addedAt: number; name?: string }
export type ImageMime = "image/png" | "image/jpeg" | "image/gif" | "image/webp";
/** The kinds Notes keeps. Not SVG: it is a document that can carry script, and nothing here needs it. */
export const IMAGE_MIMES: readonly ImageMime[] = ["image/png", "image/jpeg", "image/gif", "image/webp"];
export const IMAGE_KINDS_WORDS = "PNG, JPEG, GIF and WebP";

export const IMAGE_PREFIX = "img:";
/** One image, at most, in bytes: what fits one `storage.kv` value (1 MiB of JSON) once written as base64. */
export const MAX_IMAGE_BYTES = 750_000;
export const MAX_IMAGE_WORDS = "750 KB";
/** Images one note keeps, at most. */
export const MAX_NOTE_IMAGES = 20;
/** Base64 characters of images one exported file carries, at most (about 4.5 MB of images): a file a browser and a mail still take. */
export const EXPORT_IMAGE_CHARS = 6_000_000;

/** The scheme a note's text names its own images by. Nothing else is drawn as an image: the preview never fetches from the web. */
export const IMAGE_SCHEME = "note-image:";
const IMAGE_ID = "i_[a-z0-9]{1,40}";
const IMAGE_ID_RE = new RegExp(`^${IMAGE_ID}$`);
/** `![words](note-image:<id>)`, as one alternative of the preview's and the export's inline grammar: groups are the words and the id. */
export const IMAGE_INLINE = `!\\[([^\\]\\n]*)\\]\\(${IMAGE_SCHEME}(${IMAGE_ID})\\)`;

export const imageKey = (noteId: string, imageId: string): string => `${IMAGE_PREFIX}${noteId}:${imageId}`;
export const imagePrefix = (noteId: string): string => `${IMAGE_PREFIX}${noteId}:`;

export function newImageId(now = Date.now(), rnd = Math.random): string {
  return `i_${now.toString(36)}${Math.floor(rnd() * 36 ** 6).toString(36).padStart(6, "0")}`;
}
export function requireImageId(v: unknown): string {
  if (typeof v !== "string" || !IMAGE_ID_RE.test(v)) throw new Error('"imageId" must be an image id like "i_abc123"');
  return v;
}

/** The words an image is described by, safe inside `![…]`: one line, no brackets. */
export function imageAlt(name: unknown): string {
  const base = typeof name === "string" ? name.replace(/^.*[\\/]/, "").replace(/\.[A-Za-z0-9]{1,5}$/, "") : "";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what the words may not hold
  const words = base.replace(/[\u0000-\u001f\u007f[\]()]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  return words || "Image";
}

/** The Markdown that shows image `id` in a note. */
export const imageMarkdown = (id: string, alt: string): string => `![${imageAlt(alt)}](${IMAGE_SCHEME}${id})`;

/** The ids of the images a text names, each once, in the order written. */
export function imageRefs(text: string): string[] {
  const seen = new Set<string>();
  for (const m of text.matchAll(new RegExp(IMAGE_INLINE, "g"))) if (m[2]) seen.add(m[2]);
  return [...seen];
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
/** The first bytes of base64 text (enough to tell what kind of file it is). */
function headBytes(data: string, count: number): number[] {
  const out: number[] = [];
  for (let i = 0; i + 3 < data.length && out.length < count; i += 4) {
    const n = [0, 1, 2, 3].map((k) => { const ch = data[i + k] ?? "="; return ch === "=" ? 0 : B64.indexOf(ch); });
    const [a = 0, b = 0, c = 0, d = 0] = n;
    out.push(((a << 2) | (b >> 4)) & 255, ((b << 4) | (c >> 2)) & 255, ((c << 6) | d) & 255);
  }
  return out.slice(0, count);
}

/** What kind of image the bytes are, by how the file opens; null when it is none Notes keeps. */
export function sniffImage(data: string): ImageMime | null {
  const b = headBytes(data, 12);
  const starts = (...sig: number[]) => sig.every((v, i) => b[i] === v);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0x47, 0x49, 0x46, 0x38)) return "image/gif";
  if (starts(0x52, 0x49, 0x46, 0x46) && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  return null;
}

/** How many bytes base64 text holds, or -1 when it is not base64. */
export function base64Bytes(data: unknown): number {
  if (typeof data !== "string" || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) return -1;
  return (data.length / 4) * 3 - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0);
}

export const tooLargeWords = (bytes: number): string =>
  `That image is ${bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.ceil(bytes / 1000)} KB`}. A note keeps images up to ${MAX_IMAGE_WORDS} each.`;
export const NOT_AN_IMAGE = `That file is not an image Notes can keep. Notes keeps ${IMAGE_KINDS_WORDS} images.`;

/** An image as it will be stored, or a refusal in words a person can act on. The kind is read from the bytes, not from what the caller says. */
export function checkImage(input: { mime?: unknown; data?: unknown; name?: unknown }, now = Date.now()): StoredImage {
  const bytes = base64Bytes(input.data);
  if (bytes < 0) throw new Error('"data" must be the image file as base64');
  if (bytes === 0) throw new Error("That image is empty.");
  if (bytes > MAX_IMAGE_BYTES) throw new Error(tooLargeWords(bytes));
  const data = input.data as string;
  const mime = sniffImage(data);
  if (!mime) throw new Error(NOT_AN_IMAGE);
  if (input.mime !== undefined && input.mime !== mime && !(input.mime === "image/jpg" && mime === "image/jpeg")) throw new Error(`That file says it is ${String(input.mime).slice(0, 40)} but it is not. Nothing was kept.`);
  const name = typeof input.name === "string" && input.name.trim() ? imageAlt(input.name) : undefined;
  return name ? { mime, data, bytes, addedAt: now, name } : { mime, data, bytes, addedAt: now };
}

/** What storage holds, as an image; null for anything else. */
export function readImage(value: unknown): StoredImage | null {
  const v = value as Partial<StoredImage> | null;
  if (!v || typeof v !== "object" || typeof v.data !== "string" || !IMAGE_MIMES.includes(v.mime as ImageMime)) return null;
  return v as StoredImage;
}

export const dataUrl = (image: Pick<StoredImage, "mime" | "data">): string => `data:${image.mime};base64,${image.data}`;

/** The images an export may draw on, by id. */
export type ImageLookup = (id: string) => Pick<StoredImage, "mime" | "data"> | null | undefined;
/** What became of a note's images in an export: how many the file carries, and how many it could not, with why. */
export interface ImageTally { included: number; missing: number; tooLarge: number }

/**
 * Decides, image by image in the order written, whether an exported file carries it: yes while it is found and the file's
 * budget (`EXPORT_IMAGE_CHARS`) still has room. An image written twice is carried twice in the file but decided once.
 */
export function imagePlan(text: string, lookup: ImageLookup | undefined): { use: Map<string, Pick<StoredImage, "mime" | "data">>; tally: ImageTally } {
  const use = new Map<string, Pick<StoredImage, "mime" | "data">>();
  const tally: ImageTally = { included: 0, missing: 0, tooLarge: 0 };
  let room = EXPORT_IMAGE_CHARS;
  const uses = new Map<string, number>();
  for (const m of text.matchAll(new RegExp(IMAGE_INLINE, "g"))) if (m[2]) uses.set(m[2], (uses.get(m[2]) ?? 0) + 1);
  for (const [id, times] of uses) {
    const image = lookup?.(id);
    if (!image || typeof image.data !== "string" || !IMAGE_MIMES.includes(image.mime as ImageMime)) { tally.missing++; continue; }
    const cost = image.data.length * times;
    if (cost > room) { tally.tooLarge++; continue; }
    room -= cost;
    use.set(id, image);
    tally.included++;
  }
  return { use, tally };
}

/** What an export says in place of an image it does not carry. */
export const imageLeftOut = (alt: string): string => `Image not included: ${alt.trim() || "Image"}`;

/** In a sentence, what an export could not carry; empty when it carries every image. */
export function imageTallyWords(tally: ImageTally | undefined): string {
  if (!tally) return "";
  const left = tally.missing + tally.tooLarge;
  if (!left) return "";
  const why = tally.missing && tally.tooLarge ? "they were not found or the file would be too large" : tally.missing ? (left === 1 ? "it was not found" : "they were not found") : "the file would be too large";
  return `${left === 1 ? "1 image is" : `${left} images are`} not in the file: ${why}.`;
}
