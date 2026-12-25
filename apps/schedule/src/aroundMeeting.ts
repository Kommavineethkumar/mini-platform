// "Around a meeting": what the reminder card says about a meeting's notes before it starts, and the one card after it has
// ended. Pure: which event, which words, which button; the worker (worker.ts) asks Notes and shows the card, and a press
// is answered in aroundPress.ts.
//
// The privacy of the reminder (reminders.ts) holds here too: an event only the person sees is never named. What Notes says
// is two counts and a note's id, never a word of a note.
import { NOTES_APP, comesAlong, type MeetingId, type NotesFound } from "./meetingNotes";
import { MINUTE, expandEvents, type Occurrence, type Stored } from "./model";
import { LEAD_MIN, PRIVATE_TITLE, clean, ownOccurrences, type ReminderCard } from "./reminders";
import { isWholeDays } from "./wholeDays";

/** The setting that turns off only the card after a meeting. On by default. Declared in manifest.json (a test checks they match). */
const AFTER_KEY = "meetingNotesAfter";
export const asksAfter = (settings: unknown): boolean =>
  !(typeof settings === "object" && settings !== null && (settings as Record<string, unknown>)[AFTER_KEY] === false);

/** How long after its end a meeting is still asked about: Mini may have been asleep, or the person in the next one. */
export const AFTER_MS = 120 * MINUTE;
/** How long the card stays when nobody touches it. */
export const AFTER_SHOWN_MS = 15 * MINUTE;
/** No card about a meeting that ended this close to the next one: the reminder would take its place at once. */
const ROOM_MS = (LEAD_MIN + 5) * MINUTE;
/** An event is asked about once. It is remembered for a day, well past the two hours it could be asked about. */
const ASKED_KEEP_MS = 24 * 60 * MINUTE;
const ASKED_MAX = 200;

/** Time set aside for a task of another app is not a meeting: it has no notes to offer or ask about. */
const isBlock = (o: Occurrence): boolean => o.private && (o.value.about !== undefined || o.value.plan !== undefined);

/**
 * An occurrence as Notes knows it; the same key `meetingId` gives on the screen. `onlyMe` is the room it is in: a personal
 * workspace's own events are private too, and carry no mark.
 */
export function meetingOf(o: Occurrence, onlyMe: boolean): MeetingId {
  const event = `${onlyMe ? "me:" : ""}${o.eventId}`;
  return o.repeating ? { key: `${event}@${o.day}`, series: event, start: o.value.start } : { key: event, start: o.value.start };
}

// ------------------------------------------------------------------ the buttons

const NOTES_PREFIX = "notes.", REVIEW_PREFIX = "review.";
/** An action id is at most 64 lowercase letters, digits and `. _ -`. */
const ID_MAX = 64;
const NOTES_ID = /^notes\.(me\.)?([a-z0-9-]+)\.(\d{4}-\d{2}-\d{2})$/;

/** Which occurrence the Notes button is about. */
export interface NotesPress { id: string; onlyMe: boolean; day: string }

/** The id of the Notes button for an occurrence, or null when its event id cannot be carried in one. */
export function notesActionId(o: Occurrence, onlyMe: boolean): string | null {
  const id = `${NOTES_PREFIX}${onlyMe ? "me." : ""}${o.eventId}.${o.day}`;
  return id.length <= ID_MAX && NOTES_ID.test(id) ? id : null;
}
export function notesOfAction(action: unknown): NotesPress | null {
  const m = typeof action === "string" && action.length <= ID_MAX ? NOTES_ID.exec(action) : null;
  return m?.[2] && m[3] ? { id: m[2], onlyMe: !!m[1], day: m[3] } : null;
}
export const reviewActionId = (noteId: string): string => `${REVIEW_PREFIX}${noteId}`;
export function noteOfReview(action: unknown): string | null {
  const m = typeof action === "string" ? /^review\.(n_[a-z0-9]{1,40})$/.exec(action) : null;
  return m?.[1] ?? null;
}

