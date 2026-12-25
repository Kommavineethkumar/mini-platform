// The day in one line (ui/DayLine.tsx): what is left of today as blocks and free time between them, or tomorrow once today is over.
// Pure. It is built from what Schedule tells the Dashboard itself (`schedule.day.v1`, client.ts), so its titles stay on this screen.
//
// Rules:
//   - It runs from the hour it is now, or from when work starts if that is later, to the end of work or of the last event.
//   - Events that touch the same time are one block, named after the first. All-day events and other people's are left out.
//   - Free time shorter than LEAST_FREE is only a space. What has passed cannot be used, so free time starts now.
//   - A day with nothing on it has no line: there is nothing in it to see.
import type { WorkingDays } from "@mini/kit";
import { dayAfter, dayOf } from "./days";
import type { OpenTarget } from "./types";
import type { Task } from "./settle";

export const SCHEDULE_APP = "dev.mini.schedule";
export const FOCUS_APP = "dev.mini.focus";
export const FOCUS_START = "focus.session.start.v1";
const BOARD_APP = "dev.mini.teamboard";
const MIN = 60_000, HOUR = 60 * MIN;
/** The hours of a day whose own are not known, in minutes. */
const COMMON = { from: 8 * 60, to: 18 * 60 };
/** Less free time than this is not worth a press. */
export const LEAST_FREE = 15;
/** Focus takes a block of these lengths (focus.session.start.v1). */
const FOCUS_LEAST = 10, FOCUS_MOST = 180, FOCUS_HOUR = 60;
/** Time set aside for a task: an hour, or what there is. */
const PLAN_MOST = 60, STEP = 5;
/** Tasks offered for a stretch of free time. */
const TASKS_SHOWN = 3;
const TITLE_MAX = 120;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const pad = (n: number) => String(n).padStart(2, "0");
const STAMP = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/;
function stampOf(v: unknown): number | null {
  const m = typeof v === "string" ? STAMP.exec(v) : null;
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])).getTime() : null;
}
const atMinute = (day: string, minute: number): number => { const [y = 0, m = 1, d = 1] = day.split("-").map(Number); return new Date(y, m - 1, d, 0, minute).getTime(); };
const hourBefore = (ms: number): number => new Date(ms).setMinutes(0, 0, 0);
const hourAfter = (ms: number): number => { const h = hourBefore(ms); return h === ms ? ms : h + HOUR; };

export interface DayEvent { title: string; start: number; end: number }
/** The person's own events with a time, soonest first. Null when it is not an answer that can be read. */
export function dayEvents(out: unknown): DayEvent[] | null {
  if (!isObj(out) || !Array.isArray(out.events)) return null;
  return out.events.slice(0, 100).filter(isObj).flatMap((e): DayEvent[] => {
    const start = stampOf(e.start), end = stampOf(e.end);
    if (start === null || end === null || end <= start || e.mine === false) return [];
    if (String(e.start).endsWith("T00:00") && String(e.end).endsWith("T00:00")) return []; // the whole day
    const title = typeof e.title === "string" ? e.title.replace(/\s+/g, " ").trim().slice(0, TITLE_MAX) : "";
    return [{ title: title || "An event", start, end }];
  }).sort((a, b) => a.start - b.start || b.end - a.end);
}

export interface Piece {
  kind: "event" | "free";
  start: number; end: number;
  /** An event's name; "Design review and 1 more" for some at the same time. */
  title?: string;
  /** Under way at this moment. */
  now?: true;
}
export interface DayLine { day: string; tomorrow: boolean; from: number; to: number; /** Where "now" stands, on today's line. */ now: number | null; pieces: Piece[]; ticks: number[]; /** Minutes of free time shown. */ free: number }

