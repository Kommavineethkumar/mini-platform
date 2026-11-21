// Schedule model. An event is the value of one entry in the collab room "schedule", so a team workspace or project
// shares its events and a personal workspace keeps them on this device. Everything here is pure: the week grid, the
// "up next" strip and the worker all draw from these functions.
//
// Times are epoch milliseconds. Day and week boundaries are taken in the viewer's local time and built from calendar
// fields (never by adding 24 hours), so a daylight-saving day still starts and ends at midnight.

export const SCHEDULE_ROOM = "schedule";

/** What people are meeting to do. A live session in Mini is any of these while it is running. */
export const KINDS = ["meeting", "brainstorm", "build", "review"] as const;
export type EventKind = (typeof KINDS)[number];

export interface Person { id: string; name: string }

export interface ScheduleEvent {
  title: string;
  kind: EventKind;
  /** `end` is exclusive and always after `start`. */
  start: number;
  end: number;
  host: Person;
  attendees: Person[];
  notes?: string;
  /** An https link to join somewhere outside Mini. */
  link?: string;
}

export interface Span { start: number; end: number }
export interface Entry<T> { id: string; value: T }

export const MINUTE = 60_000;
export const DAY_MINUTES = 1440;
export const LIMITS = { title: 120, notes: 2000, link: 2048, attendees: 64, minMinutes: 5, maxDays: 14 } as const;

// ------------------------------------------------------------------ validation

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isPerson = (x: unknown): x is Person => isRecord(x) && typeof x.id === "string" && x.id.length > 0 && typeof x.name === "string";

export function isJoinLink(x: unknown): x is string {
  if (typeof x !== "string" || x.length > LIMITS.link) return false;
  try { return new URL(x).protocol === "https:"; } catch { return false; }
}

/** Why a value cannot be stored as an event, in words for the person; null when it can. */
export function eventProblem(value: unknown): string | null {
  if (!isRecord(value)) return "An event must be an object.";
  const { title, kind, start, end, host, attendees, notes, link } = value;
  if (typeof title !== "string" || !title.trim()) return "Give the event a title.";
  if (title.length > LIMITS.title) return `Keep the title under ${LIMITS.title} characters.`;
  if (typeof kind !== "string" || !(KINDS as readonly string[]).includes(kind)) return "Choose what kind of event this is.";
  if (typeof start !== "number" || typeof end !== "number" || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return "An event needs a start and an end time.";
  if (end - start < LIMITS.minMinutes * MINUTE) return `An event lasts at least ${LIMITS.minMinutes} minutes.`;
  if (end - start > LIMITS.maxDays * DAY_MINUTES * MINUTE) return `An event lasts at most ${LIMITS.maxDays} days.`;
  if (!isPerson(host)) return "An event needs a host.";
  if (!Array.isArray(attendees) || !attendees.every(isPerson)) return "The list of people is not valid.";
  if (attendees.length > LIMITS.attendees) return `Invite at most ${LIMITS.attendees} people.`;
  if (notes !== undefined && (typeof notes !== "string" || notes.length > LIMITS.notes)) return `Keep the notes under ${LIMITS.notes} characters.`;
  if (link !== undefined && !isJoinLink(link)) return "The join link must start with https://.";
  return null;
}

/** The room's `validate` option: refuses a local or remote value that is not an event. */
export const validEvent = (_id: string, value: unknown): string | null => eventProblem(value);

// ------------------------------------------------------------------ days and weeks

/** 0 starts the week on Sunday, 1 on Monday. */
export type WeekStart = 0 | 1;

export function startOfDay(ts: number): number {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

export function addDays(dayStart: number, n: number): number {
  const d = new Date(dayStart);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime();
}

export function startOfWeek(ts: number, weekStart: WeekStart = 1): number {
  const d = new Date(ts);
  const back = (d.getDay() - weekStart + 7) % 7;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back).getTime();
}

/** The midnights of the week holding `ts`. `count` is 5 for a work week. */
export function weekDays(ts: number, weekStart: WeekStart = 1, count = 7): number[] {
  const first = startOfWeek(ts, weekStart);
  return Array.from({ length: count }, (_, i) => addDays(first, i));
}

export function minuteOfDay(ts: number): number {
  const d = new Date(ts);
  return d.getHours() * 60 + d.getMinutes();
}

/** The instant `minute` minutes of clock time into a day; 1440 is the next midnight. */
export function atMinute(dayStart: number, minute: number): number {
  const d = new Date(dayStart);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, minute).getTime();
}

/** The part of an event that falls on one day, in minutes of that day; null when none does. */
export function spanInDay(e: Span, dayStart: number): { from: number; to: number } | null {
  const next = addDays(dayStart, 1);
  if (e.end <= dayStart || e.start >= next) return null;
  const from = e.start <= dayStart ? 0 : minuteOfDay(e.start);
  const to = e.end >= next ? DAY_MINUTES : minuteOfDay(e.end);
  // When clocks go back an hour repeats, and an end can read earlier than its start.
  return { from, to: Math.max(to, from + 1) };
}

