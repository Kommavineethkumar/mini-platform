// Words with several dates in them (an itinerary, a course plan, a match list) sent to Schedule: each line that names a day is
// one event to look at. Pure: SeveralEvents.tsx shows the lines, and only what the person leaves ticked is made. Read with the same
// reader as a typed event (typeEvent.ts), so English words for days, and it takes a line for no more than it says: a time under a
// line that is only a day belongs to that day, and a line without a time is a whole day, or one event over the days it names ("Jan 5 to 9").
import { dateInput, minuteOfInput, timeInput, type Draft } from "./form";
import { LIMITS, MINUTE, addDays, atMinute, dayFromKey, daysBetween, startOfDay, type Person, type Repeat, type ScheduleEvent, type Stored, type WeekStart } from "./model";
import { cutTo } from "./origin";
import { CLOCK_WORDS, DAY_WORDS, bare, plainDates, spokenTimes, type Sent } from "./sentIn";
import { numbersRead, readSeries, readStretch } from "./stretch";
import { UNREAD, daySaid, readLine, type Typed } from "./typeEvent";
import { wholeSpan } from "./wholeDays";

/** Events offered at once; more than this is a calendar, which has its own import. */
export const MANY_MAX = 50;
const MAX_LINES = 400, MAX_LINE = 300;

export interface ManyRow {
  key: number;
  /** The line it was read from, as it is shown. */
  line: string;
  /** The line over it that says the day, when its own does not. */
  under: string;
  title: string;
  /** `YYYY-MM-DD`. */
  date: string;
  /** The last of several whole days, `YYYY-MM-DD`; empty for one day. */
  last: string;
  /** `HH:MM`, or empty for the whole day. */
  start: string;
  /** Minutes, when the line says how long or until when. */
  length: number | null;
  include: boolean;
  /** An event of this name is there at this time already. */
  there: boolean;
  /** From a web page (fromPage.ts). What the page says beside the date, in place of the line; what the person should look at first; and what the event keeps in its notes. */
  said?: string; check?: string; notes?: string;
  /** Its hours are as the page writes them, with no time zone named. */
  floating?: true;
  /** How it comes back, when the page says so. */
  repeat?: Repeat; every?: number; until?: string; count?: number;
}
export interface Many { rows: ManyRow[]; /** Lines whose day is over. */ past: number; /** Lines past the first {@link MANY_MAX}. */ rest: number; /** Most of the text is such lines: a list, and not a text that mentions days. */ list: boolean; /** Lines of the person's own plan with a number or a day in them of which nothing was made. */ unread?: string[] }

/** "6pm: Light", "10:00: Check in": the colon is no part of the time. */
const AFTER_TIME = /(\d\s*[ap]\.?m\.?|\d[:.]\d\d)\s*:(?=\s)/gi;
/** "9 Gym", "10-11 Team meeting", "11-12:30: Report": an hour that nothing in the line says is one. */
const HOUR_FIRST = /^(\d{1,2}(?:\s*(?:-|–|—|to)\s*\d{1,2}(?::\d\d)?)?)(?:\s*[:–—-])?\s+(?=\p{L}{2})/u;
/** A weekday that stands for a day by itself: "Thu", "Wednesday:". */
const WEEKDAY = /^\W*(?:on\s+)?(sun|mon|tue|wed|thu|fri|sat)/i;
const OTHER_DAY = /\b(?:today|tomorrow|this|next|last|coming)\b|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b|\d(?:st|nd|rd|th)\b|\d[/-]\d+[/-]?/i;
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

interface Line { line: string; typed: Typed | null; last: number | null }
/**
 * A week written down from its first day to its last is one week. "Mon, Tue, Wed, Thu" on a Thursday is next Monday to next Thursday:
 * by itself that "Thu" would be today, and its events over.
 */
