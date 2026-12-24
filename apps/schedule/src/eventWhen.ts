// When one event is (schedule.event.when.v1): for the Dashboard, which was sent an event and keeps showing it as a tile. It asks by
// the id it was handed; there is no way to ask what else is on the schedule. Pure.
//
// An Only me event answers with its times and no words, as in schedule.events.list.v1: the app keeps the title it was sent.
import { addDays, dayFromKey, expandEvents, startOfDay, type Stored } from "./model";

/** How far ahead the next time of a repeating event is looked for: a yearly one is within it. */
export const NEXT_DAYS = 400;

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
 * time, else with that day's own.
 */
export function eventWhen(events: Stored[], input: unknown, now: number, o: { includePrivate: boolean; incomplete?: boolean }): EventWhen {
  const i = (typeof input === "object" && input !== null ? input : {}) as { id?: unknown; day?: unknown };
  if (typeof i.id !== "string" || !i.id) throw Object.assign(new Error('"id" must be the event\'s id.'), { code: "invalid_input" });
  const day = i.day === undefined ? null : typeof i.day === "string" ? dayFromKey(i.day) : Number.NaN;
  if (Number.isNaN(day) || (i.day !== undefined && day === null)) throw Object.assign(new Error('"day" must be a day, like 2026-12-31.'), { code: "invalid_input" });
  const e = events.find((s) => s.id === i.id);
  if (!e) return { found: false, ...(o.incomplete ? { incomplete: true as const } : {}) };
  const repeats = (e.value.repeat ?? "none") !== "none";
  const on = (from: number, days: number) => expandEvents([e], { start: from, end: addDays(from, days) });
  let at: { start: number; end: number } = e.value;
  if (repeats) {
    const asked = day === null ? undefined : on(day, 1).find((x) => x.day === i.day)?.value;
    const next = asked && asked.end > now ? asked : on(startOfDay(now), NEXT_DAYS).find((x) => x.value.end > now)?.value;
    const only = next ?? asked;
    if (!only) return { found: false };
    at = only;
  }
  return {
    found: true, start: at.start, end: at.end, ...(repeats ? { repeats: true as const } : {}), ...(e.private ? { private: true as const } : {}),
    ...(e.private && !o.includePrivate ? {} : { title: e.value.title }),
  };
}
