// "Plan today in one pass" (Labs, `labsPlanDay`, off by default): the person's open things for a day, laid into the time that is
// really free on it. Pure: planSources.ts asks the apps, PlanDayDialog.tsx draws and PlanDayLine.tsx writes.
//
// The things are the person's own Board tasks (past their date, due that day, or under way) and the dated to-dos in their notes.
// The free time is the working day the Agenda and the other Labs use (8 AM to 6 PM), less what they host or are on, their Only
// me events, and what has already gone by. A plan never fills it all: a quarter stays open, and each thing is followed by a gap.
//
// What the person changes is kept as a list in the order of the day (`Layout`), and `layOut` says where each lands. Everything
// is worked out again from that list on every draw, so a meeting that arrives while the plan is open moves the plan, not itself.
import { STEP, openHours, quarterFrom, takesTimeOf } from "./freeTime";
import { MINUTE, addDays, clock, dayFromKey, dayKey, isWeekend, minuteOfDay, startOfDay, type Occurrence, type Person, type ScheduleEvent, type Span } from "./model";
import { doneColumnOf, dueMinuteOf, notesOverlays, type OpenTarget } from "./overlays";

export type ThingSource = "board" | "notes";

/** Something of the person's that is still to be done. */
export interface Thing {
  /** The same thing in every read, even when a line was added above it in its note. */
  key: string;
  source: ThingSource;
  /** The id its own app gives it. */
  id: string;
  title: string;
  /** What puts it on this day, in the order things are offered. */
  why: "timed" | "overdue" | "day" | "going";
  /** `YYYY-MM-DD`. */
  due?: string;
  /** The minute of its day it is due at, when the board says one. */
  at?: number;
  /** How long it gets unless the person says otherwise. */
  minutes: number;
  /** The day it was planned for before, when that time passed and it is still open. */
  carried?: string;
  open: OpenTarget;
}

/** The lengths a person can choose. */
export const LENGTHS = [15, 30, 45, 60, 90, 120] as const;
/** At most this long, a thing is quick: quick things next to each other share one block. */
const QUICK = 15;
const TASK_MINUTES = 45, GOING_MINUTES = 60;
/** At least this much after a thing or a meeting before the next begins (on the next quarter hour). */
const GAP = 5;
/** How many quick things one block holds. */
const BUNDLE = 4;
/** The most a plan starts out with, however open the day is. */
const MOST = 300;
/** An undated box from long ago is not today's: how many days back a note's to-do still counts. A board task always does. */
export const NOTES_BACK = 14;
/** How many things the plan shows; the rest stay where they are and are counted. */
export const THINGS_SHOWN = 12;

const RANK = { timed: 0, overdue: 1, day: 2, going: 3 } as const;

// ------------------------------------------------------------------ what there is to do

const rec = (x: unknown): Record<string, unknown> | null => (typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : null);
const str = (x: unknown): string => (typeof x === "string" ? x : "");

/** Columns after the first that by their name still hold work nobody has begun (the Board's own rule, its waiting.ts). */
const NOT_BEGUN = /^(?:to[ -]?do|planned|ready|next|up next|backlog|ideas?|queued?|later)$/i;

const whyOf = (due: string | undefined, at: number | undefined, day: string): Thing["why"] =>
  due === undefined || due > day ? "going" : due < day ? "overdue" : at !== undefined ? "timed" : "day";

/**
 * The open tasks in what `teamboard.tasks.list.v1` answers that belong to `day`: past their date, due on it, or under way. A
 * team board is asked for the person's own tasks; a `personal` one is read whole, since its cards are mostly theirs without
 * saying so, and only a bot's are left out (Focus reads the board the same way). `also` are tasks that count whatever their
 * date. Null when the answer does not have that shape.
 */
