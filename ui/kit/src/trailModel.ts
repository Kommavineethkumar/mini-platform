// Trail (Labs): work remembers every app it passed through (docs/design/trail.md). This is the pure part: the stops a
// hand-off between Canvas, Creative and Builder carries in its optional `trail` field, read strictly, and the small book an
// app keeps of the trail that came with each thing it made. No imports, so each app can test it without a host.
//
// A stop is `{ from, title, at, back? }`: the app, the name the work had there, when it left, and the view params that open
// it there again. A trail holds the stops before the sender (the sender is the hand-off's own `from`, `title`, `back`), at
// most TRAIL_MAX, the oldest dropped. Nothing about people travels: no names, ids or votes.

export type TrailApp = "canvas" | "creative" | "builder";
export const TRAIL_APPS: readonly TrailApp[] = ["canvas", "creative", "builder"];
export const TRAIL_APP_NAME: Readonly<Record<TrailApp, string>> = { canvas: "Canvas", creative: "Creative", builder: "Builder" };
/** The icon each app's hand-offs already use for it: Put on a board, Start a session about this, Make an app from this. */
export const TRAIL_APP_ICON: Readonly<Record<TrailApp, string>> = { canvas: "lay1", creative: "users", builder: "puzzle" };

/** At most this many earlier stops travel with a hand-off; the oldest go first. */
export const TRAIL_MAX = 6;
/** The hand-offs' own title limit. */
export const TRAIL_TITLE_MAX = 120;
/** How many stops of a sent trail are looked at, at most, before the newest TRAIL_MAX good ones are kept. */
const TRAIL_READ_MAX = 24;

export interface TrailStop {
  from: TrailApp;
  title: string;
  /** When the work left that app (ms). */
  at: number;
  /** The view params that open the work there again, as that app takes them; checked again by whoever reads them. */
  back?: Record<string, unknown>;
}

/** The receiving app's own rule for a `back` from each app: the params it would open, or undefined when it would not. */
export type TrailBackCheck = (from: TrailApp, back: unknown) => Record<string, unknown> | undefined;

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const line = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim();
const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
const isApp = (v: unknown): v is TrailApp => typeof v === "string" && (TRAIL_APPS as readonly string[]).includes(v);

/**
 * One stop, checked: a known app, a title (one line, cut to `titleMax`), a time, and a `back` the receiver's own rule takes.
 * Only those keys are kept. A stop with a `back` the rule refuses is refused whole: a chip that would open somewhere other
 * than where its app said is worse than no chip.
 */
export function readTrailStop(v: unknown, checkBack: TrailBackCheck, titleMax: number = TRAIL_TITLE_MAX): TrailStop | null {
  const s = rec(v);
  if (!s || !isApp(s.from) || typeof s.title !== "string" || typeof s.at !== "number" || !Number.isFinite(s.at) || s.at < 0) return null;
  const title = cut(line(s.title), titleMax);
  if (!title) return null;
  if (s.back === undefined) return { from: s.from, title, at: Math.round(s.at) };
  const back = checkBack(s.from, s.back);
  return back ? { from: s.from, title, at: Math.round(s.at), back } : null;
}

/** A sent trail, read strictly: anything but a list is no trail, bad stops are left out, and the newest TRAIL_MAX are kept. */
export function readTrail(v: unknown, checkBack: TrailBackCheck, titleMax: number = TRAIL_TITLE_MAX): TrailStop[] {
  if (!Array.isArray(v)) return [];
  return v.slice(-TRAIL_READ_MAX).map((s) => readTrailStop(s, checkBack, titleMax)).filter((s): s is TrailStop => s !== null).slice(-TRAIL_MAX);
}

/** The trail with one more stop at its end, the oldest dropped past TRAIL_MAX. */
export function extendTrail(trail: readonly TrailStop[], stop: TrailStop): TrailStop[] {
  return [...trail, stop].slice(-TRAIL_MAX);
}

