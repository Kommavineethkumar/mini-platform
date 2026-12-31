// Calendar days as the person means them: `YYYY-MM-DD` from the computer's own clock, counted by calendar day so a clock
// change never skips or repeats one. Months are `YYYY-MM`, weeks start on Monday. Words are English, like the rest of the app. Pure.

import { beginsWithDate, sayDate, sayDaysOf } from "@mini/sdk/days";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** The years a workout may be in: outside them a date is a slip of the keyboard. */
const FIRST_YEAR = 1950;
const LAST_YEAR = 2199;
const DAY_MS = 86_400_000;

const pad = (n: number, width = 2): string => String(n).padStart(width, "0");

/** The day a moment falls on, on this computer's clock. */
export function dayOf(at: Date): string {
  return `${pad(at.getFullYear(), 4)}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

/** Year, month (1 to 12) and day as a date, or null when there is no such day. */
export function makeDay(year: number, month: number, day: number): string | null {
  if (![year, month, day].every(Number.isInteger) || year < FIRST_YEAR || year > LAST_YEAR || month < 1 || month > 12 || day < 1) return null;
  return day <= new Date(Date.UTC(year, month, 0)).getUTCDate() ? `${pad(year, 4)}-${pad(month)}-${pad(day)}` : null;
}

export function isDay(v: unknown): v is string {
  const m = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(v) : null;
  return !!m && makeDay(Number(m[1]), Number(m[2]), Number(m[3])) === v;
}
export const isMonth = (v: unknown): v is string => typeof v === "string" && isDay(`${v}-01`);

export const monthOf = (day: string): string => day.slice(0, 7);
const dayNumber = (day: string): number => Number(day.slice(8));

/** A day's place in the calendar: the next day is one more. */
export const dayCount = (day: string): number => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, dayNumber(day)) / DAY_MS;
const fromCount = (count: number): string => new Date(count * DAY_MS).toISOString().slice(0, 10);

/** `day` moved by whole calendar days. */
export const addDays = (day: string, by: number): string => fromCount(dayCount(day) + by);

/** 0 is Sunday. 1 January 1970 was a Thursday. */
const weekdayOf = (day: string): number => (((dayCount(day) + 4) % 7) + 7) % 7;
/** The first day of the week `day` is in. `first`: the day the person's weeks begin on, 1 for Monday to 7 for Sunday. */
export const weekOf = (day: string, first: number): string => addDays(day, -((weekdayOf(day) - first + 7) % 7));

const sameYear = (a: string, b: string): boolean => a.slice(0, 4) === b.slice(0, 4);
const yearIf = (day: string, today: string): string | undefined => (sameYear(day, today) ? undefined : day.slice(0, 4));
const monthName = (day: string): string => MONTHS[Number(day.slice(5, 7)) - 1] ?? "";
/** "December 2026" */
export const monthTitle = (month: string): string => `${monthName(month)} ${month.slice(0, 4)}`;

/** "3 December" or "December 3", as dates are written where the person is, with its year only when that is not this year. */
export const shortDate = (day: string, today: string, weekday?: string): string => sayDate(dayNumber(day), monthName(day), yearIf(day, today), weekday);

/** "Today", "Yesterday", "Thursday 3 December", or with the year when it is another one. */
export function dayTitle(day: string, today: string): string {
  if (day === today) return "Today";
  if (day === addDays(today, -1)) return "Yesterday";
  return shortDate(day, today, WEEKDAYS[weekdayOf(day)]);
}

/** "today", "yesterday" or "3 December": a day inside a sentence. */
export function dayInWords(day: string, today: string): string {
  if (day === today) return "today";
  if (day === addDays(today, -1)) return "yesterday";
  return shortDate(day, today);
}
/** The same after "on": "today", "yesterday", "on 3 December". */
export const onDay = (day: string, today: string): string => { const words = dayInWords(day, today); return beginsWithDate(words) ? `on ${words}` : words; };

/** "Mon", or "Mon 7" beside a list where the month is said above. */
export const weekdayShort = (day: string): string => `${(WEEKDAYS[weekdayOf(day)] ?? "").slice(0, 3)} ${dayNumber(day)}`;

/** "This week", "Last week", "7 to 13 December" or "28 December to 3 January", with the year when it is another one. */
export function weekTitle(from: string, today: string, first: number): string {
  const now = weekOf(today, first);
  if (from === now) return "This week";
  if (from === addDays(now, -7)) return "Last week";
  const end = addDays(from, 6);
  return monthName(from) === monthName(end) ? sayDaysOf(dayNumber(from), dayNumber(end), monthName(end), yearIf(end, today)) : `${shortDate(from, end)} to ${shortDate(end, today)}`;
}

/** The month (1 to 12) an English name or its usual short form means, or null. */
function monthFromWord(word: string): number | null {
  const w = word.toLowerCase().replace(/\.$/, "");
  if (w === "sept") return 9;
  const i = MONTHS.findIndex((m) => m.toLowerCase() === w || m.slice(0, 3).toLowerCase() === w);
  return i < 0 ? null : i + 1;
}

/** Monday to Sunday by name or usual short form, as the last such day up to today. */
function lastWeekday(word: string, today: string): string | null {
  const w = word.toLowerCase(), i = WEEKDAYS.findIndex((d) => d.toLowerCase() === w || d.slice(0, 3).toLowerCase() === w || (w === "tues" && d === "Tuesday") || (w === "thurs" && d === "Thursday"));
  return i < 0 ? null : addDays(today, -((weekdayOf(today) - i + 7) % 7));
}

/** Longer ago than this, a day typed without its year is a slip, or meant for a day still to come. */
const LAST_YEAR_DAYS = 200;
const NAMES = "mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?";
const PLAIN = "(?:the )?day before yesterday|yesterday(?: (?:morning|evening|afternoon))?|today|this (?:morning|afternoon|evening)|last night|\\d{4}-\\d\\d-\\d\\d";
const DATES = "(?:the )?\\d{1,2}(?:st|nd|rd|th)? \\p{L}{3,9}\\.?(?:,? \\d{4})?|\\p{L}{3,9}\\.? \\d{1,2}(?:st|nd|rd|th)?(?:,? \\d{4})?";
/** One after another, so that the 10 of "12, 10 yesterday" stays a number. */
const AT_END = [PLAIN, `(?:(?:on|last) )*(?:${NAMES})`, `(?:on )?(?:${DATES})`].map((words) => new RegExp(`^(.*?)(?:^|[\\s,]+)(${words})$`, "iu"));
/** At the start only what cannot be the exercise: "sun salutations" and "march 5 km" are none of these. */
const AT_START = new RegExp(`^(${PLAIN}|(?:(?:on|last) )+(?:${NAMES})|\\p{L}+day|on (?:${DATES})|\\d{1,2}(?:st|nd|rd|th)? \\p{L}{3,9})(?:$|[\\s,:]+)(.*)$`, "iu");

function meaning(words: string, today: string): string | null {
  const w = words.toLowerCase().replace(/^(?:(?:on|the|last) )+(?!night)/, "");
  if (/^(today|this )/.test(w)) return today;
  if (/^(yesterday|last night)/.test(w)) return addDays(today, -1);
  if (w.startsWith("day before")) return addDays(today, -2);
  if (isDay(w)) return w;
  const weekday = lastWeekday(w, today);
  if (weekday) return weekday === today && /^last /i.test(words) ? addDays(today, -7) : weekday;
  const dayFirst = /^(\d{1,2})(?:st|nd|rd|th)? (\p{L}+\.?)(?:,? (\d{4}))?$/u.exec(w), m = dayFirst ?? /^(\p{L}+\.?) (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?$/u.exec(w);
  const month = monthFromWord((dayFirst ? m?.[2] : m?.[1]) ?? "");
  if (!m || !month) return null;
  const day = Number(dayFirst ? m[1] : m[2]);
  if (m[3]) return makeDay(Number(m[3]), month, day);
  const year = Number(today.slice(0, 4)), thisYear = makeDay(year, month, day), lastYear = makeDay(year - 1, month, day);
  if (thisYear && thisYear <= today) return thisYear;
  return lastYear && lastYear >= addDays(today, -LAST_YEAR_DAYS) ? lastYear : thisYear;
}

/** Takes a day off the end or the start of a line: "yesterday", "on monday", "3 dec", "2026-12-03". Null when there is none. */
export function takeDay(text: string, today: string): { rest: string; date: string } | null {
  for (const [re, words, rest] of [...AT_END.map((re) => [re, 2, 1] as const), [AT_START, 1, 2] as const]) {
    const m = re.exec(text), date = m && meaning(m[words] ?? "", today);
    if (m && date) return { rest: (m[rest] ?? "").replace(/[\s,]+$/, "").replace(/^i /i, ""), date };
  }
  return null;
}

/** Whether a text ends in a day that is not there, like 31 feb, or 29 feb in this year. Its number is no minutes and no reps. */
export function noSuchDay(text: string, today: string): boolean {
  const m = /(?:^|\s)(?:(\d{1,2})(?:st|nd|rd|th)? (\p{L}{3,9})\.?|(\p{L}{3,9})\.? (\d{1,2})(?:st|nd|rd|th)?)$/iu.exec(text), month = monthFromWord(m?.[2] ?? m?.[3] ?? ""), day = Number(m?.[1] ?? m?.[4]);
  return !!month && day >= 29 && day <= 31 && !makeDay(Number(today.slice(0, 4)), month, day);
}