export function boardThings(answer: unknown, day: string, personal: boolean, also: ReadonlySet<string> = new Set()): Thing[] | null {
  const r = rec(answer);
  if (!r || !Array.isArray(r.tasks)) return null;
  const board = rec(r.board);
  const columns = (Array.isArray(board?.columns) ? board.columns : []).flatMap((c) => { const o = rec(c); return o && str(o.id) ? [{ id: str(o.id), name: str(o.name) }] : []; });
  // A board with a single column and no column named as done has no finished work to leave out.
  const done = columns.length > 1 || str(board?.doneColumn) ? doneColumnOf(board).id : "";
  let begun = columns.findIndex((c, i) => i > 0 && !NOT_BEGUN.test(c.name.trim()));
  if (begun < 0) begun = columns.length;
  const seen = new Set<string>();
  return r.tasks.flatMap((x): Thing[] => {
    const t = rec(x);
    const id = str(t?.id), title = str(t?.title).replace(/\s+/g, " ").trim();
    if (!t || !id || !title || seen.has(id)) return [];
    if (personal && /^(?:bot|agent):/.test(str(t.assignee))) return [];
    const at = columns.findIndex((c) => (str(t.columnId) ? c.id === str(t.columnId) : c.name === str(t.column)));
    if (at >= 0 && done !== "" && columns[at]?.id.toLowerCase() === done) return [];
    const written = /^(\d{4}-\d{2}-\d{2})/.exec(str(t.due))?.[1];
    const due = written && dayFromKey(written) !== null ? written : undefined;
    const minute = due ? dueMinuteOf(str(t.due)) : undefined;
    const key = `board:${id}`;
    const why = whyOf(due, minute, day);
    if (why === "going" && at < begun && !also.has(key)) return [];
    seen.add(id);
    return [{ key, source: "board", id, title: title.slice(0, 120), why, ...(due ? { due } : {}), ...(minute !== undefined ? { at: minute } : {}),
      minutes: why === "going" ? GOING_MINUTES : TASK_MINUTES, open: { app: "dev.mini.teamboard", view: "main", params: { task: id } } }];
  });
}

/** Notes numbers a to-do by its line, which moves as the note is written in: its note and its words name it instead. */
const noteKey = (open: OpenTarget, title: string): string => `notes:${open.params?.noteId ?? ""}:${title}`;
export const keyOf = (t: Pick<Thing, "source" | "id" | "title" | "open">): string => (t.source === "notes" ? noteKey(t.open, t.title) : `board:${t.id}`);

/** The dated to-dos of `notes.todos.dated.v1` due on `day` or in the two weeks before it. Null when the answer is not a list. */
export function notesThings(answer: unknown, day: string): Thing[] | null {
  const items = notesOverlays(answer), last = dayFromKey(day);
  if (!items || last === null) return null;
  const first = dayKey(addDays(last, -NOTES_BACK));
  const seen = new Set<string>();
  return items.flatMap((i): Thing[] => {
    const key = noteKey(i.open, i.title);
    if (i.day > day || i.day < first || seen.has(key)) return [];
    seen.add(key);
    return [{ key, source: "notes", id: i.id.slice("notes:".length), title: i.title, why: whyOf(i.day, undefined, day), due: i.day, minutes: QUICK, open: i.open }];
  });
}

/** What an earlier plan says of a thing: the day it was planned for, how long it had, and where its block is now, if it still is. */
export interface Before { key: string; day: string; minutes: number; block?: Span }

/**
 * What to plan on a day, in the order it is offered: due at a time, past its date, due that day, then under way. A thing whose
 * planned block is still ahead is on the calendar already and is left out. One whose block has passed is still open, so it
 * comes back with the length it had.
 */
