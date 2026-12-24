// Words with several dates in them (an itinerary, a course plan, a match list) sent to Schedule: each line that names a day is
// one event to look at. Pure: SeveralEvents.tsx shows the lines, and only what the person leaves ticked is made. Read with the same
// reader as a typed event (typeEvent.ts), so English words for days, and it takes a line for no more than it says: a time under a
// line that is only a day belongs to that day, and a line without a time is a whole day, or one event over the days it names ("Jan 5 to 9").
import { dateInput, minuteOfInput, timeInput, type Draft } from "./form";
import { LIMITS, MINUTE, atMinute, dayFromKey, daysBetween, startOfDay, type Person, type Repeat, type ScheduleEvent, type Stored, type WeekStart } from "./model";
import { cutTo } from "./origin";
import { CLOCK_WORDS, DAY_WORDS, bare, plainDates, spokenTimes, type Sent } from "./sentIn";
import { readStretch } from "./stretch";
import { readLine, type Typed } from "./typeEvent";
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
export interface Many { rows: ManyRow[]; /** Lines whose day is over. */ past: number; /** Lines past the first {@link MANY_MAX}. */ rest: number; /** Most of the text is such lines: a list, and not a text that mentions days. */ list: boolean }

/** "6pm: Light", "10:00: Check in": the colon is no part of the time. */
const AFTER_TIME = /(\d\s*[ap]\.?m\.?|\d[:.]\d\d)\s*:(?=\s)/gi;
/** What is left of a line once its day and time are out: a name, without the dashes, bars and brackets that held them apart. */
export const nameOf = (t: Typed): string => cutTo(t.title.replace(/^[\s,;:|.()–—-]+/, "").replace(/[\s,;:|(–—-]+$/, "").replace(/\(\s*\)/g, "").replace(/\s+/g, " ").trim(), LIMITS.title);
const names = (s: string): boolean => /\p{L}{2}/u.test(s);
/** "Day 3", "Week 2", "Date": words that count the days and name nothing. */
export const COUNTS = /^(?:day|week|session|lesson|round|matchday|date|when)\s*\d*$/i;

/** The events the words of `s` name, line by line, soonest as they are written. */
export function findMany(s: Pick<Sent, "text" | "title" | "reads">, o: { now: number; weekStart: WeekStart; stored: readonly Stored[] }): Many {
  const none: Many = { rows: [], past: 0, rest: 0, list: false };
  if (!s.reads || !s.text) return none;
  const lines = spokenTimes(s.text).split("\n").slice(0, MAX_LINES)
    // A row of a table is its cells side by side; the line under its head is nothing.
    .map((l) => bare((/^\s*\|/.test(l) || l.includes("\t") ? l.split(/[|\t]/).map((c) => c.trim()).filter((c) => c && !/^:?-+:?$/.test(c)).join(", ") : l).slice(0, MAX_LINE)))
    .filter((l) => /[\p{L}\p{N}]/u.test(l));
  const reading = { now: o.now, weekStart: o.weekStart, names: [] };
  const read = lines.map((line) => {
    if (!DAY_WORDS.test(line) && !CLOCK_WORDS.test(line)) return { line, typed: null, last: null };
    // "Jan 5 to 9: Lisbon" is one event over those days.
    const several = readStretch(line, reading);
    return { line, typed: several?.typed ?? readLine(plainDates(line).replace(AFTER_TIME, "$1 "), reading), last: several?.last ?? null };
  });
  const today = startOfDay(o.now), taken = new Set(o.stored.map((x) => `${x.value.title.trim().toLowerCase()}@${x.value.start}`));
  const rows: ManyRow[] = [];
  let under: { day: number; name: string; line: string } | null = null, past = 0, rest = 0, used = 0;
  for (const [i, { line, typed, last }] of read.entries()) {
    if (typed?.repeat !== "none") continue;
    const named = typed.dayNamed && typed.day !== null && (last !== null || DAY_WORDS.test(line));
    const timed = typed.start !== null && CLOCK_WORDS.test(line);
    if (!named && !(timed && under)) continue;
    const name = nameOf(typed), next = read[i + 1]?.typed;
    if (named && !timed && typed.day !== null) {
      // "Mon 28 Dec", or "Day 1: Mon 28 Dec, Lisbon" with times under it: the day of the lines that follow.
      const heads = !names(name) || COUNTS.test(name) || !!next && !next.dayNamed && next.start !== null && CLOCK_WORDS.test(read[i + 1]?.line ?? "");
      under = heads ? { day: typed.day, name: COUNTS.test(name) ? "" : name, line } : null;
      if (heads) { used++; continue; }
    }
    const day = named ? typed.day : under?.day ?? null;
    if (day === null) continue;
    // "Sat 9 Jan 15:00" with nothing beside it: called what the text or its part is called.
    const title = names(name) && !COUNTS.test(name) ? name : under?.name || s.title;
    if (!title) continue;
    used++;
    const start = timed && typed.start !== null ? atMinute(day, typed.start) : day;
    if (timed ? start <= o.now : (last ?? day) < today) { past++; continue; }
    if (rows.length >= MANY_MAX) { rest++; continue; }
    const there = taken.has(`${title.toLowerCase()}@${start}`);
    rows.push({ key: rows.length + 1, line, under: named ? "" : under?.line ?? "", title: cutTo(title, LIMITS.title), date: dateInput(day), last: last === null ? "" : dateInput(last), start: timed ? timeInput(start) : "", length: typed.length, include: !there, there });
  }
  return { rows, past, rest, list: rows.length + rest >= 3 && used * 2 >= lines.length };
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
    m.rest > 0 ? `${words(m.rest, "more line does", "more lines do")} not fit here.` : "",
  ].filter(Boolean).join(" ");
}
