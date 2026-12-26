// Pictures in the Editor: which files are ones, where one is drawn while it is looked at closely, and what an SVG's text says of
// its size. Pure: no view, no host.
import { extname } from "../paths";

const TYPES: Readonly<Record<string, string>> = { png: "image/png", apng: "image/apng", jpg: "image/jpeg", jpeg: "image/jpeg", jfif: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", svg: "image/svg+xml", ico: "image/x-icon", bmp: "image/bmp", heic: "image/heic", tif: "image/tiff", tiff: "image/tiff" };
/** What the host reads in one go. */
export const MAX_BYTES = 10 * 1024 * 1024;
export const pictureType = (path: string): string | undefined => TYPES[extname(path)];
export const isPicture = (path: string): boolean => pictureType(path) !== undefined;
export const isSvg = (path: string): boolean => extname(path) === "svg";
/** "PNG", "JPEG": the kind as people call it. */
export const kindName = (path: string): string => { const e = extname(path); return e === "jpg" || e === "jfif" ? "JPEG" : e === "tif" ? "TIFF" : e.toUpperCase(); };
export const sizeName = (bytes: number): string => (bytes < 1000 ? `${bytes} bytes` : bytes < 999_500 ? `${bytes < 9950 ? (bytes / 1000).toFixed(1) : Math.round(bytes / 1000)} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`);

export interface Box { w: number; h: number }
/** `scale` 0: all of it, as large as there is room for. `x` and `y`: which point of it, 0 to 1 each way, is in the middle. */
export interface Look { scale: number; x: number; y: number }
export const WHOLE: Look = { scale: 0, x: 0.5, y: 0.5 };
export const LEAST = 0.02, MOST = 64;
/** Kept free around a whole picture. */
export const ROOM = 24;

/** The scale at which all of it is in sight. Dots are never blown up for it; a drawing (`grows`) takes the room there is. */
export function fitScale(pic: Box, box: Box, grows: boolean): number {
  const room = Math.min(ROOM, box.w / 10, box.h / 10);
  if (!(pic.w > 0 && pic.h > 0 && box.w > 0 && box.h > 0)) return 0;
  return Math.min((box.w - room * 2) / pic.w, (box.h - room * 2) / pic.h, grows ? MOST : 1);
}
const middle = (at: number, full: number, box: number): number => (full <= box ? 0.5 : Math.min(1 - box / 2 / full, Math.max(box / 2 / full, at)));
/** Where it is drawn in the box. No edge of it comes inside while it is larger than the box. */
export function placed(look: Look, pic: Box, box: Box, fit: number): { left: number; top: number; w: number; h: number; x: number; y: number } {
  const s = look.scale || fit, w = pic.w * s, h = pic.h * s, x = middle(look.x, w, box.w), y = middle(look.y, h, box.h);
  return { left: box.w / 2 - x * w, top: box.h / 2 - y * h, w, h, x, y };
}
/** At `scale`, with the point under `at` (in the box) staying where it is. */
export function zoomedTo(look: Look, scale: number, pic: Box, box: Box, fit: number, at: { x: number; y: number } = { x: box.w / 2, y: box.h / 2 }): Look {
  if (!fit) return look;
  const next = Math.min(MOST, Math.max(Math.min(LEAST, fit), scale)), now = placed(look, pic, box, fit);
  const px = Math.min(1, Math.max(0, (at.x - now.left) / now.w)), py = Math.min(1, Math.max(0, (at.y - now.top) / now.h));
  const to: Look = { scale: next, x: px + (box.w / 2 - at.x) / (pic.w * next), y: py + (box.h / 2 - at.y) / (pic.h * next) }, is = placed(to, pic, box, fit);
  return { scale: next, x: is.x, y: is.y };
}
export function movedBy(look: Look, dx: number, dy: number, pic: Box, box: Box, fit: number): Look {
  const now = placed(look, pic, box, fit), to = placed({ scale: look.scale || fit, x: now.x - dx / now.w, y: now.y - dy / now.h }, pic, box, fit);
  return { scale: look.scale, x: to.x, y: to.y };
}
/** The steps of the buttons: the round numbers people know, up or down from where it is. */
const STEPS = [0.02, 0.05, 0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64];
export const stepFrom = (scale: number, dir: 1 | -1): number => (dir > 0 ? STEPS.find((s) => s > scale * 1.01) : STEPS.filter((s) => s < scale * 0.99).at(-1)) ?? scale;
export const percent = (scale: number): string => `${scale < 0.1 ? (scale * 100).toFixed(1).replace(/\.0$/, "") : Math.round(scale * 100)}%`;

const ROOT = /<svg\b(?:"[^"]*"|'[^']*'|[^>"'])*>/i;
const attr = (tag: string, name: string): string | undefined => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(tag)?.slice(1).find((v) => v !== undefined);
const UNIT: Readonly<Record<string, number>> = { "": 1, px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, em: 16, rem: 16 };
const length = (v: string | undefined): number | undefined => { const m = /^\s*(\d*\.?\d+(?:e[+-]?\d+)?)\s*([a-z]*)\s*$/i.exec(v ?? ""), n = m && Number(m[1]) * (UNIT[(m[2] ?? "").toLowerCase()] ?? Number.NaN); return n && n > 0 ? n : undefined; };
/** How large an SVG says it is, from its width and height, or the box it is drawn in. */
export function svgBox(text: string): Box | undefined {
  const tag = ROOT.exec(text)?.[0];
  if (!tag) return undefined;
  const w = length(attr(tag, "width")), h = length(attr(tag, "height")), [, , bw = 0, bh = 0] = (attr(tag, "viewBox") ?? "").trim().split(/[\s,]+/).map(Number), ratio = bw > 0 && bh > 0 ? bw / bh : undefined;
  if (w && h) return { w, h };
  if (ratio) return w ? { w, h: w / ratio } : h ? { w: h * ratio, h } : { w: bw, h: bh };
  return w || h ? { w: w ?? 300, h: h ?? 150 } : { w: 300, h: 150 };
}
/**
 * The text as it is drawn: one cut out of a page may not say that it is an SVG, and one that takes the colour of the words around
 * it (`currentColor`) gets one that shows on the ground it is on. What is added stays on its first line, so lines keep their number.
 */
export function drawable(text: string, onDark: boolean): string {
  const tag = ROOT.exec(text);
  if (!tag) return text;
  const own = tag[0], add = [
    !/\sxmlns\s*=/i.test(own) ? ' xmlns="http://www.w3.org/2000/svg"' : "",
    /\bxlink:/.test(text) && !/\sxmlns:xlink\s*=/i.test(text) ? ' xmlns:xlink="http://www.w3.org/1999/xlink"' : "",
    /currentcolor/i.test(text) && attr(own, "color") === undefined && !/(?:^|[;\s])color\s*:/i.test(attr(own, "style") ?? "") ? ` color="${onDark ? "white" : "black"}"` : "",
  ].join("");
  return add ? `${text.slice(0, tag.index)}<svg${add}${own.slice(4)}${text.slice(tag.index + own.length)}` : text;
}

export type Ground = "checks" | "light" | "dark";
export interface PicturePrefs { /** The drawing stands beside an SVG's code. */ beside: boolean; part: number; ground: Ground }
export const PREFS: PicturePrefs = { beside: true, part: 0.5, ground: "checks" };
export function readPrefs(raw: unknown): PicturePrefs {
  const p = (raw && typeof raw === "object" ? raw : {}) as Partial<PicturePrefs>;
  return { beside: p.beside !== false, part: typeof p.part === "number" && p.part >= 0 && p.part <= 1 ? p.part : 0.5, ground: p.ground === "light" || p.ground === "dark" ? p.ground : "checks" };
}
