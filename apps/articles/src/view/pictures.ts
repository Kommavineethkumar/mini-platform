// Pictures from a site, as this device draws them.
//
// The host fetches a picture (no cookies, public addresses only) and answers it as text; here it is decoded, drawn on a canvas and
// written out again. What is shown and kept is therefore only the pixels: no place or camera from a photo, no second file hidden
// behind the first, and nothing that could run. A picture of one or two pixels is a counter and is left out.
import { mini } from "@mini/sdk";
import { LIMITS } from "../core/types";

export interface Picture { src: string; w: number; h: number }

/** The longest side a picture is drawn at. The reading column is about 700 px wide, on a screen with two pixels to each. */
const SIDE = 1400;
/** The most pixels a picture may open into. A small file can claim a size that would take all the memory there is. */
const PIXELS = 60_000_000;
const AT_ONCE = 4;
/** Characters of drawn pictures kept in memory while Articles is open: about the pictures of a few long articles. */
const MEMORY = 32_000_000;
const DECODE_MS = 15_000;

/** Smaller and plainer, step by step, until a picture fits in what one kept picture may take. */
const STEPS: readonly { side: number; quality: number }[] = [
  { side: SIDE, quality: 0.7 }, { side: 1200, quality: 0.66 }, { side: 1000, quality: 0.6 }, { side: 800, quality: 0.55 }, { side: 600, quality: 0.5 }, { side: 400, quality: 0.45 },
];

export interface Opened { w: number; h: number; image: CanvasImageSource }

/** What needs a real browser, apart so that the rest can be tested without one. */
export interface Studio {
  /** The picture at an address, as a data: address. */
  fetch(url: string): Promise<string>;
  /** Decodes a data: address; null when it is not a picture. */
  open(src: string): Promise<Opened | null>;
  /** Draws a picture at a size and answers it as a data: address; null when this device cannot draw. */
  draw(from: Opened, w: number, h: number, quality: number): Promise<string | null>;
}

/** What the host may answer. An SVG is a document, not pixels, and is never decoded. */
const PIXEL_TYPE = /^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,[A-Za-z0-9+/]/;

export const browserStudio: Studio = {
  fetch: async (url) => (await mini.call<{ src: string }>("articles.picture.fetch.v1", { url })).src,
  open: (src) => new Promise((resolve) => {
    if (typeof Image === "undefined") { resolve(null); return; }
    const img = new Image();
    const end = (v: Opened | null) => { clearTimeout(timer); img.onload = null; img.onerror = null; resolve(v); };
    // A decoder that neither finishes nor fails would hold one of the four places for good.
    const timer = setTimeout(() => end(null), DECODE_MS);
    img.onload = () => end({ w: img.naturalWidth, h: img.naturalHeight, image: img });
    img.onerror = () => end(null);
    img.src = src;
  }),
  draw: async (from, w, h, quality) => {
    if (typeof document === "undefined") return null;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const g = canvas.getContext?.("2d");
    if (!g || typeof canvas.toBlob !== "function") return null;
    // White behind it: black lines on a clear ground would disappear in the dark, and a JPEG would turn the ground black.
    g.fillStyle = "white";
    g.fillRect(0, 0, w, h);
    g.imageSmoothingQuality = "high";
    // An animation is drawn once, so its first frame stays.
    g.drawImage(from.image, 0, 0, w, h);
    const blob = (type: string) => new Promise<Blob | null>((r) => { canvas.toBlob(r, type, quality); });
    let made = await blob("image/webp");
    // Safari's engine cannot write WebP and answers with a PNG, which is far larger for a photo.
    if (made?.type !== "image/webp") made = await blob("image/jpeg");
    // The canvas's memory goes back now, not when the collector gets to it: a page can have sixty pictures.
    canvas.width = 0;
    canvas.height = 0;
    return made?.size ? asData(made) : null;
  },
};

const asData = (blob: Blob): Promise<string | null> => new Promise((resolve) => {
  const r = new FileReader();
  r.onload = () => resolve(typeof r.result === "string" ? r.result : null);
  r.onerror = () => resolve(null);
  r.readAsDataURL(blob);
});

