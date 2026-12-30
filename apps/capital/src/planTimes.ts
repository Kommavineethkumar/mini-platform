// When the next hour can start, and which planned hours stand outside today. Pure.
import type { Row } from "./core";
import { dayOf, hourStart } from "./todayGlanceModel";

const HOUR_MS = 3600000;
const pad = (n: number) => String(n).padStart(2, "0");
const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);
/** Another day's plan begins looking here. */
const MORNING = 9;

/** Something that takes time, in ms: an event as day/read.ts reads it from Schedule. */
export interface Span { start: number; end: number }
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
  // Only what is on that day, or runs into it from the one before or after, can be in the way.
  const before = addDays(date, -1), after = addDays(date, 1), near = hours.filter(h => typeof h.date === "string" && h.date >= before && h.date <= after);
  const asked = from ? fromHour + (fromMinute ? 1 : 0) : null;
  const first = date === dayOf(now) ? Math.max(now.getHours() + (now.getMinutes() || now.getSeconds() ? 1 : 0), asked ?? 0) : asked ?? MORNING;
  for (let h = first; h < 24; h++) {
    const time = `${pad(h)}:00`, start = new Date(`${date}T${time}:00`).getTime();
    if (!plannedAt(near, start, except) && !events.some(e => overlapsHour(start, e))) return time;
  }
  return null;
}

/** The plan of the last day before today that had one, as far as its times are still to come today. Empty when there is nothing to bring. */
export function lastPlan(hours: readonly Row[], now: Date): { date: string; hours: Row[] } | null {
  const today = dayOf(now), clock = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const date = hours.reduce((best, h) => (typeof h.date === "string" && isDay(h.date) && h.date < today && h.date > best ? h.date : best), "");
  const again = hours.filter(h => h.date === date && String(h.startTime ?? "") > clock && !plannedAt(hours, new Date(`${today}T${String(h.startTime)}:00`).getTime()))
    .sort((a, b) => String(a.startTime).localeCompare(String(b.startTime)));
  return date && again.length ? { date, hours: again } : null;
}

/** The day `n` days from `date`, by the calendar (a day the clocks change is a day like any other). */
export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00`);
  d.setDate(d.getDate() + n);
  return dayOf(d);
}
export const dayAfter = (date: string): string => addDays(date, 1);

/** Planned hours of later days, soonest first. */
export const comingUp = (hours: readonly Row[], today: string): Row[] => outside(hours, d => d > today);
/** Planned hours of earlier days that were never closed out, the latest first. */
export const leftOpen = (hours: readonly Row[], today: string): Row[] => outside(hours, d => d < today).reverse();

/**
 * What closing an hour with one press saves: it went as intended, with the value the person picked. What was not asked is what
 * the close-out form starts with (focus 3, medium energy, no interruptions); the output stays empty, so an hour closed this way
 * never counts as one with an output. Notes taken while it was worked on stay.
 */
export function closedAsPlanned(hour: Row, value: number) {
  const did = typeof hour.intention === "string" && hour.intention.trim() ? hour.intention.trim() : "Untitled";
  return { id: hour.id, actualActivity: did, output: "", score: value, focus: 3, energy: "Medium", interruptions: 0, notes: typeof hour.notes === "string" ? hour.notes : "", followUp: "" };
}

const when = (h: Row) => `${String(h.date)}T${String(h.startTime ?? "")}`;
function outside(hours: readonly Row[], keep: (date: string) => boolean): Row[] {
  return hours.filter(h => h.status === "planned" && typeof h.date === "string" && isDay(h.date) && keep(h.date))
    .sort((a, b) => (when(a) < when(b) ? -1 : when(a) > when(b) ? 1 : 0));
}

/** A plan's "14:00" as this device writes a time ("2:00 PM"), like the Start time field above it. Anything else stays as it is. */
export function clockWord(time: unknown): string {
  const text = typeof time === "string" ? time : "";
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(text);
  if (!m) return text;
  return new Date(2000, 0, 1, Number(m[1]), Number(m[2])).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }).replace(/\s/g, "\u00a0");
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
