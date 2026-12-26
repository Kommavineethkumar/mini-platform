// A day in plain words: "friday", "next friday", "in 3 weeks", "12 march", "the 14th", "3/2", in the person's own language and in
// English. Dates themselves are read by the templates' reader (templates/dates.ts); here are the words around them. The answer
// is always shown before it is used, so where a phrase could mean two days the plainer one is taken.
import { homeDates } from "@mini/types/region";
import { findDates } from "../templates/dates";
import { addDays, addMonths, dateOf, nextWeekday, realDay } from "./model";

type NotDay = "empty" | "unknown" | "past" | "today" | "far";
export type When = { day: string; why?: undefined } | { day: null; why: NotDay };
const YEARS_MOST = 10;

const languages = (): string[] => { try { return [homeDates(), ...(navigator.languages ?? []), navigator.language].filter((l): l is string => !!l); } catch { return []; } };
const bare = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[\s\u00a0]+/g, " ").trim().replace(/[.,!]+$/, "").trim();

const NUMBERS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const count = (s: string): number => (/^\d+$/.test(s) ? Number(s) : s === "a" || s === "an" ? 1 : s === "a couple of" ? 2 : NUMBERS.indexOf(s));
type Unit = "day" | "week" | "month" | "year";
const ahead = (today: string, n: number, unit: Unit): string => (unit === "day" ? addDays(today, n) : unit === "week" ? addDays(today, n * 7) : addMonths(today, unit === "month" ? n : n * 12));

const weekdays = new Map<string, Map<string, number>>();
/** The names of the days of the week, long and short, in `locales` and in English. */
function weekdayNames(locales: readonly string[]): Map<string, number> {
  const key = locales.join("|"), had = weekdays.get(key);
  if (had) return had;
  const out = new Map<string, number>();
  for (const locale of new Set([...locales, "en"])) {
    for (const weekday of ["long", "short"] as const) for (let i = 0; i < 7; i++) {
      // 1 February 2026 is a Sunday.
      try { const name = bare(new Date(2026, 1, 1 + i, 12).toLocaleDateString(locale, { weekday })); if (!out.has(name)) out.set(name, i); } catch { /* a language this browser does not know */ }
    }
  }
  for (const [name, i] of [["tues", 2], ["weds", 3], ["thur", 4], ["thurs", 4]] as const) if (!out.has(name)) out.set(name, i);
  weekdays.set(key, out);
  return out;
}

/** "morgen", "la semaine prochaine", "in 3 Tagen": how each language itself says so many days, weeks or months from now. */
function saidLocally(s: string, today: string, locales: readonly string[]): string | null {
  const n = Number(/\d+/.exec(s)?.[0] ?? Number.NaN);
  for (const locale of new Set(locales)) {
    try {
      const auto = new Intl.RelativeTimeFormat(locale, { numeric: "auto" }), always = new Intl.RelativeTimeFormat(locale, { numeric: "always" });
      if (bare(auto.format(0, "day")) === s) return today;
      for (const unit of ["day", "week", "month", "year"] as const) {
        if (bare(auto.format(1, unit)) === s) return unit === "week" ? nextWeekday(today, 1) : ahead(today, 1, unit);
        if (unit === "day" && bare(auto.format(2, unit)) === s) return addDays(today, 2);
        if (n <= 999 && bare(always.format(n, unit)) === s) return ahead(today, n, unit);
      }
    } catch { /* a language this browser does not know */ }
  }
  return null;
}

