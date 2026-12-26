// A timeline (Labs, `labsBoardTime`): a frame that knows the days it covers (model.ts `BoxShape.timeline`), and nothing more. A thing on
// it is dated by where it stands. There is no second copy of a date anywhere, so a move is a new date, Undo puts the old one back,
// teammates see it as they see any move, and Schedule is told the same days (timelineDates.ts).
//
// Everything here is pure and counts in calendar days, never in moments: a day is a number of days since 1970, so no clock change and
// no time zone can move a thing to another date. Only `todayKey` asks a clock.
import { MONTHS, sayDate, sayDaysOf, SHORT_MONTHS, WEEKDAYS } from "@mini/sdk/days";
import { homeWeek } from "@mini/types/region";
import { dayNumber } from "@mini/sdk/dates";
import { isBox, isConnector, isOpaque, isPlaceholderBox, attached, type BoxShape, type Connector, type Doc, type DocOp, type End, type ParentId, type Shape, type ShapeId, type Tree } from "./model";

export type TimelineUnit = "day" | "week" | "month";
/**
 * The days a frame covers: `count` columns of a day, a week or a month each, the first one starting on `from`. `w` is how wide the frame
 * was when its columns were laid out. A build from before timelines makes the frame wider and leaves what stands on it where it is, and
 * by the frame's own width every one of those would then be on another day. One written without `w` goes by the frame's width.
 */
export interface Timeline { v: 1; from: string; by: TimelineUnit; count: number; w?: number }
export const COUNT_MAX = 60;

/** The band along the top that the dates stand in, in canvas units. What stands in it is not on a day. */
export const RULER = 64;
/** A column takes a sticky note of the usual size, with this much room at each side of it. */
export const COLUMN = 176;
export const MARGIN = 8;
/** The three lanes a new timeline has room for, a sticky note and its gap each. */
const LANE = 184, LANES = 3, LANE_GAP = 24;

const UNITS: ReadonlySet<unknown> = new Set<TimelineUnit>(["day", "week", "month"]);
const KEYS: ReadonlySet<string> = new Set(["by,count,from,v", "by,count,from,v,w"]);
/** The days a frame covers, read strictly: exactly `{ v, from, by, count }`, and `w` where it is known. Anything else is read as none, and the frame stands as a plain one. */
export function timelineOf(s: Shape | undefined): Timeline | undefined {
  if (s?.kind !== "frame" || (s as BoxShape).timeline === undefined) return undefined;
  const f = s as BoxShape, t = f.timeline as Timeline | null;
  if (!t || typeof t !== "object" || Array.isArray(t) || !KEYS.has(Object.keys(t).sort().join())) return undefined;
  if (t.w !== undefined && !(Number.isFinite(t.w) && t.w > 0)) return undefined;
  if (t.v !== 1 || !UNITS.has(t.by) || !Number.isInteger(t.count) || t.count < 1 || t.count > COUNT_MAX || !(f.w > 0)) return undefined;
  if (dayNumber(t.from) === null || (t.by === "month" && !t.from.endsWith("-01"))) return undefined;
  return t;
}

/** How wide all the columns are together: the frame's width, unless a build that knows no timelines changed that since. */
export const ruledWidth = (f: Pick<BoxShape, "w">, t: Timeline): number => t.w ?? f.w;

// ------------------------------------------------------------------ days