/** What Notes opens a note with after a meeting. `at`: view params come back with a restored window, an old one opens no sheet. */
export const reviewView = (noteId: string, now: number) => ({ app: NOTES_APP, view: "main", params: { noteId, board: true, at: now } });

// ------------------------------------------------------------------ before

/** Whether the reminder for this event has notes to offer. */
export const offersNotes = (o: Occurrence): boolean => !isBlock(o);

const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

export interface CardWithNotes extends ReminderCard { notes?: string; detail?: string }

/**
 * The reminder card with a Notes button, once Notes has said it is here. To-dos left open last time take the second line;
 * who is coming moves into the card's details, with what a press on Notes does about them.
 */
export function withNotes(card: ReminderCard, o: Occurrence, onlyMe: boolean, found: NotesFound | null, more: number): CardWithNotes {
  const id = found && notesActionId(o, onlyMe);
  if (!found || !id) return card;
  const open = found.note ? 0 : found.last?.openTodos ?? 0;
  if (!open) return { ...card, notes: id };
  const names = card.subtitle.startsWith("With ") ? card.subtitle.replace(/ · \+\d+ more$/, "") : "";
  const does = comesAlong(found) ? `Notes brings the ${open === 1 ? "to-do" : "to-dos"} along.` : "";
  const detail = [names && `${names}.`, does].filter(Boolean).join(" ");
  return { ...card, notes: id, subtitle: `${count(open, "to-do")} still open from last time${more > 0 ? ` · +${more} more` : ""}`, ...(detail ? { detail } : {}) };
}

// ------------------------------------------------------------------ after

export type Asked = Record<string, number>;

/** What storage holds, made safe. */
export function readAsked(v: unknown): Asked {
  const out: Asked = {};
  if (typeof v === "object" && v !== null && !Array.isArray(v)) for (const [k, n] of Object.entries(v)) if (typeof n === "number" && Number.isFinite(n)) out[k] = n;
  return out;
}
/** The list with these occurrences in it, without what was asked about over a day ago. */
export function withAsked(asked: Asked, ids: readonly string[], now: number): Asked {
  const kept = Object.entries({ ...asked, ...Object.fromEntries(ids.map((id) => [id, now])) })
    .filter(([, at]) => now - at < ASKED_KEEP_MS).sort((a, b) => a[1] - b[1]);
  return Object.fromEntries(kept.slice(-ASKED_MAX));
}

/** The most ended events asked about in one go; the rest wait for the next minute. */
const ASK_AT_ONCE = 4;

/** Another event of the person's is about to start, so its own card is up or nearly due. */
export const soonStarts = (events: Stored[], now: number, me: readonly string[]): boolean =>
  ownOccurrences(events, now, me, ROOM_MS).some((o) => o.value.start > now && o.value.start - now <= ROOM_MS);

/** The person's own events that ended in the last two hours and were not asked about yet, the latest to end first. */
export function justEnded(events: Stored[], now: number, me: readonly string[], asked: Asked): Occurrence[] {
  return expandEvents(events, { start: now - AFTER_MS, end: now })
    .filter((o) => o.value.end <= now && !isBlock(o) && !isWholeDays(o.value) && !(o.id in asked)
      && (o.private || [o.value.host, ...o.value.attendees].some((p) => me.includes(p.id))))
    .sort((a, b) => b.value.end - a.value.end || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .slice(0, ASK_AT_ONCE);
}

const ENDED = " has ended";
/** The card for an event that has ended, or null when its note has nothing to come back to. To-dos are what there is to do, so they are said alone. */
export function afterCard(o: Occurrence, found: NotesFound | null): { title: string; subtitle: string; action: string } | null {
  const note = found?.note;
  if (!note) return null;
  const left = note.openTodos ? count(note.openTodos, "to-do") : note.decisions ? count(note.decisions, "decision") : "";
  if (!left) return null;
  const name = o.private ? PRIVATE_TITLE : clean(o.value.title, 80 - ENDED.length) || "An event";
  return { title: `${name}${ENDED}`, subtitle: `${left} in its notes`, action: reviewActionId(note.noteId) };
}
