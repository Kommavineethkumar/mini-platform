// A drawing in a note: what is on its page, and what a tool does to it. Pure: no DOM, no SDK. Positions are in the page's own
// units (one is a pixel at 100%), with no edge: the picture made of it is cut to what was drawn (`frameOf`).

/** Colours by name: each is drawn in the shade that reads on a light or a dark page (paint.ts). */
export const COLOURS = ["ink", "grey", "red", "orange", "yellow", "green", "blue", "purple"] as const;
export type Colour = (typeof COLOURS)[number];
export const PAGES = ["plain", "dots", "lines", "squares"] as const;
export type Page = (typeof PAGES)[number];

interface Base { id: string; c: Colour; /** How wide its line is; for text, how large the letters are. */ w: number }
interface ByHand extends Base { p: readonly number[] }
interface FromTo extends Base { x1: number; y1: number; x2: number; y2: number }
interface Boxed extends Base { x: number; y: number; wd: number; ht: number; /** Tinted inside. */ fill?: boolean }
/** One type for each kind, so that asking for the kind says what else there is. */
type Of<B, K> = K extends string ? B & { k: K } : never;
/** `p`: x, y and pressure (0 to 1), one after the other. `pen` follows the pressure; `mark`, the highlighter, does not. */
export type Stroke = Of<ByHand, "pen" | "mark">;
export type Line = Of<FromTo, "line" | "arrow">;
export type Box = Of<Boxed, "rect" | "ellipse">;
export interface Words extends Base { k: "text"; x: number; y: number; wd: number; ht: number; t: string }
export type Item = Stroke | Line | Box | Words;
/** What is on the page. Never changed in place: each step is another one, which is what Undo goes back to. */
export interface Drawing { items: readonly Item[]; page: Page }
export const EMPTY: Drawing = { items: [], page: "plain" };

export interface Pt { x: number; y: number }
export interface Rect { x: number; y: number; w: number; h: number }

/** The distance between two dots, lines or squares of the page. */
export const GRID = 24;

let made = 0;
export const newId = (): string => `${Date.now().toString(36)}${(made++).toString(36)}${Math.random().toString(36).slice(2, 5)}`;

// ---------------------------------------------------------------- where things are

export function boundsOf(it: Item): Rect {
  if (it.k === "pen" || it.k === "mark") {
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (let i = 0; i + 2 < it.p.length; i += 3) {
      const x = it.p[i] as number, y = it.p[i + 1] as number;
      if (x < x1) x1 = x; if (x > x2) x2 = x; if (y < y1) y1 = y; if (y > y2) y2 = y;
    }
    const r = it.w * (it.k === "pen" ? 0.8 : 0.5);
    return { x: x1 - r, y: y1 - r, w: x2 - x1 + 2 * r, h: y2 - y1 + 2 * r };
  }
  if (it.k === "line" || it.k === "arrow") {
    const r = it.k === "arrow" ? arrowHead(it).size * 0.6 : it.w / 2;
    return { x: Math.min(it.x1, it.x2) - r, y: Math.min(it.y1, it.y2) - r, w: Math.abs(it.x2 - it.x1) + 2 * r, h: Math.abs(it.y2 - it.y1) + 2 * r };
  }
  const r = it.k === "text" ? 0 : it.w / 2;
  return { x: it.x - r, y: it.y - r, w: it.wd + 2 * r, h: it.ht + 2 * r };
}

export function boundsOfAll(items: readonly Item[]): Rect | null {
  let out: Rect | null = null;
  for (const it of items) {
    const b = boundsOf(it);
    if (!out) { out = b; continue; }
    const x = Math.min(out.x, b.x), y = Math.min(out.y, b.y);
    out = { x, y, w: Math.max(out.x + out.w, b.x + b.w) - x, h: Math.max(out.y + out.h, b.y + b.h) - y };
  }
  return out;
}

