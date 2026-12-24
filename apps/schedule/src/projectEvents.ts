// Events in a project of Mini's sidebar (Labs, core switch `labs.projectEvents`; docs/design/projects.md, "Events"). A project points at an event
// by its id here, with "me:" before one that only the person can see beside a shared schedule, as its notes and its other names have it
// (meetingNotes.ts `meetingId`), but never with a day: a series is one thing. Which projects there are, and which one was chosen, Schedule
// is not told. Pure.
import { addDays, expandEvents, lastDay, startOfDay, type Occurrence, type Span, type Stored } from "./model";

const ONLY_ME = "me:";
export const projectKey = (s: { id: string; private: boolean }): string => `${s.private ? ONLY_ME : ""}${s.id}`;

/** The event a key stands for. The mark says where to look first: one whose audience was changed since keeps its id, and is still that event. */
export function eventOf(stored: readonly Stored[], key: string, onlyMe: (s: Stored) => boolean = (s) => s.private): Stored | undefined {
  const mine = key.startsWith(ONLY_ME), id = mine ? key.slice(ONLY_ME.length) : key;
  const found = stored.filter((s) => s.id === id);
  return found.find((s) => onlyMe(s) === mine) ?? found[0];
}
/** Is it one of `keys`, whichever way it was marked when it was put in. */
export const inProject = (keys: ReadonlySet<string>, id: string, onlyMe: boolean): boolean =>
  keys.has(projectKey({ id, private: onlyMe })) || keys.has(projectKey({ id, private: !onlyMe }));
export const isOnlyMeKey = (key: string): boolean => key.startsWith(ONLY_ME);

/** How far the next or the last time of a repeating event is looked for: a yearly one is within it. */
export const NEXT_DAYS = 400;
/** The time that is on or comes next, else the last there was. Undefined when every date of it was deleted. */
export function nextOrLast(s: Stored, now: number): Occurrence | undefined {
  if ((s.value.repeat ?? "none") === "none") return expandEvents([s], s.value)[0];
  const within = (range: Span) => expandEvents([s], range), today = startOfDay(now);
  const next = within({ start: today, end: addDays(today, NEXT_DAYS) }).find((o) => o.value.end > now);
  if (next) return next;
  const end = addDays(Math.min(today, lastDay(s.value) ?? today), 1);
  return within({ start: addDays(end, -NEXT_DAYS), end }).at(-1);
}

/** What Mini opens Schedule with from a project: the event alone, with no day to go by. */
export interface EventNext { eventId: string; next: true }
export function readEventNext(params: unknown): EventNext | null {
  if (typeof params !== "object" || params === null) return null;
  const { eventId, next, day } = params as Record<string, unknown>;
  return next === true && day === undefined && typeof eventId === "string" && eventId && eventId.length <= 256 ? { eventId, next: true } : null;
}
/** The event at its next time, and the start of the day that is on, as openAt.ts `occurrenceAt` answers. */
export function occurrenceNext(stored: readonly Stored[], at: EventNext, now: number): { dayStart: number; occurrence: Occurrence } | null {
  const s = eventOf(stored, at.eventId), occurrence = s && nextOrLast(s, now);
  return occurrence ? { dayStart: startOfDay(occurrence.value.start), occurrence } : null;
}
