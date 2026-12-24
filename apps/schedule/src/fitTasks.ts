// "Fit my tasks" (Labs, `labsFitTasks`, off by default): where a list of tasks would go in the time a person really has. Pure:
// useFitTasks.ts keeps what was proposed, FitPanel.tsx and the grid draw it, and nothing is written until the person adds it.
//
// The rules, in the order they bind:
//  - weekdays, 8 AM to 6 PM (freeTime.ts), never before now, and never over an event that takes the person's time;
//  - a start on a quarter hour, and ten minutes between one block of task time and the next;
//  - at most four hours of task blocks on a day, the ones already there included;
//  - the task that is due first is placed first, and every task before its date. One whose date has passed takes the first open time;
//  - in one piece when it can be, else in two, neither under half an hour.
// What does not fit before its date is never put after it unasked: it comes back with the nearest time after, for the person to take.
import { openStretches, overlaps, quarterFrom, spacedTimes } from "./freeTime";
import { LIMITS, MINUTE, addDays, atMinute, dayFromKey, dayKey, startOfDay, type Span } from "./model";
import { askedNow, isTaskId } from "./about";
import { clean } from "./reminders";

/** The lengths a task can be given, in minutes, and the one it starts with. */
export const LENGTHS = [15, 30, 45, 60, 90, 120] as const;
export const DEFAULT_LENGTH = 60;
/** The most time of task blocks on one day, in minutes. */
export const DAY_MOST = 240;
/** The least time between two task blocks, in minutes. */
export const GAP = 10;
/** The shortest half of a task that is split, in minutes. */
export const PIECE_LEAST = 30;
const STEP = 15;
/** How many days ahead an open time is looked for. */
export const FIT_DAYS = 60;

export interface FitTask {
  id: string;
  /** `YYYY-MM-DD`; left out for a task with no date. */
  due?: string | undefined;
  /** The minute of that day it is due at, when the Board gave one. */
  dueMinute?: number | undefined;
  minutes: number;
  /** Never in two parts. */
  whole?: true | undefined;
}
/** One block of time for a task: the whole of it, or one of two parts. */
export interface Slot extends Span { taskId: string; part: 1 | 2; parts: 1 | 2 }
/** A task that does not fit before its date (or on the day asked for), and the nearest time after that; empty when there is none to offer. */
export interface Short { taskId: string; near: Slot[] }
export interface Fitted { placed: Slot[]; short: Short[] }

export interface FitAsk {
  tasks: FitTask[];
  /** What takes the person's time: events they are on and their Only me events, task blocks included. */
  busy: Span[];
  /** Task blocks that are there already: they count towards the day's four hours, and keep their ten minutes. */
  blocks: Span[];
  now: number;
  /** Look from this day on first (the week shown), when it is still ahead. */
  from?: number | undefined;
  /** Only on this day, whatever the dates of the tasks; a weekend day counts when it is asked for. */
  only?: number | undefined;
}

/** A length in whole quarter hours, between a quarter hour and a full day of task time. Anything else reads as the usual hour. */
export function lengthOf(minutes: unknown): number {
  if (typeof minutes !== "number" || !Number.isFinite(minutes) || minutes <= 0) return DEFAULT_LENGTH;
  return Math.min(DAY_MOST, Math.max(STEP, Math.ceil(minutes / STEP) * STEP));
}

/** The instant a task has to be done by: its minute of its day, or the end of the day. Null with no date. */
export function deadlineOf(t: Pick<FitTask, "due" | "dueMinute">): number | null {
  const day = t.due === undefined ? null : dayFromKey(t.due);
  return day === null ? null : t.dueMinute !== undefined ? atMinute(day, t.dueMinute) : addDays(day, 1);
}

/** The span of days that events have to be read for before anything is placed. */
export function fitRange(now: number, from: number): Span {
  const first = startOfDay(now);
  return { start: first, end: addDays(Math.max(first, startOfDay(from)), FIT_DAYS + 1) };
}

