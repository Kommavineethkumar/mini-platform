// A task that repeats: the pattern, its words, its next date, and the one plain line of the notes that holds it. Nothing new is
// stored on the board: "Repeats every week on Monday" reads the same to a person on an older version, to an agent and to this
// one, which draws it as the Repeat control and leaves it out of the notes box. A finished task says "Repeated …" with the
// date of the one that follows it, so only one task of a series ever repeats. Pure: dates are days, never moments, so clocks
// that change and time zones do not come into it.
import { linesOutsideCode } from "./steps";

/** `every` days, weeks or months; a weekday pattern is every Monday to Friday. */
export interface Repeat {
  unit: "day" | "weekday" | "week" | "month";
  every: number;
  /** Weekly: 0 is Sunday, in the order Monday to Sunday. */
  days: number[];
  /** Monthly: 1 to 31. A shorter month has it on its last day. */
  date: number;
  /** The column the next one starts in, by name; without one, the first. */
  column?: string;
}
export const EVERY_MAX = 99;

export const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
/** Monday first, for everyone: teammates whose weeks start on another day still get the same dates. */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

// ---- days as numbers
const DAY_MS = 86_400_000;
const isDay = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && dayOf(num(s)) === s;
const num = (day: string): number => Math.round(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) / DAY_MS);
const dayOf = (n: number): string => { const d = new Date(n * DAY_MS); return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10); };
const dow = (n: number): number => (((n + 4) % 7) + 7) % 7;
/** Weeks from Monday to Sunday, counted from one of 1969. */
const week = (n: number): number => Math.floor((n + 3) / 7);
const month = (day: string): number => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;
/** That date of a month, or its last day where it is shorter. */
function inMonth(m: number, date: number): number {
  const y = Math.floor(m / 12), last = new Date(Date.UTC(y, (m % 12) + 1, 0)).getUTCDate();
  return Math.round(Date.UTC(y, m % 12, Math.min(date, last)) / DAY_MS);
}

/** The pattern a day is on by itself: what "every week" or "every month" means for a task due then. */
export function onDay(unit: Repeat["unit"], every: number, day: string): Repeat {
  return { unit, every, days: unit === "week" ? [dow(num(day))] : [], date: unit === "month" ? Number(day.slice(8, 10)) : 0 };
}

/**
 * The date after this one: the first on the pattern that is later than `due` and later than today. So one finished late gives
 * the next date still to come, never the ones that were missed, and one finished early keeps the pattern.
 */
export function nextDate(r: Repeat, due: string | null, today: string): string {
  const anchor = isDay(due) ? due : today, a = num(anchor), from = Math.max(a, num(today));
  if (r.unit === "day") return dayOf(a + (Math.floor((from - a) / r.every) + 1) * r.every);
  if (r.unit === "month") {
    const start = month(anchor), skip = Math.max(0, Math.floor((month(dayOf(from)) - start) / r.every));
    for (let k = skip; ; k++) { const d = inMonth(start + k * r.every, r.date); if (d > from) return dayOf(d); }
  }
  const days = r.unit === "weekday" ? [1, 2, 3, 4, 5] : r.days, every = r.unit === "weekday" ? 1 : r.every;
  for (let d = from + 1; ; d++) if (days.includes(dow(d)) && (week(d) - week(a)) % every === 0) return dayOf(d);
}

/** The first day from today on that fits the pattern, for a task without a date. */
export function firstDate(r: Repeat, today: string): string {
  const t = num(today);
  if (r.unit === "month") { const d = inMonth(month(today), r.date); return dayOf(d >= t ? d : inMonth(month(today) + 1, r.date)); }
  if (r.unit === "day") return today;
  const days = r.unit === "weekday" ? [1, 2, 3, 4, 5] : r.days;
  for (let d = t; ; d++) if (days.includes(dow(d))) return dayOf(d);
}

