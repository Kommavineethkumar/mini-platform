// Draw on the pages: what a person has put on them. A mark is a stroke, a shape or a typed note, in points from the left and top of
// its page (turn.ts). What is under a press, how things move, and how each is drawn. Pure: the width of letters is handed in.
import type { Path } from "../fill/look";
import { extent, type TextItem } from "../fill/items";
import { cleanText, LEAD, type Measure } from "../fill/text";
import { inkPath, linePath, type Points } from "./ink";
import type { Sheet } from "./turn";

export type Shape = "line" | "arrow" | "box" | "circle";
export type Kind = "pen" | "marker" | "note" | Shape;
export type Tool = Kind | "eraser" | "select";
export const SHAPES: readonly Shape[] = ["line", "arrow", "box", "circle"];
export const isShape = (k: string): k is Shape => (SHAPES as readonly string[]).includes(k);

/** `ink`: what a pen, a shape and the edge of a note leave. `wash`: the highlighter, and a note's paper. On screen a dark page has lighter ones (draw.css). */
export const COLOURS = {
  black: { name: "Black", ink: "#1a1a1a", wash: "#c4c4ca" }, // style-ok: the inks a person picks from
  red: { name: "Red", ink: "#d6303a", wash: "#ff9d9d" }, // style-ok: the inks a person picks from
  orange: { name: "Orange", ink: "#d9660a", wash: "#ffc078" }, // style-ok: the inks a person picks from
  yellow: { name: "Yellow", ink: "#b98a00", wash: "#ffe34d" }, // style-ok: the inks a person picks from
  green: { name: "Green", ink: "#1d8a4a", wash: "#9be88f" }, // style-ok: the inks a person picks from
  blue: { name: "Blue", ink: "#1f5fd1", wash: "#8fd0ff" }, // style-ok: the inks a person picks from
  violet: { name: "Violet", ink: "#7a3fd0", wash: "#cfb2ff" }, // style-ok: the inks a person picks from
} as const;
export type Colour = keyof typeof COLOURS;
export const isColour = (c: unknown): c is Colour => typeof c === "string" && Object.hasOwn(COLOURS, c);
/** What each kind of tool offers, best first. */
export const PEN_COLOURS: readonly Colour[] = ["black", "red", "orange", "green", "blue", "violet"];
export const WASH_COLOURS: readonly Colour[] = ["yellow", "green", "blue", "orange", "red", "violet"];

/** Pens and shapes share a colour and a width; the highlighter and notes have their own. */
export type Family = "pen" | "marker" | "note";
export const familyOf = (k: Kind): Family => (k === "marker" || k === "note" ? k : "pen");
export const WIDTHS: Record<Family, readonly [number, number, number]> = { pen: [1.1, 2, 3.8], marker: [8, 13, 20], note: [9, 11, 15] };
export const WIDTH_NAMES: Record<Family, readonly [string, string, string]> = { pen: ["Thin", "Medium", "Thick"], marker: ["Thin", "Medium", "Thick"], note: ["Small", "Medium", "Large"] };
export interface Pen { colour: Colour; /** For a note, the size of its letters. */ width: number }
export type Pens = Record<Family, Pen>;
export const FIRST_PENS: Pens = { pen: { colour: "blue", width: 2 }, marker: { colour: "yellow", width: 13 }, note: { colour: "yellow", width: 11 } };

interface Base { id: string; page: number; colour: Colour; width: number }
export interface StrokeMark extends Base { kind: "pen" | "marker"; points: Points }
export interface ShapeMark extends Base { kind: Shape; x0: number; y0: number; x1: number; y1: number }
/** `width` is the size of its letters. */
export interface NoteMark extends Base { kind: "note"; x: number; y: number; w: number; text: string }
export type Mark = StrokeMark | ShapeMark | NoteMark;