export function thingsFor(o: { board: unknown; notes: unknown; day: string; personal: boolean; before: readonly Before[]; now: number }): Thing[] {
  const ahead = new Set<string>(), over = new Map<string, Before>();
  for (const b of o.before) {
    if (!b.block) continue;
    if (b.block.end > o.now) ahead.add(b.key);
    else if ((over.get(b.key)?.day ?? "") <= b.day) over.set(b.key, b);
  }
  const all = [...(boardThings(o.board, o.day, o.personal, new Set(over.keys())) ?? []), ...(notesThings(o.notes, o.day) ?? [])];
  return all
    .filter((t) => !ahead.has(t.key))
    .map((t, order) => {
      const was = over.get(t.key);
      const length = was && (LENGTHS as readonly number[]).includes(was.minutes) ? was.minutes : t.minutes;
      return { t: was ? { ...t, minutes: length, carried: was.day } : t, order };
    })
    .sort((a, b) => RANK[a.t.why] - RANK[b.t.why] || (a.t.due ?? "9").localeCompare(b.t.due ?? "9") || (a.t.at ?? 0) - (b.t.at ?? 0) || a.order - b.order)
    .map((x) => x.t);
}

// ------------------------------------------------------------------ the time there is

/** An open part of the day: things can start at `first`, a quarter hour with a moment to breathe after a meeting. */
export interface Room { first: number; end: number; /** What counts as free of it. */ free: number }

/** An entry from midnight to midnight is a note about the day (a birthday, a holiday), not a meeting that fills it. */
export const isWholeDay = (s: Span): boolean => minuteOfDay(s.start) === 0 && minuteOfDay(s.end) === 0;

/** What takes this person's time. `me` is null where every event is theirs (a local schedule). */
export const takenBy = (occurrences: Occurrence[], me: Person | null): Occurrence[] =>
  occurrences.filter((o) => !isWholeDay(o.value) && (me === null || takesTimeOf(o, me, me)));

/** The open parts of a day's working hours from now on, each long enough for something. */
export function roomsOf(taken: Span[], dayStart: number, now: number): Room[] {
  return openHours(taken, dayStart, Math.max(now, dayStart)).flatMap((s) => {
    const from = quarterFrom(s.start);
    const first = taken.some((b) => b.end === s.start) ? quarterFrom(s.start + GAP * MINUTE) : from;
    return s.end - first < STEP * MINUTE ? [] : [{ first, end: s.end, free: s.end - from }];
  });
}
export const freeIn = (rooms: readonly Room[]): number => rooms.reduce((sum, r) => sum + r.free, 0);

/** The next weekday after a day: on a Friday evening the day to plan is Monday. */
export function nextPlanDay(dayStart: number): number {
  let d = addDays(dayStart, 1);
  while (isWeekend(d)) d = addDays(d, 1);
  return d;
}
/** "today", "tomorrow", or the day's name: how a plan's day is called. */
export function dayName(day: number, now: number): string {
  const today = startOfDay(now);
  return day === today ? "today" : day === addDays(today, 1) ? "tomorrow" : new Date(day).toLocaleDateString(undefined, { weekday: "long" });
}

// ------------------------------------------------------------------ laying things out

export interface Placed extends Span { thing: Thing; minutes: number }
/** What the person has chosen so far: the things of the day in order, lengths they changed, and how early one may start. */
export interface Layout {
  order: readonly string[];
  minutes: Readonly<Record<string, number>>;
  from: Readonly<Record<string, number>>;
}
export interface Laid { placed: Placed[]; /** Chosen, but the day has no room for them any more. */ over: Thing[] }

const lengthIn = (l: Layout, t: Thing): number => l.minutes[t.key] ?? t.minutes;

/**
 * Where each thing lands: in order, each in the first place after the one before it that holds it, with a gap between. Quick
 * things in a row follow each other without one, since they become one block.
 */