// ---- words
const list = (names: string[]): string => (names.length < 2 ? names[0] ?? "" : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
export const ordinal = (n: number): string => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : n % 10 === 1 ? "st" : n % 10 === 2 ? "nd" : n % 10 === 3 ? "rd" : "th"}`;

/** "every week on Monday", "every 2 weeks on Monday and Thursday", "every month on the 31st", "every weekday". */
export function patternWords(r: Repeat): string {
  if (r.unit === "weekday") return "every weekday";
  const each = r.every === 1 ? `every ${r.unit}` : `every ${r.every} ${r.unit}s`;
  if (r.unit === "week") return `${each} on ${list(WEEK_ORDER.filter((d) => r.days.includes(d)).map((d) => DAY_NAMES[d] ?? ""))}`;
  return r.unit === "month" ? `${each} on the ${ordinal(r.date)}` : each;
}
/** The same, with the column the next one starts in when one was chosen. This is what the notes line and the actions say. */
export const repeatWords = (r: Repeat): string => patternWords(r) + (r.column ? `, the next one in "${r.column}"` : "");
export const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** "Mon, Jan 11"; with the year when it is more than about a year away. */
export function dayWords(day: string, today: string): string {
  if (!isDay(day)) return day;
  const far = Math.abs(num(day) - num(today)) > 330;
  return new Date(num(day) * DAY_MS).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", ...(far ? { year: "numeric" } : {}), timeZone: "UTC" });
}

export const REPEAT_HELP = '"repeat" must be one of: none, every day, every weekday, every week, every 2 weeks, every month, or a pattern like "every 3 days", "every 2 weeks on Monday and Thursday" or "every month on the 15th".';
const bad = () => Object.assign(new Error(REPEAT_HELP), { code: "invalid_input" });

/**
 * The pattern somebody wrote in words: the ones above, or "daily", "weekly", "every other week", "every Mon and Thu". `day` is
 * the day a week or a month without one goes by. Null means it does not repeat; words that are no pattern throw.
 */
export function readPattern(words: string, day: string): Repeat | null {
  let s = words.trim().replace(/\s+/g, " ").replace(/[.]$/, "");
  const at = /, the next one in "(.{1,80})"$/i.exec(s), column = at?.[1];
  if (at) s = s.slice(0, at.index);
  s = s.toLowerCase().replace(/^repeats? /, "");
  if (["", "none", "no", "never", "off", "does not repeat"].includes(s)) return null;
  s = ({ daily: "every day", weekdays: "every weekday", weekly: "every week", biweekly: "every 2 weeks", fortnightly: "every 2 weeks", monthly: "every month", yearly: "every 12 months", "every year": "every 12 months" } as Record<string, string>)[s] ?? s;
  const done = (r: Repeat): Repeat => (column ? { ...r, column } : r);
  if (/^every (weekday|workday|working day)$/.test(s)) return done({ unit: "weekday", every: 1, days: [], date: 0 });
  const m = /^(?:every|each) (?:(other|\d{1,3}) )?(day|week|month)s?(?: on (.+))?$/.exec(s);
  if (!m) {
    // "every Monday", "every Mon and Thu"
    const days = daysIn(/^(?:every|each) (.+)$/.exec(s)?.[1] ?? "");
    if (!days) throw bad();
    return done({ unit: "week", every: 1, days, date: 0 });
  }
  const every = m[1] === "other" ? 2 : Number(m[1] ?? 1), unit = m[2] as "day" | "week" | "month", on = m[3];
  if (every < 1 || every > EVERY_MAX) throw bad();
  const r = onDay(unit, every, day);
  if (on === undefined) return done(r);
  if (unit === "week") { const days = daysIn(on); if (!days) throw bad(); return done({ ...r, days }); }
  if (unit !== "month") throw bad();
  if (on === "the last day") return done({ ...r, date: 31 });
  const date = Number(/^the (\d{1,2})(?:st|nd|rd|th)?$/.exec(on)?.[1]);
  if (!(date >= 1 && date <= 31)) throw bad();
  return done({ ...r, date });
}
function daysIn(words: string): number[] | null {
  const found = words.split(/,? and |, ?/).map((w) => (w.length >= 3 ? DAY_NAMES.findIndex((d) => d.toLowerCase().startsWith(w.replace(/s$/, ""))) : -1));
  return found.length && !found.includes(-1) ? WEEK_ORDER.filter((d) => found.includes(d)) : null;
}

// ---- the line in the notes
/** `on`: this task repeats. `off`: it was finished, and `next` is due then; `ref` is that task's id, or "" with `claim` while somebody makes it. */
export type Mark = { on: true; rule: Repeat } | { on: false; rule: Repeat; next: string; ref: string; claim: string };
interface Found { mark: Mark; start: number; end: number; next: number }

export const markLine = (m: Mark): string => (m.on ? `Repeats ${repeatWords(m.rule)}` : `Repeated ${repeatWords(m.rule)}. The next one is due ${m.next} (${m.ref || `being made, ${m.claim}`})`);

function readLine(text: string): Mark | null {
  const line = text.trimEnd();
  const off = /^(Repeated (.+))\. The next one is due (\d{4}-\d{2}-\d{2}) \((?:(tsk_[A-Za-z0-9]+)|being made, ([a-z0-9]{4,20}))\)$/.exec(line);
  const words = off ? off[2] : /^Repeats (every .+)$/.exec(line)?.[1];
  if (!words) return null;
  let rule: Repeat | null;
  try { rule = readPattern(words, "2024-01-01"); } catch { return null; }
  // Only the exact words this app writes: "Repeats every day at noon" or "Repeats every Monday" is somebody's own sentence.
  if (!rule || repeatWords(rule) !== words) return null;
  if (!off) return { on: true, rule };
  return isDay(off[3]) ? { on: false, rule, next: off[3], ref: off[4] ?? "", claim: off[5] ?? "" } : null;
}
function find(notes: string): Found | null {
  if (!/^Repeat(s|ed) every /m.test(notes)) return null; // nearly every task: nothing more to look at
  for (const l of linesOutsideCode(notes)) { const mark = readLine(l.text); if (mark) return { mark, start: l.start, end: l.end, next: l.next }; }
  return null;
}
/** What the notes say about repeating, or null. The first such line counts. */
export const readMark = (notes: string): Mark | null => find(notes)?.mark ?? null;
/** The pattern of a task that repeats, or null. */
export const repeatOf = (notes: string): Repeat | null => { const m = readMark(notes); return m?.on ? m.rule : null; };

/** The notes without the line, as the notes box and the actions show them. */
export function notesBody(notes: string): string {
  const f = find(notes);
  if (!f) return notes;
  const rest = notes.slice(f.next);
  // The line at the top stands apart by one empty line, which goes with it.
  return f.start === 0 ? rest.replace(/^(\r\n|\n|\r)/, "") : f.next === f.end ? notes.slice(0, f.start).replace(/(\r\n|\n|\r){1,2}$/, "") : notes.slice(0, f.start) + rest;
}
/** These words under the line. It goes to the top, where neither a step added below nor a cut at the end reaches it. */
export function withMark(body: string, mark: Mark | null): string {
  if (!mark) return body;
  const eol = /\r\n/.test(body) ? "\r\n" : "\n";
  return body ? `${markLine(mark)}${eol}${eol}${body}` : markLine(mark);
}
/** The notes with the line changed where it stands, taken out, or put at the top. */
export function setMark(notes: string, mark: Mark | null): string {
  const f = find(notes);
  if (!f || !mark) return withMark(notesBody(notes), mark);
  return notes.slice(0, f.start) + markLine(mark) + notes.slice(f.end);
}
/** New words for the notes that say nothing about repeating keep what the old ones said. */
export const keepMark = (was: string, body: string): string => (repeatOf(body) ? body : withMark(notesBody(body), readMark(was)));

/** The few patterns the control offers for a task due that day. */
export function presets(day: string): Repeat[] {
  return [onDay("day", 1, day), onDay("weekday", 1, day), onDay("week", 1, day), onDay("week", 2, day), onDay("month", 1, day)];
}
