// Flow: right-click an image on a page, then Copy image, Save image or Add to chat. The pure half: the one in-page script that reads
// the picture, the check of what the page answers (untrusted), the file name, and the plain lines. The live half is ../pageImage.ts.
import type { RegionAsk, Rect } from "./regionLasso";
import { canLassoRegion } from "./regionLasso";
import { hostOf, isWebUrl } from "./url";

export type ImageType = "image/png" | "image/jpeg" | "image/gif" | "image/webp";
export interface PageImage { mediaType: ImageType; data: string }
export type ImageFailure = "tainted" | "unloaded" | "missing" | "unreadable" | "too-large";
export type PageImageRead =
  | { ok: true; picture: PageImage }
  | { ok: false; reason: ImageFailure; rect?: Rect; visible?: boolean };

/** Longest side of a copied or saved picture, in pixels. */
export const COPY_IMAGE_SIDE = 8192;
/** The most base64 a copied or saved picture may be (the host's limit for a page answer). */
export const MAX_COPY_B64 = 8 * 1024 * 1024;
/** Longest side of a picture handed to the Agent: the Agent's own limit (apps/agent/src/ui/images.ts). */
export const ASK_IMAGE_SIDE = 1568;
/** A picture for the Agent is tried as PNG first and as JPEG when the PNG passes this much base64 (the Agent takes 4 MiB). */
export const ASK_IMAGE_B64 = 3 * 1024 * 1024;

export const IMAGE_COPIED = "Image copied";
export const IMAGE_COPIED_SHOWN = "Copied as shown on the page";
export const IMAGE_SAVED = "Image saved to Downloads";
export const IMAGE_SAVED_SHOWN = "Saved as shown on the page";
export const IMAGE_UNREADABLE = "Couldn't read this image. Scroll it fully into view and try again, or open it in a new tab.";
export const IMAGE_SAVE_FAILED = "Couldn't save the image.";
export const IMAGE_CLIPBOARD_FAILED = "Browser could not copy to the clipboard.";
export const IMAGE_GONE = "The picture is no longer on the page.";

export type ImageAction = "copy" | "save" | "chat" | "send";

/** The line for a picture that could not be read. */
export function imageFailure(reason: ImageFailure, action: ImageAction): string {
  switch (reason) {
    case "unloaded": return "This image hasn't loaded yet. Wait a moment and try again.";
    case "missing": return IMAGE_GONE;
    case "too-large": return action === "copy"
      ? "This image is too large to copy. Open it in a new tab to save it."
      : action === "save" ? "This image is too large to save here. Open it in a new tab and save it from there." : action === "send" ? "This image is too large to send." : "This image is too large to add to chat.";
    default: return IMAGE_UNREADABLE;
  }
}

const num = (v: number, fallback: number) => (Number.isFinite(v) ? v : fallback);

/**
 * The page-side expression: finds the image at the point (or the first one with this address), draws it to a canvas and answers
 * `{ok:true, data}` (a data URL) or `{ok:false, reason, rect, visible}`. It is synchronous on purpose: the built-in engine does
 * not wait for a promise. Values go in as JSON literals only. `cap` is the base64 length above which a JPEG is tried (0 = never).
 */
export function pageImageScript(p: { x: number; y: number; src: string; maxSide: number; cap: number }): string {
  const lit = (v: unknown) => JSON.stringify(v).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029").replace(/</g, "\\u003c");
  return `(() => {
  const X = ${lit(num(p.x, 0))}, Y = ${lit(num(p.y, 0))}, SRC = ${lit(String(p.src))}, SIDE = ${lit(Math.max(1, Math.floor(num(p.maxSide, 1568))))}, CAP = ${lit(Math.max(0, Math.floor(num(p.cap, 0))))};
  const isImg = (el) => !!el && el.tagName === "IMG";
  const same = (i) => i.currentSrc === SRC || i.src === SRC;
  const hit = document.elementFromPoint(X, Y);
  // The picture the person pressed on: the one at the point when it has that address; else the first with it (the page moved on since
  // the press); else the one at the point (an engine that names the address differently).
  let img = isImg(hit) && same(hit) ? hit : Array.prototype.find.call(document.images, same) || (isImg(hit) ? hit : null);
  if (!img) return JSON.stringify({ ok: false, reason: "missing" });
  const r = img.getBoundingClientRect();
  const W = document.documentElement.clientWidth || innerWidth, H = document.documentElement.clientHeight || innerHeight;
  const rect = { x: r.left, y: r.top, w: r.width, h: r.height };
  const visible = r.width > 0 && r.height > 0 && r.left >= 0 && r.top >= 0 && r.right <= W && r.bottom <= H;
  const fail = (reason) => JSON.stringify({ ok: false, reason, rect, visible });
  if (!img.complete) return fail("unloaded");
  if (!(img.naturalWidth > 0 && img.naturalHeight > 0)) return fail("unreadable");
  try {
    const k = Math.min(1, SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
    const cv = document.createElement("canvas");
    cv.width = w; cv.height = h;
    const cx = cv.getContext("2d");
    if (!cx) return fail("unreadable");
    cx.drawImage(img, 0, 0, w, h);
    let data = cv.toDataURL("image/png");
    if (CAP > 0 && data.length > CAP) {
      const flat = document.createElement("canvas");
      flat.width = w; flat.height = h;
      const fx = flat.getContext("2d");
      if (fx) {
        fx.fillStyle = "#fff"; /* style-ok: white ground under a transparent picture drawn as a JPEG, not a Mini surface */ fx.fillRect(0, 0, w, h); fx.drawImage(img, 0, 0, w, h);
        const jpeg = flat.toDataURL("image/jpeg", 0.85);
        if (jpeg.indexOf("data:image/jpeg;base64,") === 0) data = jpeg;
      }
    }
    return JSON.stringify({ ok: true, data });
  } catch (e) {
    return fail(e && e.name === "SecurityError" ? "tainted" : "unreadable");
  }
})()`;
}

