// Opening Schedule at one event: Mini's launcher finds an event and opens this view with `{ eventId, day }`, the event's id
// and the local day (`YYYY-MM-DD`) it starts on, both as `schedule.events.list.v1` gives them. Pure.
import { addDays, dayFromKey, expandEvents, type Occurrence, type Stored } from "./model";

export interface EventAt { eventId: string; day: string }

/** The event asked for, or null when the view was opened for something else. */
export function readEventAt(params: unknown): EventAt | null {
  if (typeof params !== "object" || params === null) return null;
  const { eventId, day } = params as Record<string, unknown>;
  return typeof eventId === "string" && eventId && eventId.length <= 256 && typeof day === "string" && dayFromKey(day) !== null ? { eventId, day } : null;
}

/** The start of that day, and the event as it is on it: undefined when it was moved or deleted since. */
export function occurrenceAt(stored: readonly Stored[], at: EventAt): { dayStart: number; occurrence: Occurrence | undefined } | null {
  const dayStart = dayFromKey(at.day);
  if (dayStart === null) return null;
  const occurrence = expandEvents(stored.filter((s) => s.id === at.eventId), { start: dayStart, end: addDays(dayStart, 1) }).find((o) => o.day === at.day);
  return { dayStart, occurrence };
}