const within = (w: number, h: number, side: number): [number, number] => {
  const s = Math.min(1, side / Math.max(w, h));
  return [Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s))];
};

export interface Pictures {
  /**
   * The picture at an http(s) address, drawn on this device; null when it cannot be had, is a counter or is not a picture. `side`: the
   * longest side it is needed at, where it is shown small. A list of them then holds a quarter of the memory.
   */
  loadPicture(src: string, side?: number): Promise<Picture | null>;
  /** The same picture, made small enough to keep with a saved page (`max` characters); null when that cannot be done. */
  keepable(src: string, max?: number): Promise<Picture | null>;
}

export function makePictures(studio: Studio = browserStudio): Pictures {
  /** Pictures seen, the latest used last. `null` is a counter: known, and not asked for again. */
  const seen = new Map<string, Picture | null>();
  const coming = new Map<string, Promise<Picture | null>>();
  let held = 0;
  let busy = 0;
  const waiting: (() => void)[] = [];

  async function turn<T>(work: () => Promise<T>): Promise<T> {
    // The place is handed over by the one before, so a newcomer cannot take it in between.
    if (busy >= AT_ONCE) await new Promise<void>((go) => { waiting.push(go); }); else busy++;
    try { return await work(); } finally { const next = waiting.shift(); if (next) next(); else busy--; }
  }

  function remember(src: string, p: Picture | null) {
    seen.set(src, p);
    held += p?.src.length ?? 0;
    for (const [k, v] of seen) {
      if (held <= MEMORY && seen.size <= 2000) break;
      if (k === src) break;
      seen.delete(k);
      held -= v?.src.length ?? 0;
    }
  }

  async function fresh(src: string, side: number, key: string): Promise<Picture | null> {
    try {
      const raw = await studio.fetch(src);
      if (typeof raw !== "string" || !PIXEL_TYPE.test(raw.slice(0, 64))) return null;
      const opened = await studio.open(raw);
      if (!opened?.w || !opened.h || opened.w * opened.h > PIXELS) return null;
      if (opened.w <= 2 || opened.h <= 2) { remember(src, null); return null; }
      const [w, h] = within(opened.w, opened.h, side);
      const drawn = await studio.draw(opened, w, h, 0.82);
      // Without a canvas there is no picture: what the site sent is never shown as it came.
      if (!drawn) return null;
      const p = { src: drawn, w, h };
      remember(key, p);
      return p;
    } catch { return null; } // the figure keeps its caption and its description; a later look tries again
  }

  function loadPicture(src: string, side: number = SIDE): Promise<Picture | null> {
    if (!/^https?:\/\//i.test(src)) return Promise.resolve(null);
    // One that is here at full size does for a small place too. A counter is known by its address alone.
    const key = side >= SIDE || seen.has(src) || coming.has(src) ? src : `${side} ${src}`;
    const known = seen.get(key);
    if (known !== undefined) {
      seen.delete(key);
      seen.set(key, known);
      return Promise.resolve(known);
    }
    let p = coming.get(key);
    if (!p) {
      p = turn(() => fresh(src, Math.min(side, SIDE), key)).finally(() => { coming.delete(key); });
      coming.set(key, p);
    }
    return p;
  }

  async function keepable(src: string, max: number = LIMITS.picture): Promise<Picture | null> {
    const p = await loadPicture(src);
    if (!p || p.src.length <= max) return p;
    try {
      const opened = await studio.open(p.src);
      if (!opened) return null;
      for (const step of STEPS) {
        const [w, h] = within(p.w, p.h, step.side);
        const drawn = await studio.draw(opened, w, h, step.quality);
        if (drawn && drawn.length <= max) return { src: drawn, w, h };
      }
    } catch { /* too large to keep then */ }
    return null;
  }

  return { loadPicture, keepable };
}

/** The pictures of this window, shared by the article on screen and the pages being saved. */
export const { loadPicture, keepable } = makePictures();
