// Draw together (Labs, `labsDraw`, off by default): people draw on cards, and sketch new cards, together.
//
// From stream 33 of the Creative work ("sketching") and the spirit of "Apps made together": you can see a room working.
// What is Mini's own here:
//   - Ink you can watch arrive. While someone draws, their stroke travels in presence and draws itself in on the card on
//     everyone's board, with a small nib in their colour and their name, so a quiet card becomes "Priya is drawing here".
//   - A pen that feels like a pen. Points are smoothed as they come in (streamline), a pen's pressure sets the width, a mouse
//     or finger gets a pressure from its speed (fast is thin, slow is full), and both ends taper. Wet ink settles for a beat.
//   - A sketch is a card in one move. Each lane offers "Sketch a card" where the add field is empty; while you sketch, the
//     lane shows everyone a faint card filling in with your strokes, and Add drops it in as a real card with your caption.
//   - Each person's strokes on a card live in their own entry (`ink:<card>:<who>`), so two people drawing on one card at
//     once never overwrite each other; deleting a card takes its ink with it, and Undo brings both back.
//
// Pure: no DOM, no collab. The view is InkLayer.tsx; the pad is InkPad.tsx.
import type { Person } from "./model";

/** Creative's own Labs switch, in its manifest (default off). */
export const INK_SETTING = "labsDraw";
/** The lab is on only when the setting is exactly `true`. */
export function inkLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[INK_SETTING] === true;
}

/** The key, inside presence `live`, under which this window shares the stroke it is drawing. */
export const INK_KEY = "creative.ink";

/** A sketch's own space: 1000 by 600 units (5:3), whatever size it is drawn at. */
export const INK_W = 1000;
export const INK_H = 600;

/** The inks a pen can draw in. Each is a theme colour, so a sketch reads in light and dark alike. */
export const INKS = ["graphite", "blue", "coral", "green", "pink"] as const;
export type InkColour = (typeof INKS)[number];
export const INK_NAME: Record<InkColour, string> = { graphite: "Pencil", blue: "Blue", coral: "Orange", green: "Green", pink: "Pink" };
export const isInkColour = (x: unknown): x is InkColour => typeof x === "string" && (INKS as readonly string[]).includes(x);

/** How thick a pen draws: 1 fine, 2 regular, 3 bold. A marker is always broad. */
export const WIDTHS = [1, 2, 3] as const;
export type InkWidth = (typeof WIDTHS)[number];
export const WIDTH_NAME: Record<InkWidth, string> = { 1: "Fine", 2: "Regular", 3: "Bold" };
const isWidth = (x: unknown): x is InkWidth => x === 1 || x === 2 || x === 3;

/**
 * One stroke, as kept: a short random key (to find it again across devices), its ink, how thick, whether it is a marker,
 * and its points flattened as x, y, pressure: whole numbers, x in 0..1000, y in 0..600, pressure 1..9.
 */
export interface Stroke { k: string; c: InkColour; w: InkWidth; m?: true; p: number[] }

/** Everything one person drew on one card. */
export interface Ink { t: "ink"; card: string; by: Person; at: number; strokes: Stroke[] }

/** The most points one stroke keeps: a long stroke is thinned to fit. */
export const STROKE_POINTS = 400;
/** The most strokes one person keeps on one card. */
export const STROKES_EACH = 60;
/** The most points one person keeps on one card, all strokes together, so the entry stays well inside the room's limit. */
export const POINTS_EACH = 2400;
/** The most strokes a card shows, everyone's together: past this the card is full and the pen says so. */
export const STROKES_PER_CARD = 240;
/** The largest an ink entry may be, as JSON. The room refuses entries past 32 KiB. */
export const INK_CHARS = 30_000;

const KEY = /^[a-z0-9]{6}$/;
const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isInt = (x: unknown, lo: number, hi: number): boolean => typeof x === "number" && Number.isInteger(x) && x >= lo && x <= hi;

/** A stroke read strictly: exactly its own fields, a known ink and width, and points in range. */
export function isStroke(s: unknown): s is Stroke {
  if (!isRecord(s) || typeof s.k !== "string" || !KEY.test(s.k) || !isInkColour(s.c) || !isWidth(s.w)) return false;
  if (s.m !== undefined && s.m !== true) return false;
  if (Object.keys(s).some((k) => k !== "k" && k !== "c" && k !== "w" && k !== "m" && k !== "p")) return false;
  const p = s.p;
  if (!Array.isArray(p) || p.length < 3 || p.length % 3 !== 0 || p.length > STROKE_POINTS * 3) return false;
  for (let i = 0; i < p.length; i += 3) if (!isInt(p[i], 0, INK_W) || !isInt(p[i + 1], 0, INK_H) || !isInt(p[i + 2], 1, 9)) return false;
  return true;
}

