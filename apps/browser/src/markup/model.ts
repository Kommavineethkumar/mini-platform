// Mark up a page (Labs, `labsMarkup`): the marks and their rules. Pure: no DOM, no SDK. The live half is live.ts, the editor MarkupLayer.tsx.
//
// Every place is in the page's own CSS pixels, from the top left of the whole page. "What shows" and "Whole page" are two pictures of
// the same page, so a mark drawn on one is in the same spot on the other. A mark outside the picture, or outside the part kept with
// Cut, is not dropped: it is left out of what is shown, counted and sent, and is back when the picture is.

export interface Point { x: number; y: number }
export interface Rect { x: number; y: number; w: number; h: number }
export type Tool = "none" | "arrow" | "box" | "cover" | "cut";
export interface ArrowMark { id: string; kind: "arrow"; from: Point; to: Point; note: string }
export interface BoxMark { id: string; kind: "box"; rect: Rect; note: string }
/** `found`: the personal detail (words.ts) this cover was put over by "Cover personal details". One detail can take several covers. */
export interface CoverMark { id: string; kind: "cover"; rect: Rect; found?: string }
export type Mark = ArrowMark | BoxMark | CoverMark;
export type NotedMark = ArrowMark | BoxMark;
export interface Doc {
  marks: readonly Mark[];
  /** The part kept with Cut, or the whole picture. */
  cut: Rect | null;
  /** Personal details the person chose to show again: not offered a second time. */
  shown: readonly string[];
}
export const EMPTY_DOC: Doc = { marks: [], cut: null, shown: [] };

/** A drag shorter than this on both sides is a press, not a mark (screen pixels; callers divide by the scale). */
export const MIN_DRAG = 6;
/** The smallest box, cover or cut (page pixels). */
export const MIN_SIDE = 8;
export const NOTE_MAX = 600;

// ---------------------------------------------------------------- history

export interface History<T = Doc> { past: readonly T[]; now: T; next: readonly T[]; tag?: string }
export function startHistory(): History;
export function startHistory<T>(doc: T): History<T>;
export function startHistory(doc: unknown = EMPTY_DOC): History<unknown> { return { past: [], now: doc, next: [] }; }
const DEPTH = 200;
/** One step. Edits in a row with the same `tag` (typing in one remark, one drag, a run of arrow keys on one mark) are one step. */
export function edit<T>(h: History<T>, doc: T, tag?: string): History<T> {
  if (doc === h.now) return h;
  if (tag && tag === h.tag) return { past: h.past, now: doc, next: [], tag };
  return { past: [...h.past, h.now].slice(-DEPTH), now: doc, next: [], ...(tag ? { tag } : {}) };
}
export function undo<T>(h: History<T>): History<T> {
  const last = h.past.at(-1);
  return last !== undefined ? { past: h.past.slice(0, -1), now: last, next: [h.now, ...h.next] } : h;
}
export function redo<T>(h: History<T>): History<T> {
  const [first, ...rest] = h.next;
  return first !== undefined ? { past: [...h.past, h.now], now: first, next: rest } : h;
}

// ---------------------------------------------------------------- rectangles

export const clamp = (v: number, low: number, high: number): number => Math.min(Math.max(v, low), Math.max(low, high));
export const meet = (a: Rect, b: Rect): Rect | null => {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y), r = Math.min(a.x + a.w, b.x + b.w), t = Math.min(a.y + a.h, b.y + b.h);
  return r > x && t > y ? { x, y, w: r - x, h: t - y } : null;
};
export const within = (p: Point, r: Rect): boolean => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
export const clampPoint = (p: Point, r: Rect): Point => ({ x: clamp(p.x, r.x, r.x + r.w), y: clamp(p.y, r.y, r.y + r.h) });
export const rectOf = (a: Point, b: Point): Rect => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });

/** What of the picture is kept: all of it, or the cut part of it. */
export const keptArea = (picture: Rect, cut: Rect | null): Rect => (cut && meet(picture, cut)) || picture;

// ---------------------------------------------------------------- marks

export const isNoted = (m: Mark): m is NotedMark => m.kind !== "cover";
/** In the kept part: an arrow counts by what it points at, a box or a cover when some of it is there. */
export const inArea = (m: Mark, area: Rect): boolean => (m.kind === "arrow" ? within(m.to, area) : !!meet(m.rect, area));

export interface Numbered { n: number; mark: NotedMark }
/** The arrows and boxes in the picture with their numbers, in the order they were drawn. */
export const numbered = (doc: Doc, area: Rect): Numbered[] =>
  doc.marks.filter(isNoted).filter((m) => inArea(m, area)).map((mark, i) => ({ n: i + 1, mark }));
