// Labs · Stream: Come back to it. Any entry can be sent forward in time; when its time comes it is back at the bottom of the
// stream, by the box, until the person marks it done or sends it on again. A companion may suggest a time (a `Follow up:` line
// in its reply), which the person keeps or ignores: nothing is brought back unless they choose it. Everything here is pure: the
// stored list, the times on offer, reading a companion's suggestion, and the words for a time. It is kept in the Agent's own
// storage (`LATER_KEY`); nothing is sent anywhere and no notification is shown, so an entry comes back when Stream is open.

import { scanLines } from "./tags";

/** The Agent's own storage: entries sent forward, one per note. */
export const LATER_KEY = "stream:later";
/** The most entries kept waiting at once. */
export const MAX_LATER = 200;
/** The hour a day's choice lands on ("Tomorrow morning", "Monday"). */
export const MORNING_HOUR = 9;
/** The hour "tonight" and "this evening" land on. */
export const EVENING_HOUR = 19;
/** "Later today" is this far from now, and is not offered when it would land at or after `LATE_HOUR` (or on another day). */
export const LATER_TODAY_MS = 3 * 60 * 60_000;
export const LATE_HOUR = 22;
/** The furthest a time may be: a little over a year. */
export const MAX_AHEAD_MS = 400 * 86_400_000;
/** The longest `Follow up:` phrase read from a reply. */
export const FOLLOW_UP_MAX = 60;

/** One entry sent forward: which note, when it comes back, when that was chosen, and the companion that suggested the time. */
export interface Later {
  noteId: string;
  at: number;
  setAt: number;
  by?: { botId: string; botName: string };
}

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;

/** The stored list, read leniently: anything malformed is dropped, one per note (the last kept), soonest first. */
export function readLater(v: unknown): Later[] {
  if (!Array.isArray(v)) return [];
  const byNote = new Map<string, Later>();
  for (const x of v) {
    if (!x || typeof x !== "object") continue;
    const r = x as Record<string, unknown>;
    if (typeof r.noteId !== "string" || !r.noteId || r.noteId.length > 200 || !finite(r.at) || !finite(r.setAt)) continue;
    const item: Later = { noteId: r.noteId, at: r.at, setAt: r.setAt };
    const by = r.by as Record<string, unknown> | undefined;
    if (by && typeof by === "object" && typeof by.botId === "string" && typeof by.botName === "string") item.by = { botId: by.botId, botName: by.botName.slice(0, 120) };
    byNote.set(item.noteId, item);
  }
  return [...byNote.values()].sort((a, b) => a.at - b.at || a.noteId.localeCompare(b.noteId));
}

/** The list with `item` in it (replacing that note's earlier one), soonest first, at most `max`: past that, the latest chosen stay. */
export function putLater(list: readonly Later[], item: Later, max = MAX_LATER): Later[] {
  let out = [...list.filter((l) => l.noteId !== item.noteId), item];
  if (out.length > max) out = [...out].sort((a, b) => b.setAt - a.setAt).slice(0, max);
  return out.sort((a, b) => a.at - b.at || a.noteId.localeCompare(b.noteId));
}

/** The list without that note's entry. */
export const dropLater = (list: readonly Later[], noteId: string): Later[] => list.filter((l) => l.noteId !== noteId);

/**
 * What is back now (due, oldest first) and what is still waiting (soonest first), counting only notes that still exist when
 * `known` is given: an entry whose note went (trashed in Notes) is neither.
 */
export function splitLater(list: readonly Later[], now: number, known?: (noteId: string) => boolean): { due: Later[]; waiting: Later[] } {
  const live = known ? list.filter((l) => known(l.noteId)) : [...list];
  return { due: live.filter((l) => l.at <= now).sort((a, b) => a.at - b.at), waiting: live.filter((l) => l.at > now).sort((a, b) => a.at - b.at) };
}

// ---------------------------------------------------------------- times

