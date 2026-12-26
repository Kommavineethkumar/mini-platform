// Just-in-time meeting reminders: which of the person's own events start within a few minutes, and the one line to tell
// them. Pure (no DOM, no sdk), so the worker and the tests share it.
//
// Privacy: an "Only me" event, or any event of a personal or local workspace (every `private` occurrence), is told as
// "A private event starts in N min" with no title, host or names. A team event shows its title and who is coming. The
// island has no lock-screen redaction, so that team line is plain text wherever the island shows.
import { MINUTE, expandEvents, type Occurrence, type Person, type Stored } from "./model";
import { pickJoinable } from "./joinAction";
import { isWholeDays } from "./wholeDays";

/** The setting that turns reminders on. Off by default. The same key is declared in manifest.json (a test checks they match). */
export const REMINDER_KEY = "meetingReminders";
/** How many minutes before an event it is told. */
export const LEAD_MIN = 5;
const LINE_MAX = 150;
const TITLE_MAX = 120;
const NAME_MAX = 30;
const NAMES_MAX = 3;
const SENT_MAX = 200;
const CARD_TITLE_MAX = 80;
const CARD_SUBTITLE_MAX = 120;
const SENT_KEEP_MS = 2 * 60 * MINUTE;

/** What an event only the person can see is called wherever its details are held back (the reminder, and what Chat reads). */
export const PRIVATE_TITLE = "A private event";

export const remindersOn = (settings: unknown): boolean =>
  typeof settings === "object" && settings !== null && (settings as Record<string, unknown>)[REMINDER_KEY] === true;

/** The kv key that remembers who the person is in each workspace, so the worker can tell which events are theirs. Schedule's screen writes it; the worker reads it. */
export const ME_KEY = "schedule.reminders.me.v1";
const ME_MAX = 8;
const ME_ID_MAX = 200;
/** The remembered ids, newest last: only real strings, at most `ME_MAX`. */
export const readMeIds = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(-ME_MAX) : []);
/** The list with `id` last, or null when there is nothing to write (a bad id, or it is already last). */
export function withMe(list: string[], id: unknown): string[] | null {
  if (typeof id !== "string" || id.length === 0 || id.length > ME_ID_MAX || list[list.length - 1] === id) return null;
  return [...list.filter((x) => x !== id), id].slice(-ME_MAX);
}

/** One occurrence to tell, with the key that remembers it was told (a moved event has a new start, so a new key). */
export interface Due { key: string; start: number; o: Occurrence }

/** The occurrences that start from now to just past the lead time (or another time ahead) and belong to this person. */
export function ownOccurrences(events: Stored[], now: number, me: readonly string[], ahead = LEAD_MIN * MINUTE): Occurrence[] {
  const isMe = (p: Person) => me.includes(p.id);
  return expandEvents(events, { start: now, end: now + ahead + MINUTE })
    .filter((o) => o.private || isMe(o.value.host) || o.value.attendees.some(isMe));
}

/** What is due now: starting within the lead time, not started, not told yet. Soonest first. */
export function dueReminders(events: Stored[], now: number, me: readonly string[], sent: Record<string, number>): Due[] {
  return ownOccurrences(events, now, me)
    // Nothing begins at midnight of a whole day, so nobody is told so five minutes before.
    .filter((o) => o.value.start > now && o.value.start - now <= LEAD_MIN * MINUTE && !isWholeDays(o.value))
    .map((o) => ({ key: `${o.id}|${o.value.start}`, start: o.value.start, o }))
    .filter((d) => !(d.key in sent))
    .sort((a, b) => a.start - b.start || (a.o.id < b.o.id ? -1 : a.o.id > b.o.id ? 1 : 0));
}

/** The first `max` code units of `s`, never ending on half of a character (an emoji is two code units). */
const cut = (s: string, max: number): string => s.slice(0, max).replace(/[\ud800-\udbff]$/, "");

/** Event text is untrusted: no control or direction-changing characters, one line, a short length. */
export const clean = (s: unknown, max: number): string =>
  cut((typeof s === "string" ? s : "").replace(/[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]+/gu, " ").replace(/\s+/g, " ").trim(), max);

