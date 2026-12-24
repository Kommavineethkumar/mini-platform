// When the events on Board's tasks are (schedule.task.events.v1): what a task that a meeting was added to needs to say when it is next,
// so Board never keeps a copy of a time that can move. Pure: the worker reads the one schedule everyone here sees. The Dashboard asks
// about one event it was sent with schedule.event.when.v1 (eventWhen.ts), which does say that an Only me event is there.
//
// Answered to Board and to the person, as the planned times are (about.ts). In a team workspace an Only me event is not looked up
// at all: its answer is the one for an event that never was, so nobody learns that there is one.
import { BOARD_APP, mayAskAbout, type Asker } from "./about";
import { localStamp } from "./agentEvents";
import { dayToOpen } from "./dayToOpen";
import { occurrenceOn } from "./meetingNotes";
import { LIMITS } from "./model";
import { clean } from "./reminders";
import { isPersonalContext, scheduleRooms, storedEvents, type WidgetContext } from "./widgets";

/** How many events one ask names; the rest are not answered. */
export const MAX_EVENTS = 50;

/** One event: its title, its next date (the one that is on now, or its last when none is ahead) and whether it repeats; or that it is not there. */
export type TaskEvent = { id: string; title: string; start: string; end: string; repeats: boolean } | { id: string; gone: true };
/**
 * `asOf` (ms): this device's copy of the schedule holds everything up to then. An event made or changed later may not have reached
 * it, so `gone` is only sure for an event that was there before that time.
 */
export interface TaskEvents { events: TaskEvent[]; asOf: number }

export const mayAskTaskEvents = (actor: Asker | undefined, task?: string): boolean => mayAskAbout(actor, BOARD_APP, task);

export function askedIds(input: unknown): string[] {
  const ids = (input as { ids?: unknown } | null | undefined)?.ids;
  return [...new Set((Array.isArray(ids) ? ids : []).filter((x): x is string => typeof x === "string" && x !== "" && x.length <= 256))].slice(0, MAX_EVENTS);
}

const OWN_SCHEDULE = "collab/v1/p/schedule";
/** Where the schedule that everyone here sees is kept on this device: the team's, or the person's own in a personal workspace. Never the Only me room. */
export function everyonesRoom(keys: string[], c: WidgetContext): string | null {
  const own = isPersonalContext(c);
  return scheduleRooms(keys, c).find((r) => (own ? r.prefix === OWN_SCHEDULE : !r.private))?.prefix ?? null;
}

/** The answer for each id, from the entries that room holds under those ids. */
export function taskEvents(ids: readonly string[], record: (id: string) => unknown, now: number): TaskEvent[] {
  return ids.map((id): TaskEvent => {
    const e = storedEvents([{ id, record: record(id) ?? null }], false)[0]?.value;
    const day = e && dayToOpen(e, now), at = e && day ? occurrenceOn(e, day) : null;
    return e && at ? { id, title: clean(e.title, LIMITS.title) || "Event", start: localStamp(at.start), end: localStamp(at.end), repeats: (e.repeat ?? "none") !== "none" } : { id, gone: true };
  });
}

/** The latest change among a shared room's entries: the copy came in order, so it holds everything before it. */
export const lastChange = (records: readonly unknown[]): number =>
  records.reduce<number>((max, r) => { const at = (r as { at?: unknown } | null)?.at; return typeof at === "number" && at > max ? at : max; }, 0);
