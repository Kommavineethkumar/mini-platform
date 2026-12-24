// A picture that goes from one app to another ("Send to…", CONTRACT § 3.8 `share.file`). What travels is a small copy drawn on this
// device and the way back to the picture itself: the page it is on (`url`), or the view that opens it in the app that sent it
// (`back`). So the app that takes it needs no permission to read files, a photo's place and camera details stay behind, and a big
// picture stays where it is.
//
//   const small = await smallPicture(blob, PICTURE_SENT);
//   if (small) void sendTo(mini, pictureRequest(small, { title: "harbour.jpg", back: { view: "main", params: { path } } }));
//
//   const sent = readSentPicture(params);     // null: not a picture. The receiver draws its own copy again with `smallPicture`.
//
// Everything but `smallPicture` is pure.
import * as MINI from "@mini/types/appIds";
import { type IntentRequest, parseIntentBack } from "./intents";
import { parseSource, type SourceRef, sourceUrl } from "./source";
import { type SendBack, sendBack, sendTitle } from "./sendTo";

/** A small copy of a picture: a `data:` address, never one that would have to be fetched. */
export interface SmallPicture {
  src: string;
  w: number; h: number;
  /** Its own average colour (`#rrggbb`), to show while it is drawn. */
  tone?: string;
}
/** How large a copy may be: its longest side in pixels, and its address in characters. */
export interface PictureSize { side: number; chars: number }

/** A copy on its way to another app: enough to read a chart, far under the 2 MB a send may carry. */
export const PICTURE_SENT: PictureSize = { side: 1280, chars: 600_000 };
/** A copy kept in a shared room (a board, a session), where one entry holds 32 KB. */
export const PICTURE_KEPT: PictureSize = { side: 720, chars: 24_000 };

/** The steps tried, largest first, until the copy fits: a share of the longest side, and how closely it is kept. */
const STEPS: readonly (readonly [number, number])[] = [[1, 0.8], [0.89, 0.72], [0.725, 0.66], [0.585, 0.6], [0.475, 0.55], [0.365, 0.5], [0.28, 0.45]];

/** A picture's size scaled so its longest side is at most `max`. */
export function fitWithin(w: number, h: number, max: number): { w: number; h: number } {
  const s = Math.min(1, max / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) };
}

/** `#rrggbb` from red, green and blue. */
export const toneOf = (r: number, g: number, b: number): string =>
  `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}`;

/** The picture, ready to draw. A drawing (SVG) opens only as an image element, which runs no script in it and loads nothing it names. */
async function opened(file: Blob): Promise<ImageBitmap | HTMLImageElement | null> {
  try { return await createImageBitmap(file, { imageOrientation: "from-image" }); } catch { /* not that way */ }
  if (file.type !== "image/svg+xml" || typeof Image !== "function") return null;
  const url = URL.createObjectURL(file), img = new Image();
  try { img.src = url; await img.decode(); return img.width && img.height ? img : null; } catch { return null; } finally { URL.revokeObjectURL(url); }
}

/**
 * The small copy of a picture, drawn on this device: it carries pixels only, so where a photo was taken and the camera's details are
 * left behind. Null when the browser cannot open the picture, or no copy fits.
 */
export async function smallPicture(file: Blob, size: PictureSize = PICTURE_KEPT): Promise<SmallPicture | null> {
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") return null;
  const bmp = await opened(file);
  if (!bmp) return null;
  try {
    const canvas = document.createElement("canvas");
    const g = canvas.getContext("2d");
    if (!g || !bmp.width || !bmp.height) return null;
    // Its own colour: the whole picture drawn into one pixel.
    canvas.width = 1; canvas.height = 1;
    g.drawImage(bmp, 0, 0, 1, 1);
    let tone: string | undefined;
    try { const [r = 0, gr = 0, b = 0] = g.getImageData(0, 0, 1, 1).data; tone = toneOf(r, gr, b); } catch { tone = undefined; }
    for (const [share, quality] of STEPS) {
      const at = fitWithin(bmp.width, bmp.height, Math.round(size.side * share));
      canvas.width = at.w; canvas.height = at.h;
      g.fillStyle = "white";
      g.fillRect(0, 0, at.w, at.h);
      g.imageSmoothingQuality = "high";
      g.drawImage(bmp, 0, 0, at.w, at.h);
      for (const type of ["image/webp", "image/jpeg"]) {
        const src = canvas.toDataURL(type, quality);
        if (!src.startsWith(`data:${type}`)) continue;
        if (src.length <= size.chars) return { src, w: at.w, h: at.h, ...(tone ? { tone } : {}) };
        break;
      }
    }
    return null;
  } finally {
    if ("close" in bmp) bmp.close();
  }
}

const SRC = /^data:(image\/(?:webp|jpeg|png));base64,([A-Za-z0-9+/]+={0,2})$/;
const TONE = /^#[0-9a-f]{6}$/;

