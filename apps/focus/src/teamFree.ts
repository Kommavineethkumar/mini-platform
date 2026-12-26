// Time the team keeps free of meetings (Schedule's agreement: "every Wednesday, 9 to 12"), as a time to focus. Pure: it comes with the
// day that NextEventView.tsx asks Schedule for anyway, useTeamFree.ts follows the clock, InFocusView.tsx draws the one line.
//
// It is an offer and never a second one: it gives way to a plan the person is in, to an event of the day inside it, and to a block of
// their own that was the answer to it. Put away, it is gone for the day. An older Schedule says nothing of such time, and neither does Focus.
import type { PlanRow } from "./focusTogether";
import type { FocusRow } from "./inFocus";
import { askFor, localTime, type DayEvent } from "./nextEvent";
import { minutesUntil } from "./untilPlanned";

const MIN = 60_000;
/** How long before it begins it is offered. */
const SOON_MS = 60 * MIN;
export interface Span { start: number; end: number }

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
export const NONE_KEPT: Span[] = [];
/** The times in Schedule's answer, soonest first. */
export function keptOf(answer: unknown): Span[] {
  const all = rec(answer)?.keptFree;
  const spans = (Array.isArray(all) ? all : []).flatMap((x): Span[] => {
    const start = localTime(rec(x)?.start), end = localTime(rec(x)?.end);
    return start !== null && end !== null && end > start ? [{ start, end }] : [];
  });
  return spans.length ? spans.sort((a, b) => a.start - b.start || a.end - b.end) : NONE_KEPT;
}

/** `minutes`: how long a block started now is. `toEnd`: it ends with the time that is kept; otherwise that is too long for one block. */
export interface Offer extends Span { on: boolean; minutes: number; toEnd: boolean; /** Teammates who are focusing in it, and whose block can be joined. */ join?: FocusRow }

const minuteOf = (ms: number) => Math.floor(ms / MIN);

/** `last`: the person's last block, when it began and when it was to end. `usual`: the length Start would use. */
export function offerOf(o: { kept: readonly Span[]; events: readonly DayEvent[]; rows: readonly FocusRow[]; plans: readonly PlanRow[]; last: { began: number; ends: number } | undefined; usual: number; now: number }): Offer | undefined {
  const { now, last } = o;
  for (const k of o.kept) {
    const on = k.start <= now, from = Math.max(k.start, now), left = minutesUntil(k.end, now);
    if (k.end <= now || k.start - now > SOON_MS) continue;
    // Before it begins, only a block that ends with it is an offer for it.
    if (left === null && !(on && k.end - now > SOON_MS)) continue;
    if (last && (last.began >= k.start || minuteOf(last.ends) >= minuteOf(k.end))) continue;
    if (o.events.some((e) => e.start >= from && e.start < k.end)) continue;
    if (o.plans.some((p) => p.me && p.start < k.end && p.end > now)) continue;
    const join = on ? o.rows.filter((r) => r.join !== null && !r.me && minuteOf(r.until) <= minuteOf(k.end)).sort((a, b) => b.names.length - a.names.length || b.until - a.until)[0] : undefined;
    return { ...k, on, minutes: left ?? o.usual, toEnd: left !== null, ...(join ? { join } : {}) };
  }
  return undefined;
}

// ---------------------------------------------------------------- put away for the day, on this computer

/** The day, and the places (scope keys) it was put away in on it. */
export interface PutAway { day: string; places: string[] }
const PLACES_MAX = 50;
export const dayOf = (now: number): string => askFor(now).from;
export function parseAway(stored: unknown): PutAway {
  const o = rec(stored);
  return typeof o?.day === "string" && Array.isArray(o.places) ? { day: o.day, places: o.places.filter((p): p is string => typeof p === "string") } : { day: "", places: [] };
}
export const AWAY = { key: "focus.teamFree.away.v1", parse: parseAway, pack: (v: PutAway): unknown => v };
export const isAway = (v: PutAway, place: string, now: number): boolean => v.day === dayOf(now) && v.places.includes(place);
/** Another day's is forgotten with it. The same value back when it was put away already. */
export const putAway = (v: PutAway, place: string, now: number): PutAway =>
  isAway(v, place, now) ? v : { day: dayOf(now), places: [...(v.day === dayOf(now) ? v.places : []), place].slice(-PLACES_MAX) };