let count = 0;
export const newId = (): string => `d${Date.now().toString(36)}${(count++ % 46656).toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
const tenth = (v: number) => Math.round(v * 10) / 10;

// ---------------------------------------------------------------- notes

export const PAD = 6, NOTE_W = 160, NOTE_LEAST = 60, NOTE_MOST = 420, MAX_NOTE = 2000;
export const noteText = (s: string): string => cleanText(s).slice(0, MAX_NOTE);
/** The words of a note as Fill in and sign writes words, so the screen and the saved copy break lines at the same places. */
export const wordsOf = (n: NoteMark): TextItem => ({ id: n.id, page: n.page, kind: "text", text: n.text, x: n.x + PAD, y: n.y + PAD, w: n.w - 2 * PAD, h: n.width * LEAD, size: n.width });
export const noteHeight = (n: NoteMark, measure?: Measure): number => extent(wordsOf(n), measure).h + 2 * PAD;
export function noteAt(x: number, y: number, page: number, pen: Pen, sheet: Sheet): NoteMark {
  const w = Math.min(NOTE_W, Math.max(NOTE_LEAST, sheet.width - 16)), h = pen.width * LEAD + 2 * PAD;
  return { id: newId(), kind: "note", page, colour: pen.colour, width: pen.width, x: tenth(Math.max(4, Math.min(x - 10, sheet.width - w - 4))), y: tenth(Math.max(4, Math.min(y - h / 2, sheet.height - h - 4))), w: tenth(w), text: "" };
}

/** A box with round corners, from its left and top. */
export function card(x: number, y: number, w: number, h: number, r = 4): Path {
  const c = Math.min(r, w / 2, h / 2);
  return [["M", x + c, y], ["L", x + w - c, y], ["Q", x + w, y, x + w, y + c], ["L", x + w, y + h - c], ["Q", x + w, y + h, x + w - c, y + h], ["L", x + c, y + h], ["Q", x, y + h, x, y + h - c], ["L", x, y + c], ["Q", x, y, x + c, y], ["Z"]];
}

// ---------------------------------------------------------------- shapes

/** With Shift: a line at every eighth of a turn, a square, a round circle. */
export function squared(kind: Shape, x0: number, y0: number, x1: number, y1: number): { x1: number; y1: number } {
  const dx = x1 - x0, dy = y1 - y0;
  if (kind === "line" || kind === "arrow") {
    const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4), long = Math.hypot(dx, dy);
    return { x1: tenth(x0 + Math.cos(a) * long), y1: tenth(y0 + Math.sin(a) * long) };
  }
  const s = Math.max(Math.abs(dx), Math.abs(dy));
  return { x1: tenth(x0 + (dx < 0 ? -s : s)), y1: tenth(y0 + (dy < 0 ? -s : s)) };
}
export const shapeOf = (kind: Shape, page: number, pen: Pen, a: { x: number; y: number }, b: { x: number; y: number }, even = false): ShapeMark => {
  const to = even ? squared(kind, a.x, a.y, b.x, b.y) : { x1: tenth(b.x), y1: tenth(b.y) };
  return { id: newId(), kind, page, colour: pen.colour, width: pen.width, x0: tenth(a.x), y0: tenth(a.y), ...to };
};
/** The two short lines at the end of an arrow. */
function head({ x0, y0, x1, y1, width }: ShapeMark): Path {
  const long = Math.hypot(x1 - x0, y1 - y0), size = Math.min(5 + width * 3.2, Math.max(4, long * 0.6)), a = Math.atan2(y1 - y0, x1 - x0);
  const end = (by: number) => [x1 - size * Math.cos(a + by), y1 - size * Math.sin(a + by)] as const;
  return [["M", ...end(0.48)], ["L", x1, y1], ["L", ...end(-0.48)]];
}
function round({ x0, y0, x1, y1 }: ShapeMark): Path {
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = Math.abs(x1 - x0) / 2, ry = Math.abs(y1 - y0) / 2, path: (readonly ["M", number, number] | readonly ["Q", number, number, number, number] | readonly ["Z"])[] = [["M", cx + rx, cy]], n = 12, out = 1 / Math.cos(Math.PI / n);
  for (let i = 1; i <= n; i++) {
    const mid = ((i - 0.5) * 2 * Math.PI) / n, to = (i * 2 * Math.PI) / n;
    path.push(["Q", cx + rx * out * Math.cos(mid), cy + ry * out * Math.sin(mid), cx + rx * Math.cos(to), cy + ry * Math.sin(to)]);
  }
  return [...path, ["Z"]];
}
const looks = new WeakMap<object, Path>();
/** How a stroke or a shape is drawn: the pen as ink to fill, everything else as a line of its width. */
export function pathOf(m: StrokeMark | ShapeMark): Path {
  const had = looks.get(m);
  if (had) return had;
  const path: Path = "points" in m ? (m.kind === "pen" ? inkPath(m.points, m.width) : linePath(m.points))
    : m.kind === "circle" ? round(m) : m.kind === "box" ? [["M", m.x0, m.y0], ["L", m.x1, m.y0], ["L", m.x1, m.y1], ["L", m.x0, m.y1], ["Z"]]
    : [["M", m.x0, m.y0], ["L", m.x1, m.y1], ...(m.kind === "arrow" ? head(m) : [])];
  looks.set(m, path);
  return path;
}

// ---------------------------------------------------------------- where things are

export interface Rect { x: number; y: number; w: number; h: number }
export function boundsOf(m: Mark, measure?: Measure): Rect {
  if (m.kind === "note") return { x: m.x, y: m.y, w: m.w, h: noteHeight(m, measure) };
  let x0 = Number.POSITIVE_INFINITY, y0 = x0, x1 = -x0, y1 = -x0;
  const add = (x: number, y: number) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); };
  if ("points" in m) for (let i = 0; i < m.points.length; i += 3) add(m.points[i] as number, m.points[i + 1] as number); else { add(m.x0, m.y0); add(m.x1, m.y1); }
  const r = m.kind === "arrow" ? Math.max(m.width / 2, 3) : m.width / 2;
  return { x: x0 - r, y: y0 - r, w: x1 - x0 + 2 * r, h: y1 - y0 + 2 * r };
}
export function around(all: readonly Mark[], measure?: Measure): Rect | null {
  const [first, ...rest] = all.map((m) => boundsOf(m, measure));
  return first ? rest.reduce((a, b) => { const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }; }, first) : null;
}
function fromLine(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l)) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}
/** How far a place is from the ink of a mark; 0 on it. */
export function distance(m: Mark, x: number, y: number, measure?: Measure): number {
  if (m.kind === "note") { const b = boundsOf(m, measure); return Math.hypot(Math.max(b.x - x, 0, x - b.x - b.w), Math.max(b.y - y, 0, y - b.y - b.h)); }
  let d = Number.POSITIVE_INFINITY;
  if ("points" in m) {
    const p = m.points;
    if (p.length === 3) d = Math.hypot(x - (p[0] as number), y - (p[1] as number));
    for (let i = 3; i < p.length; i += 3) d = Math.min(d, fromLine(x, y, p[i - 3] as number, p[i - 2] as number, p[i] as number, p[i + 1] as number));
  } else if (m.kind === "circle" || m.kind === "box") {
    let px = Number.NaN, py = Number.NaN;
    for (const c of pathOf(m)) {
      const to = c[0] === "Z" ? (pathOf(m)[0] as readonly number[] | readonly [string, number, number]) : c, nx = to[to.length - 2] as number, ny = to[to.length - 1] as number;
      if (!Number.isNaN(px)) d = Math.min(d, fromLine(x, y, px, py, nx, ny));
      px = nx; py = ny;
    }
  } else d = fromLine(x, y, m.x0, m.y0, m.x1, m.y1);
  return Math.max(0, d - m.width / 2);
}
/** The mark a press means: the one on top, and one the press is right on before one it is only near. */
export function markAt(all: readonly Mark[], x: number, y: number, reach: number, measure?: Measure): Mark | null {
  let best: Mark | null = null, least = reach;
  for (let i = all.length - 1; i >= 0; i--) {
    const m = all[i] as Mark, b = boundsOf(m, measure);
    if (x < b.x - reach || y < b.y - reach || x > b.x + b.w + reach || y > b.y + b.h + reach) continue;
    const d = distance(m, x, y, measure);
    if (d === 0) return m;
    if (d < least) { least = d; best = m; }
  }
  return best;
}
/** The marks an eraser this wide touches on its way from one place to the next. */
export function rubbed(all: readonly Mark[], a: { x: number; y: number }, b: { x: number; y: number }, reach: number, measure?: Measure): Mark[] {
  const steps = Math.min(400, Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / Math.max(1, reach))));
  return all.filter((m) => {
    const r = boundsOf(m, measure);
    if (Math.max(a.x, b.x) < r.x - reach || Math.min(a.x, b.x) > r.x + r.w + reach || Math.max(a.y, b.y) < r.y - reach || Math.min(a.y, b.y) > r.y + r.h + reach) return false;
    for (let i = 0; i <= steps; i++) if (distance(m, a.x + ((b.x - a.x) * i) / steps, a.y + ((b.y - a.y) * i) / steps, measure) <= reach) return true;
    return false;
  });
}
/** The marks that lie in a frame, whole. */
export const within = (all: readonly Mark[], f: Rect, measure?: Measure): Mark[] => all.filter((m) => { const b = boundsOf(m, measure); return b.x >= f.x && b.y >= f.y && b.x + b.w <= f.x + f.w && b.y + b.h <= f.y + f.h; });

// ---------------------------------------------------------------- changes

export function moved<T extends Mark>(m: T, dx: number, dy: number): T {
  const at = (v: number, d: number) => tenth(v + d), any = m as Mark;
  if (any.kind === "note") return { ...any, x: at(any.x, dx), y: at(any.y, dy) } as T;
  if ("points" in any) return { ...any, points: any.points.map((v, i) => (i % 3 === 0 ? at(v, dx) : i % 3 === 1 ? at(v, dy) : v)) } as unknown as T;
  return { ...any, x0: at(any.x0, dx), y0: at(any.y0, dy), x1: at(any.x1, dx), y1: at(any.y1, dy) } as T;
}
/** As far as these may go and still have a corner on the page, so nothing is lost off its edge. */
export function reach(all: readonly Mark[], dx: number, dy: number, sheet: Sheet, measure?: Measure): { dx: number; dy: number } {
  const b = around(all, measure);
  if (!b) return { dx, dy };
  const one = (from: number, size: number, d: number, most: number) => { const lo = 10 - size - from, hi = most - 10 - from; return Math.min(Math.max(d, Math.min(0, lo)), Math.max(0, hi)); };
  return { dx: one(b.x, b.w, dx, sheet.width), dy: one(b.y, b.h, dy, sheet.height) };
}
/** Larger or smaller by its lower right end. A stroke of the pen keeps its size. */
export function stretched(m: Mark, dx: number, dy: number): Mark {
  if (m.kind === "note") return { ...m, w: tenth(Math.min(NOTE_MOST, Math.max(NOTE_LEAST, m.w + dx))) };
  return "points" in m ? m : { ...m, x1: tenth(m.x1 + dx), y1: tenth(m.y1 + dy) };
}
export const recoloured = (m: Mark, colour: Colour): Mark => (m.colour === colour ? m : { ...m, colour });
/** `step`: thin, medium or thick, as its kind has them. */
export const rewidthed = (m: Mark, step: 0 | 1 | 2): Mark => { const width = WIDTHS[familyOf(m.kind)][step]; return m.width === width ? m : { ...m, width }; };

// ---------------------------------------------------------------- in words

const NAMES: Record<Exclude<Kind, "note">, [one: string, many: string]> = { pen: ["pen stroke", "pen strokes"], marker: ["highlight", "highlights"], line: ["line", "lines"], arrow: ["arrow", "arrows"], box: ["box", "boxes"], circle: ["circle", "circles"] };
export const cutShort = (s: string, most = 80): string => { const t = s.replace(/\s+/g, " ").trim(); return t.length > most ? `${t.slice(0, most - 1).trimEnd()}…` : t; };
/** One mark to a screen reader. */
export const said = (m: Mark): string => (m.kind === "note" ? `Note: ${cutShort(m.text)}` : `${COLOURS[m.colour].name} ${NAMES[m.kind][0]}`);
export interface MarkedPage { page: number; count: number; /** "3 highlights, 1 arrow" */ what: string; /** The first note's words. */ note: string }
/** The pages that have something on them, in order. */
export function markedPages(all: readonly Mark[]): MarkedPage[] {
  const pages = new Map<number, Mark[]>();
  for (const m of all) pages.set(m.page, [...(pages.get(m.page) ?? []), m]);
  return [...pages].sort(([a], [b]) => a - b).map(([page, marks]) => {
    const kinds = (["note", "marker", "pen", "line", "arrow", "box", "circle"] as const).flatMap((k) => { const n = marks.filter((m) => m.kind === k).length, [one, many] = k === "note" ? ["note", "notes"] : NAMES[k]; return n ? [`${n} ${n === 1 ? one : many}`] : []; });
    const note = marks.find((m): m is NoteMark => m.kind === "note" && !!m.text.trim());
    return { page, count: marks.length, what: kinds.join(", "), note: note ? cutShort(note.text, 120) : "" };
  });
}

// ---------------------------------------------------------------- undo

export type Marks = readonly Mark[];
export interface Past { now: Marks; back: readonly Marks[]; next: readonly Marks[]; /** What the last change was part of: one drag is one step. */ of: string }
export const MAX_STEPS = 200;
export const starting = (now: Marks = []): Past => ({ now, back: [], next: [], of: "" });
export function changed(p: Past, now: Marks, of = ""): Past {
  if (now === p.now) return p;
  return of && of === p.of && p.back.length ? { ...p, now, next: [] } : { now, back: [...p.back.slice(-MAX_STEPS + 1), p.now], next: [], of };
}
export const undone = (p: Past): Past => { const now = p.back.at(-1); return now ? { now, back: p.back.slice(0, -1), next: [p.now, ...p.next], of: "" } : p; };
export const redone = (p: Past): Past => { const [now, ...next] = p.next; return now ? { now, back: [...p.back, p.now], next, of: "" } : p; };