/**
 * What a thing made from a hand-off keeps: the trail that came with it and the hand-off's own sender as the last stop. Read
 * from the hand-off's raw fields (the app has already checked them for the arrival itself). Null when the sender cannot be a
 * stop, which the app's own reading of the hand-off would already have refused.
 */
export function arrivedTrail(handoff: unknown, checkBack: TrailBackCheck, titleMax: number = TRAIL_TITLE_MAX): TrailStop[] | null {
  const h = rec(handoff);
  if (!h || !isApp(h.from) || typeof h.title !== "string" || typeof h.at !== "number" || !Number.isFinite(h.at) || h.at < 0) return null;
  const title = cut(line(h.title), titleMax);
  if (!title) return null;
  // A sender's back the rule does not take is left off its stop: the arrival itself is used without it today, too.
  const back = h.back === undefined ? undefined : checkBack(h.from, h.back);
  return extendTrail(readTrail(h.trail, checkBack, titleMax), { from: h.from, title, at: Math.round(h.at), ...(back ? { back } : {}) });
}

/** A hand-off's params with the trail added as its last key, or as they were when there is no trail to send. */
export function withTrail<P extends { handoff: object }>(params: P, trail: readonly TrailStop[] | null | undefined): P {
  if (!trail?.length) return params;
  return { ...params, handoff: { ...params.handoff, trail: trail.slice(-TRAIL_MAX).map((s) => ({ ...s, ...(s.back ? { back: { ...s.back } } : {}) })) } };
}

// ------------------------------------------------------------------ who sent a way back (Leave as one motion)

/**
 * The app a way back was opened from, and the place's name there, in words: what Leave as one motion lets a way back carry so
 * the app it opens can say "From Creative · Spring launch" as a hand-off's arrival does. It sits beside the way back's own view
 * params under one optional key, `from`, added only when the work is opened, never kept in a stop or a book. Words only: the app
 * and one line, cut short; nothing about people, no id, no link.
 */
export interface TrailFrom { app: TrailApp; place: string }
/** The key a way back carries it under. */
export const TRAIL_FROM_KEY = "from";
/** The place's name, at most: the arrival's line is one short line. */
export const TRAIL_FROM_PLACE_MAX = 80;
/** A place longer than this, before it is made one line, is not read at all: nobody's title is that long. */
const TRAIL_FROM_READ_MAX = 2000;

/**
 * The `from` a way back's view params carry, read strictly: a record with exactly `app` (a known app, other than `here`) and
 * `place` (words, made one line and cut to TRAIL_FROM_PLACE_MAX). Anything else (a missing, extra or wrong field, a string, an
 * empty or huge place) is no `from`, and the way back opens as before, without the moment.
 */
export function readTrailFrom(params: unknown, here?: TrailApp): TrailFrom | null {
  const p = rec(params);
  const f = p ? rec(p[TRAIL_FROM_KEY]) : null;
  if (!f) return null;
  const keys = Object.keys(f);
  if (keys.length !== 2 || !isApp(f.app) || f.app === here || typeof f.place !== "string" || f.place.length > TRAIL_FROM_READ_MAX) return null;
  const place = cut(line(f.place), TRAIL_FROM_PLACE_MAX);
  return place ? { app: f.app, place } : null;
}

/**
 * A way back's view params with `from` added as their last key, or as they were when there is no place to name. The params are
 * the receiver's own (read again there by its own rule); an app that does not know `from` opens them as before.
 */
export function withTrailFrom<P extends Record<string, unknown>>(params: P, app: TrailApp, place: string | null | undefined): P & { from?: TrailFrom } {
  const words = typeof place === "string" ? cut(line(place), TRAIL_FROM_PLACE_MAX) : "";
  if (!words) return params;
  return { ...params, [TRAIL_FROM_KEY]: { app, place: words } };
}

// ------------------------------------------------------------------ the book an app keeps