const MARGIN = 20, LEAST_W = 200, LEAST_H = 96;
/** What the picture shows: everything drawn with a margin, never a sliver, and whole squares where the page has them. */
export function frameOf(d: Drawing): Rect | null {
  const b = boundsOfAll(d.items);
  if (!b) return null;
  const w = Math.max(LEAST_W, b.w + 2 * MARGIN), h = Math.max(LEAST_H, b.h + 2 * MARGIN);
  const x = b.x + b.w / 2 - w / 2, y = b.y + b.h / 2 - h / 2;
  if (d.page === "plain") return { x: Math.floor(x), y: Math.floor(y), w: Math.ceil(w), h: Math.ceil(h) };
  // Half a step off, so that neither a line nor a dot sits on the edge.
  const low = (v: number) => (Math.floor(v / GRID - 0.5) + 0.5) * GRID, high = (v: number) => (Math.ceil(v / GRID - 0.5) + 0.5) * GRID;
  return { x: low(x), y: low(y), w: high(x + w) - low(x), h: high(y + h) - low(y) };
}

/** The two strokes at an arrow's end. */
export function arrowHead(a: Line): { size: number; left: Pt; right: Pt } {
  const long = Math.hypot(a.x2 - a.x1, a.y2 - a.y1), size = Math.min(10 + a.w * 2.5, Math.max(6, long * 0.6)), at = Math.atan2(a.y2 - a.y1, a.x2 - a.x1);
  const wing = (turn: number): Pt => ({ x: a.x2 - size * Math.cos(at + turn), y: a.y2 - size * Math.sin(at + turn) });
  return { size, left: wing(0.5), right: wing(-0.5) };
}

/** How far a point is from the stretch between two others. */
export function gapTo(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1, dy = y2 - y1, long = dx * dx + dy * dy;
  const t = long ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / long)) : 0;
  return Math.hypot(px - x1 - t * dx, py - y1 - t * dy);
}
const turn = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => Math.sign((bx - ax) * (cy - ay) - (by - ay) * (cx - ax));
/** How far two stretches are from each other: none when they cross. */
function gapBetween(a: Pt, b: Pt, x1: number, y1: number, x2: number, y2: number): number {
  if (turn(a.x, a.y, b.x, b.y, x1, y1) !== turn(a.x, a.y, b.x, b.y, x2, y2) && turn(x1, y1, x2, y2, a.x, a.y) !== turn(x1, y1, x2, y2, b.x, b.y)) return 0;
  return Math.min(gapTo(x1, y1, a.x, a.y, b.x, b.y), gapTo(x2, y2, a.x, a.y, b.x, b.y), gapTo(a.x, a.y, x1, y1, x2, y2), gapTo(b.x, b.y, x1, y1, x2, y2));
}

/** The straight pieces a shape's line is made of (a round one in 36). */
function edgesOf(it: Line | Box): number[] {
  if (it.k === "line" || it.k === "arrow") return [it.x1, it.y1, it.x2, it.y2];
  const { x, y, wd, ht } = it;
  if (it.k === "rect") return [x, y, x + wd, y, x + wd, y + ht, x, y + ht, x, y];
  return Array.from({ length: 37 }, (_, i) => { const a = (i / 36) * 2 * Math.PI; return [x + wd / 2 + (wd / 2) * Math.cos(a), y + ht / 2 + (ht / 2) * Math.sin(a)]; }).flat();
}
const holds = (b: Rect, p: Pt): boolean => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;
/** Whether going from `a` to `b` with a reach of `r` touches what is drawn of `it`. */
export function touches(it: Item, a: Pt, b: Pt, r: number): boolean {
  const box = boundsOf(it);
  if (Math.max(a.x, b.x) + r < box.x || Math.min(a.x, b.x) - r > box.x + box.w || Math.max(a.y, b.y) + r < box.y || Math.min(a.y, b.y) - r > box.y + box.h) return false;
  if (it.k === "text") return true;
  const near = r + it.w / 2;
  if (it.k === "pen" || it.k === "mark") {
    const p = it.p as number[];
    if (p.length === 3) return gapTo(p[0] as number, p[1] as number, a.x, a.y, b.x, b.y) <= near;
    for (let i = 0; i + 5 < p.length; i += 3) if (gapBetween(a, b, p[i] as number, p[i + 1] as number, p[i + 3] as number, p[i + 4] as number) <= near) return true;
    return false;
  }
  if ((it.k === "rect" || it.k === "ellipse") && it.fill && holds(box, b)) return true;
  const e = edgesOf(it);
  for (let i = 0; i + 3 < e.length; i += 2) if (gapBetween(a, b, e[i] as number, e[i + 1] as number, e[i + 2] as number, e[i + 3] as number) <= near) return true;
  return false;
}