/** Who is coming besides the person, in a few words. */
export function namesOf(o: Occurrence, me: readonly string[]): string {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const p of [o.value.host, ...o.value.attendees]) {
    if (me.includes(p.id) || seen.has(p.id)) continue;
    seen.add(p.id);
    const name = clean(p.name, NAME_MAX);
    if (name) names.push(name);
  }
  const shown = names.slice(0, NAMES_MAX).join(", ");
  return names.length > NAMES_MAX ? `${shown} +${names.length - NAMES_MAX}` : shown;
}

/** The one line for the island. The first event's privacy rule decides the whole line; the others are only counted. */
export function reminderText(due: Due[], now: number, me: readonly string[]): string {
  const first = due[0];
  if (!first) return "";
  const minutes = Math.max(1, Math.ceil((first.start - now) / MINUTE));
  let head: string;
  if (first.o.private) head = `${PRIVATE_TITLE} starts in ${minutes} min`;
  else {
    const names = namesOf(first.o, me);
    head = `${clean(first.o.value.title, TITLE_MAX) || "An event"} starts in ${minutes} min${names ? ` · with ${names}` : ""}`;
  }
  const tail = due.length > 1 ? ` · +${due.length - 1} more` : "";
  return head.length + tail.length > LINE_MAX ? `${cut(head, LINE_MAX - tail.length - 1).trimEnd()}…${tail}` : head + tail;
}

/** The card's id in the island (one card at a time: a newer reminder replaces the older one). */
export const REMINDER_ACTIVITY_ID = "meeting-reminder";
const JOIN_PREFIX = "join.";
/** An action id is at most 64 lowercase letters, digits and `. _ -`; after "join." an event id of this shape fits. */
const SAFE_EVENT_ID = /^[a-z0-9-]{1,59}$/;

/** The id of the Join button for an event, or null when the event id cannot be carried in an action id. */
export const joinActionId = (eventId: string): string | null => (SAFE_EVENT_ID.test(eventId) ? `${JOIN_PREFIX}${eventId}` : null);
/** The event a pressed action id joins, or null when it is not one of ours. */
export function eventIdOfJoin(actionId: unknown): string | null {
  if (typeof actionId !== "string" || !actionId.startsWith(JOIN_PREFIX)) return null;
  const id = actionId.slice(JOIN_PREFIX.length);
  return SAFE_EVENT_ID.test(id) ? id : null;
}

/** What the island card shows. `joinEventId` is set only when a Join button is offered. */
export interface ReminderCard { title: string; subtitle: string; /** Left out when it is too far ahead to count down to (ownRemind.ts). */ endsAt?: number; staleAt: number; joinEventId?: string }

/**
 * The card for the due events: the first one's title and who is coming (privacy as in `reminderText`: a private event is
 * told generically), the rest only counted. The island counts down to `endsAt`; if the one-minute check ever stops, the card
 * dims a minute after the start instead of claiming the event is still ahead. Join is offered for the first event only,
 * and never for a private one: its card stays free of anything that points at the event.
 */
export function reminderCard(due: Due[], now: number, me: readonly string[]): ReminderCard {
  const first = due[0];
  if (!first) return { title: "An event", subtitle: "Starting soon", endsAt: now, staleAt: now + MINUTE };
  const names = first.o.private ? "" : namesOf(first.o, me);
  const title = first.o.private ? PRIVATE_TITLE : clean(first.o.value.title, CARD_TITLE_MAX) || "An event";
  const more = due.length > 1 ? ` · +${due.length - 1} more` : "";
  const subtitle = cut(`${names ? `With ${names}` : "Starting soon"}${more}`, CARD_SUBTITLE_MAX);
  const joinable = !first.o.private && joinActionId(first.o.eventId) !== null && "occ" in pickJoinable([first.o], first.o.eventId, now);
  return { title, subtitle, endsAt: first.start, staleAt: first.start + MINUTE, ...(joinable ? { joinEventId: first.o.eventId } : {}) };
}

/** Forget reminders whose event began over two hours ago, and keep at most the newest 200. */
export function pruneSent(sent: Record<string, number>, now: number): Record<string, number> {
  const kept = Object.entries(sent).filter(([, start]) => start > now - SENT_KEEP_MS).sort((a, b) => a[1] - b[1]);
  return Object.fromEntries(kept.slice(-SENT_MAX));
}
