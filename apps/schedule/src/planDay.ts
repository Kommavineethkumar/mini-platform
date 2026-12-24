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
import { LIMITS, MINUTE, addDays, clock, dayFromKey, dayKey, isAbout, isWeekend, minuteOfDay, startOfDay, type Occurrence, type Person, type ScheduleEvent, type Span } from "./model";
import { doneColumnOf, dueMinuteOf, notesOverlays, type OpenTarget } from "./overlays";

export type ThingSource = "board" | "notes";

/** The app a task is from, which is also what its block says it is for (`about`, model.ts). */
export const BOARD = "dev.mini.teamboard";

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
      minutes: why === "going" ? GOING_MINUTES : TASK_MINUTES, open: { app: BOARD, view: "main", params: { task: id } } }];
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
 * planned block is still ahead is on the calendar already and is left out, and so is a task with time set aside for it from
 * Board or the River (`booked`, task ids). One whose block has passed is still open, so it comes back with the length it had.
 */
export function thingsFor(o: { board: unknown; notes: unknown; day: string; personal: boolean; before: readonly Before[]; booked?: ReadonlySet<string>; now: number }): Thing[] {
  const ahead = new Set([...(o.booked ?? [])].map((id) => `board:${id}`)), over = new Map<string, Before>();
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

/** What takes this person's time. `me` is null where every event is theirs (a local schedule). `out`: they said they are not coming. */
export const takenBy = (occurrences: Occurrence[], me: Person | null, out: (o: Occurrence) => boolean = () => false): Occurrence[] =>
  occurrences.filter((o) => !isWholeDay(o.value) && (me === null || takesTimeOf(o, me, me)) && !out(o));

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
    for (const [i, room] of rooms.entries()) {
      if (i < at || done) continue;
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
  for (const p of [...placed].reverse()) {
    const after = placed[placed.length - n];
    if (p.minutes > QUICK || (after && p.end !== after.start)) break;
    n++;
  }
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
  const free = freeIn(rooms) / MINUTE;
  const budget = Math.min(MOST, free - keptOpen(free));
  const rank = new Map(things.map((t, i) => [t.key, i]));
  // What is placed as one: a thing, or up to a block of quick ones.
  const units: Thing[][] = [];
  let bundle: Thing[] = [];
  for (const t of things) {
    if (t.minutes > QUICK || t.why === "timed") { units.push([t]); continue; }
    if (bundle.length === 0 || bundle.length >= BUNDLE) { bundle = []; units.push(bundle); }
    bundle.push(t);
  }
  const cut: Record<string, number> = {};
  const slots = rooms.map((room) => ({ room, units: [] as Thing[][] }));
  type Slot = (typeof slots)[number];
  const inOrder = (list: Thing[][]): Thing[] => {
    const first = (u: Thing[]) => rank.get(u[0]?.key ?? "") ?? 0;
    return [...list].sort((a, b) => first(a) - first(b)).flat();
  };
  /** The time a slot has left behind its last thing with these in it too; null when it cannot hold them. */
  const leftWith = (slot: Slot, unit: Thing[], inTime: boolean): number | null => {
    const list = inOrder([...slot.units, unit]);
    const { placed, over } = layOut(list, { order: list.map((t) => t.key), minutes: cut, from: {} }, [slot.room]);
    if (over.length > 0 || (inTime && placed.some((p) => unit.includes(p.thing) && isLate(p)))) return null;
    return slot.room.end - (placed[placed.length - 1]?.end ?? slot.room.first);
  };
  const holding = (unit: Thing[], inTime: boolean) => slots.flatMap((slot) => { const left = leftWith(slot, unit, inTime); return left === null ? [] : [{ slot, left }]; });
  let used = 0;
  const put = (unit: Thing[], minutes: number): boolean => {
    if (used + minutes > budget) return false;
    const timed = unit[0]?.why === "timed";
    const inTime = holding(unit, timed);
    const fits = inTime.length > 0 || !timed ? inTime : holding(unit, false);
    const first = fits[0];
    if (!first) return false;
    const best = timed || (minutes > 30 && minutes < 60) ? first
      : fits.reduce((a, b) => ((minutes >= 60 ? b.left > a.left : b.left < a.left) ? b : a), first);
    best.slot.units.push(unit);
    used += minutes;
    return true;
  };
  for (const unit of units) {
    const only = unit.length === 1 ? unit[0] : undefined;
    if (!only) {
      // As many of the quick ones as go in.
      for (let n = unit.length; n > 0 && !put(unit.slice(0, n), unit.slice(0, n).reduce((sum, t) => sum + t.minutes, 0)); n--);
      continue;
    }
    // A long thing is only cut short when the day has nowhere for all of it, not when other things have the place.
    if (put(unit, only.minutes) || (used > 0 && rooms.some((r) => r.end - r.first >= only.minutes * MINUTE))) continue;
    for (const m of [...LENGTHS].reverse()) {
      if (m < 30 || m >= only.minutes) continue;
      cut[only.key] = m;
      if (put(unit, m)) break;
      delete cut[only.key];
    }
  }
  // The first thing of a later part of the day stays there, although there may be room for it before.
  const from: Record<string, number> = {};
  for (const slot of slots.slice(1)) { const head = inOrder(slot.units)[0]; if (head) from[head.key] = slot.room.first; }
  return { order: slots.flatMap((slot) => inOrder(slot.units)).map((t) => t.key), minutes: cut, from };
}

// ------------------------------------------------------------------ what the person changes

const startOf = (laid: Laid, key: string): number | undefined => laid.placed.find((p) => p.thing.key === key)?.start;
const withFrom = (l: Layout, key: string, from: number | undefined): Layout["from"] => {
  const { [key]: _, ...rest } = l.from;
  return from === undefined ? rest : { ...rest, [key]: from };
};

export const without = (l: Layout, key: string): Layout => ({ ...l, order: l.order.filter((k) => k !== key), from: withFrom(l, key, undefined) });
/**
 * The layout with another length for one thing. It keeps its place in the order, unless that would push others off the day that
 * can stay when it goes elsewhere: then it goes where most of them stay, and stay at their time, nearest to where it was.
 */
export function withLength(things: readonly Thing[], l: Layout, rooms: readonly Room[], key: string, minutes: number): Layout {
  const was = layOut(things, l, rooms);
  const kept = (x: Layout): number => {
    const laid = layOut(things, x, rooms);
    return startOf(laid, key) === undefined ? 0 : laid.placed.length + was.placed.filter((p) => startOf(laid, p.thing.key) === p.start).length / 1000;
  };
  let best: Layout = { ...l, minutes: { ...l.minutes, [key]: minutes } }, most = kept(best);
  if (most >= was.placed.length) return best;
  const at = l.order.indexOf(key), rest = l.order.filter((k) => k !== key);
  for (const i of rest.map((_, n) => n + 1).concat(0).sort((a, b) => Math.abs(a - at) - Math.abs(b - at))) {
    const next: Layout = { ...best, order: [...rest.slice(0, i), key, ...rest.slice(i)], from: withFrom(l, key, undefined) };
    const n = kept(next);
    if (n > most) { best = next; most = n; }
  }
  return best;
}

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
    const next: Layout = { ...l, order: [...rest.slice(0, to), key, ...rest.slice(to)], from: withFrom(l, key, way === "earlier" ? was.placed[to]?.start : undefined) };
    if (moves(layOut(things, next, rooms))) return next;
  }
  return null;
}

