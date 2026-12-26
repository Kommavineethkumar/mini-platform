// Images the person attaches to a message (paste, drop, the file picker, a Browser screenshot): checked, made small enough
// to send and to keep with the chat, and turned into `image` attachments (raw base64 and its media type).
import { BOT_PICTURE_MAX_BYTES, botPictureSrc as sharedBotPictureSrc } from "@mini/types";
import type { ContextAttachment } from "../core/types";

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];
/** For `<input type="file" accept>`. */
export const IMAGE_ACCEPT = IMAGE_TYPES.join(",");
/** A phone photo may be HEIC. It is never kept as one: it is turned into a JPEG on the way in, so `IMAGE_TYPES` stays as it is. */
const HEIC_TYPES = ["image/heic", "image/heif"] as const;
/** For the file picker: the stills plus HEIC (by type, and by extension for systems that give no type). */
export const PICKER_ACCEPT = `${IMAGE_ACCEPT},image/heic,image/heif,.heic,.heif`;
/** The most a HEIC photo may weigh before it is turned into a JPEG: a phone photo is often over 4 MB before it is shrunk. */
export const MAX_HEIC_BYTES = 25 * 1024 * 1024;
/** The most one image may weigh once it is ready to send (decoded bytes). */
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
/** Longer sides are scaled down to this. Models scale bigger images down themselves, so no detail they would see is lost. */
export const MAX_IMAGE_SIDE = 1568;
/**
 * A still image heavier than this is re-encoded (as JPEG, then smaller, if need be). A chat is kept as one storage value
 * (at most 1 MiB), so what it carries has to stay small.
 */
export const COMPACT_IMAGE_BYTES = 300 * 1024;
/** Images on one message. */
export const MAX_IMAGES = 6;
/** A bot's picture is a square this many pixels a side: its largest avatar (96 px) on a screen with two pixels to the point. */
export const BOT_PICTURE_SIDE = 192;
/**
 * The most a bot's picture may weigh. It is one storage value of its own, read whenever the bot is listed. The number is
 * the platform's (`@mini/types`), so what is stored here is what every other app is willing to draw.
 */
export const MAX_BOT_PICTURE_BYTES = BOT_PICTURE_MAX_BYTES;

const B64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
const DATA_URL_RE = /^data:(image\/(?:png|jpe?g|webp|gif));base64,/i;

export interface ImageData { mediaType: ImageType; data: string }

export function isImageType(t: unknown): t is ImageType {
  return typeof t === "string" && (IMAGE_TYPES as readonly string[]).includes(t);
}

export const normType = (t: string): string => (t.toLowerCase() === "image/jpg" ? "image/jpeg" : t.toLowerCase());

/** A HEIC or HEIF photo, by its type or (when the system gives no type) by its name. */
export function isHeic(f: { type?: string; name?: string } | null | undefined): boolean {
  const t = (f?.type ?? "").toLowerCase();
  if (t) return (HEIC_TYPES as readonly string[]).includes(t);
  return /\.(heic|heif)$/i.test(f?.name ?? "");
}

/** Decoded size of a base64 payload. */
export function base64Bytes(b64: string): number {
  const pad = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - pad);
}

/** `quick` looks at the ends only: for showing a result on every render, not for what is sent. */
const validB64 = (b64: string, quick = false) =>
  b64.length > 0 && b64.length % 4 === 0 && (quick ? B64_RE.test(b64.slice(0, 64)) && B64_RE.test(b64.slice(-64)) : B64_RE.test(b64));
const clean = (s: string, quick: boolean) => (quick ? s : s.replace(/\s+/g, ""));

/** `data:image/png;base64,…` → its media type and payload, when it is a well-formed image data URL. */
export function parseDataUrl(url: unknown, quick = false): ImageData | undefined {
  if (typeof url !== "string") return undefined;
  const m = DATA_URL_RE.exec(url);
  if (!m) return undefined;
  const data = clean(url.slice(m[0].length), quick);
  const mediaType = normType(m[1]);
  return isImageType(mediaType) && validB64(data, quick) ? { mediaType, data } : undefined;
}

/**
 * The image in an action's output: a data URL (`dataUrl`, `screenshot`, `image`, `url`, or the output itself) or
 * `{mime, data}` base64 (what `browser.screenshot.v1` returns).
 */
export function imageFromOutput(out: unknown, quick = false): ImageData | undefined {
  const direct = parseDataUrl(out, quick);
  if (direct) return direct;
  if (!out || typeof out !== "object") return undefined;
  const o = out as Record<string, unknown>;
  for (const k of ["dataUrl", "screenshot", "image", "url"]) {
    const v = parseDataUrl(o[k], quick);
    if (v) return v;
  }
  const type = normType(String(o.mime ?? o.mediaType ?? o.mimeType ?? o.contentType ?? ""));
  const data = typeof o.data === "string" ? clean(o.data, quick) : "";
  return isImageType(type) && validB64(data, quick) ? { mediaType: type, data } : undefined;
}

