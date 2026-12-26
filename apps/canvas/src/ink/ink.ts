// What a pen or highlighter stroke is on the board: a box shape of kind `drawing` whose `ink` holds the line it follows. The
// points are kept as whole steps of a small grid, each as its distance from the one before, in a short string, so a stroke is a
// few hundred bytes and the longest is far under what a room entry may be. They are measured from the shape's own box, so moving,
// resizing, turning and putting a stroke in a frame are the same writes as for any other shape. Pure: no DOM, no board.
import type { Pt } from "../transform";

/** One point of a stroke. `p` is how hard the pen was pressed there, 0 to 1; without it the line is as wide as its nib throughout. */
export interface InkPt { x: number; y: number; p?: number }

/**
 * A stroke as stored. `w` and `h` are its box in steps of `s` board units as it was drawn, so a shape resized since draws it
 * stretched to fit. `nib` is how wide it was then, in board units. `d` holds the points: x and y, and with `press` how hard the pen was
 * pressed, each as its difference from the point before. Read strictly (`inkOf`): one that does not read draws nothing but its box.
 */
export interface Ink { v: 1; s: number; w: number; h: number; nib: number; d: string; press?: true; /** A highlighter: see-through, and behind words. */ marker?: true }

/** The longest string of points a stroke is stored with: a very long scribble is drawn with fewer points, never cut off. */
export const INK_MAX_CHARS = 8000;
/** The same for a stroke on its way in presence, which holds 4 KB for everything a person is doing. */
export const INK_LIVE_CHARS = 1200;
const POINTS_MAX = 6000;
/** How finely the pressure is kept. */
const PRESS_STEPS = 15;
const DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const VALUE = new Map([...DIGITS].map((c, i) => [c, i]));

/** Appends a whole number: five bits to a letter, the sign in the lowest bit, the sixth bit saying more follows. */
function put(n: number): string {
  let v = n < 0 ? -n * 2 - 1 : n * 2, out = "";
  do { const low = v % 32; v = Math.floor(v / 32); out += DIGITS[low + (v ? 32 : 0)]; } while (v);
  return out;
}

/** The numbers in a string `put` wrote, or null when it holds anything else. */
function take(d: string): number[] | null {
  const out: number[] = [];
  let v = 0, unit = 1;
  for (const c of d) {
    const n = VALUE.get(c);
    if (n === undefined || unit > 2 ** 30) return null;
    v += (n % 32) * unit;
    if (n >= 32) { unit *= 32; continue; }
    out.push(v % 2 ? -(v + 1) / 2 : v / 2);
    v = 0; unit = 1;
  }
  return unit === 1 ? out : null;
}

/** How wide the line is where the pen was pressed `p`, as a share of its nib: a light touch is a third, the hardest press well over one. */
export const pressWidth = (p: number | undefined): number => (p === undefined ? 1 : 0.35 + 1.05 * p);
const WIDEST = pressWidth(1);
/** How far the ink reaches from the line it follows: a highlighter's square ends reach out to their corners. */
const reachOf = (nib: number, press: boolean, marker: boolean): number => (nib / 2) * (marker ? Math.SQRT2 : press ? WIDEST : 1);

export const distance = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y);

/** How far `p` is from the line between `a` and `b`. */
export function toSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x, dy = b.y - a.y, len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/** The points that matter: what is left out lies within `slack` of the line through the rest (Douglas and Peucker). `nib` weighs a change in pressure as the width it makes. */
export function thin(pts: readonly InkPt[], slack: number, nib = 0): InkPt[] {
  const last = pts.length - 1;
  if (last < 2) return [...pts];
  const keep = new Uint8Array(pts.length), todo: [number, number][] = [[0, last]];
  keep[0] = keep[last] = 1;
  for (let span = todo.pop(); span; span = todo.pop()) {
    const [i, j] = span, a = pts[i] as InkPt, b = pts[j] as InkPt;
    let far = slack, at = -1;
    for (let k = i + 1; k < j; k++) {
      const p = pts[k] as InkPt, t = (k - i) / (j - i);
      const off = toSegment(p, a, b) + (p.p === undefined ? 0 : Math.abs(p.p - ((a.p ?? 0) * (1 - t) + (b.p ?? 0) * t)) * nib * 0.25);
      if (off > far) { far = off; at = k; }
    }
    if (at > 0) { keep[at] = 1; todo.push([i, at], [at, j]); }
  }
  return pts.filter((_, i) => keep[i]);
}