/** What is pressed at `p`: the topmost line that is there, else the smallest shape around it. */
export function itemAt(items: readonly Item[], p: Pt, reach: number): Item | null {
  for (let i = items.length - 1; i >= 0; i--) { const it = items[i] as Item; if (touches(it, p, p, reach)) return it; }
  const around = items.filter((it) => (it.k === "rect" || it.k === "ellipse") && holds(boundsOf(it), p)).map((it) => ({ it, b: boundsOf(it) }));
  return around.sort((a, b) => a.b.w * a.b.h - b.b.w * b.b.h)[0]?.it ?? null;
}
/** Everything that lies wholly in `r`, as a frame drawn around it chooses. */
export const itemsIn = (items: readonly Item[], r: Rect): Item[] => items.filter((it) => { const b = boundsOf(it); return b.x >= r.x && b.y >= r.y && b.x + b.w <= r.x + r.w && b.y + b.h <= r.y + r.h; });
export const rectOf = (a: Pt, b: Pt): Rect => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });

// ---------------------------------------------------------------- what the tools do

/** The end of a line or shape begun at `a`: with `even`, a line goes in steps of 45° and a shape is as wide as it is high. */
export function evenEnd(k: Item["k"], a: Pt, b: Pt, even: boolean): Pt {
  if (!even) return b;
  const dx = b.x - a.x, dy = b.y - a.y;
  if (k === "line" || k === "arrow") {
    const step = Math.PI / 4, at = Math.round(Math.atan2(dy, dx) / step) * step, long = Math.hypot(dx, dy);
    return { x: a.x + long * Math.cos(at), y: a.y + long * Math.sin(at) };
  }
  const side = Math.max(Math.abs(dx), Math.abs(dy));
  return { x: a.x + side * (Math.sign(dx) || 1), y: a.y + side * (Math.sign(dy) || 1) };
}
export function shapeFrom(k: "line" | "arrow" | "rect" | "ellipse", id: string, c: Colour, w: number, a: Pt, b: Pt, fill = false): Item {
  if (k === "line" || k === "arrow") return { id, k, c, w, x1: a.x, y1: a.y, x2: b.x, y2: b.y };
  const r = rectOf(a, b);
  return { id, k, c, w, x: r.x, y: r.y, wd: r.w, ht: r.h, ...(fill ? { fill } : {}) };
}

export function moved<T extends Item>(it: T, dx: number, dy: number): T {
  if (it.k === "pen" || it.k === "mark") return { ...it, p: it.p.map((v, i) => (i % 3 === 0 ? v + dx : i % 3 === 1 ? v + dy : v)) };
  if (it.k === "line" || it.k === "arrow") return { ...it, x1: it.x1 + dx, y1: it.y1 + dy, x2: it.x2 + dx, y2: it.y2 + dy };
  return { ...it, x: it.x + dx, y: it.y + dy };
}
/** `it` drawn `sx` by `sy` as large, away from the point `o` that stays. Text takes its size from the height. */
export function scaled<T extends Item>(it: T, o: Pt, sx: number, sy: number): T {
  const X = (x: number) => o.x + (x - o.x) * sx, Y = (y: number) => o.y + (y - o.y) * sy;
  if (it.k === "pen" || it.k === "mark") return { ...it, p: it.p.map((v, i) => (i % 3 === 0 ? X(v) : i % 3 === 1 ? Y(v) : v)) };
  if (it.k === "line" || it.k === "arrow") return { ...it, x1: X(it.x1), y1: Y(it.y1), x2: X(it.x2), y2: Y(it.y2) };
  const r = rectOf({ x: X(it.x), y: Y(it.y) }, { x: X(it.x + it.wd), y: Y(it.y + it.ht) });
  return { ...it, x: r.x, y: r.y, wd: r.w, ht: r.h, ...(it.k === "text" ? { w: it.w * Math.abs(sy) } : {}) };
}

/**
 * Rub from `a` to `b`. A pen's or highlighter's line loses only what is rubbed and becomes the lines that are left (`whole`: all
 * of it goes); a shape or text goes whole. The same list when nothing was touched.
 */
