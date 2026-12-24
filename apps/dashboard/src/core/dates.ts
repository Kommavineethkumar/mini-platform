// Coming up for the team: a few named dates everyone in a team workspace sees and counts down to. Pure: what is in the shared
// room, which dates show now, and the words. teamDatesState.ts holds the room; ui/TeamDates.tsx and ui/DateDialog.tsx draw it.
//
//   date.<key>  the name, the day, a link if it has one, and what was done last (`by` and `at`, the Portal's, say who and when).
//
// A date is a day on the calendar ("2026-01-02"), never a moment: it is the same day for everyone, and each person counts to it
// from the day it is where they are.
import { dayWords, targetOf, type RoomEntry } from "./teamLinks";
import { plain } from "./teamToday";

export const DATES_ROOM = "dates";
/** The dates as this computer last saw them, in `storage.kv` (per workspace). */
export const DATES_LAST_KEY = "dashboard.dates.last";
/** Kept in `storage.kv` (per workspace, this person's): true once they hid the card. */
export const DATES_HIDDEN_KEY = "dashboard.dates.hidden";
export const TITLE_MAX = 80;
export const DATES_MAX = 20;
/** The furthest day a date can be on, counted from today. */
export const DAYS_MAX = 366;
/** Shown at most: a few more than may be added, for dates added by several people at the same moment. */
const SHOWN_MAX = 30;
const NAME_MAX = 64, DAY_MS = 24 * 3_600_000;
/**
 * A date that is over leaves the page by itself. Its entry is cleared from the room this much later: it is over in every time
 * zone by then, and a computer whose clock runs a few days fast does not take a date from the others.
 */
const LEFT_DAYS = 30;

/** `name`: how the writer is called, as they were when they wrote it. Who they are is only ever `by`. `did`: when it was not simply added. */
export interface DateValue { title: string; day: string; name: string; url?: string; did?: "changed" | "back" }
export interface TeamDate {
  key: string; title: string; day: string; url?: string;
  /** Whole days from the reader's today: 0 today, -1 yesterday. */
  left: number;
  by: string; name: string; at: number; did?: DateValue["did"]; seq: number; pending: boolean;
}
/** What a person fills in. */
export interface DateFields { title: string; day: string; url?: string }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const ID = /^date\.([A-Za-z0-9][A-Za-z0-9_-]{0,99})$/;
export const dateId = (key: string) => `date.${key}`;
export const newDate = (v: DateFields, name: string, did?: DateValue["did"]): DateValue =>
  ({ title: plain(v.title, TITLE_MAX), day: v.day, name: plain(name, NAME_MAX), ...(v.url ? { url: v.url } : {}), ...(did ? { did } : {}) });
export const sameDate = (a: DateFields, b: DateFields) => a.title === b.title && a.day === b.day && (a.url ?? "") === (b.url ?? "");

// ---------------------------------------------------------------- days

/** The day as a count of days, or null for text that is no day ("2026-02-30"). No time zone and no clock change plays a part. */
export function dayNumber(day: unknown): number | null {
  const m = typeof day === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(day) : null;
  if (!m) return null;
  const at = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return new Date(at).toISOString().slice(0, 10) === day ? at / DAY_MS : null;
}
/** The reader's own today, counted the same way. */
export const todayNumber = (now: number): number => { const d = new Date(now); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS; };
/** Whole days from the reader's today, or null for text that is no day. */
export const daysLeft = (day: string, now: number): number | null => { const n = dayNumber(day); return n === null ? null : n - todayNumber(now); };
/** Whether somebody may set this day now. */
export const mayBe = (day: string, now: number): boolean => { const left = daysLeft(day, now); return left !== null && left >= 0 && left <= DAYS_MAX; };

/** "in 9 days" */
export const leftWords = (left: number): string => (left === 0 ? "today" : left === 1 ? "tomorrow" : left === -1 ? "yesterday" : `in ${left} days`);
/** Noon of the day where the reader is: a clock change is never at noon. */
const noon = (n: number) => { const d = new Date(n * DAY_MS); return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12); };
/** "Fri 2 Jan", in the reader's own way of writing a day; with the year when it is not this one. */
export function dayShown(day: string, now: number, long = false): string {
  const n = dayNumber(day);
  if (n === null) return "";
  const d = noon(n), w = long ? "long" : "short";
  return d.toLocaleDateString(undefined, { weekday: w, day: "numeric", month: w, ...(d.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) });
}
/** What to say about a day that is missing, over or too far. */
export function dayProblem(now: number): string {
  const last = noon(todayNumber(now) + DAYS_MAX);
  return `Choose a day from today to ${last.toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}.`;
}

// ---------------------------------------------------------------- the list

/** Why the room must not keep a value (the room's `validate`), or null when it may. */
export function datesProblem(id: string, v: unknown): string | null {
  if (!ID.test(id) || !isObj(v)) return "not a date";
  if (dayNumber(v.day) === null) return "no day";
  if (v.url !== undefined && !targetOf({ url: v.url })?.url) return "not an address";
  return plain(v.title, TITLE_MAX) ? null : "no name";
}

/** The dates that show at `now`, the soonest first; one that is over still says "yesterday" for a day. */
export function datesNow(entries: readonly RoomEntry[], now: number): TeamDate[] {
  const out: TeamDate[] = [];
  for (const e of entries) {
    if (datesProblem(e.id, e.value) !== null) continue;
    const v = e.value as DateValue, left = daysLeft(v.day, now);
    // The writer's today can be a day ahead of the reader's.
    if (left === null || left < -1 || left > DAYS_MAX + 1) continue;
    out.push({
      key: e.id.slice("date.".length), title: plain(v.title, TITLE_MAX), day: v.day, ...(v.url ? { url: v.url } : {}), left,
      by: e.by, name: plain(v.name, NAME_MAX), at: e.at, ...(v.did === "changed" || v.did === "back" ? { did: v.did } : {}), seq: e.seq, pending: e.pending === true,
    });
  }
  // By the names as they are written, not by the reader's alphabet: the order is the same for everyone.
  return out.sort((a, b) => a.left - b.left || (a.title < b.title ? -1 : a.title > b.title ? 1 : a.key < b.key ? -1 : 1)).slice(0, SHOWN_MAX);
}

/** The names of the dates on one day, that day over or not. */
export const dateTexts = (entries: readonly RoomEntry[], day: string): string[] =>
  entries.flatMap((e) => (datesProblem(e.id, e.value) === null && (e.value as DateValue).day === day ? [plain((e.value as DateValue).title, TITLE_MAX)] : [])).sort((a, b) => (a < b ? -1 : 1)).slice(0, SHOWN_MAX);

/** Dates that have been over for long. Anyone who may write clears them, whoever added them. */
export const longOver = (entries: readonly RoomEntry[], now: number): RoomEntry[] =>
  entries.filter((e) => !e.pending && datesProblem(e.id, e.value) === null && (daysLeft((e.value as DateValue).day, now) ?? 0) < -LEFT_DAYS).slice(0, 40);

export const FULL = `The team has ${DATES_MAX} dates already. Remove one you no longer need first.`;

/** Who added or changed it last, and when. Whose it is comes from `by`, the name is what they go by. */
export function whoDid(d: TeamDate, me: string | undefined, now: number): string {
  const when = dayWords(d.at, now), did = d.did === "changed" ? "Last changed" : d.did === "back" ? "Put back" : "Added";
  return `${did} by ${d.by === me ? "you" : d.name || "a teammate"}${when ? `, ${when}` : ""}.`;
}
