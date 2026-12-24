// Planning an hour with the day in view: what is in the way of a chosen time, and which open Board tasks match what is being
// typed. Pure. It only suggests: any time and any words can still be planned. The next open hour is planTimes.ts `freeTime`.
import type { Row } from "../core";
import { clockWord, overlapsHour, plannedAt } from "../planTimes";
import { hourStart } from "../todayGlanceModel";
import { type BoardTask, clock, type DayEvent, line } from "./read";

/** What is already in the hour from `time`, as one plain sentence; "" when it is free. Schedule comes first, then Capital's own hours. */
export function inTheWay(o: { date: string; time: string; hours: readonly Row[]; events: readonly DayEvent[] }): string {
  const start = hourStart({ id: "", date: o.date, startTime: o.time });
  if (start === null) return "";
  const events = o.events.filter((e) => overlapsHour(start, e)), first = events[0];
  if (first) {
    const more = events.length - 1;
    return `${first.title || "Something on your schedule"} is ${clockWord(clock(first.start))} to ${clockWord(clock(first.end))}${more ? `, and ${more} more ${more === 1 ? "event is" : "events are"} in that hour` : ""}.`;
  }
  const own = plannedAt(o.hours, start);
  return own ? `${own.intention ? `“${line(own.intention)}”` : "Another hour"} is already at ${clockWord(own.startTime)}. You can still save this one, and both are kept.` : "";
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
