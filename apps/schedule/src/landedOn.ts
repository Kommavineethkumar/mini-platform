// "A meeting landed on your planned time": which time the person set aside (for a task of another app, or held as focus time) an
// event now lies over, where that time could go instead, and the words for it. Pure: useLanded.ts reads and writes, LandedLine.tsx
// draws. Nothing is moved by itself, and nobody is told.
//
// Whether it landed there or was put there on purpose: a schedule keeps one time for each event, when it last changed. An event
// that changed after the time was set aside landed on it; one that was there already did not. When either time is not known it
// counts as on purpose, so nothing is said. That is looked at once for each pair and remembered, because a later edit (a new
// title, another date of the same series moved) changes the time and not what happened.
import { boardTaskOf } from "./about";
import { DAYS } from "./openTime";
import { STEP, openStretches, overlaps, quarterFrom, takesTimeOf } from "./freeTime";
import { FOCUS_NOTE, FOCUS_TITLE } from "./holdFocus";
import { listWords } from "./river";
import { DAY_MINUTES, MINUTE, addDays, clock, dayKey, daysBetween, expandEvents, minuteOfDay, startOfDay, type Occurrence, type Person, type Span, type Stored } from "./model";
import type { WorkHours } from "./workHours";

/** While this week is shown, clashes are looked for at least this many days ahead, so Friday already knows about Monday. */
export const LOOK_AHEAD = 7;

// ------------------------------------------------------------------ what landed on what

/** Whole days, from midnight to midnight, or anything as long as a day: a trip or a holiday is not a meeting that lands on an hour. */
export const isAllDay = (e: Span): boolean => e.end - e.start >= DAY_MINUTES * MINUTE || (startOfDay(e.start) === e.start && startOfDay(e.end) === e.end);

/** Time this person set aside: for a task of another app, or held as focus time. `allMine`: a schedule of this person's alone. */
export const isPlanned = (o: Pick<Occurrence, "value" | "private">, allMine: boolean): boolean =>
  (o.private || allMine) && (o.value.about !== undefined || o.value.plan !== undefined || o.value.notes === FOCUS_NOTE);

export interface Pair {
  /** What is remembered about it: the same for every date of time that repeats, another one once the time itself is moved. */
  key: string;
  block: Occurrence;
  meeting: Occurrence;
}

const room = (o: Occurrence): string => `${o.private ? "me:" : ""}${o.eventId}`;
const pairKey = (block: Occurrence, meeting: Occurrence): string =>
  `${room(block)}@${block.repeating ? `every${minuteOfDay(block.value.start)}` : block.value.start}|${room(meeting)}`;

/** The days looked at: the week shown from now on, and a week ahead while that holds today. Null once it has passed. */
export function lookRange(week: Span, now: number): Span | null {
  const end = week.start <= now && now < week.end ? Math.max(week.end, addDays(startOfDay(now), LOOK_AHEAD)) : week.end;
  return end <= now ? null : { start: Math.max(now, week.start), end };
}

/** Every event that takes this person's time while time they set aside has not begun yet, soonest first. */
export function pairsIn(o: { stored: Stored[]; allMine: boolean; me: Person; now: number; range: Span | null }): Pair[] {
  const { range } = o;
  if (!range || !o.stored.some((s) => isPlanned(s, o.allMine))) return [];
  const all = expandEvents(o.stored, range);
  const blocks = all.filter((x) => isPlanned(x, o.allMine) && !x.readOnly && x.value.start > o.now && x.value.start >= range.start && x.value.start < range.end);
  const meetings = all.filter((x) => !isPlanned(x, o.allMine) && !isAllDay(x.value) && (o.allMine || takesTimeOf(x, o.me, o.me)));
  return blocks.flatMap((block) => meetings.filter((m) => overlaps(m.value, block.value)).map((meeting) => ({ key: pairKey(block, meeting), block, meeting })))
    .sort((a, b) => a.block.value.start - b.block.value.start || a.meeting.value.start - b.meeting.value.start || (a.key < b.key ? -1 : 1));
}

/** What is known of each pair: "left" (Leave it was pressed), "landed", or the meeting's time as it was when the person planned over it. */
export type Known = Readonly<Record<string, string>>;
export const LEFT = "left";
const LANDED = "landed";
const timeOf = (o: Occurrence): string => (o.repeating ? `every${minuteOfDay(o.value.start)}-${minuteOfDay(o.value.end)}` : `${o.value.start}-${o.value.end}`);

