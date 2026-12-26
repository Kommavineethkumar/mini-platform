// The time it takes to get to an event and back, in minutes. It is one person's own: another person on the same event comes from somewhere
// else. So it is never part of the event. It is kept on this device under the event's id (useTravel.ts), and nothing that is shared (the
// event, the busy times, a calendar file, an answer to an app that is not the person's own) ever holds it. Pure.
//
// Travel takes the person's time: where the app looks for an open time, or for what is in the way, the way there and back counts like the
// event. Two ways may lie over each other, though: from one event straight to the next is one way and not two.
import { shortLength } from "./lengths";
import { MINUTE, clock, dayKey, rangeLabel, type Occurrence, type Span } from "./model";
import { overlaps } from "./freeTime";
import { isWholeDays } from "./wholeDays";

export interface Way { there: number; back: number }
export type Ways = ReadonlyMap<string, Way>;
export const NO_WAYS: Ways = new Map();

export const TRAVEL_KEY = "schedule.travel.v1";
/** The longest way there is: beyond it, the journey is an event of its own. */
export const WAY_MOST = 360;
/** As many as are kept. The ones that were set longest ago go first. */
const KEPT_MOST = 1000;
export const CHOICES = [0, 5, 10, 15, 20, 30, 45, 60, 75, 90, 120, 180, 240, 360] as const;

const minutes = (x: unknown): number => (typeof x === "number" && Number.isFinite(x) ? Math.min(WAY_MOST, Math.max(0, Math.round(x))) : 0);
export const isWay = (w: Way | null | undefined): w is Way => !!w && (w.there > 0 || w.back > 0);
export const sameWay = (a: Way | null | undefined, b: Way | null | undefined): boolean => (a?.there ?? 0) === (b?.there ?? 0) && (a?.back ?? 0) === (b?.back ?? 0);

/** What storage holds: `[id, there, back]` for each, the latest last. */
export function readWays(v: unknown): Ways {
  return new Map((Array.isArray(v) ? v : []).flatMap((x: unknown): [string, Way][] => (Array.isArray(x) && typeof x[0] === "string" && x[0] ? [[x[0], { there: minutes(x[1]), back: minutes(x[2]) }]] : [])));
}
export const storedWays = (ways: Ways): [string, number, number][] => [...ways].slice(-KEPT_MOST).map(([id, w]) => [id, w.there, w.back]);

/** One date of a repeating event with a way of its own. "None" is kept there too, as it stands in front of what the series says. */
export const dateKey = (id: string, day: string): string => `${id}@${day}`;
export function withWay(ways: Ways, id: string, way: Way | null): Ways {
  const next = new Map(ways);
  next.delete(id);
  if (isWay(way) || (way && id.includes("@"))) next.set(id, way);
  return next;
}
/** The way kept for one time of an event; null for none, and for whole days, which nobody sets out for at a minute. */
export function wayFor(ways: Ways, o: Pick<Occurrence, "eventId" | "day" | "value">): Way | null {
  if (ways.size === 0) return null;
  const way = ways.get(dateKey(o.eventId, o.day)) ?? ways.get(o.eventId);
  return isWay(way) && !isWholeDays(o.value) ? way : null;
}

// ------------------------------------------------------------------ as time that is taken

/** An event with the way there and back. */
export const withTravel = (s: Span, way: Way | null): Span => (way ? { start: s.start - way.there * MINUTE, end: s.end + way.back * MINUTE } : s);

/** The ways alone, for a list of what is on: "Travel to “Lunch”". */
export interface Leg extends Span { key: string; title: string }
export const legsOf = (o: Pick<Occurrence, "id" | "value">, way: Way | null, title = o.value.title): Leg[] => (!way ? [] : [
  ...(way.there > 0 ? [{ key: `${o.id}/there`, title: `Travel to “${title}”`, start: o.value.start - way.there * MINUTE, end: o.value.start }] : []),
  ...(way.back > 0 ? [{ key: `${o.id}/back`, title: `Travel back from “${title}”`, start: o.value.end, end: o.value.end + way.back * MINUTE }] : []),
]);

/** When an event cannot stand beside another one with a way of its own (`own`): each needs the other's hours free, and its ways only have to miss those. */
export const keptClear = (s: Span, way: Way | null, own: Way | null): Span => ({
  start: s.start - Math.max(way?.there ?? 0, own?.back ?? 0) * MINUTE, end: s.end + Math.max(way?.back ?? 0, own?.there ?? 0) * MINUTE,
});

/** Whether only travel, and not the hours themselves, is in the way. */
export const onlyTravel = (event: Span, at: Span): boolean => !overlaps(event, at);

// ------------------------------------------------------------------ in words

/** "15 min", "1 hr 15 min"; "None" for no time at all. */
export const lengthSaid = (min: number): string => (min > 0 ? shortLength(min * MINUTE) : "None");
/** "2:35 PM"; with the weekday when it is not the day of the event. */
const at = (ts: number, of: number, hour12: boolean): string => (dayKey(ts) === dayKey(of) ? "" : `${new Date(ts).toLocaleDateString(undefined, { weekday: "short" })} `) + clock(ts, hour12);
export const leaveAt = (s: Span, way: Way): number => s.start - way.there * MINUTE;
/** "Leave by 2:35 PM". Null without a way there. */
export const leaveSaid = (s: Span, way: Way | null, hour12: boolean): string | null => (way && way.there > 0 ? `Leave by ${at(leaveAt(s, way), s.start, hour12)}` : null);
/** "Back at 5:10 PM". Null without a way back. */
export const backSaid = (s: Span, way: Way | null, hour12: boolean): string | null => (way && way.back > 0 ? `Back at ${at(s.end + way.back * MINUTE, s.end, hour12)}` : null);
/** "Leave by 2:35 PM, back at 5:10 PM". Empty without travel. */
export const waySaid = (s: Span, way: Way | null, hour12: boolean): string => {
  const [leave, back] = [leaveSaid(s, way, hour12), backSaid(s, way, hour12)];
  return leave && back ? `${leave}, b${back.slice(1)}` : leave ?? back ?? "";
};

/** How long before it is time to leave an event stands in Up next. */
const SHOWN_AHEAD = 30 * MINUTE;
/** Whether it is nearly time to leave, or past it, for an event that has not begun. */
export const isLeaving = (s: Span, way: Way | null, now: number): way is Way => !!way && way.there > 0 && s.start > now && leaveAt(s, way) - now <= SHOWN_AHEAD;
/** What the card says then: "Leave by 2:35 PM, in 20 min", "Leave now for 3 PM". */
export function leavingSaid(s: Span, way: Way, now: number, hour12: boolean): { said: string; now: boolean } {
  const left = Math.ceil((leaveAt(s, way) - now) / MINUTE);
  return left > 0 ? { said: `${leaveSaid(s, way, hour12)}, in ${left} min`, now: false } : { said: left === 0 ? "Leave now" : `You were to leave at ${clock(leaveAt(s, way), hour12)}`, now: true };
}

/** What the form says when only a way is in the way: "The way to “Lunch” or back, 12:30 – 1:30 PM, takes some of this time." */
export const travelThenSaid = (event: Span & { title: string }, hour12: boolean): string => `Getting to “${event.title}” (${rangeLabel(event.start, event.end, hour12)}) or back takes some of this time.`;
