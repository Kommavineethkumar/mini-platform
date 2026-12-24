// "Move the rest of the day" (Labs, `labsRestOfDay`, off by default): where what is left of today goes when the day has changed. A
// block went on longer than planned, was started late, or a meeting landed on it. Pure: useRestOfDay.ts keeps what the person
// chose, RestPanel.tsx and the grid draw it, and nothing is written until they press Move.
//
// What may move is the whole question here, so it is narrow:
//  - only an event this person alone sees, that is on once, on this day, with nobody else on it and no call. A meeting, anything on
//    a schedule others see, a series, an event from a calendar file and one this role cannot change are never offered at all;
//  - of those, time set aside for a task or a to-do, and time held for focus are taken along. Any other one ("Dentist") may be an
//    appointment somebody else keeps, and nothing in it says so: it stays unless the person ticks it.
//
// Where it goes, in the order the rules bind:
//  - never before now, never over anything that takes this person's time, and never cut in two;
//  - in the order it was planned in, each as long as it was, and only as far as it has to: a break is used up before the next
//    block is touched, and one that has to move keeps at most ten minutes of it;
//  - the order gives way only when something would otherwise not fit today: then a later block may take a gap one before it is too long for;
//  - within the working day, or before midnight for a block that was planned outside it.
// What has no place left today is named, and the person says once for all of it: the next open time from tomorrow, or as it is.
import { thingsOf } from "./about";
import { isHeld } from "./blocksList";
import { nextOpen, overWhat } from "./fitTasks";
import { overlaps, samePerson } from "./freeTime";
import { FOCUS_TITLE } from "./holdFocus";
import { workDay } from "./lengths";
import { MINUTE, addDays, dayKey, startOfDay, type Occurrence, type Person, type ScheduleEvent, type Span, type Stored } from "./model";

/** By how much later, in minutes, or everything again from now. */
export const LATER = [15, 30, 45, 60] as const;
export type Later = (typeof LATER)[number] | "now";
export const DEFAULT_LATER = 30;
/** What stays of the break before a block that has to move, in minutes; a shorter one stays as it is. */
export const BREAK_LEAST = 10;
/** Times this file finds are on five minutes: "11:10" and not "11:07". */
const STEP = 5 * MINUTE;
/** Focus has to go on this much past a time before the plan counts as changed. */
const CLOSE = MINUTE;

const fiveFrom = (ts: number): number => Math.ceil(ts / STEP) * STEP;
const lengthOf = (s: Span): number => s.end - s.start;

/** `task`: set aside for a task or a to-do. `held`: Hold focus time made it. `own`: any other event that is the person's alone. */
export type MineKind = "task" | "held" | "own";
export interface Mine extends Span { id: string; title: string; kind: MineKind; private: boolean }

/** Whether an event covers this whole day: it says something about the day, and is not at a time in it. */
export const coversDay = (s: Span, day: number): boolean => s.start <= day && s.end >= addDays(day, 1);

/** "Focus time" as "Block out my week" makes it for one week (weekBlocks.ts): Mini's own name and kind for it, and nothing written on it. */
const isFocus = (e: ScheduleEvent): boolean => e.title === FOCUS_TITLE && e.kind === "build" && !e.notes && !e.about;

/** What an event is here, or null for one that never moves. `allMine`: a schedule of this person's alone, where only the event itself says whether others are on it. */
export function mineKind(s: Stored, allMine: boolean, me: Person): MineKind | null {
  const e = s.value;
  if (!(s.private || allMine) || s.readOnly || (e.repeat ?? "none") !== "none") return null;
  if (e.link || e.live || e.attendees.some((p) => !samePerson(p, e.host))) return null;
  // From a calendar file (ics.ts): its own calendar says when it is, and importing that again would not find it here.
  if (s.id.startsWith("ics-")) return null;
  if (thingsOf(e).length > 0) return "task";
  if (isHeld(e) || isFocus(e)) return "held";
  return samePerson(e.host, me) ? "own" : null;
}