/** The pairs to speak of, and what was found out about the ones not looked at before. `changedAt` gives 0 when it is not known. */
export function landed(pairs: Pair[], known: Known, changedAt: (o: Occurrence) => number): { pairs: Pair[]; found: Record<string, string> } {
  const found: Record<string, string> = {};
  return {
    pairs: pairs.filter(({ key, block, meeting }) => {
      const was = known[key] ?? found[key];
      if (was === LEFT || was === LANDED) return was === LANDED;
      // Planned over it on purpose: that holds until the meeting itself is at another time.
      if (was === timeOf(meeting)) return false;
      const [planned, changed] = [changedAt(block), changedAt(meeting)];
      const after = planned > 0 && changed > planned;
      found[key] = after ? LANDED : timeOf(meeting);
      return after;
    }),
    found,
  };
}

export const KNOWN_KEY = "schedule.landed.v1";
const KEPT = 300;
/** What was remembered, oldest first; anything else that is there is left out. */
export function readKnown(v: unknown): Record<string, string> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return {};
  return Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === "string" && e[1].length <= 80 && e[0].length <= 1000).slice(-KEPT));
}
/** With more, newest last, the oldest dropped when there are too many. What the person left stays left. */
export function withKnown(was: Known, more: Known): Record<string, string> {
  const next: Record<string, string> = { ...was };
  for (const [key, said] of Object.entries(more)) {
    if (next[key] === LEFT) continue;
    delete next[key];
    next[key] = said;
  }
  return Object.fromEntries(Object.entries(next).slice(-KEPT));
}

// ------------------------------------------------------------------ where it could go

export interface Move {
  block: Occurrence;
  meetings: Occurrence[];
  keys: string[];
  /** The next open time as long as the block; null when there is none. */
  to: Span | null;
  /** The instant the task is due by, when that is known and still binds: the time is never put after it. */
  by: number | null;
}

const quarterBefore = (ts: number): number => { const q = quarterFrom(ts); return q > ts ? q - STEP * MINUTE : q; };

/**
 * The next open time of the block's length: later that day, else as near before it as there is, else the first on a day after,
 * else the first on a day before. In the working hours of working days (`hours`), and on the block's own day whatever day that is.
 */
function nextTime(block: Span, busy: Span[], now: number, by: number, hours?: WorkHours): Span | null {
  const length = block.end - block.start, own = startOfDay(block.start), today = startOfDay(now);
  const on = (day: number, from: number): Span[] => openStretches(busy, day, Math.max(now, day, from), day === own, hours)
    .map((s) => ({ start: quarterFrom(s.start), end: Math.min(s.end, by) })).filter((s) => s.end - s.start >= length);
  const first = (s: Span | undefined): Span | null => (s ? { start: s.start, end: s.start + length } : null);
  const later = first(on(own, block.start)[0]);
  if (later) return later;
  const before = on(own, own).at(-1);
  if (before) { const start = quarterBefore(before.end - length); return { start, end: start + length }; }
  for (let day = addDays(own, 1); day < Math.min(by, addDays(today, DAYS)); day = addDays(day, 1)) { const s = first(on(day, day)[0]); if (s) return s; }
  for (let day = addDays(own, -1); day >= today; day = addDays(day, -1)) { const s = first(on(day, day)[0]); if (s) return s; }
  return null;
}

/** The days whose events have to be read before anything is placed. */
export const placeRange = (pairs: Pair[], now: number): Span =>
  ({ start: startOfDay(now), end: addDays(Math.max(startOfDay(now), ...pairs.map((p) => startOfDay(p.block.value.start))), DAYS + 1) });

/**
 * Each block of time that something landed on, with its own place, none on top of another. `taken`: everything in `placeRange` that
 * takes the person's time. `due`: when the task of a block is due, as an instant.
 */
export function movesFor(pairs: Pair[], o: { taken: Occurrence[]; now: number; due: (block: Occurrence) => number | null; /** The person's own working hours; the common ones when left out. */ hours?: WorkHours | undefined }): Move[] {
  const blocks = new Map<string, Move>();
  for (const p of pairs) {
    const m = blocks.get(p.block.id);
    if (m) { m.meetings.push(p.meeting); m.keys.push(p.key); continue; }
    // Planned after its date, or past it already: there is no "before" left to keep.
    const due = o.due(p.block), by = due !== null && due > o.now && p.block.value.end <= due ? due : null;
    blocks.set(p.block.id, { block: p.block, meetings: [p.meeting], keys: [p.key], to: null, by });
  }
  const put: Span[] = [];
  return [...blocks.values()].map((m) => {
    const day = startOfDay(m.block.value.start), its: Span = { start: day, end: addDays(day, 1) };
    // An all-day event that this time already lay under is not in its way that day.
    const busy = o.taken.filter((x) => x.id !== m.block.id && !(isAllDay(x.value) && overlaps(x.value, its))).map((x): Span => x.value);
    const to = nextTime(m.block.value, [...busy, ...put], o.now, m.by ?? Infinity, o.hours);
    if (to) put.push(to);
    return { ...m, to };
  });
}