/** Why a value cannot be kept as ink, in words; null when it can. `by` and `at` are checked by the room's own rules. */
export function inkProblem(x: Record<string, unknown>): string | null {
  if (typeof x.card !== "string" || x.card.trim() === "" || x.card.length > 256) return "The drawing does not say which card it is on.";
  if (!Array.isArray(x.strokes) || x.strokes.length > STROKES_EACH || !x.strokes.every(isStroke)) return "The drawing cannot be read.";
  let points = 0;
  for (const s of x.strokes as Stroke[]) points += s.p.length / 3;
  if (points > POINTS_EACH) return "The drawing is too large to keep.";
  if (Object.keys(x).some((k) => k !== "t" && k !== "card" && k !== "by" && k !== "at" && k !== "strokes")) return "The drawing cannot be read.";
  try { if (JSON.stringify(x).length > INK_CHARS) return "The drawing is too large to keep."; } catch { return "The drawing cannot be read."; }
  return null;
}

/** A short, steady name for a person inside an entry id: the same person always gets the same one. */
export function whoKey(id: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36).padStart(7, "0");
}

/** Where one person's ink on one card is kept. */
export const inkId = (card: string, person: string): string => `ink:${card}:${whoKey(person)}`;
/** The start every ink entry of a card shares. */
export const inkPrefix = (card: string): string => `ink:${card}:`;

/** Whether an ink entry sits under its own id: the card and the person in the id are the ones in the value. */
export function inkIdProblem(id: string, value: { card: string; by: { id: string } }): string | null {
  return id === inkId(value.card, value.by.id) ? null : "A drawing has its own place on its card.";
}

/** A fresh stroke key. */
export function strokeKey(random: () => number = Math.random): string {
  let k = "";
  for (let i = 0; i < 6; i++) k += "abcdefghijklmnopqrstuvwxyz0123456789"[Math.floor(random() * 36)];
  return k;
}

// ---------------------------------------------------------------- what a card shows

/** One stroke on a card, with whose it is (for the hue, and for the eraser to know whose entry to write). */
export interface CardStroke { stroke: Stroke; by: Person; entry: string; at: number }

/**
 * Everyone's strokes on each card, oldest person's first and each person's in the order drawn; markers first so pens sit on
 * top of them, as on paper.
 */
export function strokesByCard(entries: Iterable<{ id: string; value: unknown }>): Map<string, CardStroke[]> {
  const byCard = new Map<string, { at: number; by: Person; entry: string; strokes: Stroke[] }[]>();
  for (const e of entries) {
    const v = e.value as Partial<Ink> | null;
    if (v?.t !== "ink" || typeof v.card !== "string" || !Array.isArray(v.strokes) || !v.by) continue;
    let list = byCard.get(v.card);
    if (!list) { list = []; byCard.set(v.card, list); }
    list.push({ at: v.at ?? 0, by: v.by, entry: e.id, strokes: v.strokes });
  }
  const out = new Map<string, CardStroke[]>();
  for (const [card, list] of byCard) {
    list.sort((a, b) => a.at - b.at || (a.entry < b.entry ? -1 : 1));
    const all: CardStroke[] = [];
    for (const l of list) for (const s of l.strokes) all.push({ stroke: s, by: l.by, entry: l.entry, at: l.at });
    const markers = all.filter((s) => s.stroke.m), pens = all.filter((s) => !s.stroke.m);
    out.set(card, [...markers, ...pens].slice(-STROKES_PER_CARD));
  }
  return out;
}

/** Who drew on a card, first names only, for its label: "Sketch by Priya", "Sketch by Priya and Sam", "Sketch by 4 people". */
export function inkLabel(strokes: readonly CardStroke[]): string {
  // Whoever started drawing on the card first is named first.
  const first = new Map<string, number>();
  for (const s of strokes) first.set(s.by.name, Math.min(first.get(s.by.name) ?? Infinity, s.at));
  const names = [...first].sort((a, b) => a[1] - b[1]).map(([n]) => n);
  if (names.length === 0) return "Sketch";
  if (names.length === 1) return `Sketch by ${names[0]}`;
  if (names.length === 2) return `Sketch by ${names[0]} and ${names[1]}`;
  return `Sketch by ${names.length} people`;
}

