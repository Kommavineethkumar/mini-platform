// Which note belongs to which meeting (kv `MEETING_KEY`, one small list per workspace on this device). Ids, days and nothing
// a person wrote. Pure: reading and saving are in serve.ts.
import { dayOf } from "../today/model";

export const MEETING_KEY = "meeting.notes";
/** The most meetings remembered; the ones whose notes were made longest ago go first. Their notes stay, only the tie is forgotten. */
export const MEETINGS_KEPT = 500;
const KEY_MAX = 300;

/** Which meeting: the stored event (`series` for one that repeats) and, in `key`, the event with the day of this occurrence. */
export interface Meeting { key: string; series?: string; start: number }
/**
 * A meeting and its note. A later feature that keeps more about a meeting adds an optional field here and its check to
 * `meetingBook`. A field this version does not know is kept as it is. (Lines waiting to be brought up are kept apart, in
 * bring.ts: a meeting without a note has none here.)
 */
export interface MeetingRecord extends Meeting {
  noteId: string;
  /** When the note was made. */
  at: number;
}
export type MeetingBook = MeetingRecord[];

export const isMeetingKey = (v: unknown): v is string => {
  if (typeof v !== "string" || !v || v.length > KEY_MAX) return false;
  for (let i = 0; i < v.length; i++) if (v.charCodeAt(i) < 32) return false;
  return true;
};
export const isTime = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && Math.abs(v) < 8.64e15;

/** What storage holds, made safe: a row that is not a meeting with a note is dropped. */
export function meetingBook(stored: unknown): MeetingBook {
  const rows = (stored as { meetings?: unknown } | null | undefined)?.meetings;
  if (!Array.isArray(rows)) return [];
  return rows.filter((r): r is MeetingRecord => {
    const m = r as Partial<MeetingRecord> | null;
    return !!m && typeof m === "object" && isMeetingKey(m.key) && (m.series === undefined || isMeetingKey(m.series))
      && isTime(m.start) && isTime(m.at) && typeof m.noteId === "string" && /^n_[a-z0-9]{1,40}$/.test(m.noteId);
  });
}
/** The list as it is stored in place of `was`. A meeting in it that cannot be read stays. */
export function stored(book: MeetingBook, was: unknown): { meetings: unknown[] } {
  const rows = (was as { meetings?: unknown } | null | undefined)?.meetings;
  return { meetings: [...book, ...(Array.isArray(rows) ? rows : []).filter((r) => r !== null && !meetingBook({ meetings: [r] }).length)] };
}

/** The event behind a meeting, whether it repeats or not. */
const eventOf = (m: Pick<Meeting, "key" | "series">): string => m.series ?? m.key;

/**
 * Whether what was kept under `r` is about this very meeting. An event that started to repeat (or stopped) since has another
 * key now: the same event on the same day is still the same meeting.
 */
export const sameMeeting = (r: Meeting, m: Meeting): boolean =>
  r.key === m.key || (r.series !== m.series && eventOf(r) === eventOf(m) && dayOf(new Date(r.start)) === dayOf(new Date(m.start)));
/** The record of this very meeting. */
export const recordOf = (book: MeetingBook, m: Meeting): MeetingRecord | undefined =>
  book.find((r) => r.key === m.key) ?? book.find((r) => sameMeeting(r, m));

/** The earlier meetings of the same repeating event that have a note, newest first. None for an event that does not repeat. */
export function earlierOf(book: MeetingBook, m: Meeting): MeetingRecord[] {
  if (!m.series) return [];
  const own = recordOf(book, m);
  return book.filter((r) => r !== own && r.key !== m.key && eventOf(r) === m.series && r.start < m.start).sort((a, b) => b.start - a.start);
}

/** The list with this meeting's note, in place of any it had. */
export function remember(book: MeetingBook, m: MeetingRecord): MeetingBook {
  const own = recordOf(book, m);
  return [...book.filter((r) => r !== own), m].sort((a, b) => a.at - b.at).slice(-MEETINGS_KEPT);
}

/** The day a meeting is on: the one its key names (as the calendar said it), else the day it starts here. */
export const meetingDay = (m: Pick<Meeting, "key" | "start">): string => /@(\d{4}-\d{2}-\d{2})$/.exec(m.key)?.[1] ?? dayOf(new Date(m.start));
