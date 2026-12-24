// "Take notes" on an event: what Schedule asks Notes for (its `notes.meeting.find.v1` and `notes.meeting.start.v1`), what it
// sends, and the words around it. Pure apart from the functions that are given a client. Every answer is checked: it is
// another app's word. The note is the person's own, on this device, also for a team's event.
import { DAY_MINUTES, MINUTE, addDays, dayFromKey, dayKey, expandEvents, rangeLabel, startOfDay, type Person, type ScheduleEvent } from "./model";

export const NOTES_APP = "dev.mini.notes";
export const FIND_NOTES = "notes.meeting.find.v1";
export const START_NOTES = "notes.meeting.start.v1";

/** One occurrence, as Notes knows it. */
export interface MeetingId { key: string; series?: string; start: number }
/** Exactly what is sent when the note is made. */
export interface MeetingFacts extends MeetingId { title: string; end: number; people: string[]; agenda?: string; dayText: string; timeText: string }

export interface NotesFound {
  note?: { noteId: string; openTodos: number; /** Left out by a Notes that does not say. */ decisions?: number };
  last?: { noteId: string; day: string; openTodos: number; stays: boolean };
  /** Things to bring up at this meeting: on its list already, or waiting for the notes to be made. */
  bring?: number;
}

/** The event's times on the day that was opened; null when a repeating event does not happen that day any more. */
export function occurrenceOn(e: ScheduleEvent, day: string): { start: number; end: number } | null {
  if ((e.repeat ?? "none") === "none") return { start: e.start, end: e.end };
  const from = dayFromKey(day);
  if (from === null) return null;
  const at = expandEvents([{ id: "e", value: e, private: false, readOnly: true }], { start: from, end: addDays(from, 1) }).find((o) => o.day === day);
  return at ? { start: at.value.start, end: at.value.end } : null;
}

/** An Only me event keeps its own mark, so it never shares a note with a shared event of the same id. */
export function meetingId(eventId: string, isPrivate: boolean, e: ScheduleEvent, day: string): MeetingId | null {
  const at = occurrenceOn(e, day);
  if (!at) return null;
  const event = `${isPrivate ? "me:" : ""}${eventId}`;
  return (e.repeat ?? "none") === "none" ? { key: event, start: at.start } : { key: `${event}@${day}`, series: event, start: at.start };
}

/** "10:00 – 10:45", "All day", or both days for something longer than one. */
export function timesSaid(start: number, end: number, hour12: boolean): string {
  if (end - start < DAY_MINUTES * MINUTE) return rangeLabel(start, end, hour12);
  const whole = start === startOfDay(start) && end === startOfDay(end);
  if (whole && end === addDays(start, 1)) return "All day";
  const format = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", ...(whole ? {} : { hour: "numeric", minute: "2-digit", hour12 }) });
  return format.formatRange(new Date(start), new Date(whole ? addDays(end, -1) : end));
}

/** The host and the people on it, once each, without the person taking the notes. */
export function othersOn(e: ScheduleEvent, me: Person): string[] {
  const mine = me.name.trim().toLowerCase();
  const names = [e.host, ...e.attendees].filter((p) => p.id !== me.id).map((p) => p.name.trim()).filter((n) => n && n.toLowerCase() !== mine);
  return names.filter((n, i) => names.findIndex((x) => x.toLowerCase() === n.toLowerCase()) === i);
}

export function meetingFacts(id: MeetingId, e: ScheduleEvent, day: string, me: Person, hour12: boolean): MeetingFacts | null {
  const at = occurrenceOn(e, day);
  if (!at) return null;
  return {
    ...id, title: e.title, start: at.start, end: at.end, people: othersOn(e, me), ...(e.notes?.trim() ? { agenda: e.notes } : {}),
    dayText: new Date(at.start).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" }),
    timeText: timesSaid(at.start, at.end, hour12),
  };
}

// ------------------------------------------------------------------ asking Notes

export interface NotesClient {
  invoke(action: string, input: unknown): Promise<unknown>;
  /** The host's list of what the installed, switched-on apps can do: `{ actions: [{ id }] }`. */
  actions(): Promise<unknown>;
}

const rec = (x: unknown): Record<string, unknown> | null => (typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : null);
const noteIdOf = (x: unknown): string | null => (typeof x === "string" && /^n_[a-z0-9]{1,40}$/.test(x) ? x : null);
const countOf = (x: unknown): number => (typeof x === "number" && Number.isSafeInteger(x) && x > 0 ? Math.min(x, 999) : 0);