/** The time that is open, and what has been put into it so far. */
class Days {
  private readonly taken: Span[];
  private readonly used = new Map<string, number>();
  private readonly open = new Map<number, Span[]>();
  /** `asked`: days that were asked for by name, so a weekend counts there. */
  constructor(busy: Span[], blocks: Span[], private readonly now: number, private readonly asked: ReadonlySet<number>) {
    this.taken = [...busy];
    for (const b of blocks) this.put(b);
  }
  put(b: Span): void {
    this.taken.push({ start: b.start - GAP * MINUTE, end: b.end + GAP * MINUTE });
    const key = dayKey(b.start);
    this.used.set(key, (this.used.get(key) ?? 0) + (b.end - b.start));
    this.open.clear();
  }
  private stretches(day: number): Span[] {
    const known = this.open.get(day);
    if (known) return known;
    const fresh = openStretches(this.taken, day, Math.max(this.now, day), this.asked.has(day));
    this.open.set(day, fresh);
    return fresh;
  }
  /**
   * The first time of up to `length` (at least `least`) between `from` and `until`. It takes as much as the stretch, and what is
   * left of the day's four hours (`most`, in minutes), allow.
   */
  first(length: number, least: number, from: number, until: number, most = DAY_MOST): Span | null {
    const start = startOfDay(from);
    for (let i = 0; i <= FIT_DAYS; i++) {
      const day = addDays(start, i);
      if (day >= until) return null;
      const left = most * MINUTE - (this.used.get(dayKey(day)) ?? 0);
      if (left < least) continue;
      for (const s of this.stretches(day)) {
        const at = quarterFrom(Math.max(s.start, from));
        const room = Math.min(s.end, until) - at;
        // Whole when it fits; a part is whole quarter hours, so what follows it starts on one too.
        const size = room >= length && left >= length ? length : Math.floor(Math.min(room, left, length) / (STEP * MINUTE)) * STEP * MINUTE;
        if (size >= least) return { start: at, end: at + size };
      }
    }
    return null;
  }
  /** One piece in the window, or null. */
  whole(length: number, from: number, until: number): Span[] | null {
    const one = this.first(length, length, from, until);
    return one && [one];
  }
  /** Two pieces in the window, the first as long as its stretch allows, or null. */
  halves(length: number, from: number, until: number): Span[] | null {
    const least = PIECE_LEAST * MINUTE;
    if (length < 2 * least) return null;
    // A first piece in each stretch in turn, and shorter ones of it, until the rest has a place too.
    for (let at = from, tries = 0; tries < 64; tries++) {
      const a = this.first(length - least, least, at, until);
      if (!a) return null;
      for (let end = a.end; end - a.start >= least; end -= STEP * MINUTE) {
        const day = dayKey(a.start), used = this.used.get(day) ?? 0;
        this.used.set(day, used + (end - a.start));
        const b = this.first(length - (end - a.start), length - (end - a.start), end + GAP * MINUTE, until);
        this.used.set(day, used);
        if (b) return [{ start: a.start, end }, b];
      }
      // Nothing works from this stretch: on to what opens after it.
      const day = startOfDay(a.start);
      const s = this.stretches(day).find((x) => x.start <= a.start && x.end > a.start);
      at = Math.max(s ? s.end : a.end, a.end);
    }
    return null;
  }
}

const slots = (taskId: string, spans: Span[]): Slot[] =>
  spans.map((s, i) => ({ ...s, taskId, part: i === 0 ? 1 : 2, parts: spans.length > 1 ? 2 : 1 }));

/** A place for each task, and what has none before its date. The answer depends only on what is asked, never on the clock or the locale. */
export function fitTasks(o: FitAsk): Fitted {
  const only = o.only === undefined ? null : startOfDay(o.only);
  const days = new Days(o.busy, o.blocks, o.now, new Set(only === null ? [] : [only]));
  const ahead = Math.max(o.now, o.from ?? o.now);
  // Nothing past the days whose events were read: an open time there would only be one that is not known to be taken.
  const last = fitRange(o.now, Math.max(ahead, only ?? 0)).end;
  const horizon = (from: number) => Math.min(last, addDays(startOfDay(from), FIT_DAYS));
  const queue = o.tasks
    .map((t, order) => ({ t, order, by: deadlineOf(t) ?? Infinity }))
    .sort((a, b) => (a.by === b.by ? a.order - b.order : a.by - b.by));
  const placed: Slot[] = [];
  const left: { t: FitTask; after: number }[] = [];
  const put = (taskId: string, spans: Span[]): Slot[] => {
    for (const s of spans) days.put(s);
    return slots(taskId, spans);
  };
  const search = (length: number, windows: Span[], split = true): Span[] | null => {
    for (const w of windows) { const one = days.whole(length, w.start, w.end); if (one) return one; }
    if (split) for (const w of windows) { const two = days.halves(length, w.start, w.end); if (two) return two; }
    return null;
  };
  for (const { t, by } of queue) {
    const length = lengthOf(t.minutes) * MINUTE;
    // Past its date already: there is no "before" left to keep, so the first open time is the right one.
    const until = only !== null ? addDays(only, 1) : by > o.now ? by : Infinity;
    const window = (from: number): Span => ({ start: from, end: Math.min(until, horizon(from)) });
    // The week shown first; what has to be done before it, or finds no room in it, may still go into the days before.
    const windows = only !== null ? [window(Math.max(o.now, only))]
      : until > ahead && by > o.now && ahead > o.now ? [window(ahead), window(o.now)] : [window(o.now)];
    const found = search(length, windows, !t.whole);
    if (found) placed.push(...put(t.id, found));
    else left.push({ t, after: until });
  }
  // After everything that has a place: the nearest times that are left, each its own.
  const short = left.map(({ t, after }): Short => {
    const found = after < last ? search(lengthOf(t.minutes) * MINUTE, [{ start: Math.max(o.now, after), end: last }], !t.whole) : null;
    return { taskId: t.id, near: found ? put(t.id, found) : [] };
  });
  return { placed: placed.sort((a, b) => a.start - b.start || a.part - b.part), short };
}

/** Where to look for one block's place, the first window that holds all of it first. */
export interface Look {
  length: number;
  /** `own`: the day the block is on already. Its four hours are not counted again there, and a weekend is as good as any day. */
  windows: (Span & { own?: true })[];
}

