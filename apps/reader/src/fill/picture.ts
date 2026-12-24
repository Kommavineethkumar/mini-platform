// Letters on screen: their measures, and words drawn as a picture for the saved copy when the PDF's own built-in letters lack them
// (Greek, Arabic, Chinese, an emoji): exactly what the person saw, at a size that prints sharp.
import { LINE, type Measure } from "./layout";
import type { Draw } from "./write";

/** The page's built-in letters are Helvetica's; these are made to the same measures. */
export const FACE = 'Helvetica, Arial, "Liberation Sans", "Nimbus Sans", sans-serif';

/** For boxes with one letter to each: every letter is as wide as the next. */
export const MONO = '"Liberation Mono", "Cascadia Mono", Menlo, Consolas, monospace';

let shared: CanvasRenderingContext2D | null | undefined;
function pen(): CanvasRenderingContext2D | null {
  if (shared !== undefined) return shared;
  try { shared = document.createElement("canvas").getContext("2d"); } catch { shared = null; }
  return shared;
}
const set = (c: CanvasRenderingContext2D, px: number) => { c.font = `${px}px ${FACE}`; try { c.fontKerning = "none"; } catch { /* an older engine */ } };

export const measureOnScreen: Measure = (text) => {
  const c = pen();
  if (!c?.measureText) return text.length * 0.5;
  set(c, 100);
  return c.measureText(text).width / 100;
};

let mono: number | undefined;
/** How wide one of those letters is, at size 1. */
export function monoOnScreen(): number {
  if (mono !== undefined) return mono;
  const c = pen();
  if (!c?.measureText) return 0.6;
  c.font = `100px ${MONO}`;
  mono = c.measureText("0").width / 100 || 0.6;
  return mono;
}

let drop: number | undefined;
/** Where a line's foot is on screen, below the middle of the line, in sizes: it differs a little between systems. */
export function footOnScreen(): number {
  if (drop !== undefined) return drop;
  const c = pen();
  if (!c?.measureText) return 0.3465;
  set(c, 100);
  const m = c.measureText("Hx"), v = (m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 200;
  drop = Number.isFinite(v) && v > 0 ? v : 0.3465;
  return drop;
}

/** Dots to a point: about 360 to an inch, as sharp as print. */
const DENSITY = 5;
const MAX_SIDE = 8000;
/** The first letter that has a direction reads from right to left, as `dir="auto"` decides it on screen. */
export const readsLeft = (text: string): boolean => /^[^\p{L}]*[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u.test(text);

export const drawWords: Draw = async (lines, size, color) => {
  const canvas = document.createElement("canvas"), c = canvas.getContext("2d");
  if (!c) throw new Error("This window cannot draw pictures.");
  const rtl = readsLeft(lines.join("\n"));
  c.font = `${size}px ${FACE}`;
  const wide = Math.max(1, ...lines.map((l) => c.measureText(l).width));
  // Room for accents and tails that reach past the line.
  const up = size * 1.15, down = (lines.length - 1) * LINE * size + size * 0.45, edge = size * 0.1, width = wide + 2 * edge, height = up + down;
  const k = Math.min(DENSITY, MAX_SIDE / width, MAX_SIDE / height);
  canvas.width = Math.ceil(width * k);
  canvas.height = Math.ceil(height * k);
  set(c, size);
  c.scale(canvas.width / width, canvas.height / height);
  c.fillStyle = color;
  c.textBaseline = "alphabetic";
  c.textAlign = "left";
  c.direction = rtl ? "rtl" : "ltr";
  for (const [i, l] of lines.entries()) c.fillText(l, rtl ? edge + wide - c.measureText(l).width : edge, up + i * LINE * size);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
  canvas.width = canvas.height = 0;
  if (!blob) throw new Error("The words could not be drawn.");
  return { png: new Uint8Array(await blob.arrayBuffer()), width, up, down, edge };
};