/** A first name, for the nib beside a live stroke. */
export const firstName = (name: string): string => name.trim().split(/\s+/)[0] ?? name;

// ---------------------------------------------------------------- the pen

export type Pt = [number, number, number];

/** How strongly the pen follows the pointer: 0 sticks to it, higher smooths more. A marker glides a little more. */
export const STREAMLINE = { pen: 0.42, marker: 0.55 } as const;
/** Points closer than this (sketch units) to the last kept one are not kept. */
export const MIN_STEP = 1.6;

/**
 * A pen's pressure from how fast it moves, for a mouse or a finger that report none: slow is full, fast is thin, eased so
 * the line breathes rather than jumps. `prev` is the last pressure (0..1), `speed` sketch units per millisecond.
 */
export function speedPressure(prev: number, speed: number): number {
  const target = Math.max(0.18, Math.min(1, 1 - speed / 3.2));
  return prev + (target - prev) * 0.3;
}

/** A pressure (0..1) as kept, 1..9. */
export const keepPressure = (p: number): number => Math.max(1, Math.min(9, Math.round(p * 8) + 1));

/** The next smoothed point: the last one moved part of the way toward where the pointer is now. */
export function follow(last: Pt | null, x: number, y: number, p: number, streamline: number): Pt {
  if (!last) return [x, y, p];
  const t = 1 - streamline;
  return [last[0] + (x - last[0]) * t, last[1] + (y - last[1]) * t, p];
}

/** Points kept to whole sketch units, in range. */
export function quantise(points: readonly Pt[]): number[] {
  const out: number[] = [];
  for (const [x, y, p] of points) out.push(Math.round(Math.max(0, Math.min(INK_W, x))), Math.round(Math.max(0, Math.min(INK_H, y))), keepPressure(p));
  return out;
}

/** Fewer points along the same line (Ramer-Douglas-Peucker on x and y), at most `max`: a long stroke is thinned further. */
export function simplify(flat: readonly number[], max = STROKE_POINTS): number[] {
  const n = flat.length / 3;
  if (n <= 2) return [...flat];
  let eps = 0.9;
  for (;;) {
    const keep = new Uint8Array(n);
    keep[0] = 1; keep[n - 1] = 1;
    const stack: [number, number][] = [[0, n - 1]];
    while (stack.length) {
      const [a, b] = stack.pop() as [number, number];
      const ax = flat[a * 3] as number, ay = flat[a * 3 + 1] as number, bx = flat[b * 3] as number, by = flat[b * 3 + 1] as number;
      let far = -1, farD = eps;
      for (let i = a + 1; i < b; i++) {
        const d = segDistance(flat[i * 3] as number, flat[i * 3 + 1] as number, ax, ay, bx, by);
        // A change of pressure counts as a corner too, so a swelling line keeps its shape.
        const dp = Math.abs((flat[i * 3 + 2] as number) - ((flat[a * 3 + 2] as number) + (flat[b * 3 + 2] as number)) / 2) * 0.6;
        if (d + dp > farD) { farD = d + dp; far = i; }
      }
      if (far >= 0) { keep[far] = 1; stack.push([a, far], [far, b]); }
    }
    const out: number[] = [];
    for (let i = 0; i < n; i++) if (keep[i]) out.push(flat[i * 3] as number, flat[i * 3 + 1] as number, flat[i * 3 + 2] as number);
    if (out.length / 3 <= max) return out;
    eps *= 1.6;
  }
}

/** The distance from a point to a line segment. */
export function segDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len));
  const x = ax + t * dx, y = ay + t * dy;
  return Math.hypot(px - x, py - y);
}

/** How wide a pen of this width is at full pressure, in sketch units. A marker is broad and even. */
export const penSize = (w: InkWidth): number => (w === 1 ? 5 : w === 2 ? 9 : 15);
export const MARKER_SIZE = 30;

const f = (n: number): string => (Math.round(n * 10) / 10).toString();

/**
 * A pen stroke as the outline of a filled shape: each point is pushed out both ways by half its width (pressure sets the
 * width), both ends taper, and the outline is drawn through the midpoints so it stays round. A single point is a dot.
 */
