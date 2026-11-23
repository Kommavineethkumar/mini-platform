// Images the person attaches to a message (paste, drop, the file picker, a Browser screenshot): checked, made small enough
// to send and to keep with the chat, and turned into `image` attachments (raw base64 and its media type).
import { BOT_PICTURE_MAX_BYTES, botPictureSrc as sharedBotPictureSrc } from "@mini/types";
import type { ContextAttachment } from "../core/types";

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];
/** For `<input type="file" accept>`. */
export const IMAGE_ACCEPT = IMAGE_TYPES.join(",");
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

const normType = (t: string): string => (t.toLowerCase() === "image/jpg" ? "image/jpeg" : t.toLowerCase());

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
  const mediaType = normType(m[1]!);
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

/** An `image` attachment for the composer. */
export function imageAttachment(label: string, img: ImageData): ContextAttachment {
  return { kind: "image", label: label.slice(0, 60) || "Image", text: "", mediaType: img.mediaType, data: img.data };
}

/** `data:` URL of an image attachment (or of a stored message attachment), for a thumbnail. */
export function imageSrc(a: { kind?: string; mediaType?: string; data?: string } | undefined): string | undefined {
  if (!a || a.kind !== "image" || !isImageType(a.mediaType) || typeof a.data !== "string" || !a.data) return undefined;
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
  for (const f of Array.from(src.files ?? [])) if (f && isImageType(normType(f.type))) out.push(f);
  if (!out.length) {
    for (const it of Array.from(src.items ?? [])) {
      if (it?.kind !== "file" || !isImageType(normType(it.type))) continue;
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

async function blobBase64(b: Blob): Promise<string> {
  return toBase64(new Uint8Array(await b.arrayBuffer()));
}

type Surface = { ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D; toBlob: (type: string, quality?: number) => Promise<Blob | null> };

function surface(w: number, h: number): Surface | undefined {
  try {
    if (typeof OffscreenCanvas !== "undefined") {
      const c = new OffscreenCanvas(w, h);
      const ctx = c.getContext("2d");
      return ctx ? { ctx, toBlob: (type, quality) => c.convertToBlob({ type, quality }) } : undefined;
    }
    if (typeof document === "undefined") return undefined;
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    return ctx ? { ctx, toBlob: (type, quality) => new Promise((res) => c.toBlob((b) => res(b), type, quality)) } : undefined;
  } catch {
    return undefined;
  }
}

async function decode(file: Blob): Promise<ImageBitmap | undefined> {
  if (typeof createImageBitmap !== "function") return undefined;
  try {
    return await createImageBitmap(file);
  } catch {
    return undefined;
  }
}

/** Re-encoding steps, tried in order until the image is light enough: the same type, then JPEG, then smaller JPEG. */
const LADDER: { side: number; as?: ImageType; quality?: number }[] = [
  { side: MAX_IMAGE_SIDE },
  { side: MAX_IMAGE_SIDE, as: "image/jpeg", quality: 0.85 },
  { side: 1280, as: "image/jpeg", quality: 0.78 },
  { side: 1024, as: "image/jpeg", quality: 0.7 },
];

/** Scale down and encode along `LADDER`; the lightest result. Undefined without a canvas. */
async function reencode(bmp: ImageBitmap, type: ImageType): Promise<{ blob: Blob; type: ImageType } | undefined> {
  const encode = async (side: number, as: ImageType, quality?: number) => {
    const scale = Math.min(1, side / Math.max(bmp.width, bmp.height, 1));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const s = surface(w, h);
    if (!s) return undefined;
    if (as === "image/jpeg") {
      s.ctx.fillStyle = "#fff"; // JPEG has no transparency: a transparent screenshot must not turn black
      s.ctx.fillRect(0, 0, w, h);
    }
    s.ctx.drawImage(bmp, 0, 0, w, h);
    const blob = await s.toBlob(as, quality).catch(() => null);
    return blob && blob.size > 0 ? { blob, type: isImageType(blob.type) ? blob.type : as } : undefined;
  };
  let best: { blob: Blob; type: ImageType } | undefined;
  for (const step of LADDER) {
    const out = await encode(step.side, step.as ?? type, step.as ? step.quality : type === "image/png" ? undefined : 0.86);
    if (!out) return best;
    if (!best || out.blob.size < best.blob.size) best = out;
    if (best.blob.size <= COMPACT_IMAGE_BYTES) break;
  }
  return best;
}

/** Plain-words reasons an image is not attached. */
export const IMAGE_ERRORS = {
  type: "Only PNG, JPEG, WebP and GIF images can be attached.",
  tooBig: "This image is larger than 4 MB, even after making it smaller. Crop it or save it smaller, then try again.",
  gifTooBig: "GIFs over 4 MB can't be sent. Use a smaller GIF or a still screenshot.",
  unreadable: "This image could not be read.",
  tooMany: `A message can carry up to ${MAX_IMAGES} images.`,
  pictureType: "A bot's picture must be a PNG, JPEG, WebP or GIF image.",
  pictureTooBig: "A bot's picture can be a file of up to 4 MB. Pick a smaller one.",
  pictureHeavy: "This picture could not be made small enough for an avatar. Pick another one.",
} as const;

/**
 * A file the person gave us, ready to send: GIFs as they are (animation would be lost), other images scaled to fit
 * `MAX_IMAGE_SIDE` and re-encoded when they are big. Rejects with plain words when it cannot be sent.
 */
export async function readImage(file: Blob & { name?: string }): Promise<ImageData> {
  const type = normType(file.type || "");
  if (!isImageType(type)) throw new Error(IMAGE_ERRORS.type);
  const raw = async (): Promise<ImageData> => {
    if (file.size > MAX_IMAGE_BYTES) throw new Error(type === "image/gif" ? IMAGE_ERRORS.gifTooBig : IMAGE_ERRORS.tooBig);
    try {
      return { mediaType: type, data: await blobBase64(file) };
    } catch {
      throw new Error(IMAGE_ERRORS.unreadable);
    }
  };
  if (type === "image/gif") return raw();
  const bmp = await decode(file);
  if (!bmp) return raw(); // this browser cannot draw it: sent as it is when it is small enough
  try {
    const long = Math.max(bmp.width, bmp.height) > MAX_IMAGE_SIDE;
    if (!long && file.size <= COMPACT_IMAGE_BYTES) return raw();
    const out = await reencode(bmp, type);
    if (!out) return raw();
    if (!long && out.blob.size >= file.size) return raw(); // re-encoding did not help
    if (out.blob.size > MAX_IMAGE_BYTES) throw new Error(IMAGE_ERRORS.tooBig);
    return { mediaType: out.type, data: await blobBase64(out.blob) };
  } finally {
    bmp.close?.();
  }
}

/** How a bot's picture is encoded, tried in order until it is light enough: WebP (keeps transparency), then JPEG, then smaller. */
const PICTURE_LADDER: { side: number; as: ImageType; quality: number }[] = [
  { side: BOT_PICTURE_SIDE, as: "image/webp", quality: 0.86 },
  { side: BOT_PICTURE_SIDE, as: "image/jpeg", quality: 0.82 },
  { side: 128, as: "image/jpeg", quality: 0.78 },
  { side: 96, as: "image/jpeg", quality: 0.7 },
];

/**
 * A file the person picked as a bot's picture, as a data URL ready to store and show: the square in its middle, scaled
 * down to `BOT_PICTURE_SIDE` (never up) and no heavier than `MAX_BOT_PICTURE_BYTES`. An animated GIF becomes its first
 * frame. Rejects with plain words when the file cannot be used; a browser that cannot draw it cannot make it small,
 * so nothing is stored as it came.
 */
export async function readBotPicture(file: Blob): Promise<string> {
  if (!isImageType(normType(file.type || ""))) throw new Error(IMAGE_ERRORS.pictureType);
  if (file.size > MAX_IMAGE_BYTES) throw new Error(IMAGE_ERRORS.pictureTooBig);
  const bmp = await decode(file);
  if (!bmp) throw new Error(IMAGE_ERRORS.unreadable);
  try {
    const from = Math.max(1, Math.min(bmp.width, bmp.height));
    const left = Math.floor((bmp.width - from) / 2);
    const top = Math.floor((bmp.height - from) / 2);
    for (const step of PICTURE_LADDER) {
      const side = Math.min(step.side, from);
      const s = surface(side, side);
      if (!s) throw new Error(IMAGE_ERRORS.unreadable);
      if (step.as === "image/jpeg") {
        s.ctx.fillStyle = "#fff"; // JPEG has no transparency: a cut-out picture must not turn black
        s.ctx.fillRect(0, 0, side, side);
      }
      s.ctx.drawImage(bmp, left, top, from, from, 0, 0, side, side);
      const blob = await s.toBlob(step.as, step.quality).catch(() => null);
      if (!blob || blob.size === 0 || blob.size > MAX_BOT_PICTURE_BYTES) continue;
      // A browser that cannot write the type asked for writes PNG instead and says so on the blob.
      const type = isImageType(blob.type) ? blob.type : step.as;
      return `data:${type};base64,${await blobBase64(blob)}`;
    }
    throw new Error(IMAGE_ERRORS.pictureHeavy);
  } finally {
    bmp.close?.();
  }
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
  return !name || /^image\.(png|jpe?g|gif|webp)$/i.test(name) ? fallback : name.slice(0, 60);
}