// ------------------------------------------------------------------ the blocks a plan becomes

export interface PlanBlock extends Span { title: string; parts: [Placed, ...Placed[]] }

/** The events to write: one for each thing, and one for quick things that follow each other. */
export function blocksOf(placed: readonly Placed[]): PlanBlock[] {
  const out: PlanBlock[] = [];
  for (const p of placed) {
    const last = out[out.length - 1];
    if (last && last.end === p.start && last.parts[0].minutes <= QUICK && p.minutes <= QUICK) {
      last.parts.push(p);
      last.end = p.end;
      last.title = `${last.parts.length} quick things`;
    } else out.push({ start: p.start, end: p.end, title: p.thing.title, parts: [p] });
  }
  return out;
}

/**
 * The ordinary event a block becomes: build time, like the River's planned tasks, with nobody else on it. One for a single task
 * says which (`about`), as an event planned from Board does, so that Board shows the time too. Any other says it in its notes.
 */
export function planEvent(b: PlanBlock, me: Person): ScheduleEvent {
  const only = b.parts.length === 1 ? b.parts[0].thing : null;
  const about = only?.source === "board" ? { app: BOARD, task: only.id, title: only.title.slice(0, LIMITS.title) } : undefined;
  return { title: b.title, kind: "build", start: b.start, end: b.end, host: me, attendees: [],
    ...(isAbout(about) ? { about } : { notes: only ? `Planned from ${only.source === "board" ? "a Board task" : "a to-do in Notes"}.` : b.parts.map((p) => `- ${p.thing.title}`).join("\n") }) };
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
