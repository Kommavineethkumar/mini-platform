// When one event is (schedule.event.when.v1): for the Dashboard, which was sent an event and keeps showing it as a tile, and for Mini's own
// sidebar, for an event the person put in a project (projectEvents.ts). They ask by the id they were handed; there is no way to ask
// what else is on the schedule. Pure.
//
// An Only me event answers with its times and no words, as in schedule.events.list.v1: the app keeps the title it was sent.
import { addDays, dayFromKey, expandEvents, type Stored } from "./model";
import { eventOf, nextOrLast } from "./projectEvents";

export interface EventWhen {
  found: boolean;
  /** Left out for an Only me event, unless the person themselves asks. */
  title?: string;
  start?: number; end?: number;
  repeats?: true; private?: true;
  /** Not every event could be read, so one that was not found may still be there. */
  incomplete?: true;
}

/**
 * The event as it is now. A repeating one answers with the time on `day` while that is on or still to come, else with its next
 * time, else with that day's own, or with no day asked for its last.
 */
export function eventWhen(events: Stored[], input: unknown, now: number, o: { includePrivate: boolean; incomplete?: boolean; onlyMe?: ReadonlySet<Stored> }): EventWhen {
  const i = (typeof input === "object" && input !== null ? input : {}) as { id?: unknown; day?: unknown };
  if (typeof i.id !== "string" || !i.id) throw Object.assign(new Error('"id" must be the event\'s id.'), { code: "invalid_input" });
  const day = i.day === undefined ? null : typeof i.day === "string" ? dayFromKey(i.day) : Number.NaN;
  if (Number.isNaN(day) || (i.day !== undefined && day === null)) throw Object.assign(new Error('"day" must be a day, like 2026-12-31.'), { code: "invalid_input" });
  const e = eventOf(events, i.id, (s) => (o.onlyMe ? o.onlyMe.has(s) : s.private));
  if (!e) return { found: false, ...(o.incomplete ? { incomplete: true as const } : {}) };
  const repeats = (e.value.repeat ?? "none") !== "none";
  let at: { start: number; end: number } = e.value;
  if (repeats) {
    const asked = day === null ? undefined : expandEvents([e], { start: day, end: addDays(day, 1) }).find((x) => x.day === i.day)?.value;
    const near = nextOrLast(e, now)?.value;
    // A day that is over stands until there is a next one: the last time is only for who named no day.
    const only = asked && (asked.end > now || !near || near.end <= now) ? asked : near && (near.end > now || day === null) ? near : undefined;
    if (!only) return { found: false };
    at = only;
  }
  return {
    found: true, start: at.start, end: at.end, ...(repeats ? { repeats: true as const } : {}), ...(e.private ? { private: true as const } : {}),
    ...(e.private && !o.includePrivate ? {} : { title: e.value.title }),
  };
}