// ------------------------------------------------------------------ day layout

export interface Block<T> {
  id: string;
  value: T;
  /** Minutes of the day, clipped to it. */
  from: number;
  to: number;
  /** Side by side with what it overlaps: this block takes `column` of `columns` equal lanes. */
  column: number;
  columns: number;
  /** The event started before this day, or runs past the end of it. */
  continuesBefore: boolean;
  continuesAfter: boolean;
}

/**
 * Places a day's events in lanes so that none covers another. Events that overlap, directly or through a chain of
 * others, share a cluster and split the width evenly; each takes the first lane that is free when it starts.
 * `minSpan` is the shortest height a block is drawn at, in minutes: a five-minute event still needs room for its
 * title, so it holds its lane for that long.
 */
export function layoutDay<T extends Span>(entries: Entry<T>[], dayStart: number, minSpan = 20): Block<T>[] {
  const next = addDays(dayStart, 1);
  const blocks: Block<T>[] = [];
  for (const { id, value } of entries) {
    const span = spanInDay(value, dayStart);
    if (span) blocks.push({ id, value, ...span, column: 0, columns: 1, continuesBefore: value.start < dayStart, continuesAfter: value.end > next });
  }
  blocks.sort((a, b) => a.from - b.from || (b.to - b.from) - (a.to - a.from) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  let cluster: Block<T>[] = [];
  let laneEnds: number[] = [];
  let clusterEnd = -1;
  const close = () => {
    for (const b of cluster) b.columns = laneEnds.length;
    cluster = []; laneEnds = []; clusterEnd = -1;
  };
  for (const b of blocks) {
    if (cluster.length > 0 && b.from >= clusterEnd) close();
    const drawnEnd = Math.max(b.to, b.from + minSpan);
    const free = laneEnds.findIndex(end => end <= b.from);
    b.column = free < 0 ? laneEnds.length : free;
    laneEnds[b.column] = drawnEnd;
    cluster.push(b);
    clusterEnd = Math.max(clusterEnd, drawnEnd);
  }
  close();
  return blocks;
}

// ------------------------------------------------------------------ now and next

export type Status = "past" | "live" | "soon" | "upcoming";

/** `soon` is the last few minutes before the start, when the grid offers to join. */
export function statusOf(e: Span, now: number, soonMinutes = 10): Status {
  if (e.end <= now) return "past";
  if (e.start <= now) return "live";
  return e.start - now <= soonMinutes * MINUTE ? "soon" : "upcoming";
}

/** What is running and what comes after, soonest first. */
export function upNext<T extends Span>(entries: Entry<T>[], now: number, limit = 4): Entry<T>[] {
  return entries
    .filter(e => e.value.end > now)
    .sort((a, b) => a.value.start - b.value.start || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .slice(0, limit);
}

// ------------------------------------------------------------------ dragging

export function snap(minute: number, step = 15): number {
  return Math.round(minute / step) * step;
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** The event dropped on a day at a minute: it keeps its length and starts on the nearest step. */
export function moved<T extends Span>(e: T, dayStart: number, minute: number, step = 15): T {
  const start = atMinute(dayStart, clamp(snap(minute, step), 0, DAY_MINUTES - step));
  return { ...e, start, end: start + (e.end - e.start) };
}

/** The event with its bottom edge dragged to a minute of its start day: never shorter than one step. */
export function resized<T extends Span>(e: T, endMinute: number, step = 15): T {
  const first = minuteOfDay(e.start);
  const end = atMinute(startOfDay(e.start), clamp(snap(endMinute, step), first + step, Math.max(DAY_MINUTES, first + step)));
  return { ...e, end };
}

// ------------------------------------------------------------------ words

const two = (n: number) => String(n).padStart(2, "0");

function clockParts(ts: number, hour12: boolean): { text: string; suffix: string } {
  const d = new Date(ts);
  const h = d.getHours(), m = d.getMinutes();
  if (!hour12) return { text: `${two(h)}:${two(m)}`, suffix: "" };
  const h12 = h % 12 || 12;
  return { text: m ? `${h12}:${two(m)}` : `${h12}`, suffix: h < 12 ? "AM" : "PM" };
}

/** "9 AM", "9:15 AM", or "09:15" on a 24-hour clock. */
export function clock(ts: number, hour12 = true): string {
  const p = clockParts(ts, hour12);
  return p.suffix ? `${p.text} ${p.suffix}` : p.text;
}

/** "9 – 10 AM", "11:30 AM – 12:30 PM", or "09:00 – 10:30": the half of the day is said once when both ends share it. */
export function rangeLabel(start: number, end: number, hour12 = true): string {
  const a = clockParts(start, hour12), b = clockParts(end, hour12);
  if (!hour12) return `${a.text} – ${b.text}`;
  return a.suffix === b.suffix ? `${a.text} – ${b.text} ${b.suffix}` : `${a.text} ${a.suffix} – ${b.text} ${b.suffix}`;
}