/** The person's own events that start today, and one from last night that is still on; soonest first. */
export function mineToday(stored: Stored[], o: { allMine: boolean; me: Person; now: number }): Mine[] {
  const day = startOfDay(o.now), next = addDays(day, 1);
  return stored.flatMap((s): Mine[] => {
    const { start, end, title } = s.value;
    if (start >= next || end <= day || (start < day && end <= o.now) || coversDay(s.value, day)) return [];
    const kind = mineKind(s, o.allMine, o.me);
    return kind ? [{ id: s.id, title, start, end, kind, private: s.private }] : [];
  }).sort((a, b) => a.start - b.start || a.end - b.end || (a.id < b.id ? -1 : 1));
}

/** Something that stays where it is. */
export interface Fixed extends Span { id: string; title: string }

/** What takes this person's time today and is not one of `moving`. An event of the whole day is not in the way of anything at a time in it. */
export function fixedToday(taken: Occurrence[], moving: ReadonlySet<string>, now: number): Fixed[] {
  const day = startOfDay(now), next = addDays(day, 1);
  return taken.filter((o) => o.value.end > day && o.value.start < next && !coversDay(o.value, day) && !moving.has(o.eventId))
    .map((o) => ({ id: o.id, title: o.value.title, start: o.value.start, end: o.value.end })).sort((a, b) => a.start - b.start || a.end - b.end);
}

// ------------------------------------------------------------------ where everything goes

export interface Placed {
  block: Mine;
  /** Where it goes today: its own time when it stays. Null when there is no room left for it today. */
  to: Span | null;
  /** It is on now and goes on for longer: its start is not changed. */
  goesOn?: true;
  /** It is on now, and this is why it cannot go on for as long as asked. `open`: the minutes left open after that, to finish in. */
  stops?: { for: string; open: number };
  /** It goes before this one, which was planned first: it fits in the time that one is too long for. */
  before?: string;
}

export interface LayAsk {
  /** What moves, in the order of the day. Blocks that have passed may be among them. */
  blocks: Mine[];
  fixed: Fixed[];
  now: number;
  later: Later;
  /** The block the person is on, though its time may be over: Focus says so. Null: they are on something that is not a block, so none is on. Left out, the clock says it. */
  on?: string | null | undefined;
}

/** How late a block may end: the end of the working day, or of the day itself for one that was planned past it. */
const latest = (b: Span, day: number): number => { const { to } = workDay(day); return b.end <= to ? to : addDays(day, 1); };

/** The first time of this length from `from`, over nothing that stays, or null when it would end after `until`. */
function firstFree(from: number, length: number, fixed: Fixed[], until: number): Span | null {
  let start = from;
  for (const f of fixed) if (overlaps(f, { start, end: start + length })) start = fiveFrom(Math.max(start, f.end));
  return start + length <= until ? { start, end: start + length } : null;
}

/** Where `minutes` of open time that begin at `from` are used up, over what stays. */
function usedUp(from: number, length: number, fixed: Fixed[]): number {
  let at = from, left = length;
  for (const f of fixed) {
    if (f.end <= at) continue;
    if (f.start - at >= left) break;
    left -= Math.max(0, f.start - at);
    at = Math.max(at, f.end);
  }
  return at + left;
}

/** The block that is on: the one Focus names, else the last one that began and is not over. */
export function onNow(blocks: Mine[], now: number, on?: string | null): Mine | undefined {
  if (on !== undefined) return on === null ? undefined : blocks.find((b) => b.id === on);
  return blocks.filter((b) => b.start <= now && b.end > now).pop();
}

/** How many have no room today. */
const left = (all: Placed[]): number => all.filter((p) => p.to === null).length;

/** The rest of the day, later. What it was before, and what must not move, are only read. */
export function layOut(o: LayAsk): Placed[] {
  const inOrder = place(o, false);
  if (left(inOrder) === 0) return inOrder;
  const filled = place(o, true);
  return left(filled) < left(inOrder) ? filled : inOrder;
}

