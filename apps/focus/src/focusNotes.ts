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
// A note stays until its reader clears it or its writer takes it back, and until then its writer can change it. After KEEP_MS either
// one's Focus takes it away.
//
// Clearing a note leaves one entry in its place, "read:<the note's id>", written by its reader: that it was read, for whom, and never
// what it said. It counts only from somebody else than the one it is for, and only once the note itself is gone: a note that was
// changed just before its reader cleared it stays, so it was not read. Its writer clears it, or it goes after KEEP_MS like a note. An
// older Focus does not know these entries and leaves them alone.
//
// "It can't wait": a note whose writer the reader chose to be reached by during a block (inFocus.ts, `reach`) can carry `now`. The mark
// is only a wish. The reader's own Focus decides, from the choice as it is then on their computer: a mark from anyone else, or from
// someone taken off meanwhile, changes nothing and the note waits. What came of it stands beside the note, "now:<the note's id>",
// written by its reader: that it came up on their screen, then what they answered. Its writer is told what that says and nothing more.
import { cleanName } from "./inFocus";

export const NOTES_ROOM = "focus-notes";
export const NOTE_MAX = 280;
/** The most notes one person can have waiting in a place, and the most a place holds. */
export const NOTES_EACH = 10;
export const NOTES_ALL = 300;
const KEEP_MS = 7 * 86_400_000;
const NAME_MAX = 200, ID_MAX = 200;

/** `to` is a user id. The names are for showing: what each of the two is called here. */
export interface NoteValue { to: string; toName: string; name: string; text: string; /** Its writer says that it can't wait. */ now?: true }
/** `seen`: it came up on the reader's screen. The others are what they answered. */
export type Say = "seen" | "after" | "coming";
export interface AnswerValue { answer: Say; /** Who wrote the note. */ to: string; name: string }
/** What takes the place of a note that was read. `read` is the user id of who wrote it, `name` what its reader is called. */
export interface ReadValue { read: string; name: string }
export type NotesValue = NoteValue | ReadValue | AnswerValue;
interface Entry<T> { id: string; by: string; at: number; /** Its place in the room, which each change of it moves on. */ seq?: number; value: T; pending?: boolean }
export type NoteEntry = Entry<NoteValue>;
export type ReadEntry = Entry<ReadValue>;
export type AnswerEntry = Entry<AnswerValue>;
/** `who`: the other one of the two, for the person looking. */
export interface Note { id: string; with: string; who: string; text: string; at: number; seq: number; /** Not at the Portal yet. */ waiting: boolean; /** Its writer says that it can't wait. */ now?: true; /** What came of that. */ answer?: Say }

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
  if (value.now !== undefined && value.now !== true) return "now";
  return isText(value.text, NOTE_MAX) && cleanNote(value.text) ? null : "text";
}

const READ = "read:", NOW = "now:";
const SAYS: readonly unknown[] = ["seen", "after", "coming"] satisfies Say[];
export const readId = (note: string): string => READ + note;
export const answerId = (note: string): string => NOW + note;

/** For the room: why a value is not a note, the word that one was read or the answer to one, or null. */
export function notesProblem(id: string, value: unknown): string | null {
  if (id.startsWith(NOW)) {
    if (!isObj(value) || !SAYS.includes(value.answer)) return "answer";
    if (!isText(value.to, ID_MAX)) return "to";
    return typeof value.name === "string" && value.name.length <= NAME_MAX ? null : "name";
  }
  if (!id.startsWith(READ)) return noteProblem(id, value);
  if (!isObj(value)) return "not a read note";
  if (!isText(value.read, ID_MAX)) return "read";
  return typeof value.name === "string" && value.name.length <= NAME_MAX ? null : "name";
}
/** The kinds of entries of the room, apart. */
export function sorted(entries: readonly Entry<NotesValue>[]): { notes: NoteEntry[]; reads: ReadEntry[]; answers: AnswerEntry[] } {
  const isRead = (e: Entry<NotesValue>): e is ReadEntry => "read" in e.value, isAnswer = (e: Entry<NotesValue>): e is AnswerEntry => "answer" in e.value;
  return { notes: entries.filter((e): e is NoteEntry => !isRead(e) && !isAnswer(e)), reads: entries.filter(isRead), answers: entries.filter(isAnswer) };
}

