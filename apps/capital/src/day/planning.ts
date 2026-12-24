// Planning an hour with the day in view: the next open hour, what is in the way of a chosen time, and which open Board tasks
// match what is being typed. Pure. It only suggests: any time and any words can still be planned.
import type { Row } from "../core";
import { hourStart } from "../todayGlanceModel";
import { type BoardTask, clock, type DayEvent, HOUR_MS, line } from "./read";

const pad = (n: number) => String(n).padStart(2, "0");
/** Where a day that is not today starts being offered. */
export const DAY_START = "09:00";
/** Times offered are on the hour and the half hour. */
const STEP_MIN = 30;
const LAST_START_MIN = 23 * 60;

/** `date` and `time` as local ms, or null when either is empty or half typed. */
export const at = (date: string, time: string): number | null => hourStart({ id: "", date, startTime: time });
const overlaps = (start: number, e: { start: number; end: number }) => e.start < start + HOUR_MS && e.end > start;

/** The hours Capital already holds on a day, as spans. */
function ownHours(hours: Row[], date: string): DayEvent[] {
  return hours.flatMap((h): DayEvent[] => {
    const start = h.date === date ? hourStart(h) : null;
    return start === null ? [] : [{ title: line(h.intention), start, end: start + HOUR_MS }];
  });
}

/**
 * The first start time on `date`, at or after `from` ("HH:MM"; else now for today and 09:00 for another day), with nothing
 * in the hour that follows. When the rest of the day is full it is the time it began looking at.
 */
export function nextOpenHour(o: { date: string; today: string; now: number; hours: Row[]; events: DayEvent[]; from?: string }): string {
  const first = o.from ?? (o.date === o.today ? clock(o.now) : DAY_START);
  const [h = 0, m = 0] = first.split(":").map(Number);
  const begin = Math.min(Math.ceil((h * 60 + m) / STEP_MIN) * STEP_MIN, LAST_START_MIN);
  const taken = [...o.events, ...ownHours(o.hours, o.date)];
  const time = (min: number) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
  for (let min = begin; min <= LAST_START_MIN; min += STEP_MIN) {
    const start = at(o.date, time(min));
    if (start === null) break;
    if (!taken.some((e) => overlaps(start, e))) return time(min);
  }
  return time(begin);
}

/** What is already in the hour from `time`, as one plain sentence; "" when it is free. Schedule comes first, then Capital's own hours. */
export function inTheWay(o: { date: string; time: string; hours: Row[]; events: DayEvent[] }): string {
  const start = at(o.date, o.time);
  if (start === null) return "";
  const events = o.events.filter((e) => overlaps(start, e)), first = events[0];
  if (first) {
    const more = events.length - 1;
    return `${first.title || "Something on your schedule"} is ${clock(first.start)} to ${clock(first.end)}${more ? `, and ${more} more ${more === 1 ? "event is" : "events are"} in that hour` : ""}.`;
  }
  const own = ownHours(o.hours, o.date).find((e) => overlaps(start, e));
  return own ? `${own.title || "Another hour"} is already planned for ${clock(own.start)}.` : "";
}

const fold = (s: string) => s.normalize("NFD").replace(/\p{Mn}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
export const MOST_TASKS = 5;

/**
 * Up to five of the person's open tasks for the words typed so far: every word has to be in the title, a title that begins
 * with them comes first. With nothing typed, the ones due soonest. A title already typed out in full is not offered again.
 */
export function matchTasks(tasks: readonly BoardTask[], typed: string): BoardTask[] {
  const query = fold(typed), words = query.split(" ").filter(Boolean), seen = new Set<string>();
  const rank = (title: string): number => (title.startsWith(query) ? 0 : words.every((w) => ` ${title}`.includes(` ${w}`)) ? 1 : 2);
  return tasks.flatMap((task) => {
    const title = fold(task.title);
    if (task.done || seen.has(title) || title === query || !words.every((w) => title.includes(w))) return [];
    seen.add(title);
    return [{ task, rank: rank(title) }];
  }).sort((a, b) => a.rank - b.rank || (a.task.due || "9999").localeCompare(b.task.due || "9999") || b.task.changed - a.task.changed)
    .slice(0, MOST_TASKS).map((x) => x.task);
}

/** When a task is due, in a word or two; "" when it has no date. */
export function dueWords(due: string, today: string): string {
  if (!due) return "";
  const days = Math.round((Date.parse(`${due}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
  if (!Number.isFinite(days)) return "";
  if (days < 0) return "Overdue";
  if (days < 2) return days ? "Due tomorrow" : "Due today";
  const day = new Date(`${due}T12:00:00`);
  return `Due ${day.toLocaleDateString(undefined, days < 7 ? { weekday: "short" } : { day: "numeric", month: "short" })}`;
}