export function penPath(flat: readonly number[], w: InkWidth, live = false): string {
  const n = flat.length / 3;
  if (n === 0) return "";
  const size = penSize(w);
  const radiusAt = (i: number) => (size / 2) * (0.35 + 0.65 * (((flat[i * 3 + 2] as number) - 1) / 8));
  if (n === 1 || totalLength(flat) < 1.5) {
    const r = Math.max(1.2, radiusAt(0));
    const x = flat[0] as number, y = flat[1] as number;
    return `M${f(x - r)} ${f(y)}a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0Z`;
  }
  const length = totalLength(flat);
  const taper = Math.min(length * 0.22, size * 3.2);
  const left: [number, number][] = [], right: [number, number][] = [];
  let run = 0;
  for (let i = 0; i < n; i++) {
    const x = flat[i * 3] as number, y = flat[i * 3 + 1] as number;
    if (i > 0) run += Math.hypot(x - (flat[(i - 1) * 3] as number), y - (flat[(i - 1) * 3 + 1] as number));
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
    let nx = -((flat[b * 3 + 1] as number) - (flat[a * 3 + 1] as number)), ny = (flat[b * 3] as number) - (flat[a * 3] as number);
    const len = Math.hypot(nx, ny) || 1;
    nx /= len; ny /= len;
    // Both ends narrow over a short run; the end being drawn now stays full, so a live line doesn't look pinched.
    const start = taper > 0 ? Math.min(1, 0.25 + 0.75 * (run / taper)) : 1;
    const end = live || taper <= 0 ? 1 : Math.min(1, 0.25 + 0.75 * ((length - run) / taper));
    const r = Math.max(0.7, radiusAt(i) * Math.min(start, end));
    left.push([x + nx * r, y + ny * r]);
    right.push([x - nx * r, y - ny * r]);
  }
  const ring = [...left, ...right.reverse()];
  return smoothClosed(ring);
}

/** A marker stroke as a plain line through the midpoints (it is drawn with a broad round stroke, see the view). */
export function linePath(flat: readonly number[]): string {
  const n = flat.length / 3;
  if (n === 0) return "";
  const x0 = flat[0] as number, y0 = flat[1] as number;
  if (n === 1) return `M${f(x0)} ${f(y0)}L${f(x0 + 0.1)} ${f(y0)}`;
  let d = `M${f(x0)} ${f(y0)}`;
  for (let i = 1; i < n - 1; i++) {
    const x = flat[i * 3] as number, y = flat[i * 3 + 1] as number, nx = flat[(i + 1) * 3] as number, ny = flat[(i + 1) * 3 + 1] as number;
    d += `Q${f(x)} ${f(y)} ${f((x + nx) / 2)} ${f((y + ny) / 2)}`;
  }
  return `${d}L${f(flat[(n - 1) * 3] as number)} ${f(flat[(n - 1) * 3 + 1] as number)}`;
}

function smoothClosed(ring: readonly [number, number][]): string {
  const n = ring.length;
  const mid = (i: number): [number, number] => {
    const a = ring[i % n] as [number, number], b = ring[(i + 1) % n] as [number, number];
    return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  };
  const m0 = mid(0);
  let d = `M${f(m0[0])} ${f(m0[1])}`;
  for (let i = 1; i <= n; i++) {
    const p = ring[i % n] as [number, number], m = mid(i);
    d += `Q${f(p[0])} ${f(p[1])} ${f(m[0])} ${f(m[1])}`;
  }
  return `${d}Z`;
}

function totalLength(flat: readonly number[]): number {
  let l = 0;
  for (let i = 3; i < flat.length; i += 3) l += Math.hypot((flat[i] as number) - (flat[i - 3] as number), (flat[i + 1] as number) - (flat[i - 2] as number));
  return l;
}

const paths = new WeakMap<Stroke, string>();
/** A kept stroke's path, worked out once. */
export function strokePath(s: Stroke): string {
  let d = paths.get(s);
  if (d === undefined) { d = s.m ? linePath(s.p) : penPath(s.p, s.w); paths.set(s, d); }
  return d;
}

// ---------------------------------------------------------------- the eraser

/** How far the eraser reaches, in sketch units, beyond the stroke's own half-width. */
export const ERASER_REACH = 14;

