// Just-in-time meeting reminders: which of the person's own events start within a few minutes, and the one line to tell
// them. Pure (no DOM, no sdk), so the worker and the tests share it.
//
// Privacy: an "Only me" event, or any event of a personal or local workspace (every `private` occurrence), is told as
// "A private event starts in N min" with no title, host or names. A team event shows its title and who is coming. The
// island has no lock-screen redaction, so that team line is plain text wherever the island shows.
import { MINUTE, expandEvents, type Occurrence, type Person, type Stored } from "./model";

/** The setting that turns reminders on. Off by default. The same key is declared in manifest.json (a test checks they match). */
const REMINDER_KEY = "meetingReminders";
/** How many minutes before an event it is told. */
export const LEAD_MIN = 5;
const LINE_MAX = 150;
const TITLE_MAX = 120;
const NAME_MAX = 30;
const NAMES_MAX = 3;
const SENT_MAX = 200;
const SENT_KEEP_MS = 2 * 60 * MINUTE;

export const remindersOn = (settings: unknown): boolean =>
  typeof settings === "object" && settings !== null && (settings as Record<string, unknown>)[REMINDER_KEY] === true;

/** One occurrence to tell, with the key that remembers it was told (a moved event has a new start, so a new key). */
export interface Due { key: string; start: number; o: Occurrence }

/** The occurrences that start from now to just past the lead time and belong to this person. */
export function ownOccurrences(events: Stored[], now: number, me: readonly string[]): Occurrence[] {
  const isMe = (p: Person) => me.includes(p.id);
  return expandEvents(events, { start: now, end: now + (LEAD_MIN + 1) * MINUTE })
    .filter((o) => o.private || isMe(o.value.host) || o.value.attendees.some(isMe));
}

/** What is due now: starting within the lead time, not started, not told yet. Soonest first. */
export function dueReminders(events: Stored[], now: number, me: readonly string[], sent: Record<string, number>): Due[] {
  return ownOccurrences(events, now, me)
    .filter((o) => o.value.start > now && o.value.start - now <= LEAD_MIN * MINUTE)
    .map((o) => ({ key: `${o.id}|${o.value.start}`, start: o.value.start, o }))
    .filter((d) => !(d.key in sent))
    .sort((a, b) => a.start - b.start || (a.o.id < b.o.id ? -1 : a.o.id > b.o.id ? 1 : 0));
}

/** The first `max` code units of `s`, never ending on half of a character (an emoji is two code units). */
const cut = (s: string, max: number): string => s.slice(0, max).replace(/[\ud800-\udbff]$/, "");

/** Event text is untrusted: no control or direction-changing characters, one line, a short length. */
const clean = (s: unknown, max: number): string =>
  cut((typeof s === "string" ? s : "").replace(/[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]+/gu, " ").replace(/\s+/g, " ").trim(), max);

function namesOf(o: Occurrence, me: readonly string[]): string {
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
  if (first.o.private) head = `A private event starts in ${minutes} min`;
  else {
    const names = namesOf(first.o, me);
    head = `${clean(first.o.value.title, TITLE_MAX) || "An event"} starts in ${minutes} min${names ? ` · with ${names}` : ""}`;
  }
  const tail = due.length > 1 ? ` · +${due.length - 1} more` : "";
  return head.length + tail.length > LINE_MAX ? `${cut(head, LINE_MAX - tail.length - 1).trimEnd()}…${tail}` : head + tail;
}

/** Forget reminders whose event began over two hours ago, and keep at most the newest 200. */
export function pruneSent(sent: Record<string, number>, now: number): Record<string, number> {
  const kept = Object.entries(sent).filter(([, start]) => start > now - SENT_KEEP_MS).sort((a, b) => a[1] - b[1]);
  return Object.fromEntries(kept.slice(-SENT_MAX));
}
