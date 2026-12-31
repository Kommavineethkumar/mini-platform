// Birthdays and named days, counted from a day that is passed in. Pure: no clock and no time zone. A day is
// "YYYY-MM-DD", and sums are done on whole days in UTC, where no day is 23 or 25 hours long.
import { sayDate } from "@mini/sdk/days";
import type { Coming, Contact, YearDay } from "../types";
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

/** The next time a day of the year comes round from `from` on. 29 February is kept on 28 February in a year without one. */
function nextOf(on: YearDay, from: number, firstYear: number): Required<YearDay> {
  for (let year = Math.max(firstYear, new Date(from * DAY_MS).getUTCFullYear()); ; year++) {
    const here = { month: on.month, day: isRealDay({ ...on, year }) ? on.day : 28, year };
    if (numberOf(here) >= from) return here;
  }
}

/** What is coming within that many days, by day and then name. */
export function coming(people: readonly Contact[], today: string, within: number): Coming[] {
  const from = dayNumber(today);
  const found: Coming[] = [];
  for (const { id, name, birthday, dates } of people) {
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
      // How many years it is, for a day that has its year: a wedding day, or the day somebody died.
      const years = date.year === undefined ? 0 : next.year - date.year;
      found.push({ id, name, kind: "date", day: written(numberOf(next)), inDays: numberOf(next) - from, label: years >= 1 && years <= 200 ? `${date.label}, ${years} ${years === 1 ? "year" : "years"}` : date.label });
    }
  }
  return found.filter((c) => c.inDays <= within).sort((a, b) => a.inDays - b.inDays || compareNames(a.name, b.name));
}

/** What was within that many days before today, the latest first: a birthday that somebody was away for can still be wished. */
export const passed = (people: readonly Contact[], today: string, within: number): Coming[] =>
  coming(people, written(dayNumber(today) - within), within - 1)
    .map((c) => ({ ...c, inDays: c.inDays - within, label: c.kind === "birthday" ? c.label.replace(/^Turns /, "Turned ") : c.label })).sort((a, b) => b.inDays - a.inDays);

/** "4 May" or "May 4", as dates are written where the person is, with the year when it is known. */
export const dayWords = ({ month, day, year }: YearDay): string => sayDate(day, MONTHS[month - 1] ?? "", year);