const DATA_URL = /^data:(image\/(?:png|jpeg|gif|webp));base64,/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const FAILURES: readonly ImageFailure[] = ["tainted", "unloaded", "missing", "unreadable", "too-large"];

function pictureOf(url: string, maxB64: number): PageImageRead | null {
  const m = DATA_URL.exec(url.slice(0, 40));
  if (!m) return null;
  const data = url.slice(m[0].length);
  if (data.length > maxB64) return { ok: false, reason: "too-large" };
  if (!BASE64.test(data)) return { ok: false, reason: "unreadable" };
  return { ok: true, picture: { mediaType: m[1] as ImageType, data } };
}

/** A picture whose address already is a PNG, JPEG, GIF or WebP data URL: its own bytes and type, nothing to draw. Null for any other address. */
export function dataImageSource(src: string, maxB64: number = MAX_COPY_B64): PageImageRead | null {
  return pictureOf(src, maxB64);
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** What the page answered, as untrusted JSON (text or an object): the exact shape or an "unreadable" line, never anything else. */
export function pageImageResult(raw: unknown, maxB64: number = MAX_COPY_B64): PageImageRead {
  const bad: PageImageRead = { ok: false, reason: "unreadable" };
  let v = raw;
  if (typeof v === "string") { try { v = JSON.parse(v); } catch { return bad; } }
  if (!isRecord(v)) return bad;
  if (v.ok === true) {
    if (typeof v.data !== "string") return bad;
    return pictureOf(v.data, maxB64) ?? bad;
  }
  if (v.ok !== false || typeof v.reason !== "string" || !FAILURES.includes(v.reason as ImageFailure)) return bad;
  const out: PageImageRead = { ok: false, reason: v.reason as ImageFailure };
  if (isRecord(v.rect)) {
    const { x, y, w, h } = v.rect;
    if ([x, y, w, h].every((n) => typeof n === "number" && Number.isFinite(n))) {
      out.rect = { x, y, w, h } as Rect;
      out.visible = v.visible === true;
    } else out.visible = false;
  }
  return out;
}

const EXT: Record<ImageType, string> = { "image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp" };
const IMAGE_EXT = /\.(?:png|jpe?g|gif|webp|avif|bmp|svg|ico|tiff?)$/i;
const NAME_MAX = 80;

/** A clean file name for a saved image: the address's last path part, plain characters only, the extension of what is written. */
export function imageFileName(srcUrl: string, mediaType: ImageType): string {
  const ext = EXT[mediaType];
  let stem = "";
  if (/^https?:\/\//i.test(srcUrl)) {
    try {
      const path = new URL(srcUrl).pathname;
      const last = path.slice(path.lastIndexOf("/") + 1);
      try { stem = decodeURIComponent(last); } catch { stem = ""; }
    } catch { stem = ""; }
  }
  stem = stem.replace(IMAGE_EXT, "")
    .replace(/[^\p{L}\p{N}._ -]+/gu, "_")
    .replace(/\.{2,}/g, ".")
    .replace(/_{2,}/g, "_")
    .replace(/^[._ -]+|[._ -]+$/g, "")
    .slice(0, NAME_MAX - ext.length)
    .replace(/[._ -]+$/g, "");
  return `${stem || "image"}${ext}`;
}

/** The picture the person asked about, as a draft for the Agent: the image, and a line naming the page it came from. */
export function pageImageAsk(page: { url: string; title: string }, picture: PageImage, asShown: boolean): RegionAsk {
  const host = hostOf(page.url);
  const name = (page.title || host || page.url).slice(0, 160);
  return {
    prompt: "",
    attachments: [
      { kind: "image", title: `Image · ${host || "page"}`.slice(0, 80), mediaType: picture.mediaType, data: picture.data },
      { kind: "text", title: `Page · ${host || "page"}`.slice(0, 80), text: `An image from “${name}”${asShown ? ", pictured as the person sees it" : ""}.`, url: page.url },
    ],
  };
}

/** Image rows are offered for a picture in a page of this engine (one that can read the page), from the web, a blob or a data URL. */
export function canOfferImageActions(hit: { srcUrl?: string; mediaType?: string }, wvId: string | undefined): boolean {
  const src = hit.srcUrl;
  if (!wvId || hit.mediaType !== "image" || !src) return false;
  return isWebUrl(src) || /^blob:/i.test(src) || /^data:image\//i.test(src);
}

/** Add to chat hands page content to the Agent, so it follows the Lasso rule: a web page in the person's own, non-private tab. */
export const canAddImageToChat = (tab: { url: string; private?: boolean; agent?: boolean } | null | undefined): boolean => canLassoRegion(tab);

/** The bytes of a base64 string. */
export function base64Bytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