/** An open time of exactly its length for each block, one after the other and never split. */
export function placeEach(o: { looks: Look[]; busy: Span[]; blocks: Span[]; now: number }): (Span | null)[] {
  const days = new Days(o.busy, o.blocks, o.now, new Set(o.looks.flatMap((l) => l.windows.flatMap((w) => (w.own ? [startOfDay(w.start)] : [])))));
  return o.looks.map(({ length, windows }) => {
    for (const w of windows) {
      const at = days.first(length, length, Math.max(o.now, w.start), w.end, w.own ? Infinity : DAY_MOST);
      if (at) { days.put(at); return at; }
    }
    return null;
  });
}

/** The next open time for each block, from now or from a later day on: where blocks that slipped go. */
export const nextOpen = (o: { lengths: number[]; busy: Span[]; blocks: Span[]; now: number; from?: number }): (Span | null)[] => {
  const start = Math.max(o.now, o.from ?? o.now);
  return placeEach({ ...o, looks: o.lengths.map((length) => ({ length, windows: [{ start, end: addDays(startOfDay(o.now), FIT_DAYS) }] })) });
};

/** How many other times a block is offered, and how many days are looked through for them. */
const OTHER_TIMES = 6, OTHER_DAYS = 28;
/** A few other open times for one block, around what is taken and ten minutes from the other blocks. Its own time now counts as taken. */
export function otherTimes(o: { at: Span; busy: Span[]; blocks: Span[]; from: number; now: number }): Span[] {
  const round = (s: Span): Span => ({ start: s.start - GAP * MINUTE, end: s.end + GAP * MINUTE });
  return spacedTimes({ busy: [...o.busy, o.at, ...o.blocks.map(round)], length: o.at.end - o.at.start, from: Math.max(startOfDay(o.now), o.from), now: o.now, days: OTHER_DAYS, most: OTHER_TIMES });
}

/** What a block put here by hand would lie over, or null: the grid lets a person do it, and says so. */
export const overWhat = <T extends Span>(at: Span, taken: T[]): T | null => taken.find((s) => overlaps(s, at)) ?? null;

// ------------------------------------------------------------------ tasks another app asks to place

/** What the Board sends: the tasks to place and, usually, the day. */
export interface AskedTask { id: string; title: string; minutes: number }
export interface AskedFit { day: number | null; tasks: AskedTask[] }
/** How many tasks one hand-off can hold. */
export const ASK_MOST = 20;
const ASK_CHARS = 40_000;

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
/**
 * `{ fit: JSON.stringify({ day?, tasks: [{ id, title, minutes }] }) }` in the view's parameters, or null when there is nothing in
 * it to place. It comes from another app: a field that is not what it should be is left out, never trusted. A day that has passed
 * reads as no day.
 */
export function readFitAsk(params: unknown, now: number): AskedFit | null {
  if (!isRecord(params) || typeof params.fit !== "string" || params.fit.length > ASK_CHARS) return null;
  // A restored window comes back with what it was opened with: an app that says when it asked is not obeyed twice (about.ts).
  if (params.at !== undefined && !askedNow(params.at, now)) return null;
  let v: unknown;
  try { v = JSON.parse(params.fit); } catch { return null; }
  if (!isRecord(v) || !Array.isArray(v.tasks)) return null;
  const seen = new Set<string>();
  const tasks: AskedTask[] = [];
  for (const x of v.tasks.slice(0, 200)) {
    if (tasks.length === ASK_MOST) break;
    if (!isRecord(x)) continue;
    const id = isTaskId(x.id) ? x.id : "", title = clean(x.title, LIMITS.title);
    if (!id || !title || seen.has(id)) continue;
    seen.add(id);
    tasks.push({ id, title, minutes: lengthOf(x.minutes) });
  }
  if (tasks.length === 0) return null;
  const day = typeof v.day === "string" ? dayFromKey(v.day) : null;
  const today = startOfDay(now);
  return { day: day !== null && day >= today && day <= addDays(today, 366) ? day : null, tasks };
}

// ------------------------------------------------------------------ remembered lengths

/** The `storage.kv` key the lengths a person chose are kept under, on this device only. */
export const LENGTHS_KEY = "schedule:fitLengths";
const LENGTHS_KEPT = 300;

/** What was remembered, newest last; anything that is not a task and a length is left out. */
export function parseLengths(v: unknown): Record<string, number> {
  if (!isRecord(v)) return {};
  return Object.fromEntries(Object.entries(v).filter((e): e is [string, number] => isTaskId(e[0]) && typeof e[1] === "number" && lengthOf(e[1]) === e[1]).slice(-LENGTHS_KEPT));
}

/** With one more choice, dropping the oldest when there are too many. */
export function withLength(was: Record<string, number>, taskId: string, minutes: number): Record<string, number> {
  const { [taskId]: _, ...rest } = was;
  return Object.fromEntries([...Object.entries(rest), [taskId, lengthOf(minutes)] as const].slice(-LENGTHS_KEPT));
}