/** The line for a day: `now` null for a day that has not begun. */
function lineOf(day: string, events: readonly DayEvent[], now: number | null, working: WorkingDays): DayLine | null {
  const midnight = atMinute(dayAfter(atMinute(day, 720)), 0), begins = atMinute(day, 0);
  const own = events.filter((e) => e.start < midnight && e.end > begins).map((e) => ({ ...e, start: Math.max(e.start, begins), end: Math.min(e.end, midnight) }));
  const left = now === null ? own : own.filter((e) => e.end > now);
  const parts = working.get(day)?.parts ?? [];
  const opens = atMinute(day, parts[0]?.from ?? COMMON.from), closes = atMinute(day, parts[parts.length - 1]?.to ?? COMMON.to);
  // Today's line stays through the working day, also after its last event: then the rest is free. It has gone once both are over.
  if (!own.length || (now !== null && !left.length && now >= closes)) return null;
  const first = left[0]?.start ?? opens, last = left.reduce((t, e) => Math.max(t, e.end), closes);
  const from = now === null ? hourBefore(Math.min(opens, first)) : hourBefore(now), to = hourAfter(last);
  const blocks: { start: number; end: number; title: string; more: number }[] = [];
  for (const e of left) {
    const b = blocks[blocks.length - 1], start = Math.max(e.start, from);
    if (b && start < b.end) { b.end = Math.max(b.end, e.end); b.more++; } else blocks.push({ start, end: e.end, title: e.title, more: 0 });
  }
  const pieces = blocks.map((b): Piece => ({ kind: "event", start: b.start, end: b.end, title: b.more ? `${b.title} and ${b.more} more` : b.title, ...(now !== null && b.start <= now ? { now: true as const } : {}) }));
  const open: Piece[] = [];
  let at = now ?? Math.min(opens, first);
  for (const p of [...pieces, { start: last, end: last }]) {
    if (p.start - at >= LEAST_FREE * MIN) open.push({ kind: "free", start: at, end: p.start, ...(now !== null && at <= now ? { now: true as const } : {}) });
    at = Math.max(at, p.end);
  }
  return {
    day, tomorrow: now === null, from, to, now, ticks: ticksOf(from, to),
    pieces: [...pieces, ...open].sort((a, b) => a.start - b.start),
    free: open.reduce((n, p) => n + freeMinutes(p), 0),
  };
}

/** How long it is, as said on the line: whole minutes under an hour, and down to five above it. */
export function freeMinutes(p: Piece): number {
  const all = Math.ceil((p.end - p.start) / MIN);
  return all < 60 ? all : Math.floor(all / STEP) * STEP;
}

/** What is left of today, or tomorrow when nothing is; null when there is no event to show. */
export function dayLine(out: unknown, now: number, working: WorkingDays): DayLine | null {
  const events = dayEvents(out);
  if (!events) return null;
  const today = dayOf(now), line = lineOf(today, events, now, working);
  if (line) return line;
  // Nothing today: before work is over that is a free day, not the evening before the next one.
  const parts = working.get(today)?.parts, over = atMinute(today, parts?.[parts.length - 1]?.to ?? COMMON.to);
  return now >= over ? lineOf(dayAfter(now), events, null, working) : null;
}

/** The hours written under the line: at most seven, and none at its very end, where it would be cut. */
function ticksOf(from: number, to: number): number[] {
  const span = Math.round((to - from) / HOUR), step = span <= 7 ? 1 : span <= 14 ? 2 : 4;
  return Array.from({ length: Math.ceil(span / step) }, (_, i) => from + i * step * HOUR);
}

// ---------------------------------------------------------------- what free time can be used for

/** A focus block that ends with the free time it is in. Two when there is a lot: an hour, and all of it. */
export function focusOffers(p: Piece, now: number): number[] {
  const left = Math.floor((p.end - now) / MIN);
  if (!p.now || left < FOCUS_LEAST) return [];
  return [...(left > FOCUS_HOUR + LEAST_FREE ? [FOCUS_HOUR] : []), ...(left <= FOCUS_MOST ? [left] : [])];
}

/** The open tasks due by that day, the most overdue first. */
export const tasksFor = (tasks: readonly Task[], day: string): Task[] =>
  tasks.filter((t) => !t.done && !t.bot && !t.blocked && !!t.due && t.due <= day).sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0)).slice(0, TASKS_SHOWN);

/** Schedule's own form, filled in for the task at the start of that free time. Nothing is saved until the person says so there. */
export function planIn(p: Piece, t: Pick<Task, "id" | "title">, now: number, project?: string): OpenTarget {
  const start = Math.ceil((Math.max(p.start, now) + (p.now ? 1 : 0)) / (STEP * MIN)) * STEP * MIN, d = new Date(start);
  const minutes = Math.max(STEP, Math.min(PLAN_MOST, Math.floor((p.end - start) / MIN / STEP) * STEP));
  const title = t.title.slice(0, TITLE_MAX).replace(/[\ud800-\udbff]$/, "").trim();
  return { app: SCHEDULE_APP, view: "main", params: { planFor: { app: BOARD_APP, task: t.id, title, ...(project !== undefined ? { project } : {}), minutes, start: `${dayOf(start)}T${pad(d.getHours())}:${pad(d.getMinutes())}` }, at: now } };
}
/** That day in Schedule. */
export const openDay = (day: string, now: number): OpenTarget => ({ app: SCHEDULE_APP, view: "main", params: { day, at: now } });
