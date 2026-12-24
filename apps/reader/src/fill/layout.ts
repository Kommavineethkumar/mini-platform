// Where things stand and how letters fit: shared by what the screen shows and what the saved copy draws, so the two agree. Pure.
import type { Rect, Turn, Widget } from "./model";

/** Points between a box's border and its letters. */
export const PAD = 2;
/** A line of words is this many times the letters' size. */
export const LINE = 1.2;
/** How far below the middle of a line its letters stand, in sizes (Helvetica and the fonts made to its measures). */
export const DROP = 0.3465;
const SIZES = { auto: 12, min: 4 };

/** The width of `text` at size 1. */
export type Measure = (text: string) => number;

export interface Fit { size: number; lines: string[]; fits: boolean }

/** `text` in lines no wider than `width` at size 1: broken at spaces, or inside a word that is wider than the line. */
export function wrap(text: string, width: number, measure: Measure): string[] {
  const out: string[] = [];
  for (const line of text.split("\n")) {
    let cur = "";
    for (const word of line.split(/(?<= )/)) {
      if (measure((cur + word).trimEnd()) <= width) { cur += word; continue; }
      if (cur) { out.push(cur); cur = ""; }
      if (measure(word.trimEnd()) <= width) { cur = word; continue; }
      for (const ch of word) {
        if (cur && measure(cur + ch) > width) { out.push(cur); cur = ""; }
        cur += ch;
      }
    }
    out.push(cur);
  }
  return out.map((l) => l.trimEnd());
}

/** The size `text` is drawn at in a `w` by `h` box: the form's own (`want`; 0 asks for one that fits), made smaller until all of it shows. */
export function fitWords(text: string, box: { w: number; h: number; border: number; want: number; multi: boolean }, measure: Measure): Fit {
  const w = Math.max(1, box.w - 2 * (box.border + PAD)), h = Math.max(1, box.h - 2 * box.border);
  if (!box.multi) {
    const size = Math.max(SIZES.min, box.want || Math.min(SIZES.auto, h * 0.72));
    const wide = measure(text), to = wide * size > w ? w / wide : size;
    return { size: Math.max(SIZES.min, to), lines: [text], fits: to >= SIZES.min };
  }
  let size = Math.max(SIZES.min, box.want || SIZES.auto);
  for (;;) {
    const lines = wrap(text, w / size, measure);
    if (lines.length * LINE * size <= h - PAD) return { size, lines, fits: true };
    if (size <= SIZES.min) return { size, lines, fits: false };
    size = Math.max(SIZES.min, size - 0.5);
  }
}

/** A box's width and height along its own words, when it is turned against the page. */
export const alongWords = (rect: Rect, turn: Turn): { w: number; h: number } => {
  const w = rect[2] - rect[0], h = rect[3] - rect[1];
  return turn === 90 || turn === 270 ? { w: h, h: w } : { w, h };
};

/** The page as pdf.js lays it out at one size and turn: both ways between its own points and pixels of the box on screen. */
export interface PageMap {
  width: number;
  height: number;
  rotation: number;
  convertToViewportPoint(x: number, y: number): number[];
  convertToPdfPoint(x: number, y: number): number[];
}
const point = (p: number[]): { x: number; y: number } => ({ x: p[0] ?? 0, y: p[1] ?? 0 });
export const toScreen = (m: PageMap, x: number, y: number) => point(m.convertToViewportPoint(x, y));
export const toPage = (m: PageMap, x: number, y: number) => point(m.convertToPdfPoint(x, y));
/** Pixels to one point of the page. */
export const perPoint = (m: PageMap): number => { const a = toScreen(m, 0, 0), b = toScreen(m, 1, 0); return Math.hypot(b.x - a.x, b.y - a.y) || 1; };
/** How far something drawn at `turn` is turned on screen now, clockwise. */
export const turnedBy = (m: PageMap, turn: Turn): Turn => ((((m.rotation - turn) % 360) + 360) % 360) as Turn;

/** A form box on screen: its middle, its size along its own words, and how far it is turned. */
export function widgetPlace(m: PageMap, w: Pick<Widget, "rect" | "turn">): { x: number; y: number; w: number; h: number; angle: Turn } {
  const a = toScreen(m, w.rect[0], w.rect[1]), b = toScreen(m, w.rect[2], w.rect[3]), k = perPoint(m), size = alongWords(w.rect, w.turn);
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, w: size.w * k, h: size.h * k, angle: turnedBy(m, w.turn) };
}

/** `p` moved by a distance on screen, kept on the page. */
export function moved(m: PageMap, p: { x: number; y: number }, dx: number, dy: number): { x: number; y: number } {
  const at = toScreen(m, p.x, p.y);
  return toPage(m, Math.min(m.width, Math.max(0, at.x + dx)), Math.min(m.height, Math.max(0, at.y + dy)));
}

/** From the start of a line, `down` lines and `along` it, for something drawn turned: in the page's own points. */
export function alongTurn(p: { x: number; y: number }, turn: Turn, along: number, down: number): { x: number; y: number } {
  const r = (turn * Math.PI) / 180, cos = Math.round(Math.cos(r)), sin = Math.round(Math.sin(r));
  return { x: p.x + along * cos + down * sin, y: p.y + along * sin - down * cos };
}

/** A tick and a cross as lines in a box one wide, from its middle, y down. */
export const STROKES: Record<"tick" | "cross", readonly (readonly [number, number])[][]> = {
  tick: [[[-0.4, 0.04], [-0.12, 0.33], [0.42, -0.34]]],
  cross: [[[-0.34, -0.34], [0.34, 0.34]], [[0.34, -0.34], [-0.34, 0.34]]],
};
export const STROKE_WIDTH = 0.11;