export function layOut(things: readonly Thing[], l: Layout, rooms: readonly Room[]): Laid {
  const by = new Map(things.map((t) => [t.key, t]));
  const placed: Placed[] = [], over: Thing[] = [];
  let at = 0, next = rooms[0]?.first ?? 0;
  for (const key of l.order) {
    const thing = by.get(key);
    if (!thing) continue;
    const minutes = lengthIn(l, thing);
    const last = placed[placed.length - 1];
    let done = false;
    for (let i = at; i < rooms.length && !done; i++) {
      const room = rooms[i]!;
      const joins = i === at && last && last.minutes <= QUICK && minutes <= QUICK && sharing(placed) < BUNDLE;
      const start = Math.max(i === at && last ? (joins ? last.end : next) : room.first, l.from[key] ?? 0);
      const end = start + minutes * MINUTE;
      if (end > room.end) continue;
      placed.push({ thing, minutes, start, end });
      at = i; next = quarterFrom(end + GAP * MINUTE); done = true;
    }
    if (!done) over.push(thing);
  }
  return { placed, over };
}
/** How many quick things in a row end the list. */
function sharing(placed: readonly Placed[]): number {
  let n = 0;
  for (let i = placed.length - 1; i >= 0 && placed[i]!.minutes <= QUICK && (n === 0 || placed[i]!.end === placed[i + 1]!.start); i--) n++;
  return n;
}

/** How much of the free time a plan leaves alone: a quarter of it, and at least half an hour once there is an hour to share. */
const keptOpen = (free: number): number => (free < 60 ? 0 : Math.max(free < 120 ? 15 : 30, Math.round(free / 4 / STEP) * STEP));

/**
 * The plan to start from. In the order things are offered, each goes where it suits: an hour or more to the longest open part,
 * something short to the shortest that holds it, the rest to the earliest. Quick to-dos go together. One due at a time ends
 * before it when it can. When no open part holds something whole, it gets the longest time that fits, from half an hour. What
 * would eat into the time kept open is left for the person to tick.
 */
export function suggest(things: readonly Thing[], rooms: readonly Room[]): Layout {
  const budget = Math.min(MOST, freeIn(rooms) / MINUTE - keptOpen(freeIn(rooms) / MINUTE));
  const rank = new Map(things.map((t, i) => [t.key, i]));
  const units: Thing[][] = [];
  let bundle: Thing[] | null = null;
  for (const t of things) {
    if (t.minutes > QUICK || t.why === "timed") { units.push([t]); continue; }
    if (!bundle || bundle.length >= BUNDLE) units.push(bundle = []);
    bundle.push(t);
  }
  const cut: Record<string, number> = {};
  const long = (t: Thing): number => cut[t.key] ?? t.minutes;
  const bare = (list: readonly Thing[]): Layout => ({ order: list.map((t) => t.key), minutes: cut, from: {} });
  const slots: Thing[][][] = rooms.map(() => []);
  const inOrder = (slot: Thing[][]): Thing[] => [...slot].sort((a, b) => rank.get(a[0]!.key)! - rank.get(b[0]!.key)!).flat();
  let used = 0;
  for (const unit of units) {
    const timed = unit[0]!.why === "timed";
    const lands = (i: number, inTime: boolean): number | null => {
      const list = inOrder([...slots[i]!, unit]);
      const laid = layOut(list, bare(list), [rooms[i]!]);
      if (laid.over.length > 0 || (inTime && laid.placed.some((p) => unit.includes(p.thing) && isLate(p)))) return null;
      return rooms[i]!.end - laid.placed[laid.placed.length - 1]!.end;
    };
    const whole = used === 0 || !rooms.some((_, i) => lands(i, false) !== null);
    const shorter = unit.length === 1 && whole ? LENGTHS.filter((m) => m >= 30 && m < unit[0]!.minutes) : [];
    const next = (): void => { const m = shorter.pop(); if (m === undefined) { if (unit[0]) delete cut[unit[0].key]; unit.pop(); } else cut[unit[0]!.key] = m; };
    for (; unit.length > 0; next()) {
      const minutes = unit.reduce((sum, t) => sum + long(t), 0);
      if (used + minutes > budget) continue;
      const where = (inTime: boolean) => rooms.flatMap((_, i) => { const left = lands(i, inTime); return left === null ? [] : [{ i, left }]; });
      let fits = where(timed);
      if (timed && fits.length === 0) fits = where(false);
      const first = fits[0];
      if (!first) continue;
      const best = timed || (minutes > 30 && minutes < 60) ? first
        : fits.reduce((a, b) => ((minutes >= 60 ? b.left > a.left : b.left < a.left) ? b : a), first);
      slots[best.i]!.push([...unit]);
      used += minutes;
      break;
    }
  }
  // The first thing of a later part of the day stays there, although there may be room for it before.
  const from: Record<string, number> = {};
  slots.forEach((slot, i) => { const head = inOrder(slot)[0]; if (head && i > 0) from[head.key] = rooms[i]!.first; });
  return { order: slots.flatMap(inOrder).map((t) => t.key), minutes: cut, from };
}