export function rubbed(items: readonly Item[], a: Pt, b: Pt, r: number, whole = false): readonly Item[] {
  if (!items.some((it) => touches(it, a, b, r))) return items;
  return items.flatMap((it): Item[] => {
    if (!touches(it, a, b, r)) return [it];
    if (whole || (it.k !== "pen" && it.k !== "mark")) return [];
    return partsLeft(it, a, b, r);
  });
}
function partsLeft(it: Stroke, a: Pt, b: Pt, r: number): Stroke[] {
  const runs: number[][] = [];
  let run: number[] = [];
  const put = (x: number, y: number, z: number) => {
    if (gapTo(x, y, a.x, a.y, b.x, b.y) <= r) { if (run.length) runs.push(run); run = []; } else run.push(x, y, z);
  };
  const p = it.p as number[], step = Math.max(1, r / 3);
  for (let i = 0; i + 2 < p.length; i += 3) {
    const x = p[i] as number, y = p[i + 1] as number, z = p[i + 2] as number;
    if (i) {
      // A quick line has few points far apart: only where the rubber is near it are more put between them.
      const px = p[i - 3] as number, py = p[i - 2] as number, pz = p[i - 1] as number, n = Math.ceil(Math.hypot(x - px, y - py) / step);
      if (n > 1 && gapBetween(a, b, px, py, x, y) <= r) for (let k = 1; k < n; k++) put(px + ((x - px) * k) / n, py + ((y - py) * k) / n, pz + ((z - pz) * k) / n);
    }
    put(x, y, z);
  }
  if (run.length) runs.push(run);
  // What is left at the edge of the rubber can be a crumb nobody drew.
  return runs.filter((q) => q.length > 3 || p.length === 3).map((q) => ({ ...it, id: newId(), p: q }));
}

/** The changes a person can make to what is chosen. */
export function withLook(items: readonly Item[], ids: ReadonlySet<string>, look: { c?: Colour; w?: number; fill?: boolean }): readonly Item[] {
  return items.map((it) => {
    if (!ids.has(it.id)) return it;
    const next = { ...it, ...(look.c ? { c: look.c } : {}), ...(look.w && it.k !== "text" ? { w: look.w } : {}) } as Item;
    if (look.fill !== undefined && (next.k === "rect" || next.k === "ellipse")) { const { fill: _, ...rest } = next; return look.fill ? { ...rest, fill: true } : rest; }
    return next;
  });
}

// ---------------------------------------------------------------- a line as it is drawn by hand

/** What a hand gives, made a little calmer: small shakes are taken out, and the line still ends where the pen was lifted. */
export class Hand {
  readonly p: number[] = [];
  private last: { x: number; y: number; z: number; at: number } | null = null;
  constructor(/** A mouse or a finger says nothing of pressure: a quick stretch is thinner, as with a pen. */ readonly feels: boolean, /** The least distance between two points. */ readonly step: number) {}
  add(x: number, y: number, pressure: number, at: number): void {
    const was = this.last;
    if (!was) { const z = this.feels ? pressure : 0.45; this.last = { x, y, z, at }; this.p.push(x, y, z); return; }
    const far = Math.hypot(x - was.x, y - was.y);
    if (far < this.step) { if (this.feels && pressure > (this.p[this.p.length - 1] ?? 0) && this.p.length === 3) this.p[2] = was.z = pressure; return; }
    const nx = was.x + (x - was.x) * 0.6, ny = was.y + (y - was.y) * 0.6;
    const speed = far / this.step / Math.max(1, at - was.at), felt = this.feels ? pressure : Math.max(0.3, 0.58 - speed * 0.12);
    const z = was.z + (felt - was.z) * (this.feels ? 0.45 : 0.2);
    this.last = { x: nx, y: ny, z, at };
    this.p.push(nx, ny, z);
  }
  end(x: number, y: number): void {
    const was = this.last;
    if (was && Math.hypot(x - was.x, y - was.y) > this.step / 2) this.p.push(x, y, was.z);
  }
}

// ---------------------------------------------------------------- undo and redo

export interface Steps { past: readonly Drawing[]; now: Drawing; next: readonly Drawing[] }
const MOST_STEPS = 300;
export const begun = (now: Drawing): Steps => ({ past: [], now, next: [] });
export const stepped = (s: Steps, now: Drawing): Steps => (now === s.now ? s : { past: [...s.past, s.now].slice(-MOST_STEPS), now, next: [] });
export const undone = (s: Steps): Steps => { const now = s.past[s.past.length - 1]; return now ? { past: s.past.slice(0, -1), now, next: [s.now, ...s.next] } : s; };
export const redone = (s: Steps): Steps => { const now = s.next[0]; return now ? { past: [...s.past, s.now], now, next: s.next.slice(1) } : s; };

