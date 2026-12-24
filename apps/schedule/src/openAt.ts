// Opening Schedule at one event: Mini's launcher finds an event and opens this view with `{ eventId, day }`, the event's id
// and the local day (`YYYY-MM-DD`) it starts on, both as `schedule.events.list.v1` gives them. Pure.
import { addDays, dayFromKey, expandEvents, startOfDay, type Occurrence, type Stored } from "./model";

export interface EventAt { eventId: string; day: string }

/** The event asked for, or null when the view was opened for something else. */
export function readEventAt(params: unknown): EventAt | null {
  if (typeof params !== "object" || params === null) return null;
  const { eventId, day } = params as Record<string, unknown>;
  return typeof eventId === "string" && eventId && eventId.length <= 256 && typeof day === "string" && dayFromKey(day) !== null ? { eventId, day } : null;
}

/**
 * The event as it is on that day, and the start of the day it is on. A single event that was moved since is found on the day it is
 * on now, as when a note it was sent to opens it again. Undefined when it was deleted, or a series no longer has that day.
 */
export function occurrenceAt(stored: readonly Stored[], at: EventAt): { dayStart: number; occurrence: Occurrence | undefined } | null {
  const dayStart = dayFromKey(at.day);
  if (dayStart === null) return null;
  const found = stored.filter((s) => s.id === at.eventId);
  const occurrence = expandEvents(found, { start: dayStart, end: addDays(dayStart, 1) }).find((o) => o.day === at.day)
    ?? found.flatMap((s) => ((s.value.repeat ?? "none") === "none" ? expandEvents([s], s.value) : []))[0];
  return { dayStart: occurrence ? startOfDay(occurrence.value.start) : dayStart, occurrence };
}