const atHour = (day: Date, hour: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, 0, 0, 0).getTime();
const addDays = (ms: number, n: number) => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
};
/** The same date `n` months on, at `hour`, held to the month's last day (31 January and one month is 28 or 29 February). */
function addMonths(ms: number, n: number, hour: number): number {
  const d = new Date(ms);
  const last = new Date(d.getFullYear(), d.getMonth() + n + 1, 0).getDate();
  return new Date(d.getFullYear(), d.getMonth() + n, Math.min(d.getDate(), last), hour, 0, 0, 0).getTime();
}
/** The next `weekday` (0 is Sunday) strictly after `ms`'s day, at `hour`. */
function nextWeekday(ms: number, weekday: number, hour: number): number {
  const d = new Date(ms);
  const ahead = ((weekday - d.getDay() + 7) % 7) || 7;
  return atHour(addDays(ms, ahead), hour);
}
const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();

/** "Later today" from `now`, or undefined when that would be late in the evening or tomorrow. */
function laterToday(now: number): number | undefined {
  const t = now + LATER_TODAY_MS;
  return sameDay(t, now) && new Date(t).getHours() < LATE_HOUR ? t : undefined;
}

export interface LaterChoice {
  id: "today" | "tomorrow" | "week" | "month";
  label: string;
  at: number;
}

/** The times on offer from `now`: Later today (when it fits), Tomorrow morning, Next week (Monday morning), In a month. */
export function laterChoices(now: number): LaterChoice[] {
  const out: LaterChoice[] = [];
  const today = laterToday(now);
  if (today !== undefined) out.push({ id: "today", label: "Later today", at: today });
  out.push({ id: "tomorrow", label: "Tomorrow morning", at: atHour(addDays(now, 1), MORNING_HOUR) });
  const monday = nextWeekday(now, 1, MORNING_HOUR);
  if (!out.some((c) => c.at === monday)) out.push({ id: "week", label: "Next week", at: monday });
  out.push({ id: "month", label: "In a month", at: addMonths(now, 1, MORNING_HOUR) });
  return out;
}

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const SHORT_DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, couple: 2, "a couple of": 2, few: 3, "a few": 3 };

/**
 * A time from a short phrase, read from `from` (when the companion wrote it): later today, this afternoon, tonight, this
 * evening, tomorrow (morning or evening), next week, next month, a weekday (this or next), the weekend, in N hours, days, weeks
 * or months, or a date as YYYY-MM-DD. Undefined for anything else, for a time already past and for one more than a year away.
 */