export function newNote(me: string, name: string, to: { id: string; name: string }, text: string, tag: string, now = false): { id: string; value: NoteValue } | null {
  const line = cleanNote(text);
  return line && to.id !== me ? { id: `${me}:${tag}`, value: { to: to.id, toName: cut(to.name, NAME_MAX), name: cut(name, NAME_MAX), text: line, ...(now ? { now: true as const } : {}) } } : null;
}

const whole = (e: NoteEntry) => e.id.startsWith(`${e.by}:`) && e.value.to !== e.by;
const listed = (entries: readonly NoteEntry[], answers: readonly AnswerEntry[], now: number, pick: (e: NoteEntry) => { id: string; name: string } | null): Note[] =>
  entries.flatMap((e) => {
    const other = whole(e) && now - e.at < KEEP_MS ? pick(e) : null;
    // Only its reader's word on it, to its writer, counts.
    const answer = other && e.value.now ? answers.find((a) => a.id === answerId(e.id) && a.by === e.value.to && a.value.to === e.by)?.value.answer : undefined;
    return other ? [{ id: e.id, with: other.id, who: cleanName(other.name), text: cleanNote(e.value.text), at: e.at, seq: e.seq ?? 0, waiting: e.pending === true, ...(e.value.now ? { now: true as const } : {}), ...(answer ? { answer } : {}) }] : [];
  }).sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));

/** What others left for this person, oldest first. */
export const notesFor = (entries: readonly NoteEntry[], me: string, now: number, answers: readonly AnswerEntry[] = []): Note[] => listed(entries, answers, now, (e) => (e.value.to === me ? { id: e.by, name: e.value.name } : null));
/** What this person left for others and nobody has cleared yet. */
export const notesFrom = (entries: readonly NoteEntry[], me: string, now: number, answers: readonly AnswerEntry[] = []): Note[] => listed(entries, answers, now, (e) => (e.by === me ? { id: e.value.to, name: e.value.toName } : null));

/** A clock may be a little off the Portal's, which says when a note was left. */
const SLACK = 2 * 60_000;
const answered = (n: Note) => n.answer === "after" || n.answer === "coming";
/** What comes up during the block that began at `began`: from each teammate in `reach`, the oldest one they say can't wait and that has no
 *  answer yet. One left in an earlier block does not: it was there to read when that one ended. */
export function upNow(got: readonly Note[], reach: readonly string[], began: number): Note[] {
  const from = new Set<string>();
  return got.filter((n) => {
    if (!n.now || answered(n) || n.at < began - SLACK || !reach.includes(n.with) || from.has(n.with)) return false;
    from.add(n.with);
    return true;
  });
}
/** One note at a time can say that it can't wait: whether this person's last one to `who` still has no answer. */
export const asking = (left: readonly Note[], who: string): boolean => left.some((n) => n.now && n.with === who && !answered(n));

/** What takes a note's place once this person has read it. */
export const readValue = (n: Pick<Note, "with">, name: string): ReadValue => ({ read: n.with, name: cut(name, NAME_MAX) });

/** One person who has read what this person left: `ids` are the entries that say so, one for each note. */
export interface ReadBy { id: string; name: string; ids: string[] }
/** Who has read notes of this person's since they last cleared that, in the order they first did. */
export function readBy(notes: readonly NoteEntry[], reads: readonly ReadEntry[], me: string, now: number): ReadBy[] {
  const there = new Set(notes.map((n) => n.id)), by = new Map<string, ReadBy>();
  for (const e of [...reads].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))) {
    const note = e.id.slice(READ.length);
    if (e.value.read !== me || e.by === me || !note.startsWith(`${me}:`) || there.has(note) || now - e.at >= KEEP_MS) continue;
    const row = by.get(e.by) ?? { id: e.by, name: "", ids: [] };
    by.set(e.by, { ...row, name: cleanName(e.value.name), ids: [...row.ids, e.id] });
  }
  return [...by.values()];
}

/** Old entries this person's Focus takes away: what they wrote and what is for them, never anything between two others. */
export const outdated = (entries: readonly Entry<NotesValue>[], me: string, now: number): string[] =>
  entries.filter((e) => !e.pending && now - e.at >= KEEP_MS && (e.by === me || ("read" in e.value ? e.value.read : e.value.to) === me)).map((e) => e.id);

/** Why no more can be left now: this person has enough waiting, or the place does. */
export function noRoom(entries: readonly NoteEntry[], me: string): "mine" | "all" | null {
  if (entries.filter((e) => e.by === me).length >= NOTES_EACH) return "mine";
  return entries.length >= NOTES_ALL ? "all" : null;
}