export interface Rect { x: number; y: number; w: number; h: number }
/** A stroke ready to store: its box, where the points were, and its ink. */
export interface Stroke extends Rect { ink: Ink }

/**
 * Points, wherever they were drawn, as a stroke to store. `zoom` is how large the board was shown, so what is left out is less than a
 * person could see: a stroke drawn close up keeps finer detail. `most` is how long the points may be; past it, fewer are kept.
 */
export function strokeOf(pts: readonly InkPt[], nib: number, o: { marker?: boolean; zoom?: number; most?: number } = {}): Stroke | null {
  const clean = pts.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (!clean.length || !(nib > 0)) return null;
  const zoom = o.zoom && o.zoom > 0 ? o.zoom : 1, most = o.most ?? INK_MAX_CHARS, marker = !!o.marker;
  // A device that does not measure pressure says the same all the way: that is no pressure.
  const first = clean[0]?.p, press = !marker && first !== undefined && clean.some((p) => p.p !== undefined && Math.abs(p.p - first) > 0.02);
  const reach = reachOf(nib, press, marker);
  let from: readonly InkPt[] = clean, step = 2 ** Math.max(-5, Math.min(3, Math.round(Math.log2(0.25 / zoom)))), slack = 0.35 / zoom;
  for (let tries = 0; ; tries++) {
    const kept = thin(from, slack, press ? nib : 0);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of kept) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    x0 -= reach; y0 -= reach; x1 += reach; y1 += reach;
    const w = Math.max(1, Math.ceil((x1 - x0) / step)), h = Math.max(1, Math.ceil((y1 - y0) / step));
    let d = "", px = 0, py = 0, pp = 0;
    for (const p of kept) {
      const x = Math.round((p.x - x0) / step), y = Math.round((p.y - y0) / step), n = Math.round(Math.max(0, Math.min(1, p.p ?? 0.5)) * PRESS_STEPS);
      d += put(x - px) + put(y - py) + (press ? put(n - pp) : "");
      px = x; py = y; pp = n;
    }
    if ((d.length <= most && kept.length <= POINTS_MAX) || kept.length <= 2) {
      return { x: x0, y: y0, w: w * step, h: h * step, ink: { v: 1, s: step, w, h, nib, d, ...(press ? { press: true } : {}), ...(marker ? { marker: true } : {}) } };
    }
    // A little coarser each time; a scribble so dense that this would flatten it keeps every other point instead.
    if (tries < 6) { from = kept; slack *= 1.5; if (tries % 2) step *= 2; } else from = kept.filter((_, i) => i % 2 === 0 || i === kept.length - 1);
  }
}

/** A stroke read back: its points and nib in board units, in a box `w` by `h`. */
export interface ReadInk { pts: readonly InkPt[]; w: number; h: number; nib: number; marker: boolean }

const read = new WeakMap<object, ReadInk | null>();
const positive = (n: unknown, most: number): n is number => typeof n === "number" && n > 0 && n <= most;

/** The stroke in `v`, or null when it is not one. Never throws: it may come from anybody on the board. */
export function readInk(v: unknown): ReadInk | null {
  if (!v || typeof v !== "object") return null;
  const known = read.get(v);
  if (known !== undefined) return known;
  const got = parse(v as Partial<Ink>);
  read.set(v, got);
  return got;
}

