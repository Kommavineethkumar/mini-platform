// Several whole days in one line of words: "Lisbon, Jan 5 to 9", "Off site Mon to Wed". Pure, English like the rest of typeEvent.ts, whose
// reader takes one day; what it leaves of the line is the name here too.
import { LIMITS, addDays, dayFromKey, dayKey, daysBetween, startOfDay, startOfWeek } from "./model";
import { daySaid, readLine, type Reading, type Typed } from "./typeEvent";

const WEEKDAY = "mon(?:day)?|tue(?:s(?:day)?)?|wed(?:s|nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?";
const MONTH = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const TO = "(?:\\s*[-–—]\\s*|\\s+(?:to|until|till|through|thru)\\s+)";
const W = `(?:(?:${WEEKDAY})\\.?,?\\s+)?`, D = "\\d{1,2}(?:st|nd|rd|th)?", Y = "(?:,?\\s+(20\\d\\d)(?![\\d:]))?";
/** What may not follow a bare number that is the last day: a time, a half of the day, or something it counts. */
const NO_MORE = "(?![\\w%]|[:.,]\\d|\\s*[ap]\\.?m\\b|\\s*(?:h|hrs?|hours?|mins?|minutes?|days?|weeks?|months?|people|guests?|pages?|items?)\\b)";
const START = "(?<![\\w:.,/$€£#+-])(?:(?:from|on|between)\\s+)?";
interface Ends { a: string; b: string; yearA?: string | undefined; yearB?: string | undefined }
const SHAPES: { re: RegExp; ends: (g: string[]) => Ends }[] = [
  { re: new RegExp(`${START}(20\\d\\d-\\d\\d-\\d\\d)${TO}(20\\d\\d-\\d\\d-\\d\\d)(?![\\d-])`, "i"), ends: ([a = "", b = ""]) => ({ a, b, yearA: "", yearB: "" }) },
  // "Jan 30 to Feb 2", "Mon Dec 28 – Wed Dec 30"
  { re: new RegExp(`${START}${W}(${MONTH})\\.?\\s+(${D})${Y}${TO}${W}(${MONTH})\\.?\\s+(${D})${NO_MORE}${Y}`, "i"), ends: ([m, d, yearA, n, e, yearB]) => ({ a: `${m} ${d}`, b: `${n} ${e}`, yearA, yearB }) },
  // "30 Jan to 2 Feb"
  { re: new RegExp(`${START}${W}(${D})\\s+(?:of\\s+)?(${MONTH})\\.?${Y}${TO}${W}(${D})\\s+(?:of\\s+)?(${MONTH})\\b\\.?${Y}`, "i"), ends: ([d, m, yearA, e, n, yearB]) => ({ a: `${m} ${d}`, b: `${n} ${e}`, yearA, yearB }) },
  // "Jan 5 to 9", "Jan 5-9, 2027"
  { re: new RegExp(`${START}${W}(${MONTH})\\.?\\s+(${D})${TO}${W}(${D})${NO_MORE}(?!\\s+(?:${MONTH})\\b)${Y}`, "i"), ends: ([m, d, e, y]) => ({ a: `${m} ${d}`, b: `${m} ${e}`, yearA: y, yearB: y }) },
  // "5 to 9 Jan", "Mon 5 – Fri 9 January 2027"
  { re: new RegExp(`${START}${W}(${D})${TO}${W}(${D})\\s+(?:of\\s+)?(${MONTH})\\b\\.?(?!\\s+\\d{1,2}(?!\\d))${Y}`, "i"), ends: ([d, e, m, y]) => ({ a: `${m} ${d}`, b: `${m} ${e}`, yearA: y, yearB: y }) },
];
const WEEKDAYS = new RegExp(`${START}((?:(?:this|next|coming)\\s+)?(?:${WEEKDAY}))${TO}(${WEEKDAY})(?![\\w'’]|\\s+\\d)`, "i");
/** Words that say it comes back: then the days are not one stretch. */
const AGAIN = /\b(?:every|each|daily|weekly|fortnightly|monthly|yearly|annually)\b/i;
const PLURAL = /\b(?:mon|tues|wednes|thurs|fri|satur|sun)days\b/i;
const CLOCK = /\d[:.]\d\d|\d\s*[ap]\.?m\b|\b(?:noon|midday|midnight)\b/i;

export interface Stretch { /** The line without its days: a name, and its first day. */ typed: Typed; first: number; last: number }

/**
 * The stretch of whole days a line names, or null. A line with a clock time in it is about hours, one that repeats is a series, and more
 * than {@link LIMITS.maxDays} days are no single event: all of those are read as before. Days said without a year are the ones still
 * ahead, and a stretch that is going on now is this one.
 */