/** Whether `v` is exactly a small copy within `size`: its own keys and nothing else. For what is read back from a room. */
export function isSmallPicture(v: unknown, size: PictureSize = PICTURE_KEPT): v is SmallPicture {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const p = v as Record<string, unknown>, side = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n >= 1 && n <= size.side;
  return Object.keys(p).every((k) => k === "src" || k === "w" || k === "h" || k === "tone") && typeof p.src === "string" && p.src.length <= size.chars &&
    SRC.test(p.src) && side(p.w) && side(p.h) && (p.tone === undefined || (typeof p.tone === "string" && TONE.test(p.tone)));
}

/** What is said of the picture beside its pixels. */
export interface PictureAbout {
  /** What it is called: the file's name, or the page's title. */
  title: string;
  /** The page it is on. Never one of a private tab. */
  url?: string;
  /** The view that opens it again in the app that sends it: ids and paths only. */
  back?: SendBack | null;
}
export interface SendPictureData { name: string; mime: string; base64: string; title: string; url?: string; back?: SendBack }

/** A picture's name for a caption: without a picture file's ending. */
export const pictureName = (title: string): string => title.replace(/\s+/g, " ").trim().replace(/\.(?:png|jpe?g|webp|gif|bmp|avif|heic|svg)$/i, "");

/** The request for a picture, for `sendTo`. The person picks who takes it. */
export function pictureRequest(p: SmallPicture, about: PictureAbout): (IntentRequest<"share.file"> & { data: SendPictureData }) | null {
  const read = SRC.exec(p.src), mime = read?.[1], base64 = read?.[2];
  if (!mime || !base64) return null;
  const title = sendTitle(about.title, "Picture"), url = about.url ? sourceUrl(about.url) : null;
  // The copy is no longer the file it was made from, so its name ends as what it is now.
  const stem = [...title.replace(/[\\/:*?"<>|]+/g, " ").replace(/\.[a-z0-9]{2,5}$/i, "").replace(/\s+/g, " ").trim()].slice(0, 60).join("") || "Picture";
  return {
    intent: "share.file", choose: true,
    data: { name: `${stem}.${mime === "image/jpeg" ? "jpg" : mime.slice(6)}`, mime, base64, title, ...(url ? { url } : {}), ...sendBack(about.back) },
  };
}

/** A picture another app sent, read from view params. `from` is the host's word for who sent it. */
export interface SentPicture { from?: string; title: string; url?: string; back?: SendBack; mime: string; base64: string }
const APP_ID = /^[a-z0-9][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*){1,8}$/;
/** What a send may hold, in characters: the host's 2 MB as base64. */
const MAX_BASE64 = Math.ceil((2 * 1024 * 1024) / 3) * 4;

/** null: these params are not a picture that was sent. "unreadable": they are, and it is no PNG, JPEG or WebP this can take. */
export function readSentPicture(params: unknown): SentPicture | "unreadable" | null {
  const p = params as { intent?: unknown; data?: unknown; from?: unknown } | null;
  if (!p || typeof p !== "object" || p.intent !== "share.file") return null;
  const d = p.data as Record<string, unknown> | null;
  if (!d || typeof d !== "object" || typeof d.base64 !== "string" || typeof d.mime !== "string" || !d.base64 || d.base64.length > MAX_BASE64 ||
    !SRC.test(`data:${d.mime};base64,${d.base64}`)) return "unreadable";
  const back = parseIntentBack(d.back), url = sourceUrl(d.url), says = (v: unknown) => (typeof v === "string" ? v.slice(0, 2000) : "");
  return {
    ...(typeof p.from === "string" && p.from.length <= 128 && APP_ID.test(p.from) ? { from: p.from } : {}),
    title: sendTitle(says(d.title), says(d.name), "Picture"), ...(url ? { url } : {}), ...(back ? { back } : {}), mime: d.mime, base64: d.base64,
  };
}

/**
 * Where the picture itself is: the page it is on, the file in Files or the PDF's page. Null when the sender named none of these. Only
 * a page may go where other people can see it (docs/design/sources.md).
 */
export function pictureSource(p: Pick<SentPicture, "from" | "title" | "url" | "back">): SourceRef | null {
  if (p.url) return parseSource({ kind: "page", url: p.url, title: p.title });
  const at = p.back?.params;
  if (p.from === MINI.files && at?.path) return parseSource({ kind: "file", path: at.path, title: p.title });
  if (p.from === MINI.reader && at?.path) return parseSource({ kind: "document", path: at.path, page: at.page });
  return null;
}

/** Its bytes, for `smallPicture`. Null when they cannot be read. */
export function pictureBlob(p: Pick<SentPicture, "mime" | "base64">): Blob | null {
  try { return new Blob([Uint8Array.from(atob(p.base64), (c) => c.charCodeAt(0))], { type: p.mime }); } catch { return null; }
}
