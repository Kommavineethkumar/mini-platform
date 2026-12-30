// "Remind me" of a countdown: the moments that make sense for it, from a month before to the day itself, the steps on the way and the
// next round numbers of one that counts up. The reminder is Mini's own and opens the countdown again. Pure, but for the asking.
import { remindMe } from "@mini/types/remindMe";
import type { Row } from "./core";
import { addDays, addMonths, dayInYear, daysBetween, momentOf, parts } from "./days";
import { marksOf } from "./way";

export interface Chance { key: string; label: string; day: string; at: number; /** What the reminder says. No dates in it: it stays true in another year. */ said: string; /** How it can come again by itself. */ again?: Record<string, unknown> }
export interface Reminded { /** The first of them. */ at: number; count: number }

/** Mini keeps no reminder that is further away. */
export const REACH_DAYS = 365;
const STEPS_SHOWN = 4, NEXT_SHOWN = 2, HOUR = 3_600_000;

/** How one of a yearly date comes again. A number of days before 29 February or the first days of March is another day in a leap year, so
 *  that one comes once; the day itself and the month before keep their own day of the month, whatever a shorter month made of it. */
function yearlyAgain(r: Row, key: string, day: string, date: number): Record<string, unknown> | undefined {
  if (key === "eve" || key === "week") {
    const before = daysBetween(day, r.day), at = (year: number) => addDays(dayInYear(r.date, year), -before).slice(5);
    if (at(2027) !== at(2028)) return undefined;
  } else if (parts(day)[2] < date) return { repeats: "year", day: date };
  return { repeats: "year" };
}
/** Those that are still ahead, soonest first, each at `time`. */
export function chancesOf(r: Row, today: string, time: string, now: number): Chance[] {
  if (r.group === "passed") return [];
  const all: Chance[] = [], put = (key: string, label: string, day: string, said: string, at = momentOf(day, time)) => { if (at > now && day <= addDays(today, REACH_DAYS - 1)) all.push({ key, label, day, at, said: `${r.name}${said}` }); };
  if (r.group === "coming") {
    const event = r.time ? momentOf(r.day, r.time) : null, date = parts(r.date)[2];
    // For what comes round every week or month, a month ahead is another one.
    if (!r.every) put("month", "A month before", addMonths(r.day, -1), " is in a month");
    if (r.every !== "week") put("week", "A week before", addDays(r.day, -7), " is in a week");
    put("eve", "The day before", addDays(r.day, -1), " is tomorrow");
    if (event === null || momentOf(r.day, time) < event) put("day", "On the day", r.day, " is today");
    if (event !== null) put("hour", "An hour before", r.day, " is in an hour", event - HOUR);
    for (const c of all) {
      if (r.yearly) { const again = yearlyAgain(r, c.key, c.day, date); if (again) c.again = again; }
      else if (r.every === "week") c.again = { every: "7d" };
      // The day before the last of a month is another day in each of them, so only the day itself comes again there.
      else if (r.every === "month" && (c.key === "day" || c.key === "hour")) c.again = { repeats: "month", day: date };
    }
  } else for (const m of marksOf(r, today).filter((x) => x.day && x.day > today && !x.step && !x.goal).slice(0, NEXT_SHOWN)) put(`n${m.day}`, m.text, m.day as string, `: ${m.text} today`);
  for (const s of (r.steps ?? []).filter((x) => !x.done && x.date).slice(0, STEPS_SHOWN)) put(`s${s.id}`, s.text, s.date as string, `: ${s.text}`);
  return all.sort((a, b) => a.at - b.at);
}

/** One for a day of the person's own choice. Null when that is over, or too far away. */
export function ownChance(r: Row, today: string, day: string, time: string, now: number): Chance | null {
  const at = day ? momentOf(day, time) : Number.NaN;
  return at > now && day <= addDays(today, REACH_DAYS - 1) ? { key: `o${day}`, label: "Another day", day, at, said: r.name } : null;
}

type Invoke = Parameters<typeof remindMe>[0];
/** A name of its own for each, so that the same one set twice is one reminder, at the new time. */
export const nameFor = (id: string, key: string): string => `cd.${id}.${key}`.replace(/[^\w.-]/g, "").slice(0, 40);
/** Sets them, soonest first. `done` hears of each one that is kept, for the case that a later one fails. */
export async function setReminders(invoke: Invoke, r: Row, app: string, workspace: string | undefined, chosen: readonly Chance[], again: boolean, done: (key: string) => void): Promise<Reminded> {
  let first = Number.POSITIVE_INFINITY;
  for (const c of [...chosen].sort((a, b) => a.at - b.at)) {
    const more = again ? c.again : undefined, zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const made = await remindMe((action, input) => {
      const { at, ...rest } = input as Record<string, unknown>;
      // Every week goes by its first time, and every month or year by the clock where the person is.
      return invoke(action, { ...rest, ...(more?.every ? { starts: at } : { at }), ...more, ...(more?.repeats && zone ? { timeZone: zone } : {}), id: nameFor(r.id, c.key) });
    }, { text: c.said, about: { app, params: { countdown: r.id }, ...(workspace ? { workspace } : {}) } }, c.at);
    done(c.key);
    first = Math.min(first, made.at);
  }
  return { at: first, count: chosen.length };
}
