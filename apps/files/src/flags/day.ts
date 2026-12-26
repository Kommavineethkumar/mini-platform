// Files to come back to (Labs): the day a mark waits for. It is typed in plain words ("friday", "in 2 weeks", "12 jan") in English or in
// the person's own language, kept as a day of the calendar with no time and no zone, and said back in words. Pure: the clock is handed in.
import { dateOrder, dayAt, midnight, shortDay, type Clock } from "../finder/dates";

export type { Clock };

const two = (n: number) => String(n).padStart(2, "0");
/** A moment as the day it is in, "2026-12-24". */
export const dayOf = (at: number): string => { const d = new Date(at); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
/** The first moment of a kept day, or nothing when it is no day. */
export const startOf = (day: string): number | undefined => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  return m ? dayAt(Number(m[1]), Number(m[2]), Number(m[3])) : undefined;
};
/** How many days from today: 0 today, -2 two days ago. Counted on the calendar, so a day the clocks change is one day too. */
export function daysTo(day: string, now: number): number {
  const a = startOf(day), t = new Date(now);
  if (a === undefined) return 0;
  const d = new Date(a);
  return Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(t.getFullYear(), t.getMonth(), t.getDate())) / 86_400_000);
}

/** "today", "tomorrow", "Friday", "2 days late", "12 Jan". */
export function dueWords(day: string, clock: Clock): string {
  const n = daysTo(day, clock.now), at = startOf(day);
  if (at === undefined) return "";
  if (n < 0) return n === -1 ? "1 day late" : `${(-n).toLocaleString("en-US")} days late`;
  if (n === 0) return "today";
  if (n === 1) return "tomorrow";
  return n < 7 ? new Date(at).toLocaleDateString(clock.locale, { weekday: "long" }) : shortDay(at, clock);
}
/** The whole of it, for a tooltip and under the field: "Friday 26 December", with the year when it is another one. */
export function fullDay(day: string, clock: Clock): string {
  const at = startOf(day);
  if (at === undefined) return "";
  const same = new Date(at).getFullYear() === new Date(clock.now).getFullYear();
  return new Date(at).toLocaleDateString(clock.locale, { weekday: "long", day: "numeric", month: "long", ...(same ? {} : { year: "numeric" }) });
}
/** Near enough to say on a row: past, today or in the next two days. */
export const isNear = (day: string, now: number): boolean => daysTo(day, now) <= 2;

const NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const DIGITS = [0x0660, 0x06f0, 0x0966];
const plain = (text: string) => text.normalize("NFKC").toLowerCase()
  .replace(/[\u0660-\u0669\u06f0-\u06f9\u0966-\u096f]/g, (c) => String(c.charCodeAt(0) - (DIGITS.find((from) => c.charCodeAt(0) >= from && c.charCodeAt(0) < from + 10) ?? 0)))
  .replace(/\s+/g, " ").trim();
const bare = (word: string) => plain(word).replace(/\.$/, "");

interface Names { days: Map<string, number>; months: Map<string, number>; near: Map<string, number> }
const made = new Map<string, Names>();
/** Weekdays (1 for Monday to 7), months (1 to 12) and today's neighbours by name, in English and in the person's own language. */
function namesFor(locale: string | undefined): Names {
  const known = made.get(locale ?? "");
  if (known) return known;
  const out: Names = { days: new Map([["tues", 2], ["weds", 3], ["thur", 4], ["thurs", 4]]), months: new Map([["sept", 9]]), near: new Map([["tonight", 0], ["now", 0], ["tmrw", 1], ["tmr", 1], ["tomorow", 1], ["day after tomorrow", 2]]) };
  const add = (into: Map<string, number>, word: string, n: number) => { const key = bare(word); if (key && !into.has(key)) into.set(key, n); };
  for (const lang of ["en", locale]) {
    try {
      for (const style of ["long", "short"] as const) {
        const day = new Intl.DateTimeFormat(lang, { weekday: style }), month = new Intl.DateTimeFormat(lang, { month: style }), dated = new Intl.DateTimeFormat(lang, { month: style, day: "numeric" });
        for (let i = 0; i < 7; i++) add(out.days, day.format(new Date(2024, 0, 1 + i)), i + 1);
        for (let i = 0; i < 12; i++) {
          add(out.months, month.format(new Date(2024, i, 15)), i + 1);
          // Some languages write a month another way beside a day ("12 stycznia").
          add(out.months, dated.formatToParts(new Date(2024, i, 15)).find((p) => p.type === "month")?.value ?? "", i + 1);
        }
      }
      const near = new Intl.RelativeTimeFormat(lang, { numeric: "auto" });
      for (const n of [0, 1, 2, -1]) { const word = near.format(n, "day"); if (!/\d/.test(word)) add(out.near, word, n); }
    } catch { /* A language this device does not know: English still works. */ }
  }
  made.set(locale ?? "", out);
  return out;
}