/** Whether the eraser at (x, y) touches this stroke. */
export function touches(s: Stroke, x: number, y: number): boolean {
  const reach = ERASER_REACH + (s.m ? MARKER_SIZE : penSize(s.w)) / 2;
  const p = s.p;
  if (p.length === 3) return Math.hypot((p[0] as number) - x, (p[1] as number) - y) <= reach;
  for (let i = 3; i < p.length; i += 3) {
    if (segDistance(x, y, p[i - 3] as number, p[i - 2] as number, p[i] as number, p[i + 1] as number) <= reach) return true;
  }
  return false;
}

/**
 * The writes that take these strokes away: each person's entry is written again without them, or removed when nothing is
 * left. `current` reads an entry as it is now, so strokes added meanwhile are kept.
 */
export function eraseOps(erased: ReadonlyMap<string, ReadonlySet<string>>, current: (id: string) => Ink | undefined): { op: "set"; id: string; value: Ink }[] | { op: "del"; id: string }[] {
  const ops: ({ op: "set"; id: string; value: Ink } | { op: "del"; id: string })[] = [];
  for (const [entry, keys] of erased) {
    const ink = current(entry);
    if (!ink) continue;
    const strokes = ink.strokes.filter((s) => !keys.has(s.k));
    if (strokes.length === ink.strokes.length) continue;
    ops.push(strokes.length ? { op: "set", id: entry, value: { ...ink, strokes } } : { op: "del", id: entry });
  }
  return ops as { op: "set"; id: string; value: Ink }[];
}

/** Puts strokes back into an entry as it is now (Undo of an erase), in the order they were, leaving any already there. */
export function restoreStrokes(now: Ink | undefined, was: Ink): Ink {
  if (!now) return was;
  const have = new Set(now.strokes.map((s) => s.k));
  const back = was.strokes.filter((s) => !have.has(s.k));
  if (!back.length) return now;
  const order = new Map(was.strokes.map((s, i) => [s.k, i] as const));
  const strokes = [...now.strokes, ...back].sort((a, b) => (order.get(a.k) ?? Infinity) - (order.get(b.k) ?? Infinity));
  return { ...now, strokes: strokes.slice(-STROKES_EACH) };
}

/** One person's entry with one more stroke, dropping their oldest when it is full. Null when the stroke can't be kept. */
export function withStroke(now: Ink | undefined, card: string, by: Person, stroke: Stroke, at: number): Ink | null {
  if (!isStroke(stroke)) return null;
  const strokes = [...(now?.strokes ?? []), stroke];
  let points = 0;
  for (const s of strokes) points += s.p.length / 3;
  while (strokes.length > STROKES_EACH || points > POINTS_EACH) {
    const gone = strokes.shift();
    if (!gone) break;
    points -= gone.p.length / 3;
  }
  return { t: "ink", card, by, at: now?.at ?? at, strokes };
}

// ---------------------------------------------------------------- live strokes

/** The most points one presence update carries: enough to cover a throttled gap, small enough to stay cheap. */
export const LIVE_SEND = 64;
/** How long a finished live stroke stays drawn on other people's screens while the kept one arrives. */
export const LIVE_HOLD_MS = 1500;
/** How long a sketch that someone stopped sharing lingers, fading, before it goes. */
export const GHOST_FADE_MS = 700;

/**
 * What travels in presence while a person draws: where (`on`: a card id, or `new:<lane>:<pad>` for a card being sketched),
 * the stroke's number, the index of the first point carried, its ink, and the latest points. `done` is the number of strokes
 * finished on this pad so far: a reader drops a finished stroke's live copy once the kept one can have arrived.
 */
export interface LiveInk { on: string; s: number; from: number; c: InkColour; w: InkWidth; m?: true; pts: number[]; done: number }

const NEW_ON = /^new:([^:]{1,64}):([a-z0-9]{6})$/;
/** A new card being sketched in a lane: its lane and the pad's own key; null for a card id. */
export function newOn(on: string): { lane: string; pad: string } | null {
  const m = NEW_ON.exec(on);
  return m ? { lane: m[1] as string, pad: m[2] as string } : null;
}
export const newPadOn = (lane: string, pad: string): string => `new:${lane}:${pad}`;