export function readStretch(line: string, r: Reading): Stretch | null {
  if (line.length > 500 || AGAIN.test(line)) return null;
  const found = (m: RegExpExecArray, first: number | null, last: number | null): Stretch | null => {
    if (first === null || last === null || last <= first || daysBetween(first, last) >= LIMITS.maxDays) return null;
    const typed = readLine(`${line.slice(0, m.index)} ${dayKey(first)} ${line.slice(m.index + m[0].length)}`, r);
    return typed.start !== null || typed.day !== first || typed.repeat !== "none" || CLOCK.test(line.replace(m[0], " ")) ? null : { typed, first, last };
  };
  const dates = datesIn(line, r);
  if (dates) return found(dates.m, dates.first, dates.last);
  // "Hike this weekend" is its two days, "next weekend" those of the week after this one.
  const end = /(?<![\w-])(?:on\s+|over\s+)?(this|next)\s+weekend(?![\w'’])/i.exec(line);
  if (end) {
    const saturday = addDays(startOfWeek(r.now, 1), /^n/i.test(end[1] ?? "") ? 12 : 5);
    return found(end, saturday, addDays(saturday, 1));
  }
  const m = WEEKDAYS.exec(line);
  if (!m) return null;
  const first = dayOf(m[1] ?? "", r.now, r), last = first === null ? null : dayOf(m[2] ?? "", first, r);
  return found(m, first, last);
}

/** "Swimming, Tuesdays 2pm, 12 January to 16 March": a line that comes back between two dates, with these as when it starts and ends. */
export function readSeries(typed: string, r: Reading): Typed {
  const line = inFigures(typed, r), dates = line.length <= 500 && (AGAIN.test(line) || PLURAL.test(line)) ? datesIn(line, r) : null;
  return readLine(dates && dates.first !== null && dates.last !== null && dates.last > dates.first
    ? `${line.slice(0, dates.m.index)} from ${dayKey(dates.first)} until ${dayKey(dates.last)} ${line.slice(dates.m.index + dates.m[0].length)}` : typed, r);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "15/2 - 19/2" as "15 Feb to 19 Feb". One date in figures alone is read by typeEvent.ts. */
export const numbersRead = (line: string, dayFirst: boolean): string => line.replace(new RegExp(`(?<![\\w:.,/])(\\d{1,2})/(\\d{1,2})(?:/((?:20)?\\d\\d))?${TO}${W}(\\d{1,2})/(\\d{1,2})(?:/((?:20)?\\d\\d))?(?![\\w/])`, "gi"),
  (all: string, a: string, b: string, y: string | undefined, c: string, d: string, z: string | undefined) => {
    const said = (one: string, two: string, year: string | undefined) => { const [day, month] = dayFirst ? [one, two] : [two, one], name = MONTHS[Number(month) - 1]; return name && `${day} ${name}${year ? ` ${year.length === 2 ? `20${year}` : year}` : ""}`; };
    const from = said(a, b, y), to = said(c, d, z);
    return from && to ? `${from} to ${to}` : all;
  });

/** The same for a line whose person is known to write the day first, or last. */
const inFigures = (line: string, r: Reading): string => (r.dayFirst === undefined || line.length > 500 ? line : numbersRead(line, r.dayFirst));

const dayOf = (words: string, from: number, r: Reading): number | null => { const t = readLine(words, { ...r, now: from, names: [] }); return t.dayNamed && !t.title ? t.day : null; };
/** The first and the last of two dates that a line names together, and where it does. */
function datesIn(line: string, r: Reading): { m: RegExpExecArray; first: number | null; last: number | null } | null {
  const today = startOfDay(r.now);
  const found = (m: RegExpExecArray, first: number | null, last: number | null) => ({ m, first, last });
  for (const { re, ends } of SHAPES) {
    const m = re.exec(line);
    if (!m) continue;
    const { a, b, yearA, yearB } = ends(m.slice(1).map((x) => x ?? ""));
    if (/^20/.test(a)) return found(m, dayFromKey(a), dayFromKey(b));
    const at = (words: string, year: number) => dayOf(`${words.replace(/(\d)(?:st|nd|rd|th)$/i, "$1")}, ${year}`, r.now, r);
    const now = new Date(today).getFullYear();
    /** The two days with the first in this year; the second may be in the one after. */
    const pair = (year: number): [number | null, number | null] => {
      const first = at(a, year), same = at(b, yearB ? Number(yearB) : year);
      return [first, first !== null && same !== null && same < first && !yearB ? at(b, year + 1) : same];
    };
    if (yearA) return found(m, ...pair(Number(yearA)));
    if (yearB) { const [first, last] = pair(Number(yearB)); return found(m, first !== null && last !== null && first > last ? at(a, Number(yearB) - 1) : first, last); }
    for (const year of [now - 1, now, now + 1]) { const [first, last] = pair(year); if (first !== null && last !== null && last >= today) return found(m, first, last); }
    return found(m, null, null);
  }
  return null;
}

/** "Jan 5 – 9", with the weekdays: "Tue, Jan 5 to Sat, Jan 9". */
export const stretchSaid = (first: number, last: number, now: number): string => (last > first ? `${daySaid(first, now)} to ${daySaid(last, now)}` : daySaid(first, now));

/** "Dentist tomorrow, all day": a whole day, said in words. Beside a clock time or a length they stay in the name. */
const ALL_DAY = /(?<![\w-])(?:for\s+)?(?:all[\s-]day|the\s+(?:whole|entire)\s+day)(?:\s+long)?(?![\w'’-])/i;

/** A line a person types: read as ever, and as its whole days when it names several or says "all day". Without a day it is today. */
export function readTyped(line: string, r: Reading): Typed {
  const m = line.length <= 500 && !CLOCK.test(line) ? ALL_DAY.exec(line) : null;
  const rest = m ? `${line.slice(0, m.index).replace(/[\s,;:–—-]+$/, "")} ${line.slice(m.index + m[0].length).replace(/^[\s,;:–—-]+/, "")}`.trim() : line;
  const several = readStretch(inFigures(rest, r), r);
  if (several) return { ...several.typed, last: several.last };
  if (m) {
    const t = readSeries(rest, r), day = t.day ?? startOfDay(r.now);
    if (t.start === null && t.length === null && t.title) return { ...t, day, last: day };
  }
  return readSeries(line, r);
}