// ------------------------------------------------------------------ what the person changes

const startOf = (laid: Laid, key: string): number | undefined => laid.placed.find((p) => p.thing.key === key)?.start;
const withFrom = (l: Layout, key: string, from: number | undefined): Layout["from"] => {
  const { [key]: _, ...rest } = l.from;
  return from === undefined ? rest : { ...rest, [key]: from };
};

export const without = (l: Layout, key: string): Layout => ({ ...l, order: l.order.filter((k) => k !== key), from: withFrom(l, key, undefined) });
export const withLength = (l: Layout, key: string, minutes: number): Layout => ({ ...l, minutes: { ...l.minutes, [key]: minutes } });

/**
 * The layout with one more thing in it, as late in the day as leaves every other one its place, and shorter when that is the
 * only way in. Null when there is no room for even a quarter of an hour of it.
 */
export function withThing(things: readonly Thing[], l: Layout, rooms: readonly Room[], key: string): Layout | null {
  const now = layOut(things, l, rooms).placed.length;
  // What no longer fits is not in the way of what the person asks for.
  const order = layOut(things, l, rooms).placed.map((p) => p.thing.key).filter((k) => k !== key);
  const thing = things.find((t) => t.key === key);
  if (!thing) return null;
  const own = lengthIn(l, thing);
  for (const minutes of [own, ...LENGTHS.filter((m) => m < own).reverse()]) {
    for (let i = order.length; i >= 0; i--) {
      const next: Layout = { order: [...order.slice(0, i), key, ...order.slice(i)], minutes: minutes === thing.minutes ? l.minutes : { ...l.minutes, [key]: minutes }, from: withFrom(l, key, undefined) };
      if (layOut(things, next, rooms).placed.length > now) return next;
    }
  }
  return null;
}

/**
 * One step earlier or later: about half an hour through open time while that moves nothing else, and past its neighbour when it
 * comes to one. Null when it cannot go further that way without pushing something off the day.
 */
export function shifted(things: readonly Thing[], l: Layout, rooms: readonly Room[], key: string, way: "earlier" | "later"): Layout | null {
  const was = layOut(things, l, rooms);
  const at = was.placed.findIndex((p) => p.thing.key === key);
  const here = was.placed[at];
  if (!here) return null;
  const order = was.placed.map((p) => p.thing.key);
  const moves = (next: Laid): boolean => {
    const start = startOf(next, key);
    return start !== undefined && next.placed.length === was.placed.length && (way === "earlier" ? start < here.start : start > here.start);
  };
  const others = (next: Laid): boolean => was.placed.every((p) => p === here || startOf(next, p.thing.key) === p.start);
  const beside = was.placed[at + (way === "earlier" ? -1 : 1)];
  const [first, end] = [rooms[0]?.first ?? 0, rooms[rooms.length - 1]?.end ?? 0];
  const steps: number[] = [];
  if (way === "earlier") for (let f = here.start - 30 * MINUTE; f > Math.max(first, beside?.start ?? 0) - 30 * MINUTE; f -= STEP * MINUTE) steps.push(f);
  else for (const f of [30, 15, ...Array.from({ length: 40 }, (_, i) => 45 + i * STEP)].map((m) => here.start + m * MINUTE)) if (f < Math.min(end, beside?.start ?? end)) steps.push(f);
  for (const f of steps) {
    const next: Layout = { ...l, order, from: withFrom(l, key, f) };
    const laid = layOut(things, next, rooms);
    if (moves(laid) && others(laid)) return next;
  }
  // Past its neighbour, or past a few of them when the place beyond the first is too short for it.
  const rest = order.filter((k) => k !== key);
  for (let to = way === "earlier" ? at - 1 : at + 1; to >= 0 && to < order.length; to += way === "earlier" ? -1 : 1) {
    const next: Layout = { ...l, order: [...rest.slice(0, to), key, ...rest.slice(to)], from: withFrom(l, key, way === "earlier" ? was.placed[to]!.start : undefined) };
    if (moves(layOut(things, next, rooms))) return next;
  }
  return null;
}