/** One thing an app made from a hand-off, by its own key (a session, a project, a board), and the trail it came with. */
export interface TrailEntry { key: string; trail: TrailStop[]; ids?: string[] }
export const TRAIL_BOOK_MAX = 40;
const KEY_MAX = 200, IDS_MAX = 40, ID_MAX = 80;

/** The book as stored, read strictly: well-formed entries only, each trail read again by the app's own rule, the newest last. */
export function readTrailBook(stored: unknown, checkBack: TrailBackCheck): TrailEntry[] {
  if (!Array.isArray(stored)) return [];
  const out: TrailEntry[] = [];
  for (const raw of stored.slice(-TRAIL_BOOK_MAX)) {
    const e = rec(raw);
    if (!e || typeof e.key !== "string" || !e.key || e.key.length > KEY_MAX) continue;
    const trail = readTrail(e.trail, checkBack);
    if (!trail.length) continue;
    const ids = Array.isArray(e.ids) ? e.ids.filter((i): i is string => typeof i === "string" && i.length > 0 && i.length <= ID_MAX).slice(0, IDS_MAX) : undefined;
    out.push({ key: e.key, trail, ...(ids?.length ? { ids } : {}) });
  }
  return out;
}

/** The book with this entry kept (replacing one with the same key), newest last, at most TRAIL_BOOK_MAX. */
export function keepTrail(book: readonly TrailEntry[], entry: TrailEntry): TrailEntry[] {
  return [...book.filter((e) => e.key !== entry.key), entry].slice(-TRAIL_BOOK_MAX);
}

/** The trail kept for this key, or an empty one. */
export const trailFor = (book: readonly TrailEntry[], key: string | null | undefined): TrailStop[] => (key ? book.find((e) => e.key === key)?.trail ?? [] : []);

// ------------------------------------------------------------------ who is there now (live Trail)

/**
 * Who is working at a stop right now, other than you: how many, and the presence hues (0-7) of at most three of them. Only a
 * count and colours, never names or ids: the hand-offs' privacy rule holds (docs/design/trail.md, "Who is there now").
 */
export interface TrailHere { count: number; hues: readonly number[] }
export const TRAIL_HERE_DOTS = 3;

/** Where a stop's people are, in words that finish "2 people are …". */
export const TRAIL_HERE_WHERE: Readonly<Record<TrailApp, string>> = { canvas: "on this board", creative: "in this session", builder: "in this app" };

/** The words for a stop's people: "1 person is in this session now", "3 people are on this board now". Empty for nobody. */
export function trailHereText(count: number, where = "there"): string {
  if (!Number.isFinite(count) || count < 1) return "";
  const n = Math.floor(count);
  return n === 1 ? `1 person is ${where} now` : `${n} people are ${where} now`;
}

/** The dots a stop shows: at most TRAIL_HERE_DOTS hues, each 0-7, and how many more there are ("+N"). */
export function trailHereDots(here: TrailHere | null | undefined): { hues: number[]; more: number } {
  if (!here || !Number.isFinite(here.count) || here.count < 1) return { hues: [], more: 0 };
  const count = Math.floor(here.count);
  const hues = here.hues.filter((h) => Number.isInteger(h) && h >= 0 && h <= 7).slice(0, Math.min(TRAIL_HERE_DOTS, count));
  // A provider that sent fewer hues than people still shows a dot per person, up to three, in the neutral hue.
  while (hues.length < Math.min(TRAIL_HERE_DOTS, count)) hues.push(-1);
  return { hues, more: count - hues.length };
}

/** Whether two answers would draw the same. */
export const sameHere = (a: TrailHere | null | undefined, b: TrailHere | null | undefined): boolean =>
  (a?.count ?? 0) === (b?.count ?? 0) && (a?.hues ?? []).join() === (b?.hues ?? []).join();

/** One stop's key for asking about it: its app and its way back. Null when it has no way back (nobody can be asked). */
export function trailStopKey(stop: Pick<TrailStop, "from" | "back">): string | null {
  if (!stop.back) return null;
  try { return `${stop.from}|${JSON.stringify(stop.back)}`; } catch { return null; }
}
