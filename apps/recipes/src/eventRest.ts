// What keeps a routine that something starts within bounds (docs/design/recipes-app-events.md): how many times it may start in a
// day, and, for things that each need a run of their own, the ones that wait while a run is going or waits for the person.
// Pure; the worker reads and writes.
import type { SentEvent } from "./eventStart";
import { FINISHED, PAGE_EVENT, knownEvent } from "./events";

const DAY_MS = 24 * 60 * 60_000;
/** The most starts in a day unless the person says otherwise. */
export const PER_DAY = 20;
export const PER_DAY_MAX = 500;

/** How often this routine may start in 24 hours. One that runs after another recipe goes by that one's times, and each page the person watches has its own (pageChange.ts), unless it was given a limit. */
export function perDayOf(r: { perDay?: number; triggerOnEvent?: string }): number | undefined {
  if (typeof r.perDay === "number" && Number.isFinite(r.perDay)) return Math.min(PER_DAY_MAX, Math.max(1, Math.round(r.perDay)));
  return r.triggerOnEvent && r.triggerOnEvent !== FINISHED && r.triggerOnEvent !== PAGE_EVENT ? PER_DAY : undefined;
}

/** `event-day:<routineId>`: when it started in the last 24 hours. The list with one more start, or null when that is one too many. */
export function startToday(starts: unknown, max: number, now: number): number[] | null {
  const recent = (Array.isArray(starts) ? starts : []).filter((t): t is number => typeof t === "number" && t > now - DAY_MS && t <= now + 60_000);
  return recent.length >= max ? null : [...recent, now];
}

/** The most things that wait for one routine. */
export const MAX_NEXT = 20;
/** One that waited longer than this is old news. */
const NEXT_MS = 3 * DAY_MS;
const PAYLOAD_MAX = 8000;

export const waitsItsTurn = (event: string | undefined): boolean => knownEvent(event)?.turns === true;
const fresh = (list: unknown, now: number): SentEvent[] => (Array.isArray(list) ? list : []).filter((e): e is SentEvent => typeof e?.event === "string" && typeof e.at === "number" && now - e.at < NEXT_MS);

/** The ones that wait with this one after them, or null when there is no room. */
export function addNext(list: unknown, sent: SentEvent, now: number): SentEvent[] | null {
  const all = fresh(list, now);
  return all.length >= MAX_NEXT || JSON.stringify(sent.payload ?? {}).length > PAYLOAD_MAX ? null : [...all, sent];
}
/** The first that waits for this event, and the rest. What waited for another event goes: the routine waits for something else now. */
export function takeNext(list: unknown, event: string | undefined, now: number): { next?: SentEvent; rest: SentEvent[] } {
  const [next, ...rest] = fresh(list, now).filter((e) => e.event === event);
  return { ...(next ? { next } : {}), rest };
}