function oneWeek(read: Line[], weekStart: WeekStart): void {
  const days = read.flatMap(({ line, typed, last }) => {
    const word = typed?.dayNamed && typed.day !== null && last === null && !OTHER_DAY.test(line) ? WEEKDAY.exec(line)?.[1] : undefined;
    return typed && word ? [{ typed, at: (WEEKDAYS.indexOf(word.toLowerCase()) - weekStart + 7) % 7 }] : [];
  });
  if (days.some(({ at }, i) => at < (days[i - 1]?.at ?? 0))) return;
  let before = 0;
  for (const { typed } of days) {
    if (typed.day !== null && typed.day < before) typed.day = addDays(typed.day, 7);
    before = typed.day ?? before;
  }
}

/** What is left of a line once its day and time are out: a name, without the dashes, bars and brackets that held them apart. */
export const nameOf = (t: Typed): string => cutTo(t.title.replace(/^[\s,;:|.()–—-]+/, "").replace(/[\s,;:|(–—-]+$/, "").replace(/\(\s*\)/g, "").replace(/\s+/g, " ").trim(), LIMITS.title);
const names = (s: string): boolean => /\p{L}{2}/u.test(s);
/** "Day 3", "Week 2", "Date": words that count the days and name nothing. */
export const COUNTS = /^(?:day|week|session|lesson|round|matchday|date|when)\s*\d*$/i;

/**
 * The events the words of `s` name, line by line, soonest as they are written. `dayFirst` is for a plan the person pasted themselves:
 * "5/2" is then a date, and "every Tuesday 7pm" comes back. In words from elsewhere neither is taken for a plan.
 */
export function findMany(s: Pick<Sent, "text" | "title" | "reads">, o: { now: number; weekStart: WeekStart; stored: readonly Stored[]; dayFirst?: { is: boolean; /** Nothing in the text says so: it is how this person writes dates. */ guess: boolean } }): Many {
  const none: Many = { rows: [], past: 0, rest: 0, list: false };
  if (!s.reads || !s.text) return none;
  const lines = spokenTimes(s.text).split("\n").slice(0, MAX_LINES)
    // A row of a table is its cells side by side; the line under its head is nothing.
    .map((l) => bare((/^\s*\|/.test(l) || l.includes("\t") ? l.split(/[|\t]/).map((c) => c.trim()).filter((c) => c && !/^:?-+:?$/.test(c)).join(", ") : l).slice(0, MAX_LINE)))
    .filter((l) => /[\p{L}\p{N}]/u.test(l));
  const own = o.dayFirst, reading = { now: o.now, weekStart: o.weekStart, names: [], ...(own ? { dayFirst: own.is, several: true } : {}) };
  const read = lines.map((line): Line => {
    if (!DAY_WORDS.test(line) && !CLOCK_WORDS.test(line)) return { line, typed: null, last: null };
    // "Jan 5 to 9: Lisbon" is one event over those days.
    const words = own ? numbersRead(line, own.is) : line, several = readStretch(words, reading), clear = plainDates(words).replace(AFTER_TIME, "$1 ");
    return { line, typed: several?.typed ?? (own ? readSeries(clear, reading) : readLine(clear, reading)), last: several?.last ?? null };
  });
  oneWeek(read, o.weekStart);
  // "9 Gym" under a day is at 9 where other lines there have times that can be nothing else.
  const clocks = read.some(({ line, typed }) => typed?.start !== null && CLOCK_WORDS.test(line));
  const today = startOfDay(o.now), taken = new Set(o.stored.map((x) => `${x.value.title.trim().toLowerCase()}@${x.value.start}`));
  const rows: ManyRow[] = [], took = new Set<number>();
  let under: { day: number; name: string; line: string; /** The time of the line above, under the same day. */ at: number } | null = null, past = 0, rest = 0, used = 0;
  for (const [i, { line, typed: plain, last }] of read.entries()) {
    const hour: Typed | null = clocks && under && plain?.start === null && !plain.dayNamed && HOUR_FIRST.test(line) ? readLine(line.replace(HOUR_FIRST, "at $1 "), reading) : null;
    // The lines of a day follow each other: "2 bags to check" under 15:00 is no time.
    const bareHour: boolean = typeof hour?.start === "number" && under !== null && hour.start >= under.at, typed: Typed | null = bareHour ? hour : plain;
    if (own && typed && typed.repeat !== "none") {
      const title = nameOf(typed) || s.title, first = typed.day;
      if (first === null || !names(title)) continue;
      used++; took.add(i); under = null;
      if (typed.until && typed.until < dateInput(today)) { past++; continue; }
      // On several weekdays it is a row for each: every one is an event that comes back by itself (weekdays.ts).
      for (const on of typed.on ?? `${new Date(first).getDay()}`) {
        const day = typed.repeat === "weekly" ? addDays(first, (Number(on) - new Date(first).getDay() + 7) % 7) : first, start = typed.start === null ? day : atMinute(day, typed.start);
        if (typed.until && typed.until < dateInput(day)) continue;
        if (rows.length >= MANY_MAX) { rest++; continue; }
        const there = taken.has(`${title.toLowerCase()}@${start}`);
        rows.push({
          key: rows.length + 1, line, under: "", title: cutTo(title, LIMITS.title), date: dateInput(day), last: "", start: typed.start === null ? "" : timeInput(start), length: typed.length, include: !there, there,
          repeat: typed.repeat, every: typed.every, ...(typed.until ? { until: typed.until } : {}),
        });
      }
      continue;
    }
    if (typed?.repeat !== "none") continue;
    const named = typed.dayNamed && typed.day !== null && (last !== null || DAY_WORDS.test(line));
    const timed = typed.start !== null && (bareHour || CLOCK_WORDS.test(line));
    // A date that could not be read is a day of its own, and not that of the line above.
    if (!named && (!(timed && under) || UNREAD.test(line))) continue;
    const name = nameOf(typed), next = read[i + 1]?.typed;
    if (named && !timed && typed.day !== null) {
      // "Mon 28 Dec", or "Day 1: Mon 28 Dec, Lisbon" with times under it: the day of the lines that follow.
      const heads = !names(name) || COUNTS.test(name) || !!next && !next.dayNamed && next.start !== null && next.repeat === "none" && CLOCK_WORDS.test(read[i + 1]?.line ?? "") && !UNREAD.test(read[i + 1]?.line ?? "");
      under = heads ? { day: typed.day, name: COUNTS.test(name) ? "" : name, line, at: 0 } : null;
      if (heads) { used++; took.add(i); continue; }
    }
    const day = named ? typed.day : under?.day ?? null;
    if (day === null) continue;
    if (under && !named && typed.start !== null) under.at = typed.start;
    // "Sat 9 Jan 15:00" with nothing beside it: called what the text or its part is called.
    const title = names(name) && !COUNTS.test(name) ? name : under?.name || s.title;
    if (!title) continue;
    used++; took.add(i);
    const start = timed && typed.start !== null ? atMinute(day, typed.start) : day;
    if (timed ? start <= o.now : (last ?? day) < today) { past++; continue; }
    if (rows.length >= MANY_MAX) { rest++; continue; }
    const there = taken.has(`${title.toLowerCase()}@${start}`);
    rows.push({ key: rows.length + 1, line, under: named ? "" : under?.line ?? "", title: cutTo(title, LIMITS.title), date: dateInput(day), last: last === null ? "" : dateInput(last), start: timed ? timeInput(start) : "", length: typed.length, include: !there, there,
      ...(own?.guess && eitherWay(line) ? { check: `Read as ${daySaid(day, o.now)}.` } : {}) });
  }
  const unread = own ? read.filter((l, i) => l.typed && !took.has(i)).map((l) => l.line) : [];
  return { rows, past, rest, list: rows.length + rest >= 3 && used * 2 >= lines.length, ...(unread.length ? { unread } : {}) };
}

/** A date in figures that is a day whichever number is the month, with no weekday to say which. */
const eitherWay = (line: string): boolean => [...line.matchAll(FIGURES)].some(([, w, a, b]) => !w && a !== b && Number(a) <= 12 && Number(b) <= 12);
const FIGURES = /(?:\b((?:mon|tue|wed|thu|fri|sat|sun)[a-z]*),?\s+)?(?<![\w:.,/$€£#+-])(?!24\/7\b)(\d{1,2})\/(\d{1,2})(?:\/(?:20)?\d\d)?(?![\w/])/gi;
/**
 * Whether the dates in figures of a plan are the day first: one that is a day only one way round says it for all of them, and so does
 * one whose weekday fits only one way ("Fri 5/2"). Null when none does.
 */
export function daysFirst(text: string, now: number): boolean | null {
  const all = [...text.matchAll(FIGURES)];
  for (const [, , a, b] of all) if (Number(a) > 12 !== Number(b) > 12) return Number(a) > 12;
  const fits = (words: string, dayFirst: boolean, weekday: string): boolean => {
    const day = readLine(words, { now, weekStart: 1, names: [], dayFirst }).day;
    return day !== null && WEEKDAYS[new Date(day).getDay()] === weekday;
  };
  for (const [said, w] of all) {
    if (!w) continue;
    const weekday = w.slice(0, 3).toLowerCase(), figures = said.slice(said.search(/\d/)), day = fits(figures, true, weekday);
    if (day !== fits(figures, false, weekday)) return day;
  }
  return null;
}

/** Whether there is more than one event in it. */
export const isMany = (m: Many): boolean => m.rows.length + m.rest > 1;

/** What stops a row from being an event, or null. */
export function rowProblem(r: ManyRow): string | null {
  if (!r.title.trim()) return "Give it a title.";
  const day = dayFromKey(r.date), last = r.last ? dayFromKey(r.last) : day;
  if (day === null) return "Choose a date.";
  if (last === null || last < day) return "The last day is before the first one.";
  if (daysBetween(day, last) >= LIMITS.maxDays) return `An event lasts at most ${LIMITS.maxDays} days.`;
  return r.start && minuteOfInput(r.start) === null ? "Choose a start time, or leave it empty for the whole day." : null;
}

/** The event a row becomes: an hour long unless the line said how long, or midnight to midnight without a time. */
export function rowEvent(r: ManyRow, o: { host: Person; from: Draft["from"] }): ScheduleEvent | null {
  const day = dayFromKey(r.date), at = r.start ? minuteOfInput(r.start) : 0;
  if (rowProblem(r) || day === null || at === null) return null;
  const start = atMinute(day, at), long = r.length !== null && r.length >= LIMITS.minMinutes ? r.length : 60;
  const title = r.title.trim();
  return {
    title, kind: "meeting", ...(r.start ? { start, end: start + long * MINUTE } : wholeSpan(day, (r.last ? dayFromKey(r.last) : null) ?? day)), host: o.host, attendees: [],
    // A line longer than a name may be is kept whole.
    ...(r.notes ? { notes: r.notes } : r.line.length > LIMITS.title ? { notes: r.line } : {}), ...(o.from ? { from: o.from } : {}),
    // A repeating event is on one day at a time.
    ...(r.repeat && r.repeat !== "none" && !r.last ? { repeat: r.repeat, ...(r.every && r.every > 1 ? { every: r.every } : {}), ...(r.until ? { until: r.until } : {}), ...(r.count ? { count: r.count } : {}) } : {}),
  };
}

const words = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
/** Under the title of the list: where the lines come from, and what was left out. */
export function manySaid(m: Many, from = "what was sent"): string {
  return [
    m.rows.every((r) => r.there) && m.rest === 0 ? "All of these are on your schedule already." : `Each line that names a day, read from ${from}. Change or leave out any of them.`,
    m.past > 0 ? `${words(m.past, "line is", "lines are")} over and left out.` : "",
    m.unread?.length ? `Left out, with no day that could be read: ${m.unread.slice(0, 3).map((l) => `“${cutTo(l, 60)}”`).join(", ")}${m.unread.length > 3 ? ` and ${m.unread.length - 3} more` : ""}.` : "",
    m.rest > 0 ? `${words(m.rest, "more line does", "more lines do")} not fit here.` : "",
  ].filter(Boolean).join(" ");
}
