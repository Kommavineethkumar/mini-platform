// Fill in and sign: what needs a canvas. Letters Helvetica does not have become pictures of themselves, a typed name becomes a
// signature, and a photo of one on paper loses the paper. Nothing leaves the window.
import { canWrite, widthOf } from "./helvetica";
import { inkOf, type Look } from "./look";
import type { Drawing, LetterPicture } from "./pdf/write";

/** The same letters as in the saved copy where it has them, and the system's own for the rest. Also in fill.css. */
export const SANS = 'Helvetica, Arial, "Liberation Sans", sans-serif';
/** Handwriting as each system has it, then a slanted book face: a plain `cursive` is a comic face on Windows. */
export const SCRIPT = '"Snell Roundhand", "Savoye LET", "Segoe Script", "Apple Chancery", "URW Chancery L", Z003, "Lucida Handwriting", "Liberation Serif", "Times New Roman", serif';
const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
const isRtl = (s: string): boolean => RTL.test(s);
/** Which way a line runs: the way of its first letter, as the box it was typed in (`dir="auto"`). A Hebrew name after English words stays after them. */
export const runsRtl = (s: string): boolean => isRtl(/\p{L}/u.exec(s)?.[0] ?? "");
/** Points to an em in a letter's picture: sharp at any size a form is printed. */
const EM = 160, MAX_SIDE = 12_000;

let shared: CanvasRenderingContext2D | null = null;
function sheet(w: number, h: number): CanvasRenderingContext2D {
  shared ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!shared) throw new Error("no 2d canvas context");
  shared.canvas.width = Math.max(1, Math.ceil(w)); // also wipes it
  shared.canvas.height = Math.max(1, Math.ceil(h));
  return shared;
}
const known = new Map<string, number>();
/** How wide text is at size 1 in the letters on screen. */
export function measure(text: string): number {
  if (canWrite(text)) return widthOf(text);
  const had = known.get(text);
  if (had !== undefined) return had;
  shared ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const ctx = shared;
  if (!ctx) return widthOf(text);
  ctx.font = `100px ${SANS}`;
  const w = ctx.measureText(text).width / 100;
  if (known.size > 4000) known.clear();
  known.set(text, w);
  return w;
}

/** The pieces a line is cut into: what a person counts as one letter. Letters written joined, right to left, stay one piece. */
export function pieces(line: string): string[] {
  if (isRtl(line)) return [line];
  try { return [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(line)].map((s) => s.segment); } catch { return [...line]; }
}

function picture(text: string, advance: number): LetterPicture {
  const none = { text, advance, x: 0, y: 0, w: 0, h: 0, width: 0, height: 0, bits: new Uint8Array(0) };
  if (!text.trim()) return none;
  const em = Math.min(EM, MAX_SIDE / (advance + 1.5)), pad = 0.6 * em, foot = 1.35 * em, ctx = sheet(advance * em + 2 * pad, 2 * em);
  ctx.font = `${em}px ${SANS}`;
  ctx.textAlign = "left";
  ctx.direction = runsRtl(text) ? "rtl" : "ltr";
  ctx.fillText(text, pad, foot);
  const { width: W, height: H } = ctx.canvas, { data } = ctx.getImageData(0, 0, W, H);
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if ((data[(y * W + x) * 4 + 3] as number) > 127) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  if (x1 < 0) return none;
  const width = x1 - x0 + 1, height = y1 - y0 + 1, row = (width + 7) >> 3, bits = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if ((data[((y + y0) * W + x + x0) * 4 + 3] as number) > 127) { const at = y * row + (x >> 3); bits[at] = (bits[at] ?? 0) | (128 >> (x & 7)); }
  return { text, advance, x: (x0 - pad) / em, y: (foot - y1 - 1) / em, w: width / em, h: height / em, width, height, bits };
}

function letters(line: string): LetterPicture[] {
  const out: LetterPicture[] = [];
  let before = "", at = 0;
  for (const p of pieces(line)) {
    before += p;
    const to = measure(before); // with what stands before it, so letters that lean on each other stay as close
    out.push(picture(p, Math.max(0, to - at)));
    at = Math.max(at, to);
  }
  return out;
}

const loaded = (src: string): Promise<HTMLImageElement> => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("This picture could not be opened.")); i.src = src; });
export const pngUrl = (png: string): string => `data:image/png;base64,${png}`;

async function ink(png: string): Promise<{ width: number; height: number; alpha: Uint8Array }> {
  const img = await loaded(pngUrl(png)), width = img.naturalWidth, height = img.naturalHeight, ctx = sheet(width, height);
  ctx.drawImage(img, 0, 0);
  const { data } = ctx.getImageData(0, 0, width, height), alpha = new Uint8Array(width * height);
  for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3] as number;
  return { width, height, alpha };
}
export const drawing: Drawing = { measure, letters, ink };

/** Ink on nothing as a small PNG. */
function kept(p: { width: number; height: number; data: Uint8ClampedArray }): string {
  const ctx = sheet(p.width, p.height), image = ctx.createImageData(p.width, p.height);
  image.data.set(p.data);
  ctx.putImageData(image, 0, 0);
  return ctx.canvas.toDataURL("image/png").split(",")[1] ?? "";
}

/** A name written out as a signature. Null for no name. */
export function typedLook(name: string): Look | null {
  const text = name.trim().slice(0, 60);
  if (!text) return null;
  const size = 150, font = `italic ${size}px ${SCRIPT}`;
  let ctx = sheet(10, 10);
  ctx.font = font;
  const w = Math.min(6000, ctx.measureText(text).width + size * 1.2);
  ctx = sheet(w, size * 2.2);
  ctx.font = font;
  ctx.textAlign = "left";
  ctx.direction = runsRtl(text) ? "rtl" : "ltr";
  ctx.fillText(text, size * 0.6, size * 1.45);
  const { width: W, height: H } = ctx.canvas, { data } = ctx.getImageData(0, 0, W, H);
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if ((data[(y * W + x) * 4 + 3] as number) > 8) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  if (x1 < 0) return null;
  const width = x1 - x0 + 1, height = y1 - y0 + 1, out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) out[(y * width + x) * 4 + 3] = data[((y + y0) * W + x + x0) * 4 + 3] as number;
  return { how: "typed", w: width, h: height, png: kept({ width, height, data: out }), words: text };
}

export const MAX_PHOTO = 25 * 1024 * 1024;
/** A signature out of a photo or a scan of one. Says in plain words why not. */
export async function pictureLook(file: File): Promise<Look> {
  if (file.size > MAX_PHOTO) throw new Error("This picture is too large. Choose one under 25 MB.");
  const url = URL.createObjectURL(file);
  try {
    const img = await loaded(url).catch(() => { throw new Error("This file could not be opened as a picture. Choose a PNG or JPEG."); });
    const k = Math.min(1, 1100 / Math.max(img.naturalWidth, img.naturalHeight)), w = Math.round(img.naturalWidth * k), h = Math.round(img.naturalHeight * k);
    if (!(w > 0 && h > 0)) throw new Error("This picture is empty.");
    const ctx = sheet(w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const found = inkOf(ctx.getImageData(0, 0, w, h));
    if (!found) throw new Error("No signature could be made out here. Use dark ink on plain paper, in good light, with nothing else in the picture.");
    return { how: "picture", w: found.width, h: found.height, png: kept(found) };
  } finally { URL.revokeObjectURL(url); }
}