const DAY = 86_400_000;
export const dayKey = (n: number): string => new Date(n * DAY).toISOString().slice(0, 10);
const num = (day: string): number => dayNumber(day) ?? 0;
/** 0 for Sunday to 6 for Saturday. */
export const weekday = (n: number): number => (((n + 4) % 7) + 7) % 7;
export const plusDays = (day: string, n: number): string => dayKey(num(day) + n);
const plusMonths = (day: string, n: number): string => { const d = new Date(num(day) * DAY); return dayKey(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1) / DAY); };
/** The day it is here, on this device's own calendar. */
export const todayKey = (at = new Date()): string => `${String(at.getFullYear()).padStart(4, "0")}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;

/** Sunday where the calendars of this device start on it, Monday everywhere else: as Schedule has it (its locale.ts). */
export const weekStart = (): 0 | 1 => (homeWeek().first === 7 ? 0 : 1);
/** `day` moved back to the start of its week or month. */
export function startOf(by: TimelineUnit, day: string, week: 0 | 1 = 1): string {
  if (by === "month") return `${day.slice(0, 8)}01`;
  return by === "week" ? plusDays(day, -((weekday(num(day)) - week + 7) % 7)) : day;
}
/** The first day of column `i`; `i` may be one past the last. */
export const columnStart = (t: Timeline, i: number): string => (t.by === "month" ? plusMonths(t.from, i) : plusDays(t.from, t.by === "week" ? i * 7 : i));

/** One day, or several in a row, both ends included. */
export interface Days { day: string; until: string }
export const covers = (t: Timeline): Days => ({ day: t.from, until: plusDays(columnStart(t, t.count), -1) });

/** Columns in a row, both ends included. */
export interface Span { a: number; b: number }
export const spanDays = (t: Timeline, s: Span): Days => ({ day: columnStart(t, s.a), until: plusDays(columnStart(t, s.b + 1), -1) });
/** The column a day is in, or null when the timeline does not cover it. */
export function columnOf(t: Timeline, day: string): number | null {
  const n = num(day), first = num(t.from);
  if (n < first) return null;
  const a = new Date(first * DAY), b = new Date(n * DAY);
  const i = t.by === "month" ? (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth() : Math.floor((n - first) / (t.by === "week" ? 7 : 1));
  return i < t.count ? i : null;
}
/** The columns these days are in, or null when the timeline does not cover all of them. */
export function columnsFor(t: Timeline, d: Days): Span | null {
  const a = columnOf(t, d.day), b = columnOf(t, d.until);
  return a === null || b === null ? null : { a, b };
}
/** Where a day stands across the frame, 0 to 1, by its start: null when it is not covered. */
export function dayAt(t: Timeline, day: string): number | null {
  const i = columnOf(t, day);
  if (i === null) return null;
  const from = num(columnStart(t, i)), to = num(columnStart(t, i + 1));
  return (i + (num(day) - from) / (to - from)) / t.count;
}

// ------------------------------------------------------------------ where a thing stands, and what day that is

/** The columns that `x` to `x + w` covers by more than half of the column; for something narrower than that, the one its middle is in. */
export function columnsAt(t: Timeline, width: number, x: number, w: number): Span | null {
  const col = width / t.count, end = x + w;
  // How much of a column is covered counts to a hundredth of a unit: what is stored is whole units, and a column need not be.
  const half = (i: number) => Math.min(end, (i + 1) * col) - Math.max(x, i * col) > col / 2 + 0.01;
  let a = Math.max(0, Math.floor(x / col)), b = Math.min(t.count - 1, Math.floor(end / col));
  while (a <= b && !half(a)) a++;
  while (b >= a && !half(b)) b--;
  if (a <= b) return { a, b };
  const i = Math.floor((x + w / 2) / col);
  return i >= 0 && i < t.count ? { a: i, b: i } : null;
}

type Placeable = Pick<BoxShape, "kind" | "x" | "y" | "w" | "h" | "rot">;
/**
 * Whether a shape can have a date at all. Not a line, which joins things; not a kind this build cannot read; not a timeline in a
 * timeline, whose things have their own; not a node of a mind map, which stands where its map puts it. And not plain text: on a timeline that is a label, the name of a lane or a heading over a few
 * weeks, and a label told to Schedule as if it were due is worse than one more press on "Change shape".
 */
export const canHaveDate = (s: Shape | undefined): s is BoxShape => isBox(s) && s.kind !== "text" && !s.mind && timelineOf(s) === undefined;
/** The columns a thing stands in, for its place in the frame. None for one whose middle is in the ruler or outside the frame. */
export function spanOf(f: BoxShape, t: Timeline, s: Placeable): Span | null {
  const middle = s.y + s.h / 2;
  if (middle < rulerOf(f) || middle > f.h) return null;
  // A turned thing has no sides that stand on days: it is on the one its middle is over.
  const wide = ruledWidth(f, t);
  return s.rot ? columnsAt(t, wide, s.x + s.w / 2, 0) : columnsAt(t, wide, s.x, s.w);
}
/** The ruler of a very low frame gives way, so that there is always room under it. */
export const rulerOf = (f: Pick<BoxShape, "h">): number => Math.min(RULER, f.h / 3);

/** The timeline a shape is on: the frame that holds it, when that is one and the shape can have a date. */
export function timelineUnder(doc: Doc, tree: Tree, id: ShapeId): { id: ShapeId; frame: BoxShape; t: Timeline } | null {
  const p = tree.parents.get(id);
  if (!p || p === "root" || !canHaveDate(doc.get(id))) return null;
  const f = doc.get(p), t = timelineOf(f);
  return t ? { id: p, frame: f as BoxShape, t } : null;
}
/** The days a shape is on, or null when it is on none. */
export function daysOf(doc: Doc, tree: Tree, id: ShapeId): Days | null {
  const on = timelineUnder(doc, tree, id), span = on && spanOf(on.frame, on.t, doc.get(id) as BoxShape);
  return on && span ? spanDays(on.t, span) : null;
}

const marginOf = (col: number): number => Math.min(MARGIN, Math.round(col / 10));
/** The left side and the width that fill these columns, in whole units. */
function filling(f: Pick<BoxShape, "w">, t: Timeline, s: Span): { x: number; w: number } {
  const col = ruledWidth(f, t) / t.count, m = marginOf(col), x = Math.round(s.a * col + m);
  return { x, w: Math.max(1, Math.round((s.b + 1) * col - m) - x) };
}
/** One that fills its column but for its margins is `w` wide: a shape up to that size keeps its own. */
const roomIn = (f: Pick<BoxShape, "w">, t: Timeline): number => { const col = ruledWidth(f, t) / t.count; return col - 2 * marginOf(col); };

/**
 * One column's place for something `w` wide: from the column's left side while there is room for it, else on the column's middle. One so
 * wide that it would reach over the next column by more than half from there hangs over the end of the timeline, or becomes as wide as
 * the column, so that it is on this one and no other.
 */
function oneColumn(f: Pick<BoxShape, "w">, t: Timeline, i: number, w: number): { x: number; w: number } {
  const full = filling(f, t, { a: i, b: i });
  // A hair of rounding is no reason to stand off the line that every other thing stands on.
  if (w <= roomIn(f, t) + 1) return { x: full.x, w };
  for (const x of [Math.round(full.x + (full.w - w) / 2), full.x, full.x + full.w - w]) { const at = columnsAt(t, ruledWidth(f, t), x, w); if (at?.a === i && at.b === i) return { x, w }; }
  return full;
}

/**
 * Where a thing let go here settles: on the same days, straight on their columns. One no wider than a column goes to its left side and
 * keeps its size; one over several fills them; one a little wider than the only column it is in stands on its middle, or with `fit` (it
 * was resized, not moved) becomes as wide as the column. Up and down it stays where it was put, and a frame keeps the size it was given,
 * as what it holds does not go along with it.
 */
export function settle(f: BoxShape, t: Timeline, s: Placeable, fit = false): { x: number; w: number } | null {
  const span = spanOf(f, t, s);
  if (!span) return null;
  const full = filling(f, t, span);
  if (s.kind === "frame") {
    const at = fit ? null : columnsAt(t, ruledWidth(f, t), full.x, s.w);
    return { x: at?.a === span.a && at.b === span.b ? full.x : s.x, w: s.w };
  }
  if (s.rot) return { x: Math.round(((span.a + 0.5) * ruledWidth(f, t)) / t.count - s.w / 2), w: s.w };
  return span.b > span.a || (fit && s.w > full.w) ? full : oneColumn(f, t, span.a, s.w);
}

// ------------------------------------------------------------------ changes

type Patch = Partial<BoxShape>;
/**
 * `ops` with everything they put on a timeline settled on its columns (`settle`). `also` are shapes that were let go where they already
 * are, so that no op moves them.
 */
export function settleOps(doc: Doc, tree: Tree, ops: readonly DocOp[], also: readonly ShapeId[] = [], fit = false): DocOp[] {
  const one = (id: ShapeId, s: Shape | undefined, parent: ParentId | undefined): { x: number; w: number } | null => {
    if (!parent || parent === "root" || !canHaveDate(s)) return null;
    const f = doc.get(parent), t = timelineOf(f), to = t && !doc.get(id)?.locked ? settle(f as BoxShape, t, s, fit) : null;
    return to && (to.x !== s.x || to.w !== s.w) ? to : null;
  };
  let changed = false;
  const seen = new Set<ShapeId>(), out = ops.map((op): DocOp => {
    seen.add(op.id);
    if (op.op === "delete") return op;
    const s = op.op === "create" ? op.shape : ({ ...doc.get(op.id), ...op.patch } as Shape), to = one(op.id, s, op.op === "create" || (op.patch as Patch).parent ? s.parent?.id : tree.parents.get(op.id));
    if (!to) return op;
    changed = true;
    if (op.op === "create") return { ...op, shape: { ...op.shape, ...to } as Shape };
    return { ...op, patch: { ...op.patch, x: to.x, ...(to.w !== (s as BoxShape).w ? { w: to.w } : {}) } as Partial<Shape> };
  });
  for (const id of also) {
    if (seen.has(id)) continue;
    const s = doc.get(id), to = one(id, s, tree.parents.get(id));
    if (to) { changed = true; out.push({ op: "update", id, patch: { x: to.x, ...(to.w !== (s as BoxShape).w ? { w: to.w } : {}) } }); }
  }
  return changed ? out : (ops as DocOp[]);
}

/** A free end, or anything without sides on days, at the same part of a frame that is `k` times as wide. */
function movedAcross(s: Shape, k: number): Partial<Shape> | null {
  if (isConnector(s)) {
    const end = (e: End): End => (attached(e) ? e : { x: Math.round(e.x * k), y: e.y });
    const patch: Partial<Connector> = { ...(attached(s.from) ? {} : { from: end(s.from) }), ...(attached(s.to) ? {} : { to: end(s.to) }) };
    return patch.from || patch.to ? patch : null;
  }
  if (isOpaque(s)) return isPlaceholderBox(s) ? ({ x: Math.round((s.x as number) * k) } as unknown as Partial<Shape>) : null;
  const b = s as BoxShape;
  return { x: Math.round(b.rot ? (b.x + b.w / 2) * k - b.w / 2 : b.x * k) };
}

/** A timeline whose columns are laid out over `w`. */
export const ruledTo = (t: Timeline, w: number): Timeline => ({ ...t, w });

/**
 * What the things on a timeline become when it is made `to` wide: each stays on its days. One within a column keeps its size as long as
 * the column has room for it, one over several still fills them, and a label keeps its part of the way across.
 */
export function stretched(doc: Doc, tree: Tree, id: ShapeId, to: number): Map<ShapeId, Partial<Shape>> {
  const out = new Map<ShapeId, Partial<Shape>>(), f = doc.get(id) as BoxShape, t = timelineOf(f), next = { w: to };
  if (!t || !(to > 0) || to === f.w) return out;
  const k = to / ruledWidth(f, t), then = ruledTo(t, to), room = Math.floor(roomIn(next, then));
  for (const c of tree.children.get(id) ?? []) {
    const s = doc.get(c);
    if (!s) continue;
    const span = canHaveDate(s) && !s.rot ? spanOf(f, t, s) : null;
    if (!span) { const p = movedAcross(s, k); if (p) out.set(c, p); continue; }
    const b = s as BoxShape, was = filling(f, t, span), full = filling(next, then, span);
    if (span.b > span.a) {
      // How far each side stands off its columns goes along with them; off a settled side that is nothing.
      const x = Math.round(full.x + (b.x - was.x) * k);
      out.set(c, { x, w: Math.max(1, Math.round(full.x + full.w + (b.x + b.w - was.x - was.w) * k) - x) });
      continue;
    }
    const w = Math.max(1, Math.min(b.w, Math.max(room, Math.round(b.w * k)))), free = Math.max(0, full.w - w);
    const put = w > full.w + 1 ? oneColumn(next, then, span.a, w) : { x: Math.round(full.x + Math.min(free, Math.max(0, (b.x - was.x) * k))), w };
    out.set(c, { x: put.x, ...(put.w !== b.w ? { w: put.w } : {}) });
  }
  return out;
}
/**
 * `ops` with what stands on a timeline taken along wherever one of them changes its width, whatever changed it: a handle, a key or a
 * number typed in Inspect. The frame keeps the width its columns now have. A change that gives the frame its days brings its things along
 * itself.
 */
export function stretchOps(doc: Doc, tree: Tree, ops: readonly DocOp[]): DocOp[] {
  let out: DocOp[] | null = null;
  for (const op of ops) {
    if (op.op !== "update") continue;
    const w = (op.patch as Patch).w, f = doc.get(op.id), t = timelineOf(f);
    if (w === undefined || !(w > 0) || "timeline" in op.patch || !t || w === (f as BoxShape).w) continue;
    out ??= [...ops];
    out[ops.indexOf(op)] = { ...op, patch: { ...op.patch, timeline: ruledTo(t, w) } as Partial<Shape> };
    for (const [id, patch] of stretched(doc, tree, op.id, w)) {
      if (ops.some((o) => o.id === id)) continue;
      out.push({ op: "update", id, patch });
    }
  }
  return out ?? (ops as DocOp[]);
}

/** Put a thing on another day, for as many columns as it has now. Null when it would not all fit on the timeline. */
export function dateOps(doc: Doc, tree: Tree, id: ShapeId, day: string): DocOp[] | null {
  const on = timelineUnder(doc, tree, id), a = on && columnOf(on.t, day);
  if (!on || a === null) return null;
  const s = doc.get(id) as BoxShape, span = spanOf(on.frame, on.t, s), n = span ? span.b - span.a : 0;
  return a + n < on.t.count ? toColumn(on, id, s, { a, b: a + n }) : null;
}
/** One column earlier or later. Null when it is on no day or there is no column there. */
export function stepOps(doc: Doc, tree: Tree, id: ShapeId, by: -1 | 1): DocOp[] | null {
  const on = timelineUnder(doc, tree, id), s = doc.get(id) as BoxShape, span = on && spanOf(on.frame, on.t, s);
  if (!on || !span || span.a + by < 0 || span.b + by >= on.t.count) return null;
  return toColumn(on, id, s, { a: span.a + by, b: span.b + by });
}
function toColumn(on: { frame: BoxShape; t: Timeline }, id: ShapeId, s: BoxShape, to: Span): DocOp[] {
  const { frame: f, t } = on, full = filling(f, t, to), at = spanOf(f, t, s), ruler = rulerOf(f);
  // One in the ruler or under the frame comes down or up into it: only there does it have a date.
  const y = at ? s.y : Math.round(Math.min(Math.max(s.y, ruler + LANE_GAP), Math.max(ruler, f.h - s.h)));
  // As far as its columns went, so that what it holds stays whole.
  const by = at && s.kind === "frame" && at.b - at.a === to.b - to.a ? { x: Math.round(s.x + ((to.a - at.a) * ruledWidth(f, t)) / t.count), w: s.w } : null;
  const put = by ?? (s.rot ? { x: Math.round(full.x + (full.w - s.w) / 2), w: s.w } : to.b > to.a ? full : oneColumn(f, t, to.a, s.w));
  const patch: Patch = { ...(put.x !== s.x ? { x: put.x } : {}), ...(put.w !== s.w ? { w: put.w } : {}), ...(y !== s.y ? { y } : {}) };
  return Object.keys(patch).length ? [{ op: "update", id, patch }] : [];
}

/** How the three choices of the panel are stored. */
export const SHOWS = ["days", "weeks", "year"] as const;
export type Show = (typeof SHOWS)[number];
export const SHOW_LABEL: Record<Show, string> = { days: "2 weeks", weeks: "3 months", year: "A year" };
const SHOW: Record<Show, { by: TimelineUnit; count: number }> = { days: { by: "day", count: 14 }, weeks: { by: "week", count: 13 }, year: { by: "month", count: 12 } };
export const timelineFor = (show: Show, start: string, week: 0 | 1): Timeline => ({ v: 1, from: startOf(SHOW[show].by, start, week), ...SHOW[show] });
export const showOf = (t: Timeline): Show => (t.by === "day" ? "days" : t.by === "week" ? "weeks" : "year");

export const TIMELINE_NAME = "Timeline";
/** How large a new one is: a column for each of its days, weeks or months, and room for three rows of notes. */
export const sizeFor = (t: Timeline): { w: number; h: number } => ({ w: t.count * COLUMN, h: RULER + LANE_GAP + LANES * LANE });

/**
 * Give a timeline other days: every thing on it stays on the days it has, so what moves is where it stands. `left` is how many of them
 * the new days do not cover, and then nothing is changed.
 */
export function daysOps(doc: Doc, tree: Tree, id: ShapeId, days: Timeline): { ops: DocOp[]; left: number } {
  const f = doc.get(id) as BoxShape, t = timelineOf(f), next = t ? ruledTo(days, ruledWidth(f, t)) : days, ops: DocOp[] = [{ op: "update", id, patch: { timeline: next } }];
  let left = 0;
  if (!t) return { ops: [], left };
  for (const c of tree.children.get(id) ?? []) {
    const s = doc.get(c), span = canHaveDate(s) ? spanOf(f, t, s) : null;
    if (!span) continue;
    const to = columnsFor(next, spanDays(t, span));
    if (!to) left++; else ops.push(...toColumn({ frame: f, t: next }, c, s as BoxShape, to).map((op): DocOp => (op.op === "update" ? { op: "update", id: c, patch: { x: (s as BoxShape).x, ...op.patch } } : op)));
  }
  return { ops: left ? [] : ops, left };
}

/** The least a column is when a frame is made into a timeline: a date still stands in it. */
const NARROW = 48;
/**
 * Make a frame a timeline. A frame too narrow for its days grows as far as the board has room beside it (`free`, canvas units from its
 * left side), and what it holds goes across with it, so that it keeps its order and lands on the days it stands at. It is moved down
 * where the ruler needs its place.
 */
export function makeOps(doc: Doc, tree: Tree, id: ShapeId, days: Timeline, free = Infinity): DocOp[] {
  const f = doc.get(id);
  if (!isBox(f) || f.kind !== "frame") return [];
  const w = Math.round(Math.max(f.w, days.count * NARROW, Math.min(days.count * COLUMN, free))), t = ruledTo(days, w), k = w / f.w, kids = tree.children.get(id) ?? [];
  const boxes = kids.map((c) => doc.get(c)).filter(canHaveDate), top = Math.min(...boxes.map((s) => s.y)), down = boxes.length ? Math.max(0, Math.ceil(RULER + LANE_GAP / 2 - top)) : 0;
  const h = Math.max(f.h + down, RULER + LANE_GAP + LANE), frame: BoxShape = { ...f, w, h, timeline: t };
  const ops: DocOp[] = [{ op: "update", id, patch: { timeline: t, ...(w !== f.w ? { w } : {}), ...(h !== f.h ? { h } : {}) } }];
  for (const c of kids) {
    const s = doc.get(c);
    if (!s) continue;
    if (!canHaveDate(s)) {
      const across = movedAcross(s, k), lower = isConnector(s) ? lowered(s, across as Partial<Connector> | null, down) : down && "y" in s ? { ...across, y: (s.y as number) + down } : across;
      if (lower) ops.push({ op: "update", id: c, patch: lower as Partial<Shape> });
      continue;
    }
    // By its left side: a row of notes, one beside the other, becomes one that is spread over the days.
    const moved: BoxShape = { ...s, x: Math.min(w - s.w / 2, Math.round(s.x * k)), y: s.y + down }, at = settle(frame, t, moved) ?? { x: moved.x, w: moved.w };
    ops.push({ op: "update", id: c, patch: { x: at.x, y: moved.y, ...(at.w !== s.w ? { w: at.w } : {}) } });
  }
  return ops;
}
function lowered(c: Connector, across: Partial<Connector> | null, down: number): Partial<Connector> | null {
  const end = (e: End): End => (attached(e) ? e : { x: e.x, y: e.y + down }), at = { ...c, ...across };
  return across || (down && !(attached(c.from) && attached(c.to))) ? { from: end(at.from), to: end(at.to) } : null;
}

// ------------------------------------------------------------------ words

/** A day of the calendar as people write it where the person is: "14 Jan", "Jan 14". */
const said = (n: number, year?: string, weekday = false): string => { const d = new Date(n * DAY); return sayDate(d.getUTCDate(), SHORT_MONTHS[d.getUTCMonth()] ?? "", year, weekday ? WEEKDAYS[d.getUTCDay()]?.slice(0, 3) : undefined); };
const month = (n: number): string => MONTHS[new Date(n * DAY).getUTCMonth()] ?? "";
/**
 * "Thu 14 Jan", "12 to 16 Jan", "28 Jan to 3 Feb", or "Thu, Jan 14", "Jan 12 to 16", "Jan 28 to Feb 3", and "January", "January to
 * March", with the year when it is not this one.
 */
export function daysSaid({ day, until }: Days, today: string): string {
  const a = num(day), b = num(until), year = day.slice(0, 4), last = until.slice(0, 4), whole = day.endsWith("-01") && plusDays(until, 1).endsWith("-01");
  const one = year === last, end = one && year === today.slice(0, 4) ? undefined : last, start = one ? undefined : year;
  if (a === b) return said(a, end, true);
  if (whole) {
    const from = `${month(a)}${start ? ` ${start}` : ""}`, to = `${month(b)}${end ? ` ${end}` : ""}`;
    return one && month(a) === month(b) ? to : `${from} to ${to}`;
  }
  if (one && day.slice(5, 7) === until.slice(5, 7)) return sayDaysOf(Number(day.slice(8)), Number(until.slice(8)), SHORT_MONTHS[Number(day.slice(5, 7)) - 1] ?? "", end);
  return `${said(a, start)} to ${said(b, end)}`;
}
/** Where it is, for a sentence: "on Thu, Jan 14", "from Jan 12 to 16", "in January". */
export const daysPhrase = (d: Days, today: string): string => {
  const said = daysSaid(d, today);
  return d.day === d.until ? `on ${said}` : / to /.test(said) ? `from ${said}` : `in ${said}`;
};
/** For the shape's description: "On Thu, Jan 14." */
export const daysSentence = (d: Days, today: string): string => { const p = daysPhrase(d, today); return `${p.charAt(0).toUpperCase()}${p.slice(1)}.`; };
/** Why the days cannot be changed to these: `n` things would be left out. */
export const leftOut = (n: number): string => `${n === 1 ? "One thing stands" : `${n} things stand`} on days outside this range. Choose an earlier start or a longer time.`;
export const outside = (t: Timeline, today: string): string => `This timeline goes from ${daysSaid(covers(t), today)}.`;