// ------------------------------------------------------------------ the blocks a plan becomes

export interface PlanBlock extends Span { title: string; parts: Placed[] }

/** The events to write: one for each thing, and one for quick things that follow each other. */
export function blocksOf(placed: readonly Placed[]): PlanBlock[] {
  const out: Placed[][] = [];
  for (const p of placed) {
    const last = out[out.length - 1], before = last?.[last.length - 1];
    if (last && before && before.end === p.start && before.minutes <= QUICK && p.minutes <= QUICK) last.push(p);
    else out.push([p]);
  }
  return out.map((parts) => ({ start: parts[0]!.start, end: parts[parts.length - 1]!.end, parts,
    title: parts.length === 1 ? parts[0]!.thing.title : `${parts.length} quick things` }));
}

const FROM: Record<ThingSource, string> = { board: "a Board task", notes: "a to-do in Notes" };

/** The ordinary event a block becomes: build time, like the River's planned tasks, with nobody else on it. */
export function planEvent(b: PlanBlock, me: Person): ScheduleEvent {
  const only = b.parts.length === 1 ? b.parts[0]!.thing : null;
  return { title: b.title, kind: "build", start: b.start, end: b.end, host: me, attendees: [],
    notes: only ? `Planned from ${FROM[only.source]}.` : b.parts.map((p) => `- ${p.thing.title}`).join("\n") };
}

/** An id that is the same for the same thing on the same day, so two windows that add one plan at once write one block. */
export function blockId(day: string, key: string, taken: (id: string) => boolean): string {
  let h = 0xcbf29ce484222325n;
  for (const c of new TextEncoder().encode(key)) h = BigInt.asUintN(64, (h ^ BigInt(c)) * 0x100000001b3n);
  const id = `plan-${day}-${h.toString(36)}`;
  let n = 1;
  while (taken(n === 1 ? id : `${id}-${n}`)) n++;
  return n === 1 ? id : `${id}-${n}`;
}

// ------------------------------------------------------------------ words

export const things = (n: number): string => `${n} ${n === 1 ? "thing" : "things"}`;
export const blocks = (n: number): string => `${n} ${n === 1 ? "block" : "blocks"}`;

/** Why a thing is here, for the line under its title. */
export function whySaid(t: Thing, now: number, hour12: boolean): string {
  const today = startOfDay(now);
  if (t.carried !== undefined) {
    const day = dayFromKey(t.carried) ?? today;
    return `Planned ${day === today ? "earlier today" : day === addDays(today, -1) ? "yesterday" : `on ${shortDay(day, now)}`}, still open`;
  }
  const due = t.due === undefined ? null : dayFromKey(t.due);
  if (due === null || t.why === "going") return "Under way";
  const name = dayName(due, now);
  if (due < today) return `Was due ${shortDay(due, now)}`;
  return `Due ${name}${t.at !== undefined ? ` at ${clock(due + t.at * MINUTE, hour12)}` : ""}`;
}
const shortDay = (day: number, now: number): string =>
  new Date(day).toLocaleDateString(undefined, { month: "short", day: "numeric", ...(new Date(day).getFullYear() !== new Date(now).getFullYear() ? { year: "numeric" } : {}) });

/** One due at a time that lands after it. */
export const isLate = (p: Placed): boolean => p.thing.why === "timed" && p.thing.at !== undefined && p.end > new Date(p.start).setHours(0, p.thing.at, 0, 0);