export function parseWhen(phrase: string, from: number): number | undefined {
  const p = phrase.toLowerCase().replace(/[*_`"'.!]+/g, " ").replace(/\s+/g, " ").trim().replace(/^(on|at|by|around|maybe|perhaps|in about)\s+/, "").trim();
  if (!p || p.length > FOLLOW_UP_MAX) return undefined;
  const ok = (t: number | undefined) => (t !== undefined && t > from && t - from <= MAX_AHEAD_MS ? t : undefined);
  if (p === "later" || p === "later today" || p === "this afternoon") return ok(laterToday(from));
  if (p === "tonight" || p === "this evening" || p === "evening") return ok(atHour(new Date(from), EVENING_HOUR));
  if (p === "tomorrow" || p === "tomorrow morning" || p === "first thing tomorrow") return ok(atHour(addDays(from, 1), MORNING_HOUR));
  if (p === "tomorrow evening" || p === "tomorrow night") return ok(atHour(addDays(from, 1), EVENING_HOUR));
  if (p === "next week" || p === "early next week") return ok(nextWeekday(from, 1, MORNING_HOUR));
  if (p === "next month") return ok(addMonths(from, 1, MORNING_HOUR));
  if (p === "this weekend" || p === "the weekend" || p === "weekend" || p === "at the weekend") return ok(nextWeekday(from, 6, MORNING_HOUR));
  const day = p.match(/^(?:(this|next|coming|this coming)\s+)?([a-z]+?)(?:\s+(morning|evening))?$/);
  if (day) {
    const name = day[2] ?? "";
    const i = WEEKDAYS.indexOf(name) >= 0 ? WEEKDAYS.indexOf(name) : SHORT_DAYS.indexOf(name);
    if (i >= 0) return ok(nextWeekday(from, i, day[3] === "evening" ? EVENING_HOUR : MORNING_HOUR));
  }
  const rel = p.match(/^in\s+(\d{1,3}|a couple of|a few|couple|few|an|a|one|two|three|four|five|six|seven|eight|nine|ten)\s+(hours?|days?|weeks?|months?)$/);
  if (rel) {
    const n = /^\d+$/.test(rel[1] ?? "") ? Number(rel[1]) : NUMBERS[rel[1] ?? ""];
    const unit = (rel[2] ?? "").replace(/s$/, "");
    if (!n || n < 1) return undefined;
    if (unit === "hour") return n <= 72 ? ok(from + n * 3_600_000) : undefined;
    if (unit === "day") return ok(atHour(addDays(from, n), MORNING_HOUR));
    if (unit === "week") return ok(atHour(addDays(from, n * 7), MORNING_HOUR));
    return ok(addMonths(from, n, MORNING_HOUR));
  }
  const iso = p.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) {
    const [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
    const t = new Date(y, m - 1, d, MORNING_HOUR).getTime();
    const back = new Date(t);
    return back.getFullYear() === y && back.getMonth() === m - 1 && back.getDate() === d ? ok(t) : undefined;
  }
  return undefined;
}

/** `Follow up: next week` (any case, with or without the hyphen, emphasis or a list bullet) as one line of a reply. */
const FOLLOW_UP = /^\s*(?:[-*+]\s+)?(?:\*\*|__|\*|_)?\s*follow[\s-]?up\s*(?:\*\*|__|\*|_)?\s*:\s*(?:\*\*|__|\*|_)?(.+?)(?:\*\*|__|\*|_)?\s*$/i;

/**
 * A companion's suggestion to come back to the entry: the last `Follow up:` line outside fenced code, when its time is
 * understood (from `at`, when the reply was written). Only the directive comes out of the text; fenced examples stay put.
 */
export function followUpFrom(text: string, at: number): { text: string; followUpAt?: number } {
  const lines = text.split("\n");
  const scanned = scanLines(text);
  let found = -1;
  let phrase = "";
  for (let i = lines.length - 1; i >= 0; i--) {
    if (scanned[i]?.code) continue;
    const m = (lines[i] ?? "").match(FOLLOW_UP);
    if (m) {
      found = i;
      phrase = (m[1] ?? "").trim();
      break;
    }
  }
  if (found < 0) return { text };
  const before = lines.slice(0, found);
  const after = lines.slice(found + 1);
  // Join the directive's own gap without reformatting blank lines elsewhere in the reply.
  if (before.at(-1) === "" && after[0] === "") after.shift();
  const rest = [...before, ...after].join("\n").trim();
  const t = phrase.length <= FOLLOW_UP_MAX ? parseWhen(phrase, at) : undefined;
  return t !== undefined ? { text: rest, followUpAt: t } : { text: rest };
}

/**
 * When an entry comes back, in words, read from `now`: "later today at 3:00 PM", "tomorrow at 9:00 AM", "on Monday at 9:00 AM"
 * within the week, else "on 14 January at 9:00 AM" (with the year when not this year). A time already past reads as "now".
 */
export function whenLabel(at: number, now: number, locale?: string): string {
  if (at <= now) return "now";
  const time = new Date(at).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  const start = (ms: number) => new Date(new Date(ms).getFullYear(), new Date(ms).getMonth(), new Date(ms).getDate()).getTime();
  const days = Math.round((start(at) - start(now)) / 86_400_000);
  if (days === 0) return `later today at ${time}`;
  if (days === 1) return `tomorrow at ${time}`;
  const d = new Date(at);
  if (days < 7) return `on ${d.toLocaleDateString(locale, { weekday: "long" })} at ${time}`;
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return `on ${d.toLocaleDateString(locale, { day: "numeric", month: "long", ...(sameYear ? {} : { year: "numeric" }) })} at ${time}`;
}
