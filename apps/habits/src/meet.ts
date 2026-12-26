// A time to do a shared habit together: anyone who keeps it suggests one, and the others say they are in. Pure.
//
// In the team room, beside the rest of together.ts:
//   t:<habit>:<person>           when this person suggests doing it together, and where; one for each person, and only they change it
//   i:<habit>:<to>:<from>        that `from` is in, for the time `to` suggested. With another time it does not count any more
// A time is a moment, so each person reads it on their own clock. It is gone an hour after it starts.
import { localDay, longDate, weekdayName, weekdayOf } from "./days";

export const PLACE_MAX = 60;
/** How far ahead a time can be. */
export const MEET_DAYS = 7;
const DAY_MS = 86_400_000;
const LASTS_MS = 3_600_000;
const EVENING = 22, MORNING = 6, LATER = 9;
const HALF_HOUR = 1_800_000;

export interface Suggested { at: number; place?: string }
export interface In { at: number }
/** `ins`: who else is in. */
export interface Meet { from: string; name: string; mine: boolean; at: number; place: string; ins: { id: string; name: string; me: boolean }[] }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isMoment = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
export const isSuggested = (v: unknown): v is Suggested => isObj(v) && isMoment(v.at) && (v.place === undefined || (typeof v.place === "string" && [...v.place].length <= PLACE_MAX));
export const isIn = (v: unknown): v is In => isObj(v) && isMoment(v.at);

export const meetId = (habit: string, person: string): string => `t:${habit}:${person}`;
export const inId = (habit: string, to: string, from: string): string => `i:${habit}:${to}:${from}`;

/** It is still to come, or started less than an hour ago. */
export const isOn = (at: number, now: number): boolean => now < at + LASTS_MS && at < now + (MEET_DAYS + 1) * DAY_MS;
/** The next moment after `now` at which what is said of these times changes. */
export function nextChange(moments: readonly number[], now: number): number | undefined {
  const next = moments.flatMap((at) => [at, at + LASTS_MS]).filter((t) => t > now);
  return next.length ? Math.min(...next) : undefined;
}

const clockAt = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
/** "today at 5:30 PM", "tomorrow at 7:00 AM", "on Monday at 7:00 AM", and once it has started "since 5:30 PM". */
export function whenWords(at: number, now: number): string {
  if (at <= now) return `since ${clockAt(at)}`;
  const today = localDay(new Date(now)), day = localDay(new Date(at)), ahead = day - today;
  return `${ahead === 0 ? "today" : ahead === 1 ? "tomorrow" : ahead < 7 ? `on ${weekdayName(weekdayOf(day))}` : `on ${longDate(day, today)}`} at ${clockAt(at)}`;
}
export const capital = (words: string): string => words.slice(0, 1).toUpperCase() + words.slice(1);

/** What the dialog starts with: the next full hour that leaves half an hour to get ready, and no hour of the night. */
export function firstTime(now: number): number {
  const d = new Date(now + HALF_HOUR), next = new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() + 1);
  const late = next.getHours() >= EVENING || next.getDate() !== new Date(now).getDate(), early = next.getHours() < MORNING;
  return late || early ? new Date(next.getFullYear(), next.getMonth(), next.getDate() + (next.getHours() >= EVENING ? 1 : 0), LATER).getTime() : next.getTime();
}
