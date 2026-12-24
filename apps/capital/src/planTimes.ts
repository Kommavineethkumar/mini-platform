// When the next hour can start, and which planned hours stand outside today. Pure.
import type { Row } from "./core";
import { dayOf, hourStart } from "./todayGlanceModel";

const HOUR_MS = 3600000;
const pad = (n: number) => String(n).padStart(2, "0");
const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);
/** Another day's plan begins looking here. */
const MORNING = 9;

/** Something that takes time, in ms: an event as day/read.ts reads it from Schedule. */
interface Span { start: number; end: number }
export const overlapsHour = (start: number, e: Span): boolean => e.start < start + HOUR_MS && e.end > start;
/** The hour already on the plan that an hour from `start` runs into. */
export const plannedAt = (hours: readonly Row[], start: number, except?: string): Row | undefined => hours.find(h => {
  const at = h.id === except ? null : hourStart(h);
  return at !== null && Math.abs(at - start) < HOUR_MS;
});

/**
 * The first full hour of `date` with nothing on it, neither an hour of the plan (but `except`, the one being moved) nor one of
 * `events`: from the next one today, from 09:00 on another day, or from the time `from`. Null when the day has none left.
 */
export function freeTime(hours: readonly Row[], date: string, now: Date, { except, events = [], from }: { except?: string; events?: readonly Span[]; from?: string } = {}): string | null {
  if (!isDay(date)) return null;
  const [fromHour = 0, fromMinute = 0] = (from ?? "").split(":").map(Number);
  const asked = from ? fromHour + (fromMinute ? 1 : 0) : null;
  const first = date === dayOf(now) ? Math.max(now.getHours() + (now.getMinutes() || now.getSeconds() ? 1 : 0), asked ?? 0) : asked ?? MORNING;
  for (let h = first; h < 24; h++) {
    const time = `${pad(h)}:00`, start = new Date(`${date}T${time}:00`).getTime();
    if (!plannedAt(hours, start, except) && !events.some(e => overlapsHour(start, e))) return time;
  }
  return null;
}

/** The day after `date`, by the calendar (a day the clocks change is a day like any other). */
export function dayAfter(date: string): string {
  const d = new Date(`${date}T12:00:00`);
  d.setDate(d.getDate() + 1);
  return dayOf(d);
}

/** Planned hours of later days, soonest first. */
export const comingUp = (hours: readonly Row[], today: string): Row[] => outside(hours, d => d > today);
/** Planned hours of earlier days that were never closed out, the latest first. */
export const leftOpen = (hours: readonly Row[], today: string): Row[] => outside(hours, d => d < today).reverse();

const when = (h: Row) => `${String(h.date)}T${String(h.startTime ?? "")}`;
function outside(hours: readonly Row[], keep: (date: string) => boolean): Row[] {
  return hours.filter(h => h.status === "planned" && typeof h.date === "string" && isDay(h.date) && keep(h.date))
    .sort((a, b) => (when(a) < when(b) ? -1 : when(a) > when(b) ? 1 : 0));
}

/** `dayWord` inside a sentence: "tomorrow", "Mon, Dec 28". */
export function dayInWords(date: string, today: string): string {
  const word = dayWord(date, today);
  return /^(Today|Tomorrow|Yesterday)$/.test(word) ? word.toLowerCase() : word;
}

/** "Today", "Tomorrow", "Yesterday", or "Mon, Dec 28". */
export function dayWord(date: string, today: string): string {
  if (date === today) return "Today";
  if (date === dayAfter(today)) return "Tomorrow";
  if (dayAfter(date) === today) return "Yesterday";
  const d = new Date(`${date}T12:00:00`);
  return Number.isFinite(d.getTime()) ? d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }) : date;
}
