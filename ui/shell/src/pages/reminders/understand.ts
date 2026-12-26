// How Mini understood a reminder typed in everyday words, shown before it is saved: what it says, when it first comes, how it repeats and
// its next few times. The reading itself is the search bar's (logic.ts `readTyped`); here are the everyday turns of phrase it is given
// first ("every other day", "weekdays", "every 2 weeks on Monday", "until done"), and the times that follow from what it made.
import { nextMoment, nextOnDays, readDays, readRepeats } from "@mini/types/reminderDays";
import { daySaid, timeSaid } from "../../frame/palette/quickAdd";
import type { DateOrder } from "../../state/quickAdd";
import { readTyped } from "./logic";

export interface Understood {
  /** What `platform.reminder.set.v1` is given. */
  input: Record<string, unknown>;
  what: string;
  /** When it comes, or how it repeats, in a line: "Tomorrow, Sun Dec 27, 5:00 PM", "Every weekday at 9:00 AM". */
  when: string;
  repeats: boolean;
  /** A timer: it runs from the press, so its end is only said, not listed. */
  timer: boolean;
  /** Its first times, soonest first: one for a single time, three for one that repeats. */
  next: number[];
  /** The words asked for it to be said again until it is done. */
  keep: boolean;
}
/** Null: nothing typed yet. `ask`: the words say no time Mini could read, and `what` is what is left of them. */
export type Reading = Understood | { ask: true; what: string; keep: boolean } | null;

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;
const DAY = "(sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?)";
const COUNT: Record<string, number> = { two: 2, three: 3, four: 4, six: 6, eight: 8 };
const KEEP = /[,;]?\s*\b(?:and\s+)?(?:keep\s+(?:on\s+)?(?:reminding|nagging|asking)(?:\s+me)?(?:\s+(?:until|till|til)\s+(?:(?:it(?:['’]s|\s+is)|that(?:['’]s|\s+is))\s+)?done|\s+(?:until|till|til)\s+i(?:['’]ve|\s+have)?\s+(?:done|do|did)\s+it)?|(?:until|till|til)\s+(?:(?:it(?:['’]s|\s+is)|that(?:['’]s|\s+is))\s+)?done|(?:until|till|til)\s+i(?:['’]ve|\s+have)?\s+(?:done|do|did)\s+it|(?:and\s+)?don['’]?t\s+let\s+me\s+forget)\b[.!]?/i;
const WEEKS = new RegExp(`\\bevery\\s+(\\d{1,2}|two|three|four|six|eight)\\s+weeks?\\b(?:\\s+on\\s+(?:an?\\s+)?${DAY}\\b)?`, "i");

/** The line with its everyday turns said the way the reader knows them, and what they asked for beside the time. */
export function plainer(typed: string): { line: string; keep: boolean; /** Every so many weeks, from this day of the week (0 is Sunday) when one was said. */ weeks?: { n: number; day?: number } } {
  let line = typed.replace(/\s+/g, " ").trim();
  const keep = KEEP.test(line);
  if (keep) line = line.replace(KEEP, " ").replace(/\s+/g, " ").trim();
  line = line
    .replace(/\b(?:every\s+)?fortnight(?:ly)?\b/i, "every 2 weeks")
    .replace(/\bevery\s+other\s+(day|week)\b/i, "every 2 $1s")
    .replace(/\beach\s+(?=(?:other\s+)?(?:day|week|month|year|morning|evening|night|weekday|weekend|hour|\d|mon|tue|wed|thu|fri|sat|sun))/gi, "every ")
    .replace(/\bhourly\b/i, "every hour").replace(/\bdaily\b/i, "every day").replace(/\bweekly\b/i, "every week").replace(/\bmonthly\b/i, "every month").replace(/\b(?:yearly|annually)\b/i, "every year")
    .replace(/(?<!every\s)\b(?:on\s+|at\s+(?:the\s+)?)?(weekday|weekend)s\b/i, "every $1");
  const m = WEEKS.exec(line);
  if (!m) return { line, keep };
  const n = COUNT[m[1].toLowerCase()] ?? Number(m[1]), day = m[2] ? DAYS.findIndex((d) => d.startsWith(m[2].toLowerCase().slice(0, 3))) : undefined;
  if (!(n >= 1 && n <= 52)) return { line, keep };
  return { line: line.replace(WEEKS, " ").replace(/\s+/g, " ").trim(), keep, weeks: { n, ...(day !== undefined && day >= 0 ? { day } : {}) } };
}

const zoneHere = (): string => new Intl.DateTimeFormat().resolvedOptions().timeZone;
const addDays = (t: number, n: number): number => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes()).getTime(); };

/** The first `most` times of what `set` is given. One that the host counts from the press ("every 2 hours") starts then. */
export function nextTimes(input: Record<string, unknown>, now: number, most = 3): number[] {
  const at = typeof input.at === "string" ? Date.parse(input.at) : Number.NaN, zone = zoneHere(), out: number[] = [];
  const repeats = readRepeats(input.repeats), every = typeof input.every === "string" ? /^([1-9]\d{0,3})([mhd])$/.exec(input.every) : null;
  if (typeof input.daily === "string") {
    const minute = Number(input.daily.slice(0, 2)) * 60 + Number(input.daily.slice(3)), days = readDays(input.days);
    for (let t = now; out.length < most;) { t = nextOnDays(t, minute, zone, days); out.push(t); }
  } else if (every) {
    const n = Number(every[1]), first = typeof input.starts === "string" ? Date.parse(input.starts) : null;
    for (let i = 0; i < most; i++) out.push(every[2] === "d" ? addDays(first ?? now, (first === null ? i + 1 : i) * n) : now + (i + 1) * n * (every[2] === "h" ? 3_600_000 : 60_000));
  } else if (Number.isFinite(at)) {
    out.push(at);
    if (repeats) for (let t = at; out.length < most;) { t = nextMoment(at, repeats, zone, t, typeof input.day === "number" ? input.day : undefined); out.push(t); }
  }
  return out.filter((t) => Number.isFinite(t));
}

/** A time in the list of next ones: "Today, 5:00 PM", "Mon Dec 28, 9:00 AM". */
export const momentSaid = (t: number, now: number): string => `${daySaid(t, now).replace(/^Tomorrow, .*/, "Tomorrow")}, ${timeSaid(t)}`;

export function understand(typed: string, now: number, order: DateOrder): Reading {
  const { line, keep, weeks } = plainer(typed);
  if (line.length < 2) return null;
  if (weeks && weeks.n > 1) {
    // The first of them is a day of its own to the reader: the one named, or a week from today.
    const said = /\b(?:on|next|this)\s+\S+|\b(?:today|tomorrow)\b/i.test(line) && !weeks.day ? line : `${line} on ${DAYS[weeks.day ?? new Date(now).getDay()]}`;
    const first = readTyped(said, now, order), at = first && !first.ask && typeof first.input.at === "string" && !first.input.repeats && !first.input.timer ? first.input.at : null;
    if (first && at) {
      const input = { text: first.input.text, every: `${weeks.n * 7}d`, starts: at, ...(keep ? { keep: true } : {}) }, t = Date.parse(at);
      const dayName = new Date(t).toLocaleDateString(undefined, { weekday: "long" });
      return { input, what: String(first.input.text), when: `Every ${weeks.n} weeks on ${dayName} at ${timeSaid(t)}`, repeats: true, timer: false, next: nextTimes(input, now), keep };
    }
  }
  const row = readTyped(weeks ? `${line} every ${weeks.day === undefined ? "week" : DAYS[weeks.day]}` : line, now, order);
  if (!row) return null;
  const what = row.parts.find((p) => p.label === "What")?.value ?? String(row.input.text ?? "");
  if (row.ask) return { ask: true, what, keep };
  const timer = !!row.quick && row.quick.kind === "reminder" && !!row.quick.minutes, repeats = !!(row.input.every || row.input.daily || row.input.repeats);
  // A habit comes again by itself and a timer rings once: neither is kept until done.
  const keeps = keep && !timer && !/[mh]$/.test(String(row.input.every ?? ""));
  const input = { ...row.input, ...(keeps ? { keep: true } : {}) };
  const when = row.parts.find((p) => p.label === "Until" || p.label === "When")?.value ?? "", long = row.parts.find((p) => p.label === "How long")?.value;
  return { input, what, when: long ? `${long}, until ${when.replace(/^Today, /, "")}` : when, repeats, timer, next: timer ? [] : nextTimes(input, now), keep: keeps };
}
