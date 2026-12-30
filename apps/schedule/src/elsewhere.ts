// A search looks at the days on screen. This finds the events that match it at other times, each with the time a person most
// likely means: the next one from today, else the last one that was.
import { dayKey, dayOn, firstIndexFrom, lastDay, nthDay, occurrenceNamed, startOfDay, type Occurrence, type ScheduleEvent, type Stored } from "./model";

/** A series is looked through this many times of its own at most, past dates deleted one at a time. */
const LOOK = 420;

const on = (s: Stored, day: number): Occurrence | undefined => occurrenceNamed(s, dayKey(day));

/** The next time an event starts from the day of `now`, else the last time it did. Null for a series with no date left. */
export function nearestTime(s: Stored, now: number): Occurrence | null {
  const e = s.value;
  if ((e.repeat ?? "none") === "none") return on(s, startOfDay(e.start)) ?? null;
  const first = firstIndexFrom(e, dayOn(e, startOfDay(now))), last = lastDay(e);
  for (let k = first; k < first + LOOK; k++) {
    const day = nthDay(e, k);
    if (last !== null && day > last) break;
    const found = on(s, day);
    // On the clock of another zone its day can have begun before this one.
    if (found && found.value.start >= startOfDay(now)) return found;
  }
  for (let k = last === null ? first : Math.min(first, firstIndexFrom(e, last)); k >= Math.max(0, first - LOOK); k--) {
    const found = on(s, nthDay(e, k));
    if (found) return found;
  }
  return null;
}

const keyOf = (o: { eventId: string; private: boolean }) => `${o.private ? "me:" : ""}${o.eventId}`;

/** What matches and is not on screen: what is to come first, soonest first, then what was, latest first. */
export function foundElsewhere(stored: readonly Stored[], onScreen: readonly Occurrence[], matches: (e: ScheduleEvent, id: string) => boolean, now: number): Occurrence[] {
  const here = new Set(onScreen.map(keyOf)), today = startOfDay(now);
  const found: Occurrence[] = [];
  for (const s of stored) {
    if (here.has(keyOf({ eventId: s.id, private: s.private })) || !matches(s.value, s.id)) continue;
    const at = nearestTime(s, now);
    if (at) found.push(at);
  }
  const past = (o: Occurrence) => o.value.start < today;
  return found.sort((a, b) => Number(past(a)) - Number(past(b)) || (past(a) ? b.value.start - a.value.start : a.value.start - b.value.start) || (a.id < b.id ? -1 : 1));
}

/** "Tue, Feb 6", with the year when it is not this one. */
export function whenFound(ts: number, now: number): string {
  const d = new Date(ts), year = d.getFullYear() !== new Date(now).getFullYear();
  return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}) });
}

/** What a search came to, for someone who cannot see it. */
export function searchSaid(query: string, here: number, elsewhere: number): string {
  if (!query) return "";
  const events = (n: number) => `${n} ${n === 1 ? "event" : "events"}`;
  if (!here && !elsewhere) return `No events match “${query}”.`;
  if (!elsewhere) return `${events(here)} ${here === 1 ? "matches" : "match"} “${query}”.`;
  return here ? `${events(here)} here and ${elsewhere} at other times match “${query}”.` : `Nothing here matches “${query}”. ${events(elsewhere)} at other times.`;
}