function parse(i: Partial<Ink>): ReadInk | null {
  if (i.v !== 1 || !positive(i.s, 1e4) || !positive(i.w, 1e7) || !positive(i.h, 1e7) || !positive(i.nib, 1e4)) return null;
  if (typeof i.d !== "string" || !i.d || i.d.length > INK_MAX_CHARS) return null;
  const nums = take(i.d), each = i.press === true ? 3 : 2;
  if (!nums?.length || nums.length % each || nums.length / each > POINTS_MAX) return null;
  const pts: InkPt[] = [];
  let x = 0, y = 0, n = 0;
  for (let k = 0; k < nums.length; k += each) {
    x += nums[k] as number; y += nums[k + 1] as number;
    // A point outside its box would be drawn where nothing expects it: such a stroke is not one of ours.
    if (x < 0 || y < 0 || x > i.w || y > i.h) return null;
    if (each === 3) { n += nums[k + 2] as number; if (n < 0 || n > PRESS_STEPS) return null; }
    pts.push({ x: x * i.s, y: y * i.s, ...(each === 3 ? { p: n / PRESS_STEPS } : {}) });
  }
  return { pts, w: i.w * i.s, h: i.h * i.s, nib: i.nib, marker: i.marker === true };
}

/** A shape as far as its ink goes. */
export interface Inked { w: number; h: number; ink?: unknown }
/** The stroke of a shape as it is now, stretched to its box: the points from its top-left corner, and how wide the line is. */
export interface FitInk { pts: readonly InkPt[]; nib: number; marker: boolean }

const fitted = new WeakMap<object, { w: number; h: number; fit: FitInk }>();
export function fitInk(s: Inked): FitInk | null {
  const ink = readInk(s.ink);
  if (!ink) return null;
  if (Math.abs(s.w - ink.w) < 1e-6 && Math.abs(s.h - ink.h) < 1e-6) return ink;
  const key = s.ink as object, was = fitted.get(key);
  if (was && was.w === s.w && was.h === s.h) return was.fit;
  const kx = s.w / ink.w, ky = s.h / ink.h;
  // The line grows with the writing, by the middle of the two ways it was stretched.
  const fit: FitInk = { pts: ink.pts.map((p) => ({ ...p, x: p.x * kx, y: p.y * ky })), nib: ink.nib * Math.sqrt(kx * ky), marker: ink.marker };
  fitted.set(key, { w: s.w, h: s.h, fit });
  return fit;
}

/** Whether a drawing is a highlighter's. */
export const isMarker = (s: { ink?: unknown }): boolean => readInk(s.ink)?.marker === true;

// ------------------------------------------------------------------ the curve

/** A curve from the point before to `x, y`, bent toward its two handles. `p`: how hard the pen was pressed at its end. */
export interface Bend { ax: number; ay: number; bx: number; by: number; x: number; y: number; p?: number | undefined }

/** Where the line turns more sharply than this it has a corner, which stays one. */
const CORNER = Math.cos((80 * Math.PI) / 180);

/** The smooth line through the points: it passes through every one, keeps sharp corners, and never swings out beside a long straight part. */
export function bends(pts: readonly InkPt[]): Bend[] {
  const n = pts.length, out: Bend[] = [], gap: number[] = [], way: (Pt | null)[] = [];
  for (let i = 1; i < n; i++) gap.push(distance(pts[i - 1] as InkPt, pts[i] as InkPt));
  for (let i = 0; i < n; i++) {
    const a = pts[i - 1], b = pts[i] as InkPt, c = pts[i + 1], la = gap[i - 1] ?? 0, lb = gap[i] ?? 0;
    if (!a || !c || !la || !lb || ((b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y)) / (la * lb) < CORNER) { way.push(null); continue; }
    // Along the shorter side more than the longer one: the direction the pen had right there.
    const x = ((b.x - a.x) / la) * lb + ((c.x - b.x) / lb) * la, y = ((b.y - a.y) / la) * lb + ((c.y - b.y) / lb) * la, len = Math.hypot(x, y);
    way.push(len ? { x: x / len, y: y / len } : null);
  }
  for (let i = 1; i < n; i++) {
    const a = pts[i - 1] as InkPt, b = pts[i] as InkPt, from = way[i - 1], to = way[i], len = gap[i - 1] ?? 0;
    const near = Math.min(len, 2 * (gap[i - 2] ?? len)) / 3, far = Math.min(len, 2 * (gap[i] ?? len)) / 3;
    out.push({
      ax: a.x + (from ? from.x * near : 0), ay: a.y + (from ? from.y * near : 0),
      bx: b.x - (to ? to.x * far : 0), by: b.y - (to ? to.y * far : 0), x: b.x, y: b.y, p: b.p,
    });
  }
  return out;
}

