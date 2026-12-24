// The coming events of this workspace's or project's shared schedule that were made from a thing of the app that asks
// (schedule.from.list.v1): so that Canvas can show under a shape, to everyone on the board, when its event is. Pure.
//
// It is answered to that app alone, as the host names it, and tells it nothing it could not know: the way back it gave itself, the
// event's id and its times. No title, no notes, no people, and never an event that only this person sees. When a shape has time set
// aside by one person alone is another question, with its own answer (about.ts), and so is what this device alone remembers of an event
// others see (originEvents.ts): here the shared event itself says it, checked by `sharedOrigin`, so a teammate's device can tell too.
import type { Asker } from "./about";
import { localStamp } from "./agentEvents";
import { addDays, expandEvents, startOfDay, type Occurrence, type Stored } from "./model";
import { sharedOrigin, type Back, type OriginPlace } from "./origin";

/** How far ahead is looked, and how many days an event that is over is still told of. */
export const FROM_AHEAD_DAYS = 366, FROM_PAST_DAYS = 7;
/** How many events come back at once, soonest first. */
export const FROM_MAX = 200;

export interface FromApp {
  /** Of a repeating event the time that is on or next, else its last one. `day`: with `eventId`, what opens it. `past`: it is over. */
  events: { back: Back; eventId: string; day: string; start: string; end: string; past?: true }[];
  incomplete?: true;
}

/** The app itself. Never an assistant, also one that works through the app, and never on behalf of a task. */
export const appAsking = (actor: Asker | undefined, task?: string): string | null => (!task && actor?.kind === "app" && actor.appId ? actor.appId : null);

export function eventsFromApp(events: readonly Stored[], app: string, place: OriginPlace, now: number, incomplete = false): FromApp {
  const ways = new Map<string, Back>();
  for (const e of events) {
    const from = e.private ? null : sharedOrigin(e.value.from, place);
    if (from?.back && from.app === app) ways.set(e.id, from.back);
  }
  const one = new Map<string, Occurrence>();
  const all = expandEvents(events.filter((e) => !e.private && ways.has(e.id)), { start: addDays(startOfDay(now), -FROM_PAST_DAYS), end: addDays(startOfDay(now), FROM_AHEAD_DAYS) });
  for (const o of all.sort((a, b) => a.value.start - b.value.start)) {
    const had = one.get(o.eventId);
    if (!had || had.value.end <= now) one.set(o.eventId, o);
  }
  const over = (o: Occurrence) => o.value.end <= now;
  const list = [...one.values()].sort((a, b) => Number(over(a)) - Number(over(b)) || a.value.start - b.value.start || (a.eventId < b.eventId ? -1 : 1));
  return {
    events: list.slice(0, FROM_MAX).flatMap((o) => {
      const back = ways.get(o.eventId);
      return back ? [{ back, eventId: o.eventId, day: o.day, start: localStamp(o.value.start), end: localStamp(o.value.end), ...(over(o) ? { past: true as const } : {}) }] : [];
    }),
    ...(incomplete || list.length > FROM_MAX ? { incomplete: true as const } : {}),
  };
}
