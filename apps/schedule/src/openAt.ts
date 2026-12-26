// Opening Schedule at one event: Mini's launcher finds an event and opens this view with `{ eventId, day }`, the event's id
// and the local day (`YYYY-MM-DD`) it starts on, both as `schedule.events.list.v1` gives them. An app that opens it can add `talk`:
// words that stand in the field of "What to talk about" as if they were typed there, until the person adds them. Pure.
// Another app opens one with the intent `show.event { id }` (CONTRACT § 3.8): the event's id, and for a repeating one the day
// after an @ ("e12@2026-12-28").
import { SHOW_EVENT, shownId } from "@mini/sdk/showItem";
import { addDays, dayFromKey, dayKey, expandEvents, startOfDay, type Occurrence, type Stored } from "./model";
import { POINT_MAX, cut } from "./talk";

export interface EventAt {
  eventId: string;
  day: string;
  /** No day was named: a repeating event is shown on the first one it has from `day` on. */
  next?: true;
  talk?: string;
}

/** Longer than this it is no point somebody meant to raise, and it is left out. */
const TALK_MOST = 2000;
/** One line of plain text, as long as a point can be. Marks that turn the direction of the text around are no part of it. */
function readTalk(x: unknown): string {
  return typeof x !== "string" || x.length > TALK_MOST ? "" : cut(x.replace(/[\u202A-\u202E\u2066-\u2069]/g, ""), POINT_MAX);
}

/** The event asked for, or null when the view was opened for something else. */
export function readEventAt(params: unknown, now = Date.now()): EventAt | null {
  if (typeof params !== "object" || params === null) return null;
  const shown = shownId(params, SHOW_EVENT);
  if (shown) {
    const dated = /^(.+)@(\d{4}-\d{2}-\d{2})$/.exec(shown), day = dated?.[2];
    return dated?.[1] && day && dayFromKey(day) !== null ? { eventId: dated[1], day } : { eventId: shown, day: dayKey(now), next: true };
  }
  const { eventId, day, talk } = params as Record<string, unknown>, words = readTalk(talk);
  return typeof eventId === "string" && eventId && eventId.length <= 256 && typeof day === "string" && dayFromKey(day) !== null ? { eventId, day, ...(words ? { talk: words } : {}) } : null;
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
    ?? (at.next ? expandEvents(found, { start: dayStart, end: addDays(dayStart, 366) }).sort((a, b) => a.value.start - b.value.start)[0] : undefined)
    ?? found.flatMap((s) => ((s.value.repeat ?? "none") === "none" ? expandEvents([s], s.value) : []))[0];
  return { dayStart: occurrence ? startOfDay(occurrence.value.start) : dayStart, occurrence };
}