function place({ blocks, fixed, now, later, on: named }: LayAsk, fill: boolean): Placed[] {
  const day = startOfDay(now), midnight = addDays(day, 1);
  const on = onNow(blocks, now, named);
  const queue = [...(on ? [on] : []), ...blocks.filter((b) => b !== on)];
  const out: Placed[] = [];
  let at = now, before: Mine | undefined;
  while (queue.length > 0) {
    const b = queue.shift() as Mine, first = out.length === 0;
    if (b === on && later !== "now") {
      // What is on goes on: the time it has had is not written over, and what cannot be done before something else starts is left open after it.
      const wanted = later * MINUTE;
      const stop = fixed.find((f) => f.end > b.end && f.start < b.end + wanted);
      const end = Math.max(b.end, Math.min(b.end + wanted, stop ? stop.start : Infinity, midnight));
      const missing = Math.min(wanted, midnight - b.end) - (end - b.end);
      out.push({ block: b, to: { start: b.start, end }, goesOn: true, ...(stop && missing > 0 ? { stops: { for: stop.title, open: Math.round(missing / MINUTE) } } : {}) });
      at = Math.max(now, usedUp(end, Math.max(0, missing), fixed));
      before = b;
      continue;
    }
    const gap = before ? Math.min(BREAK_LEAST * MINUTE, Math.max(0, b.start - before.end)) : 0;
    const from = first ? (later === "now" ? now : Math.max(now, b.start + later * MINUTE)) : b.start >= at ? b.start : at + gap;
    // Where it is already, and nothing in the way: it is not touched, not even to stand on five minutes.
    const stays = from === b.start && !overWhat(b, fixed);
    const to = stays ? { start: b.start, end: b.end } : firstFree(fiveFrom(from), lengthOf(b), fixed, latest(b, day));
    if (fill && !stays && !first) {
      const start = fiveFrom(from), stop = fixed.find((f) => f.end > start && f.start < start + lengthOf(b));
      const i = stop ? queue.findIndex((q) => q.kind !== "own" && start + lengthOf(q) <= Math.min(stop.start, latest(q, day))) : -1;
      const [short] = i < 0 ? [] : queue.splice(i, 1);
      if (short) {
        out.push({ block: short, to: { start, end: start + lengthOf(short) }, before: b.title });
        at = start + lengthOf(short);
        // Only what follows it in time has a break to keep.
        before = undefined;
        queue.unshift(b);
        continue;
      }
    }
    out.push({ block: b, to });
    if (to) { at = to.end; before = b; }
  }
  return out.sort((x, y) => (x.to?.start ?? Infinity) - (y.to?.start ?? Infinity) || x.block.start - y.block.start);
}

/** Another time today for blocks something landed on: after where each was if there is room, else sooner. Everything else stays, the other blocks too. */
export function findAnother({ blocks, fixed, now }: Pick<LayAsk, "blocks" | "fixed" | "now">): Placed[] {
  const day = startOfDay(now);
  const find = (order: Mine[]): Placed[] => {
    const taken = [...fixed], found = new Map<Mine, Span | null>();
    for (const b of order) {
      const free = (from: number) => firstFree(fiveFrom(from), lengthOf(b), taken, latest(b, day));
      const to = free(Math.max(now, b.start)) ?? (b.start > now ? free(now) : null);
      if (to) { taken.push({ ...to, id: b.id, title: b.title }); taken.sort((x, y) => x.start - y.start); }
      found.set(b, to);
    }
    return blocks.map((b) => ({ block: b, to: found.get(b) ?? null }));
  };
  const inOrder = find(blocks);
  if (inOrder.every((p) => p.to)) return inOrder;
  // The longest has the fewest places to go: given the first choice, it may leave room for the others.
  const byLength = find([...blocks].sort((x, y) => lengthOf(y) - lengthOf(x)));
  return left(byLength) < left(inOrder) ? byLength : inOrder;
}

/** The next open time from tomorrow on for each block with no room today, by the block's id. `busy` and `blocks` hold the days ahead without what is moving. */
export function fromTomorrow(o: { blocks: Mine[]; busy: Span[]; held: Span[]; now: number }): Map<string, Span> {
  const found = nextOpen({ lengths: o.blocks.map(lengthOf), busy: o.busy, blocks: o.held, now: addDays(startOfDay(o.now), 1) });
  return new Map(o.blocks.flatMap((b, i) => { const s = found[i]; return s ? [[b.id, s] as const] : []; }));
}

/** Whether something ends up at another time than it has. */
export const moves = (b: Span, to: Span | null): boolean => !!to && (to.start !== b.start || to.end !== b.end);

