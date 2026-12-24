// When someone goes shopping for the team: the rules, without a page or a room. A room of its own, "trips", with one entry for each person,
// `t:<person>`, that counts only when that person wrote it: nobody can send someone else to the shop. Pure.
import { addDays, between, dayInWords, isDay, WEEK } from "./days";
import { clock, isClock } from "./remind";
import { cleanName, type Person } from "./shared";

export const TRIPS = "trips";
const NAME_MAX = 200;

export interface TripValue { name: string; date: string; /** "18:00", on the clock of whoever goes. */ time?: string }
export interface TripEntry { id: string; value: TripValue; by: string; at: number }
export type TripOp = { op: "set"; id: string; value: TripValue } | { op: "del"; id: string };
export interface Trip { who: Person; date: string; time?: string }

export const tripKey = (person: string): string => `t:${person}`;

/** For the room: why a value is not one of ours, or null. */
export function tripProblem(id: string, value: unknown): string | null {
  if (!/^t:[A-Za-z0-9_-]{1,100}$/.test(id)) return "id";
  const v = value as TripValue | null;
  if (typeof v !== "object" || v === null || typeof v.name !== "string" || v.name.length > NAME_MAX) return "name";
  return isDay(v.date) && (v.time === undefined || isClock(v.time)) ? null : "time";
}

/** Who goes from today on, the first to go first. One that is over says nothing any more, so nobody has to take it off. */
export function readTrips(entries: readonly TripEntry[], today: string): Trip[] {
  return entries.filter((e) => e.id === tripKey(e.by) && tripProblem(e.id, e.value) === null && e.value.date >= today)
    .map((e) => ({ who: { id: e.by, name: cleanName(e.value.name) }, date: e.value.date, ...(e.value.time ? { time: e.value.time } : {}) }))
    .sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? "24").localeCompare(b.time ?? "24") || a.who.name.localeCompare(b.who.name));
}

/** "today at 6:00 PM", "on Saturday". */
export const tripWhen = (t: Pick<Trip, "date" | "time">, today: string): string => `${between(today, t.date) > 1 ? "on " : ""}${dayInWords(t.date, today)}${t.time ? ` at ${clock(t.time)}` : ""}`;
export const isOver = (t: Pick<Trip, "date" | "time">, today: string, now: string): boolean => t.date < today || (t.date === today && !!t.time && t.time <= now);

/** "Asha goes shopping today at 6:00 PM". Once the time is there Mini can not know whether Asha went, and does not say so. */
export function tripText(t: Trip, me: string, today: string, now: string): string {
  const you = t.who.id === me, who = you ? "You" : t.who.name, when = tripWhen(t, today);
  return isOver(t, today, now) ? `${who} ${you ? "were" : "was"} going shopping ${when}` : `${who} ${you ? "go" : "goes"} shopping ${when}`;
}

/** The days one can say, from today on: a week. */
export const tripDays = (today: string): string[] => Array.from({ length: WEEK }, (_, i) => addDays(today, i));

const FIRST_HOUR = 7, LAST_HOUR = 22;
/** The times one can say for a day: each half hour that shops may be open, and for today only those to come. `kept`: one said before stays. */
export const tripTimes = (date: string, today: string, now: string, kept?: string): string[] => {
  const all = Array.from({ length: (LAST_HOUR - FIRST_HOUR) * 2 + 1 }, (_, i) => `${String(FIRST_HOUR + Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);
  return [...new Set([...all, ...(kept ? [kept] : [])])].sort().filter((time) => !isOver({ date, time }, today, now));
};

/** What was chosen, or why it can not be. */
export function readTrip(date: string, time: string, today: string, now: string): { date: string; time?: string } {
  if (!tripDays(today).includes(date)) throw new Error("Choose a day in the coming week.");
  if (time && !isClock(time)) throw new Error("Choose one of the times.");
  if (time && isOver({ date, time }, today, now)) throw new Error(`${clock(time)} is over for today. Choose a later one.`);
  return { date, ...(time ? { time } : {}) };
}
