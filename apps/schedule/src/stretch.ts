// Several whole days in one line of words: "Lisbon, Jan 5 to 9", "Off site Mon to Wed". Pure, English like the rest of typeEvent.ts, whose
// reader takes one day; what it leaves of the line is the name here too.
import { LIMITS, dayFromKey, dayKey, daysBetween, startOfDay } from "./model";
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
const CLOCK = /\d[:.]\d\d|\d\s*[ap]\.?m\b|\b(?:noon|midday|midnight)\b/i;

export interface Stretch { /** The line without its days: a name, and its first day. */ typed: Typed; first: number; last: number }

/**
 * The stretch of whole days a line names, or null. A line with a clock time in it is about hours, one that repeats is a series, and more
 * than {@link LIMITS.maxDays} days are no single event: all of those are read as before. Days said without a year are the ones still
 * ahead, and a stretch that is going on now is this one.
 */
export function readStretch(line: string, r: Reading): Stretch | null {
  if (line.length > 500 || AGAIN.test(line)) return null;
  const today = startOfDay(r.now);
  const day = (words: string, from: number): number | null => { const t = readLine(words, { ...r, now: from, names: [] }); return t.dayNamed && !t.title ? t.day : null; };
  const found = (m: RegExpExecArray, first: number | null, last: number | null): Stretch | null => {
    if (first === null || last === null || last <= first || daysBetween(first, last) >= LIMITS.maxDays) return null;
    const typed = readLine(`${line.slice(0, m.index)} ${dayKey(first)} ${line.slice(m.index + m[0].length)}`, r);
    return typed.start !== null || typed.day !== first || typed.repeat !== "none" || CLOCK.test(line.replace(m[0], " ")) ? null : { typed, first, last };
  };
  for (const { re, ends } of SHAPES) {
    const m = re.exec(line);
    if (!m) continue;
    const { a, b, yearA, yearB } = ends(m.slice(1).map((x) => x ?? ""));
    if (/^20/.test(a)) return found(m, dayFromKey(a), dayFromKey(b));
    const at = (words: string, year: number) => day(`${words.replace(/(\d)(?:st|nd|rd|th)$/i, "$1")}, ${year}`, r.now);
    const now = new Date(today).getFullYear();
    /** The two days with the first in this year; the second may be in the one after. */
    const pair = (year: number): [number | null, number | null] => {
      const first = at(a, year), same = at(b, yearB ? Number(yearB) : year);
      return [first, first !== null && same !== null && same < first && !yearB ? at(b, year + 1) : same];
    };
    if (yearA) return found(m, ...pair(Number(yearA)));
    if (yearB) { const [first, last] = pair(Number(yearB)); return found(m, first !== null && last !== null && first > last ? at(a, Number(yearB) - 1) : first, last); }
    for (const year of [now - 1, now, now + 1]) { const [first, last] = pair(year); if (first !== null && last !== null && last >= today) return found(m, first, last); }
    return null;
  }
  const m = WEEKDAYS.exec(line);
  if (!m) return null;
  const first = day(m[1] ?? "", r.now), last = first === null ? null : day(m[2] ?? "", first);
  return found(m, first, last);
}

/** "Jan 5 – 9", with the weekdays: "Tue, Jan 5 to Sat, Jan 9". */
export const stretchSaid = (first: number, last: number, now: number): string => (last > first ? `${daySaid(first, now)} to ${daySaid(last, now)}` : daySaid(first, now));

/** A line a person types: read as ever, and as its whole days when it names several. */
export function readTyped(line: string, r: Reading): Typed {
  const several = readStretch(line, r);
  return several ? { ...several.typed, last: several.last } : readLine(line, r);
}