/** A peer's live ink, when their presence carries a well-formed one. Points past the first bad one are left out. */
export function liveInk(live: unknown): LiveInk | null {
  const l = isRecord(live) ? live[INK_KEY] : undefined;
  if (!isRecord(l) || typeof l.on !== "string" || l.on.length > 300 || !Number.isInteger(l.s) || (l.s as number) < 0) return null;
  if (!Number.isInteger(l.from) || (l.from as number) < 0 || !isInkColour(l.c) || !isWidth(l.w) || !Array.isArray(l.pts)) return null;
  if (!Number.isInteger(l.done) || (l.done as number) < 0) return null;
  const pts: number[] = [];
  const raw = l.pts.slice(0, LIVE_SEND * 3);
  for (let i = 0; i + 2 < raw.length; i += 3) {
    if (!isInt(raw[i], 0, INK_W) || !isInt(raw[i + 1], 0, INK_H) || !isInt(raw[i + 2], 1, 9)) break;
    pts.push(raw[i] as number, raw[i + 1] as number, raw[i + 2] as number);
  }
  return { on: l.on, s: l.s as number, from: l.from as number, c: l.c, w: l.w, ...(l.m === true ? { m: true as const } : {}), pts, done: l.done as number };
}

/** A live stroke as this window has pieced it together. `ended` is when it finished here; absent while it is drawn. */
export interface LiveStroke { s: number; c: InkColour; w: InkWidth; m?: true; p: number[]; n: number; ended?: number }

/** One person's live drawing on one place, as this window sees it. */
export interface LiveDrawing { on: string; id: string; name: string; hue: number | null; strokes: LiveStroke[]; seen: number; gone?: number }

/**
 * Takes in what a person's presence says now. Points already seen are skipped, an older stroke number is ignored, and a
 * stroke that a newer one follows is marked finished. Returns whether anything changed.
 */
export function ingestInk(d: LiveDrawing, l: LiveInk, now: number): boolean {
  let fresh = false;
  d.seen = now;
  if (d.gone !== undefined) { delete d.gone; fresh = true; }
  for (const s of d.strokes) if (s.s < l.s && s.ended === undefined) { s.ended = now; fresh = true; }
  // A stroke whose number is at or under `done` is kept now: its live copy can go once the kept one can have arrived.
  for (const s of d.strokes) if (s.s < l.done && s.ended === undefined) { s.ended = now; fresh = true; }
  if (l.s < l.done) return fresh;
  let cur = d.strokes.find((s) => s.s === l.s);
  if (!cur) {
    if (!l.pts.length || d.strokes.some((s) => s.s > l.s)) return fresh;
    cur = { s: l.s, c: l.c, w: l.w, ...(l.m ? { m: true as const } : {}), p: [], n: -1 };
    d.strokes.push(cur);
  }
  for (let i = 0; i < l.pts.length / 3; i++) {
    const n = l.from + i;
    if (n <= cur.n) continue;
    cur.p.push(l.pts[i * 3] as number, l.pts[i * 3 + 1] as number, l.pts[i * 3 + 2] as number);
    cur.n = n;
    fresh = true;
  }
  return fresh;
}

/**
 * Drops live strokes whose kept copy has had time to arrive (on a card), keeping a new card's sketch whole while it is
 * drawn. Returns whether anything is still showing.
 */
export function pruneInk(d: LiveDrawing, now: number): boolean {
  const sketching = newOn(d.on) !== null;
  if (d.gone !== undefined) {
    if (now - d.gone >= GHOST_FADE_MS) d.strokes = [];
  } else if (!sketching) {
    d.strokes = d.strokes.filter((s) => s.ended === undefined || now - s.ended < LIVE_HOLD_MS);
  }
  return d.strokes.length > 0 || (sketching && d.gone === undefined);
}

/** The newest live point of a drawing, for the nib with the person's name; null when nothing is being drawn now. */
export function nibOf(d: LiveDrawing): { x: number; y: number } | null {
  if (d.gone !== undefined) return null;
  const cur = d.strokes[d.strokes.length - 1];
  if (!cur || cur.ended !== undefined || cur.p.length < 3) return null;
  return { x: cur.p[cur.p.length - 3] as number, y: cur.p[cur.p.length - 2] as number };
}

/** What a screen reader hears when someone starts drawing where this person is. */
export function drawingSaid(name: string, sketching: boolean, lane?: string): string {
  return sketching ? `${name} is sketching a card${lane ? ` in ${lane}` : ""}` : `${name} is drawing on a card`;
}