/** A long file name, cut in the middle: its start, "…", and the end that tells two versions and their kind apart. */
export function shortName(name: string, max = 60): string {
  if (name.length <= max) return name;
  const end = Math.min(16, Math.floor(max / 3));
  return `${name.slice(0, max - end - 1).trimEnd()}…${name.slice(-end).trimStart()}`;
}

/** An `image` attachment for the composer. */
export function imageAttachment(label: string, img: ImageData): ContextAttachment {
  return { kind: "image", label: shortName(label) || "Image", text: "", mediaType: img.mediaType, data: img.data };
}

/** `data:` URL of an image attachment (or of a stored message attachment), for a thumbnail. */
export function imageSrc(a: { kind?: string; mediaType?: string; data?: string } | undefined): string | undefined {
  if (a?.kind !== "image" || !isImageType(a.mediaType) || typeof a.data !== "string" || !a.data) return undefined;
  return `data:${a.mediaType};base64,${a.data}`;
}

/** A label not used by another attachment yet: two pasted images must not replace each other. */
export function uniqueLabel(base: string, taken: readonly { kind: string; label: string }[]): string {
  const used = new Set(taken.filter((t) => t.kind === "image").map((t) => t.label));
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) if (!used.has(`${base} ${n}`)) return `${base} ${n}`;
}

/** The image files among dropped or pasted things (other files and text are left alone). */
export function imageFiles(src: { files?: ArrayLike<File> | null; items?: ArrayLike<DataTransferItem> | null } | null | undefined): File[] {
  if (!src) return [];
  const out: File[] = [];
  for (const f of Array.from(src.files ?? [])) if (f && (isImageType(normType(f.type)) || isHeic(f))) out.push(f);
  if (!out.length) {
    for (const it of Array.from(src.items ?? [])) {
      if (it?.kind !== "file" || !(isImageType(normType(it.type)) || isHeic({ type: it.type }))) continue;
      const f = it.getAsFile();
      if (f) out.push(f);
    }
  }
  return out;
}

/** Whether a drag carries files (so the composer may show that it takes them). */
export function dragHasFiles(dt: DataTransfer | null | undefined): boolean {
  if (!dt) return false;
  return Array.from(dt.types ?? []).includes("Files") || (dt.files?.length ?? 0) > 0;
}

/** A dragged or copied file that the window was told of and not given, as on Linux: a list of addresses that reads as empty. A link's can be read. */
export function fileNotHanded(dt: DataTransfer | null | undefined): boolean {
  if (!dt || dragHasFiles(dt) || !Array.from(dt.types ?? []).includes("text/uri-list")) return false;
  return !dt.getData("text/plain") && !dt.getData("text/uri-list");
}

/** An image payload as a Blob (to run a screenshot through the same checks and shrinking as a file). */
export function blobOf(img: ImageData): Blob {
  const bin = atob(img.data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: img.mediaType });
}

export function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Plain-words reasons an image is not attached. */
export const IMAGE_ERRORS = {
  type: "Only PNG, JPEG, HEIC, WebP and GIF images can be attached.",
  heic: "This HEIC photo can't be opened on this computer. Save a copy as a JPEG or PNG, then try again.",
  heicTooBig: "This photo is larger than 25 MB. Save a smaller copy, then try again.",
  tooBig: "This image is larger than 4 MB, even after making it smaller. Crop it or save it smaller, then try again.",
  gifTooBig: "GIFs over 4 MB can't be sent. Use a smaller GIF or a still screenshot.",
  unreadable: "This image could not be read.",
  tooMany: `A message can carry up to ${MAX_IMAGES} images.`,
  pictureType: "A bot's picture must be a PNG, JPEG, WebP or GIF image.",
  pictureTooBig: "A bot's picture can be a file of up to 4 MB. Pick a smaller one.",
  pictureHeavy: "This picture could not be made small enough for an avatar. Pick another one.",
} as const;

/** Keep image decoding and canvas encoders out of a plain chat's startup. */
const loadImageCodec = () => import("./imageCodec").catch(() => { throw new Error(IMAGE_ERRORS.unreadable); });

export async function readImage(file: Blob & { name?: string }): Promise<ImageData> {
  return (await loadImageCodec()).readImage(file);
}

export async function readBotPicture(file: Blob): Promise<string> {
  return (await loadImageCodec()).readBotPicture(file);
}

/**
 * A stored bot picture as something safe to show: an image data URL no heavier than a picture may be. Anything else
 * under the key (written by another version, or damaged) is not shown.
 */
export function botPictureSrc(stored: unknown): string | undefined {
  return sharedBotPictureSrc(stored);
}

/** The label a file gets: its name, or "Pasted image" for the anonymous ones a clipboard makes. */
export function imageLabel(file: { name?: string } | undefined, fallback = "Pasted image"): string {
  const name = (file?.name ?? "").trim();
  return !name || /^image\.(png|jpe?g|gif|webp)$/i.test(name) ? fallback : shortName(name);
}
