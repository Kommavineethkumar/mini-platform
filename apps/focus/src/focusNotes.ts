// "Leave a note": a line for someone in "In focus now", which they get when their block ends. The rules, without a page or a room.
//
// Notes have a team room of their own, "focus-notes", and not a place in "in-focus": that room is one entry for each person, kept
// true to their block again and again, and it should never be full, or busy, because of what people write to each other.
//
// A note is not private. Everyone in the place can read the room, so the page says so where a note is written, and draws only the
// notes that are to or from the person looking. Anyone who may write could also change or remove any entry, since a room has no
// owners: Focus only offers it to the two people a note is between. One that somebody else wrote over is nobody's note any more: its
// id begins with the user id of who left it, and that has to be the `by` the Portal recorded. Who a note is from is that `by` too;
// the name inside is only what they call themselves.
//
// A note stays until its reader clears it or its writer takes it back. After KEEP_MS either one's Focus takes it away.
import { cleanName } from "./inFocus";

export const NOTES_ROOM = "focus-notes";
export const NOTE_MAX = 280;
/** The most notes one person can have waiting in a place, and the most a place holds. */
export const NOTES_EACH = 10;
export const NOTES_ALL = 300;
const KEEP_MS = 7 * 86_400_000;
const NAME_MAX = 200, ID_MAX = 200;

/** `to` is a user id. The names are for showing: what each of the two is called here. */
export interface NoteValue { to: string; toName: string; name: string; text: string }
export interface NoteEntry { id: string; by: string; at: number; value: NoteValue; pending?: true }
/** `who`: the other one of the two, for the person looking. */
export interface Note { id: string; with: string; who: string; text: string; at: number; /** Not at the Portal yet. */ waiting: boolean }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
/** Never ends in half a character. */
const cut = (s: string, max: number) => s.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");
// Control characters, and the ones that turn the text after them about. The plain marks of right-to-left writing stay.
const UNSAFE = /[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu;

/** One line, as it is sent and as it is shown. "" when nothing is left of it. */
export const cleanNote = (text: string): string => cut(text.replace(UNSAFE, " ").replace(/\s+/g, " ").trim(), NOTE_MAX).trimEnd();

/** For the room: why a value is not a note, or null. */
export function noteProblem(_id: string, value: unknown): string | null {
  if (!isObj(value)) return "not a note";
  if (!isText(value.to, ID_MAX)) return "to";
  if (typeof value.toName !== "string" || value.toName.length > NAME_MAX) return "toName";
  if (typeof value.name !== "string" || value.name.length > NAME_MAX) return "name";
  return isText(value.text, NOTE_MAX) && cleanNote(value.text) ? null : "text";
}

export function newNote(me: string, name: string, to: { id: string; name: string }, text: string, tag: string): { id: string; value: NoteValue } | null {
  const line = cleanNote(text);
  return line && to.id !== me ? { id: `${me}:${tag}`, value: { to: to.id, toName: cut(to.name, NAME_MAX), name: cut(name, NAME_MAX), text: line } } : null;
}

const whole = (e: NoteEntry) => e.id.startsWith(`${e.by}:`) && e.value.to !== e.by;
const listed = (entries: readonly NoteEntry[], now: number, pick: (e: NoteEntry) => { id: string; name: string } | null): Note[] =>
  entries.flatMap((e) => {
    const other = whole(e) && now - e.at < KEEP_MS ? pick(e) : null;
    return other ? [{ id: e.id, with: other.id, who: cleanName(other.name), text: cleanNote(e.value.text), at: e.at, waiting: e.pending === true }] : [];
  }).sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));

/** What others left for this person, oldest first. */
export const notesFor = (entries: readonly NoteEntry[], me: string, now: number): Note[] => listed(entries, now, (e) => (e.value.to === me ? { id: e.by, name: e.value.name } : null));
/** What this person left for others and nobody has cleared yet. */
export const notesFrom = (entries: readonly NoteEntry[], me: string, now: number): Note[] => listed(entries, now, (e) => (e.by === me ? { id: e.value.to, name: e.value.toName } : null));

/** Old notes this person's Focus takes away: their own and those to them, never one between two others. */
export const outdated = (entries: readonly NoteEntry[], me: string, now: number): string[] =>
  entries.filter((e) => !e.pending && now - e.at >= KEEP_MS && (e.by === me || e.value.to === me)).map((e) => e.id);

/** Why no more can be left now: this person has enough waiting, or the place does. */
export function noRoom(entries: readonly NoteEntry[], me: string): "mine" | "all" | null {
  if (entries.filter((e) => e.by === me).length >= NOTES_EACH) return "mine";
  return entries.length >= NOTES_ALL ? "all" : null;
}
