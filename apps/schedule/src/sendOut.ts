// An event on its way to another app: "Send to…" (the intent `share.text`) and notes written about it. Pure. Who is on the event
// is left out: the person chose to send what it is about, not the list of people.
import { MINUTE, addDays, dayFromKey, dayKey, expandEvents, isJoinLink, rangeLabel, repeatSaid, type Occurrence, type ScheduleEvent, type Span, type Stored } from "./model";
import type { Back } from "./origin";

/** "Monday, December 28, 2026, 10:00 – 11:00", and through which day when it does not end on the one it starts on. */
export function whenWords(v: Span, hour12: boolean): string {
  const day = (ts: number) => new Date(ts).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  const last = v.end > v.start ? v.end - 1 : v.end;
  return `${day(v.start)}, ${rangeLabel(v.start, v.end, hour12)}${dayKey(last) === dayKey(v.start) ? "" : ` (ends ${day(last)})`}`;
}

/** The view params that open this event again in Schedule; a series says which day. */
export const eventBack = (id: string, day?: string): Back => ({ view: "main", params: { event: id, ...(day ? { day } : {}) } });

/** The event as words: when it is, how it repeats, where to join, and its notes. Its title goes beside them. */
export function eventText(v: ScheduleEvent, hour12: boolean): string {
  const repeats = repeatSaid(v);
  const top = [whenWords(v, hour12), repeats, isJoinLink(v.link) ? v.link : null].filter(Boolean).join("\n");
  return v.notes?.trim() ? `${top}\n\n${v.notes.trim()}` : top;
}

/** The time of a stored event that a day of it names; for a single event, its own. Null when it does not happen then. */
export function occurrenceOn(s: Stored, day: string | undefined, now: number): Occurrence | null {
  if ((s.value.repeat ?? "none") === "none") return expandEvents([s], s.value)[0] ?? null;
  const at = day === undefined ? null : dayFromKey(day);
  if (at !== null) return expandEvents([s], { start: at, end: addDays(at, 1) }).find((o) => o.day === day) ?? null;
  // No day was named: the next time it happens, else its first.
  const ahead = expandEvents([s], { start: now, end: addDays(now, 400) }).sort((a, b) => a.value.start - b.value.start)[0];
  return ahead ?? expandEvents([s], { start: s.value.start, end: addDays(s.value.start, 400) }).sort((a, b) => a.value.start - b.value.start)[0] ?? null;
}

/** Notes are offered in sight from half an hour before an event; before that they are in its menu. */
export const NOTES_FROM = 30 * MINUTE;
export const notesAreNear = (v: Span, now: number): boolean => v.start - now <= NOTES_FROM;

/** The start of a note about an event: its title, when it is, and room to write. */
export const noteAbout = (v: ScheduleEvent, hour12: boolean): string => `${v.title}\n${whenWords(v, hour12)}\n\n`;

/** Which note was written about which event, so a second press opens it instead of making another. Kept on this device. */
export const NOTES_KEY = "schedule.eventNotes.v1", NOTES_MAX = 200;
export const noteKey = (id: string, day: string): string => `${id}@${day}`;
export function readNoteIds(v: unknown): [string, string][] {
  return Array.isArray(v) ? v.filter((x): x is [string, string] => Array.isArray(x) && x.length === 2 && x.every((s) => typeof s === "string" && s.length > 0 && s.length <= 260)).slice(-NOTES_MAX) : [];
}
export const withNoteId = (list: [string, string][], key: string, id: string): [string, string][] => [...list.filter(([k]) => k !== key), [key, id] as [string, string]].slice(-NOTES_MAX);