/** The day some plain words mean, or nothing when they mean none. A day with no year is the next one to come. */
export function readDay(text: string, clock: Clock): string | undefined {
  const said = plain(text).replace(/[,;!?]+/g, " ").replace(/\s+/g, " ").trim().replace(/^(?:(?:due|by|on|until|till|before|for)\s+)+/, "").replace(/^the\s+/, "").replace(/\s*\.$/, (dot) => /\d\.$/.test(plain(text)) ? dot : "");
  if (!said) return undefined;
  const now = new Date(clock.now), y = now.getFullYear(), m = now.getMonth() + 1, d = now.getDate(), names = namesFor(clock.locale);
  const from = (days: number) => dayOf(midnight(clock.now, days));
  const exact = (year: number, month: number, day: number) => { const at = dayAt(year < 100 ? 2000 + year : year, month, day); return at === undefined ? undefined : dayOf(at); };
  /** 29 February waits for a year that has one. */
  const coming = (month: number, day: number) => { for (let i = 0; i < 9; i++) { const one = exact(y + i, month, day); if (one && daysTo(one, clock.now) >= 0) return one; } return undefined; };
  const into = ((now.getDay() || 7) - clock.firstDay + 7) % 7, weekday = now.getDay() || 7;

  const near = names.near.get(bare(said));
  if (near !== undefined) return from(near);
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(said) ?? /^(\d{4})年\s?(\d{1,2})月\s?(\d{1,2})日?$/.exec(said);
  if (iso) return exact(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const cjk = /^(\d{1,2})月\s?(\d{1,2})日?$/.exec(said);
  if (cjk) return coming(Number(cjk[1]), Number(cjk[2]));

  const span = /^(?:in |within )?(\d{1,3}|[a-z]+) (day|week|fortnight|month|year)s?(?: from (?:now|today))?$/.exec(said);
  const n = span ? NUMBERS[span[1] ?? ""] ?? Number(span[1]) : Number.NaN;
  if (span && Number.isInteger(n)) {
    if (span[2] === "day") return from(n);
    if (span[2] === "week" || span[2] === "fortnight") return from(n * (span[2] === "week" ? 7 : 14));
    // A month from 31 January is the last of February.
    const month = m + (span[2] === "month" ? n : 12 * n), last = new Date(y, month, 0).getDate();
    return dayOf(new Date(y, month - 1, Math.min(d, last)).getTime());
  }
  // The Monday of it, also where the week begins on a Sunday.
  if (said === "next week") return from(7 - into + ((8 - clock.firstDay) % 7));
  if (said === "next month") return dayOf(new Date(y, m, 1).getTime());
  if (said === "next year") return exact(y + 1, 1, 1);
  if (/^(?:this |end of (?:the |this )?)week$/.test(said)) return from(weekday <= 5 ? 5 - weekday : 7 - weekday);
  if (/^(?:this )?weekend$/.test(said)) return from(weekday >= 6 ? 0 : 6 - weekday);
  if (/^(?:this month|(?:end|last day) of (?:the |this )?month|month end)$/.test(said)) return dayOf(new Date(y, m, 0).getTime());
  if (/^(?:end of (?:the |this )?year|this year)$/.test(said)) return exact(y, 12, 31);

  const next = /^next (.+)$/.exec(said), wanted = names.days.get(bare((next?.[1] ?? said).replace(/^this /, "")));
  if (wanted !== undefined) return next ? from(7 - into + ((wanted - clock.firstDay + 7) % 7)) : from((wanted - weekday + 7) % 7);

  const nth = /^(\d{1,2})(?:st|nd|rd|th)$/.exec(said);
  if (nth) {
    for (let i = 0; i < 12; i++) { const one = exact(new Date(y, m - 1 + i, 1).getFullYear(), new Date(y, m - 1 + i, 1).getMonth() + 1, Number(nth[1])); if (one && daysTo(one, clock.now) >= 0) return one; }
    return undefined;
  }
  // "12 jan", "jan 12th 2027", "12. januar", "12 de enero de 2027", and with the weekday in front.
  const words = said.replace(/(\d)(?:st|nd|rd|th|º|er)\b/g, "$1").split(" ").filter((w) => w !== "of" && w !== "de" && w !== "del" && w !== "d'");
  if (words.length > 2 && names.days.has(bare(words[0] ?? ""))) words.shift();
  const month = words.findIndex((w) => names.months.has(bare(w)));
  if (month >= 0 && words.length >= 2 && words.length <= 3) {
    const rest = words.filter((_, i) => i !== month).map((w) => /^\d{1,4}\.?$/.test(w) ? Number.parseInt(w, 10) : Number.NaN), [day = Number.NaN, year] = rest, which = names.months.get(bare(words[month] ?? "")) ?? 0;
    if (rest.some(Number.isNaN)) return undefined;
    return year === undefined ? coming(which, day) : exact(year, which, day);
  }
  const numeric = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2}|\d{4}))?\.?$/.exec(said);
  if (numeric) {
    const a = Number(numeric[1]), b = Number(numeric[2]), order = dateOrder(clock.locale);
    // A number over 12 can only be the day, whichever way round dates are written here.
    const monthFirst = a > 12 ? false : b > 12 ? true : order.indexOf("m") < order.indexOf("d");
    const [day, mon] = monthFirst ? [b, a] : [a, b];
    return numeric[3] === undefined ? coming(mon, day) : exact(Number(numeric[3]), mon, day);
  }
  return undefined;
}