/** Whether a block is for a Board task, whose date the Board knows. */
export const taskOf = (o: Occurrence): string | null => boardTaskOf(o.value);

// ------------------------------------------------------------------ words

const NAME_MAX = 60;
/** A title as a line says it: cut when it is long. */
export const name = (title: string): string => { const t = [...title.trim()]; return t.length > NAME_MAX ? `${t.slice(0, NAME_MAX - 1).join("").trimEnd()}…` : t.join(""); };
const longDay = new Intl.DateTimeFormat(undefined, { weekday: "long" });
const shortDay = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

/** "today", "tomorrow", "on Friday", or "on Jan 9" a week or more away. */
export function dayWords(day: number, now: number): string {
  const n = daysBetween(now, day);
  return n === 0 ? "today" : n === 1 ? "tomorrow" : `on ${(n < 7 ? longDay : date).format(day)}`;
}
/** "3:30 PM" on the day the time was planned for, "Fri 9 AM" on another, "Jan 9, 9 AM" a week or more away. */
export function placeWords(from: number, to: number, now: number, hour12: boolean): string {
  const at = clock(to, hour12);
  if (dayKey(from) === dayKey(to)) return at;
  return daysBetween(now, to) < 7 ? `${shortDay.format(to)} ${at}` : `${date.format(to)}, ${at}`;
}

/** Plain words, and the names of events between them. */
export type Said = (string | { name: string })[];
export const plain = (said: Said): string => said.map((s) => (typeof s === "string" ? s : s.name)).join("");

/** `inSight`: the day is drawn, so it does not have to be said. `open`: the time itself is, so it is not named either. */
export function landedSaid(moves: Move[], o: { now: number; inSight: (day: number) => boolean; open?: boolean }): Said {
  const [first] = moves;
  if (!first) return [];
  const meetings = [...new Map(moves.flatMap((m) => m.meetings).map((x) => [room(x), x])).values()], [meeting] = meetings;
  const who: Said = meetings.length === 1 && meeting ? [{ name: name(meeting.value.title) }, " now "] : [`${meetings.length} meetings now `];
  const s = meetings.length === 1 ? "s" : "";
  if (moves.length > 1) {
    const short = moves.filter((m) => !m.to).length;
    return [...who, meetings.length === 1 ? `covers ${moves.length} planned times.` : "cover planned time.",
      ...(short === 0 ? [] : [short === moves.length ? " No open time left for any of them." : ` No open time left for ${short} of them.`])];
  }
  const { block } = first, { start, end } = block.value;
  const whole = first.meetings.some((m) => m.value.start <= start && m.value.end >= end);
  const focus = block.value.about === undefined && block.value.title === FOCUS_TITLE;
  const what: Said = o.open ? [whole ? `cover${s} this time` : `take${s} part of this time`] : focus ? [whole ? `cover${s} your focus time` : `take${s} part of your focus time`]
    : [whole ? `cover${s} your time for ` : `take${s} part of your time for `, { name: name(block.value.title) }];
  return [...who, ...what, o.inSight(startOfDay(start)) ? "." : ` ${dayWords(start, o.now)}.`, ...(first.to ? [] : [` ${noTimeSaid(first, o.now)}`])];
}

/** "No open time left before it is due on Friday." */
export const noTimeSaid = (m: Pick<Move, "by">, now: number): string =>
  m.by === null ? `No open time in the next ${DAYS / 7} weeks.` : `No open time left before it is due ${dayWords(m.by - 1, now)}.`;

/** The button, and where each goes when it moves more than one. Null when there is nowhere to go. */
export function moveLabel(moves: Move[], now: number, hour12: boolean): { label: string; title?: string } | null {
  const can = moves.flatMap((m) => (m.to ? [placeWords(m.block.value.start, m.to.start, now, hour12)] : []));
  if (can.length === 0) return null;
  if (moves.length === 1) return { label: `Move to ${can[0]}` };
  return { label: can.length < moves.length ? `Move ${can.length} of ${moves.length}` : can.length === 2 ? "Move both" : `Move all ${can.length}`, title: `To ${listWords(can)}` };
}
/** What the message says once several were moved. */
export const movedAllSaid = (moves: { from: number; to: number }[], now: number, hour12: boolean): string =>
  moves.length > 3 ? `Moved ${moves.length} blocks of time` : `Moved to ${listWords(moves.map((m) => placeWords(m.from, m.to, now, hour12)))}`;