/** The smooth line as short straight pieces, for a line whose width changes as it goes. */
export function flatten(pts: readonly InkPt[], nib: number): InkPt[] {
  const first = pts[0], out: InkPt[] = first ? [first] : [];
  let from = first;
  for (const b of bends(pts)) {
    if (!from) break;
    const n = Math.max(1, Math.min(12, Math.ceil(distance(from, b) / Math.max(1, nib * 0.6))));
    for (let i = 1; i <= n; i++) {
      const t = i / n, u = 1 - t, k0 = u * u * u, k1 = 3 * u * u * t, k2 = 3 * u * t * t, k3 = t * t * t;
      out.push({ x: k0 * from.x + k1 * b.ax + k2 * b.bx + k3 * b.x, y: k0 * from.y + k1 * b.ay + k2 * b.by + k3 * b.y, ...(b.p === undefined ? {} : { p: (from.p ?? b.p) * u + b.p * t }) });
    }
    from = b;
  }
  return out;
}

/** What a stroke is painted onto: a canvas path, or the letters of an SVG one. */
export interface Pen {
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  bezierCurveTo(ax: number, ay: number, bx: number, by: number, x: number, y: number): void;
  /** A whole circle, as a part of its own. */
  dot(x: number, y: number, r: number): void;
  closePath(): void;
}

/** Whether the line's width changes as it goes: it is then filled, and otherwise stroked. */
export const varies = (pts: readonly InkPt[]): boolean => pts[0]?.p !== undefined;

/** Traces the stroke: the line itself to be stroked `nib` wide or, where the width varies, the ink's own outline to be filled. */
export function trace(pen: Pen, { pts, nib }: Pick<FitInk, "pts" | "nib">): void {
  const first = pts[0];
  if (!first) return;
  if (!varies(pts)) {
    pen.moveTo(first.x, first.y);
    // A single touch is a dot: a line too short to see, whose round or square ends make it.
    if (pts.length === 1) { pen.lineTo(first.x + 0.01, first.y); return; }
    for (const b of bends(pts)) pen.bezierCurveTo(b.ax, b.ay, b.bx, b.by, b.x, b.y);
    return;
  }
  // A circle at every point and the band between each two, all the same way round: filled together, they never leave a hole where the
  // line crosses itself or turns within its own width, as one long outline would.
  let a: InkPt | undefined;
  for (const b of flatten(pts, nib)) {
    const rb = (nib / 2) * pressWidth(b.p);
    pen.dot(b.x, b.y, rb);
    if (a) {
      const ra = (nib / 2) * pressWidth(a.p), len = distance(a, b);
      if (len > Math.abs(ra - rb)) {
        const base = Math.atan2(b.y - a.y, b.x - a.x), lean = Math.acos((ra - rb) / len);
        const at = (c: Pt, r: number, t: number): [number, number] => [c.x + Math.cos(t) * r, c.y + Math.sin(t) * r];
        pen.moveTo(...at(a, ra, base - lean)); pen.lineTo(...at(b, rb, base - lean)); pen.lineTo(...at(b, rb, base + lean)); pen.lineTo(...at(a, ra, base + lean)); pen.closePath();
      }
    }
    a = b;
  }
}