/** What Notes answered, or null when it is not an answer. */
export function readFound(out: unknown): NotesFound | null {
  const r = rec(out);
  if (!r) return null;
  const note = rec(r.note), last = rec(r.last);
  const noteId = noteIdOf(note?.noteId), decisions = countOf(note?.decisions), lastId = noteIdOf(last?.noteId), day = typeof last?.day === "string" && dayFromKey(last.day) !== null ? last.day : null;
  return {
    ...(noteId ? { note: { noteId, openTodos: countOf(note?.openTodos), ...(decisions ? { decisions } : {}) } } : {}),
    ...(lastId && day ? { last: { noteId: lastId, day, openTodos: countOf(last?.openTodos), stays: last?.stays === true } } : {}),
    ...(countOf(r.bring) ? { bring: countOf(r.bring) } : {}),
  };
}

/** Whether Notes is here and can do this, asked before anything else: null (no button at all) when not, or when it does not answer. */
export async function findNotes(client: NotesClient, m: MeetingId): Promise<NotesFound | null> {
  try {
    const list = rec(await client.actions())?.actions;
    const ids = Array.isArray(list) ? list.map((a) => rec(a)?.id) : [];
    if (!ids.includes(FIND_NOTES) || !ids.includes(START_NOTES)) return null;
    return readFound(await client.invoke(FIND_NOTES, { key: m.key, ...(m.series ? { series: m.series } : {}), before: m.start }));
  } catch { return null; }
}

/** Makes the note, or finds the one there is. `carry` only when the dialog said that last time's to-dos come along. */
export async function startNotes(client: NotesClient, facts: MeetingFacts, carry: boolean, workspace: string | undefined): Promise<{ noteId: string; moved: number }> {
  const out = rec(await client.invoke(START_NOTES, { ...facts, carry, ...(workspace !== undefined ? { expectedWorkspace: workspace } : {}) }));
  const noteId = noteIdOf(out?.noteId);
  if (!noteId) throw new Error("Notes did not say which note it is.");
  return { noteId, moved: countOf(out?.moved) };
}

/** How a press on Notes away from the event's own dialog came out: `open` a note, or the one sentence that says why not. */
export type NotesAnswer = { open: string } | { message: string };
export const DAY_GONE = "This event does not happen on that day any more. Look at the schedule again.";

/**
 * The note of this meeting, made when there is none yet. Asks Notes first, so last time's to-dos come along by the same rule as
 * in the dialog. `facts` is read again after the wait; null when the event is gone.
 */
export async function notesOf(client: NotesClient, m: MeetingId, facts: () => MeetingFacts | null, workspace: string | undefined): Promise<NotesAnswer> {
  const found = await findNotes(client, m);
  if (!found) return { message: "Notes did not answer. Check that it is installed, then try again." };
  const f = facts();
  if (!f) return { message: DAY_GONE };
  try { return { open: (await startNotes(client, f, comesAlong(found), workspace)).noteId }; }
  catch (e) { return { message: refusedSaid(e) }; }
}

// ------------------------------------------------------------------ words

const things = (n: number): string => `${n} ${n === 1 ? "to-do" : "to-dos"}`;

/** "Last time, 17 Dec: 2 to-dos still open", with what a press does about them. */
export function lastSaid(f: NotesFound, today: string = dayKey(Date.now())): string {
  if (!f.last) return "";
  const at = dayFromKey(f.last.day);
  const day = at === null ? f.last.day : new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", ...(f.last.day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) });
  const n = f.last.openTodos;
  return `Last time, ${day}${n ? `: ${things(n)} still open.${comesAlong(f) ? ` ${n === 1 ? "It moves" : "They move"} to the new notes.` : ""}` : ""}`;
}
/** "2 things to bring up", while the meeting is not over: nothing is brought up at one that is. */
export const bringSaid = (f: NotesFound, end: number, now: number): string =>
  f.bring && end > now ? `${f.bring} ${f.bring === 1 ? "thing" : "things"} to bring up` : "";
export const comesAlong = (f: NotesFound): boolean => !f.note && !!f.last && f.last.openTodos > 0 && !f.last.stays;
/** The same in a few words, for the strip at the top of the schedule. */
export function comesSaid(f: NotesFound): string {
  const n = f.last?.openTodos ?? 0;
  return comesAlong(f) ? `${things(n)} from last time ${n === 1 ? "comes" : "come"} along` : "";
}

/** Why a press came to nothing. Notes may have made the note all the same, so a second press is safe and says so. */
export function refusedSaid(e: unknown): string {
  const code = (e as { code?: unknown } | null)?.code;
  return code === "request_denied" || code === "denied_by_rule" || code === "capability_not_granted"
    ? "Schedule was not allowed to make a note in Notes."
    : "Notes could not open these notes just now. Try again. It won't make a second note.";
}