export const covers = (doc: Doc): CoverMark[] => doc.marks.filter((m): m is CoverMark => m.kind === "cover");
/** Arrows and boxes that exist but are outside this picture. */
export const outside = (doc: Doc, area: Rect): number => doc.marks.filter(isNoted).filter((m) => !inArea(m, area)).length;

export const addMarks = (doc: Doc, ...marks: Mark[]): Doc => ({ ...doc, marks: [...doc.marks, ...marks] });
export const replaceMark = (doc: Doc, mark: Mark): Doc => ({ ...doc, marks: doc.marks.map((m) => (m.id === mark.id ? mark : m)) });
export const setNote = (doc: Doc, id: string, note: string): Doc =>
  ({ ...doc, marks: doc.marks.map((m) => (m.id === id && isNoted(m) ? { ...m, note: note.slice(0, NOTE_MAX) } : m)) });
/** Take a mark away. A cover over a personal detail goes with the detail's other covers, and is not offered again. */
export function removeMark(doc: Doc, id: string): Doc {
  const gone = doc.marks.find((m) => m.id === id);
  if (!gone) return doc;
  const found = gone.kind === "cover" ? gone.found : undefined;
  if (!found) return { ...doc, marks: doc.marks.filter((m) => m !== gone) };
  return { ...doc, marks: doc.marks.filter((m) => !(m.kind === "cover" && m.found === found)), shown: [...new Set([...doc.shown, found])] };
}

/** Move a mark, whole, without leaving `area`. */
export function moveMark(m: Mark, dx: number, dy: number, area: Rect): Mark {
  if (m.kind === "arrow") {
    const x0 = Math.min(m.from.x, m.to.x), x1 = Math.max(m.from.x, m.to.x), y0 = Math.min(m.from.y, m.to.y), y1 = Math.max(m.from.y, m.to.y);
    const ax = clamp(dx, area.x - x0, area.x + area.w - x1), ay = clamp(dy, area.y - y0, area.y + area.h - y1);
    return { ...m, from: { x: m.from.x + ax, y: m.from.y + ay }, to: { x: m.to.x + ax, y: m.to.y + ay } };
  }
  const { rect: r } = m;
  return { ...m, rect: { ...r, x: clamp(r.x + dx, area.x, area.x + area.w - r.w), y: clamp(r.y + dy, area.y, area.y + area.h - r.h) } };
}

export type Handle = "from" | "to" | "nw" | "ne" | "sw" | "se";
export const handlesOf = (m: Mark): { at: Handle; x: number; y: number }[] => m.kind === "arrow"
  ? [{ at: "from", ...m.from }, { at: "to", ...m.to }]
  : [{ at: "nw", x: m.rect.x, y: m.rect.y }, { at: "ne", x: m.rect.x + m.rect.w, y: m.rect.y }, { at: "sw", x: m.rect.x, y: m.rect.y + m.rect.h }, { at: "se", x: m.rect.x + m.rect.w, y: m.rect.y + m.rect.h }];

/** Pull one handle to `p`. A box pulled past its other side turns over, and keeps a side one can still take hold of. */
export function pullHandle(m: Mark, at: Handle, p: Point, area: Rect): Mark {
  const q = clampPoint(p, area);
  if (m.kind === "arrow") return at === "from" ? { ...m, from: q } : at === "to" ? { ...m, to: q } : m;
  const r = m.rect;
  const fixed = { x: at === "nw" || at === "sw" ? r.x + r.w : r.x, y: at === "nw" || at === "ne" ? r.y + r.h : r.y };
  return { ...m, rect: atLeast(rectOf(fixed, q), area) };
}
const atLeast = (r: Rect, area: Rect): Rect => {
  const w = Math.max(r.w, MIN_SIDE), h = Math.max(r.h, MIN_SIDE);
  return { x: clamp(r.x, area.x, area.x + area.w - w), y: clamp(r.y, area.y, area.y + area.h - h), w, h };
};
/** Shift and an arrow key: a box's right or bottom side moves; an arrow's point does. */
export const resizeMark = (m: Mark, dx: number, dy: number, area: Rect): Mark =>
  m.kind === "arrow" ? pullHandle(m, "to", { x: m.to.x + dx, y: m.to.y + dy }, area)
    : pullHandle(m, "se", { x: Math.max(m.rect.x + MIN_SIDE, m.rect.x + m.rect.w + dx), y: Math.max(m.rect.y + MIN_SIDE, m.rect.y + m.rect.h + dy) }, area);

/**
 * The mark a drag from `a` to `b` makes, or null when it is too small to be one. A press with the arrow points at the place
 * pressed. `unit` is one screen pixel in page pixels.
 */