function plainWords(s: string, today: string, locales: readonly string[]): string | null {
  if (s === "today") return today;
  if (/^(tomorrow|tmrw|tomorow|tommorow|tommorrow)$/.test(s)) return addDays(today, 1);
  if (s === "day after tomorrow") return addDays(today, 2);
  if (s === "next week") return nextWeekday(today, 1);
  if (s === "weekend" || s === "this weekend") return nextWeekday(today, 6);
  if (/^end of (the |this )?month$/.test(s)) { const [y = 0, m = 1] = today.split("-").map(Number); return realDay(y, m, new Date(y, m, 0, 12).getDate()); }
  if (/^next (month|year)$/.test(s)) return ahead(today, 1, s.slice(5) as Unit);
  if (/^(in )?a fortnight$/.test(s)) return addDays(today, 14);
  const many = /^(?:in )?(\d{1,4}|an?|a couple of|[a-z]+) (day|week|month|year)s?(?: from now| from today)?$/.exec(s);
  if (many) { const n = count(many[1] ?? ""); const unit = many[2] as Unit; return n < 0 ? null : ahead(today, unit === "year" ? Math.min(n, 99) : n, unit); }
  const names = weekdayNames(locales), next = /^(next|this|coming) (.+)$/.exec(s), named = names.get(next?.[2] ?? s);
  if (named !== undefined) {
    // "next friday" said on a Tuesday is the one in the week after this one.
    if (next?.[1] === "next") { const monday = nextWeekday(today, 1); return dateOf(monday).getDay() === named ? monday : nextWeekday(monday, named); }
    return nextWeekday(today, named);
  }
  return saidLocally(s, today, locales);
}

/** The first day after today that is the `d`th of a month (of month `m`, when one was named). */
function coming(today: string, d: number, m?: number): string | null {
  const [y = 0, now = 1] = today.split("-").map(Number);
  // Up to eight years on: 29 February.
  for (let i = 0; i <= (m === undefined ? 12 : 8); i++) {
    const day = m === undefined ? realDay(y + Math.floor((now - 1 + i) / 12), ((now - 1 + i) % 12) + 1, d) : realDay(y + i, m, d);
    if (day && day > today) return day;
  }
  return null;
}

/** A date written out. "none": it reads as a date the calendar does not have. */
function dated(text: string, today: string, locales: readonly string[]): string | "none" | null {
  const nth = /^(\d{1,2})(?:st|nd|rd|th)?\.?$/i.exec(text);
  if (nth) return coming(today, Number(nth[1])) ?? "none";
  const whole = (s: string) => findDates(s, locales).find((f) => f.unit === "day" && f.from === 0 && f.to === s.length)?.reads ?? null;
  const reads = whole(text);
  // 12/3: the day and the month in the order they are written here, without a year.
  const short = reads ? null : /^(\d{1,2})([/.-])(\d{1,2})\2?$/.exec(text);
  const of = reads?.[0] ?? (short ? whole(`${short[1]}/${short[3]}/2028`)?.[0] : undefined);
  if (!of || of.d === undefined) return null;
  return (reads && of.y !== undefined ? realDay(of.y, of.m, of.d) : coming(today, of.d, of.m)) ?? "none";
}

/** The day `text` names, seen from `today`, or why it is not one a note can come back on. */
export function readWhen(text: string, today: string, locales: readonly string[] = languages()): When {
  const tidy = text.normalize("NFKC").replace(/[\s\u00a0]+/g, " ").trim().replace(/[,!]+$/, "").replace(/^(?:back |by )?(?:on )?(?:the )?/i, "");
  if (!tidy) return { day: null, why: "empty" };
  if (tidy.length > 60) return { day: null, why: "unknown" };
  const day = plainWords(bare(tidy), today, locales) ?? plainWords(bare(text), today, locales) ?? dated(tidy, today, locales);
  if (!day || day === "none") return { day: null, why: "unknown" };
  if (day <= today) return { day: null, why: day === today ? "today" : "past" };
  return day > addMonths(today, YEARS_MOST * 12) ? { day: null, why: "far" } : { day };
}

/** `day` written out with its year in the person's own way, as `readWhen` reads it back; else as 2027-01-04. */
export function writeWhen(day: string, today: string): string {
  const words = dateOf(day).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  return readWhen(words, today).day === day ? words : day;
}

export const WHEN_NOT: Record<NotDay, string> = {
  empty: "",
  unknown: "Try “Friday”, “12 March” or “in 3 weeks”.",
  past: "That day has passed. Choose a day after today.",
  today: "That is today. Choose a day after today.",
  far: `That is more than ${YEARS_MOST} years away.`,
};