// ------------------------------------------------------------------ where the ink is

/** How near `at` (from the shape's own corner) is to the ink itself, 0 on it. */
export function inkDistance(fit: FitInk, at: Pt): number {
  let best = Infinity, a = fit.pts[0];
  if (!a) return best;
  if (fit.pts.length === 1) best = distance(a, at) - (fit.nib / 2) * pressWidth(a.p);
  for (const b of fit.pts.slice(1)) { best = Math.min(best, toSegment(at, a, b) - (fit.nib / 2) * Math.max(pressWidth(a.p), pressWidth(b.p))); a = b; }
  return Math.max(0, best);
}

const crosses = (a: Pt, b: Pt, c: Pt, d: Pt): boolean => {
  const side = (p: Pt, q: Pt, r: Pt) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
};
const between = (a: Pt, b: Pt, c: Pt, d: Pt): number => (crosses(a, b, c, d) ? 0 : Math.min(toSegment(a, c, d), toSegment(b, c, d), toSegment(c, a, b), toSegment(d, a, b)));

/** Whether an eraser `r` round, pulled from `a` to `b`, touched the ink. */
export function touches({ pts, nib }: Pick<FitInk, "pts" | "nib">, a: Pt, b: Pt, r: number): boolean {
  let from = pts[0];
  if (!from) return false;
  if (pts.length === 1) return toSegment(from, a, b) <= r + nib / 2;
  for (const to of pts.slice(1)) { if (between(a, b, from, to) <= r + (nib / 2) * Math.max(pressWidth(from.p), pressWidth(to.p))) return true; from = to; }
  return false;
}

const mix = (a: InkPt, b: InkPt, t: number): InkPt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, ...(a.p === undefined || b.p === undefined ? {} : { p: a.p + (b.p - a.p) * t }) });

/** What is left of a stroke once an eraser `r` round was pulled over it from `a` to `b`: the same points when it was not touched, none when it is all gone. */
export function rubbed(pts: readonly InkPt[], nib: number, a: Pt, b: Pt, r: number): (readonly InkPt[])[] {
  if (!touches({ pts, nib }, a, b, r)) return [pts];
  if (pts.length === 1) return [];
  // Half the ink's width stays on the board at each cut, as its round end: the line itself ends that much sooner.
  const reach = r + nib / 2, gone = (p: Pt) => toSegment(p, a, b) < reach, out: InkPt[][] = [];
  let run: InkPt[] = [];
  const stop = () => { if (run.length > 1 && run.some((p) => distance(p, run[0] as InkPt) > nib * 0.1)) out.push(run); run = []; };
  /** Where between a kept point and a rubbed one the ink ends. */
  const edge = (keep: InkPt, lose: InkPt): InkPt => {
    let lo = 0, hi = 1;
    for (let i = 0; i < 12; i++) { const t = (lo + hi) / 2; if (gone(mix(keep, lose, t))) hi = t; else lo = t; }
    return mix(keep, lose, lo);
  };
  let was = pts[0] as InkPt, wasGone = gone(was);
  if (!wasGone) run.push(was);
  for (const to of pts.slice(1)) {
    const from = was, n = between(a, b, from, to) <= reach ? Math.min(200, Math.max(1, Math.ceil(distance(from, to) / Math.max(0.01, reach / 3)))) : 1;
    for (let i = 1; i <= n; i++) {
      const p = i === n ? to : mix(from, to, i / n), g = gone(p);
      if (!g) { if (wasGone) run.push(edge(p, was)); if (i === n) run.push(p); }
      else if (!wasGone) { run.push(edge(was, p)); stop(); }
      was = p; wasGone = g;
    }
  }
  stop();
  return out;
}

/** How long a line through these points is. */
export const lengthOf = (pts: readonly Pt[]): number => pts.reduce((sum, p, i) => sum + (i ? distance(pts[i - 1] as Pt, p) : 0), 0);