export function markFrom(tool: "arrow" | "box" | "cover", id: string, a: Point, b: Point, area: Rect, unit: number): Mark | null {
  const from = clampPoint(a, area), to = clampPoint(b, area), small = Math.hypot(to.x - from.x, to.y - from.y) < MIN_DRAG * unit;
  if (tool === "arrow") return { id, kind: "arrow", from: small ? tailFor(to, area, unit) : from, to, note: "" };
  const rect = rectOf(from, to);
  if (small || rect.w < MIN_DRAG * unit || rect.h < MIN_DRAG * unit) return null;
  return tool === "box" ? { id, kind: "box", rect: atLeast(rect, area), note: "" } : { id, kind: "cover", rect: atLeast(rect, area) };
}
/** Where an arrow that only has a point starts: up and to the left of it, or whichever side has the room. */
const tailFor = (to: Point, area: Rect, unit: number): Point => {
  const dx = 64 * unit, dy = 48 * unit;
  return clampPoint({ x: to.x - dx >= area.x ? to.x - dx : to.x + dx, y: to.y - dy >= area.y ? to.y - dy : to.y + dy }, area);
};
/** The mark Enter puts in the middle of what is on screen, for the keyboard to move and size. */
export function markInMiddle(tool: "arrow" | "box" | "cover", id: string, view: Rect, unit: number): Mark {
  const c = { x: view.x + view.w / 2, y: view.y + view.h / 2 };
  if (tool === "arrow") return { id, kind: "arrow", from: tailFor(c, view, unit), to: c, note: "" };
  const w = Math.min(view.w * .8, 180 * unit), h = Math.min(view.h * .8, 72 * unit), rect = { x: c.x - w / 2, y: c.y - h / 2, w, h };
  return tool === "box" ? { id, kind: "box", rect, note: "" } : { id, kind: "cover", rect };
}

// ---------------------------------------------------------------- how marks are drawn (the editor's SVG and the sent picture share this)

/** Sizes in drawn pixels. */
export const LINE = 3, HALO = 1.75, BADGE = 12, BADGE_TEXT = 13;

/** An arrow with its point exactly at `to`: where the line stops (inside the head) and the head's corners. `u`: one drawn pixel in page pixels. */
export function arrowShape(from: Point, to: Point, u: number): { end: Point; head: [Point, Point, Point] } {
  const len = Math.hypot(to.x - from.x, to.y - from.y) || 1, ux = (to.x - from.x) / len, uy = (to.y - from.y) / len;
  const long = Math.min(17 * u, len * .7), half = long * .5, bx = to.x - ux * long, by = to.y - uy * long;
  return { end: { x: to.x - ux * long * .8, y: to.y - uy * long * .8 }, head: [to, { x: bx - uy * half, y: by + ux * half }, { x: bx + uy * half, y: by - ux * half }] };
}

/** Where each number sits: on a box's top left corner or an arrow's start, always whole inside `area`, stepping aside from one already there. */
export function badgePlaces(list: readonly Numbered[], area: Rect, u: number): Map<string, Point> {
  const r = Math.min((BADGE + HALO) * u, area.w / 2, area.h / 2), out = new Map<string, Point>();
  const held = (p: Point): Point => ({ x: clamp(p.x, area.x + r, area.x + area.w - r), y: clamp(p.y, area.y + r, area.y + area.h - r) });
  for (const { mark } of list) {
    const want = held(mark.kind === "arrow" ? mark.from : { x: mark.rect.x, y: mark.rect.y });
    const free = (p: Point) => [...out.values()].every((q) => Math.hypot(p.x - q.x, p.y - q.y) >= r * 1.9);
    const step = r * 2;
    const spots = [want, { x: want.x + step, y: want.y }, { x: want.x, y: want.y + step }, { x: want.x - step, y: want.y }, { x: want.x, y: want.y - step }, { x: want.x + step, y: want.y + step }].map(held);
    out.set(mark.id, spots.find(free) ?? want);
  }
  return out;
}

/** How large the picture is drawn in a stage of `w` by `h`: all of it in sight, unless that makes it tiny (a long page): then its width fits and it scrolls. `tiny`: the share of that width below which it is. */
export function fitScale(area: Rect, w: number, h: number, most: number, tiny = .55): number {
  const across = Math.min(most, w / area.w), down = h / area.h;
  return Math.max(.05, down >= across * tiny ? Math.min(across, down) : across);
}

/** The whole output pixels a cover hides: rounded outwards and a little more, so no edge of what is under it is left mixed in. */
export function coverPixels(cover: Rect, area: Rect, scale: number): Rect | null {
  const m = meet(cover, area);
  if (!m) return null;
  const x = Math.floor((m.x - area.x) * scale) - 2, y = Math.floor((m.y - area.y) * scale) - 2;
  return { x, y, w: Math.ceil((m.x + m.w - area.x) * scale) + 2 - x, h: Math.ceil((m.y + m.h - area.y) * scale) + 2 - y };
}
