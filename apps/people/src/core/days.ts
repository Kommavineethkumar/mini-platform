// Birthdays, named days and "talk again by", counted from a day that is passed in. Pure: no clock and no time zone. A day is
// "YYYY-MM-DD", and sums are done on whole days in UTC, where no day is 23 or 25 hours long.
import type { Coming, Contact, KeepUp, YearDay } from "../types";
import { compareNames } from "./keys";

const DAY_MS = 86_400_000;
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Whether a month, a day of it and a year make a real day. Without a year, 29 February is one. */
export function isRealDay({ month, day, year }: YearDay): boolean {
  if (![month, day, year ?? 2000].every(Number.isInteger) || month < 1 || month > 12 || day < 1) return false;
  if (year !== undefined && (year < 1000 || year > 9999)) return false;
  return day <= new Date(Date.UTC(year ?? 2000, month, 0)).getUTCDate();
}

/** The parts of a "YYYY-MM-DD", or null when it is not a real day. */
export function readDay(day: string): Required<YearDay> | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return null;
  const parts = { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
  return isRealDay(parts) ? parts : null;
}

const numberOf = (d: Required<YearDay>): number => Date.UTC(d.year, d.month - 1, d.day) / DAY_MS;
const written = (n: number): string => new Date(n * DAY_MS).toISOString().slice(0, 10);

function dayNumber(day: string): number {
  const parts = readDay(day);
  if (!parts) throw new Error("That day is not a day in the calendar.");
  return numberOf(parts);
}

export const addDays = (day: string, days: number): string => written(dayNumber(day) + days);

/** The next time a day of the year comes round from `from` on. 29 February is kept on 28 February in a year without one. */
function nextOf(on: YearDay, from: number, firstYear: number): Required<YearDay> {
  for (let year = Math.max(firstYear, new Date(from * DAY_MS).getUTCFullYear()); ; year++) {
    const here = { month: on.month, day: isRealDay({ ...on, year }) ? on.day : 28, year };
    if (numberOf(here) >= from) return here;
  }
}

/**
 * What is coming within that many days, by day and then name. A "talk again by" that has passed is always in it, with the days
 * since as a negative number, so the oldest is first.
 */
export function coming(people: readonly Contact[], today: string, within: number): Coming[] {
  const from = dayNumber(today);
  const found: Coming[] = [];
  for (const { id, name, birthday, dates, keepUp } of people) {
    if (birthday && isRealDay(birthday)) {
      const next = nextOf(birthday, from, 0);
      // An age only when it can be one: not for a year that is still to come, or a slip like 1066.
      const age = birthday.year === undefined ? 0 : next.year - birthday.year;
      found.push({ id, name, kind: "birthday", day: written(numberOf(next)), inDays: numberOf(next) - from, label: age >= 1 && age <= 120 ? `Turns ${age}` : "Birthday" });
    }
    for (const date of dates) {
      if (!isRealDay(date)) continue;
      // A named day in a year still to come starts in that year.
      const next = nextOf(date, from, date.year ?? 0);
      found.push({ id, name, kind: "date", day: written(numberOf(next)), inDays: numberOf(next) - from, label: date.label });
    }
    const by = keepUp && readDay(keepUp.by);
    if (by) found.push({ id, name, kind: "talk", day: written(numberOf(by)), inDays: numberOf(by) - from, label: "Talk again" });
  }
  return found.filter((c) => c.inDays <= within).sort((a, b) => a.inDays - b.inDays || compareNames(a.name, b.name));
}

/** "4 May", or "4 May 1990" when the year is known. */
export const dayWords = ({ month, day, year }: YearDay): string => `${day} ${MONTHS[month - 1] ?? ""}${year === undefined ? "" : ` ${year}`}`;

/** "Today", "Tomorrow", "In 5 days", "4 May" beyond a week (with the year when it is a year or more away), "2 days ago". */
/** In words, from today. A passed "talk again by" says how far past it is: it is a day that was meant, not one that happened. */
export function whenWords({ day, inDays, kind }: Coming): string {
  if (kind === "talk" && inDays < 0) return inDays === -1 ? "1 day past" : `${-inDays} days past`;
  if (inDays === 0) return "Today";
  if (inDays === 1) return "Tomorrow";
  if (inDays === -1) return "Yesterday";
  if (inDays < 0) return `${-inDays} days ago`;
  if (inDays <= 7) return `In ${inDays} days`;
  const on = readDay(day);
  return on ? dayWords(inDays < 365 ? { month: on.month, day: on.day } : on) : day;
}

/** After "We talked" on a day: the next day follows from `everyDays`, and without it the reminder goes. */
export const nextTalk = (keepUp: KeepUp | undefined, talkedOn: string): KeepUp | undefined =>
  (keepUp?.everyDays ? { by: addDays(talkedOn, keepUp.everyDays), everyDays: keepUp.everyDays, lastTalked: talkedOn } : undefined);