// ------------------------------------------------------------------ when the plan no longer holds

/** A block for a task or held focus time that now lies over something else that takes this person's time. */
export interface Overlap { block: Mine; with: Fixed }
export function overlapped(blocks: Mine[], fixed: Fixed[], now: number): Overlap[] {
  return blocks.filter((b) => b.kind !== "own" && b.end > now).flatMap((block) => {
    const over = fixed.find((f) => f.end > now && f.id !== block.id && overlaps(f, block));
    return over ? [{ block, with: over }] : [];
  });
}

/** What Focus says is running, as far as this needs it. */
export interface Running { title: string; task?: string; start: number; until: number }
const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
/** `focus.session.status.v1`, read strictly: null when no block runs, or the answer is not one. A paused block ends as much later as it is paused. */
export function readRunning(answer: unknown, now: number): Running | null {
  const s = isRecord(answer) && (answer.status === "active" || answer.status === "paused") && isRecord(answer.session) ? answer.session : null;
  if (!s || !isRecord(answer) || typeof s.title !== "string") return null;
  const start = Date.parse(String(s.startedAt)), left = typeof s.remainingMs === "number" ? s.remainingMs : Number(answer.remainingSeconds) * 1000;
  const until = answer.status === "paused" ? now + left : Date.parse(String(s.endsAt));
  if (!Number.isFinite(start) || !Number.isFinite(until) || until <= now || until - now > 12 * 60 * MINUTE) return null;
  return { title: s.title, start, until, ...(typeof s.linkedTaskId === "string" && s.linkedTaskId ? { task: s.linkedTaskId } : {}) };
}

const sameWords = (a: string, b: string): boolean => a.trim().replace(/\s+/g, " ").toLowerCase() === b.trim().replace(/\s+/g, " ").toLowerCase();
/** The block a Focus session is for: the one for its task, else the one it is named after. Of several, the last that had begun when the session will end. */
export function blockOfRunning(blocks: Mine[], tasksOf: (b: Mine) => string[], r: Running): Mine | undefined {
  return blocks.filter((b) => b.kind !== "own" && b.start < r.until && (r.task && tasksOf(b).length > 0 ? tasksOf(b).includes(r.task) : sameWords(b.title, r.title))).pop();
}

export interface Overrun { block: Mine | undefined; next: Mine; until: number; later: (typeof LATER)[number] }
/** Focus goes on into the next block of the plan. Null while everything still fits: a block that runs over into open time changes nothing. */
export function overrun(blocks: Mine[], block: Mine | undefined, r: Running, now: number): Overrun | null {
  const next = blocks.find((b) => b.kind !== "own" && b !== block && b.end > now && b.start < r.until - CLOSE && b.start >= (block?.start ?? r.start));
  if (!next || (block && block.end >= r.until - CLOSE)) return null;
  const short = (r.until - (block?.end ?? next.start)) / MINUTE;
  return { block, next, until: r.until, later: LATER.find((m) => m >= short) ?? 60 };
}

/** What a dismissed line was about. The same thing is not said again today; a meeting that moves again, or another one, is another thing. */
export const overlapKey = (o: Overlap): string => `over ${o.block.id} ${o.block.start} ${o.with.id} ${o.with.start}`.slice(0, 300);
export const overrunKey = (o: Overrun): string => `late ${o.block?.id ?? ""} ${o.next.id}`.slice(0, 300);

/** `storage.kv`: what was dismissed today, on this device only. */
export const QUIET_KEY = "schedule:restOfDayQuiet";
const QUIET_MOST = 50;
export interface Quiet { day: string; keys: string[] }
export function readQuiet(v: unknown, now: number): Quiet {
  const day = dayKey(now);
  return { day, keys: isRecord(v) && v.day === day && Array.isArray(v.keys) ? v.keys.filter((k): k is string => typeof k === "string" && k.length <= 300).slice(-QUIET_MOST) : [] };
}
export const withQuiet = (q: Quiet, keys: string[]): Quiet => ({ ...q, keys: [...q.keys.filter((k) => !keys.includes(k)), ...keys].slice(-QUIET_MOST) });