// ---------------------------------------------------------------- kept as text

const FORMAT = 1;
const tenth = (v: number): number => Math.round(v * 10) / 10;

/** The drawing as text: a hand's line as steps from point to point in tenths, which keeps a full page small. */
export function packed(d: Drawing): string {
  const items = d.items.map((it) => {
    const { id: _, ...rest } = it;
    if (rest.k === "pen" || rest.k === "mark") {
      let x = 0, y = 0, z = 0;
      const p = rest.p.map((v, i) => {
        const now = Math.round(v * (i % 3 === 2 ? 100 : 10)), was = i % 3 === 0 ? x : i % 3 === 1 ? y : z;
        if (i % 3 === 0) x = now; else if (i % 3 === 1) y = now; else z = now;
        return now - was;
      });
      return { ...rest, w: tenth(rest.w), p };
    }
    return Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, typeof v === "number" ? tenth(v) : v]));
  });
  return JSON.stringify({ v: FORMAT, page: d.page, items });
}

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && Math.abs(v) < 1e7;
/** The drawing in `text`, or null when any of it cannot be read: it is then left as it is, never opened with a part missing. */
export function unpacked(text: string): Drawing | null {
  let d: { v?: unknown; page?: unknown; items?: unknown };
  try { d = JSON.parse(text); } catch { return null; }
  if (d?.v !== FORMAT || !PAGES.includes(d.page as Page) || !Array.isArray(d.items)) return null;
  const items: Item[] = [];
  for (const raw of d.items as unknown[]) {
    const it = raw as Record<string, unknown> | null;
    if (!it || !COLOURS.includes(it.c as Colour) || !num(it.w) || it.w <= 0) return null;
    const base = { id: newId(), c: it.c as Colour, w: it.w };
    if (it.k === "pen" || it.k === "mark") {
      if (!Array.isArray(it.p) || !it.p.length || it.p.length % 3 || !it.p.every(num)) return null;
      const at = [0, 0, 0];
      const p = (it.p as number[]).map((v, i) => { const n = (at[i % 3] as number) + v; at[i % 3] = n; return n / (i % 3 === 2 ? 100 : 10); });
      items.push({ ...base, k: it.k, p });
    } else if (it.k === "line" || it.k === "arrow") {
      const { x1, y1, x2, y2 } = it;
      if (!num(x1) || !num(y1) || !num(x2) || !num(y2)) return null;
      items.push({ ...base, k: it.k, x1, y1, x2, y2 });
    } else {
      const { x, y, wd, ht } = it;
      if (!num(x) || !num(y) || !num(wd) || !num(ht)) return null;
      if (it.k === "text" && typeof it.t === "string") items.push({ ...base, k: "text", x, y, wd, ht, t: it.t });
      else if (it.k === "rect" || it.k === "ellipse") items.push({ ...base, k: it.k, x, y, wd, ht, ...(it.fill === true ? { fill: true } : {}) });
      else return null;
    }
  }
  return { items, page: d.page as Page };
}

// ---------------------------------------------------------------- in words

const NAMES: Record<Item["k"], [string, string]> = { pen: ["pen line", "pen lines"], mark: ["highlight", "highlights"], line: ["line", "lines"], arrow: ["arrow", "arrows"], rect: ["rectangle", "rectangles"], ellipse: ["ellipse", "ellipses"], text: ["text", "texts"] };
export const COLOUR_NAMES: Record<Colour, string> = { ink: "Black", grey: "Grey", red: "Red", orange: "Orange", yellow: "Yellow", green: "Green", blue: "Blue", purple: "Purple" };
/** "Red arrow", or a text's own words. */
export const sayItem = (it: Item): string => (it.k === "text" ? `Text “${it.t.replace(/\s+/g, " ").slice(0, 60)}”` : `${COLOUR_NAMES[it.c]} ${NAMES[it.k][0]}`);
/** "2 pen lines, 1 arrow and 1 text", for who hears the page. */
export function sayAll(items: readonly Item[]): string {
  const parts = (Object.keys(NAMES) as Item["k"][]).flatMap((k) => { const n = items.filter((it) => it.k === k).length; return n ? [`${n} ${NAMES[k][n === 1 ? 0 : 1]}`] : []; });
  return !parts.length ? "Nothing drawn yet" : parts.length === 1 ? parts[0] as string : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}
