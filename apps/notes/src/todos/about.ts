// The open to-dos in the person's own notes that name someone they are about to meet (`notes.todos.about.v1`), for the event's
// dialog in Schedule. Who a to-do is for is read as "Write a follow-up" reads it (followup/model.ts), and counts only where the
// line starts with the name: "Asha: send the slides", "@Asha send the slides". Pure; worker.ts reads the notes.
//
// The answer holds the words of to-dos and the titles of their notes, so only Schedule and the person get it.
import { clampLimit, withoutPictures, type Note } from "../core";
import { personOf } from "../followup/model";
import { meetingBook, meetingDay } from "../meeting/record";
import { dayOf, openParam, plainWords, todosIn } from "./model";

export const PEOPLE_MOST = 12;
const NAME_MOST = 80, TODOS = 20, TODOS_MOST = 50, WORDS_MOST = 200;
const SCHEDULE = "dev.mini.schedule";

export interface AboutInput { /** The names of the people, as the event has them. */ people: string[]; limit?: number }
export interface AboutTodo {
  noteId: string;
  /** The note's title. */
  note: string;
  /** Its words as people read them, without the name; whole when it names more than one person. */
  text: string;
  /** What opens its note at its line, as the view param `todo`. */
  open: string;
  /** Which of the names asked about, as it was written there. */
  person: string;
  /** The day of the meeting the note is for, else the day the note was made, as YYYY-MM-DD. */
  date?: string;
}

/** Schedule, or the person. Never another app, and never an assistant working for either. */
export const mayAskAbout = (actor: { kind: string; appId?: string | undefined } | undefined, task?: string): boolean =>
  !task && (actor?.kind === "user" || (actor?.kind === "app" && actor.appId === SCHEDULE));

const fold = (s: string): string => s.normalize("NFC").replace(/\s+/g, " ").trim().toLocaleLowerCase();

export function aboutAsk(input: AboutInput | undefined): { people: string[]; limit: number } {
  const people = input?.people;
  if (!Array.isArray(people) || !people.length || people.length > PEOPLE_MOST || people.some((p) => typeof p !== "string" || !p.trim() || p.length > NAME_MOST))
    throw new Error(`"people" must be 1 to ${PEOPLE_MOST} names`);
  return { people, limit: clampLimit(input?.limit, TODOS, TODOS_MOST) };
}

/** Who is meant by a name on a line: the full name, or the first name while only one of the people has it. */
export function whoIs(people: readonly string[]): (written: string) => string | undefined {
  const all = people.map((name) => ({ name, full: fold(name), first: fold(name).split(" ")[0] ?? "" }));
  const shared = (first: string) => all.filter((p) => p.first === first).length > 1;
  return (written) => {
    const w = fold(written).replace(/\.$/, "");
    if (!w || shared(w)) return undefined;
    return all.find((p) => p.full === w || p.first === w)?.name;
  };
}

const capital = (s: string): string => s.replace(/^\p{Ll}/u, (c) => c.toLocaleUpperCase());

/** The person a to-do starts with, when it is one of these, and what there is to do. */
export function todoFor(text: string, people: readonly string[]): { person: string; text: string } | null {
  const bare = text.replace(/^[*_]+/, "");
  if (bare.startsWith("@")) {
    // "@Asha Rao send…": the follow-up takes one word after an @, so the full names here are looked for first.
    const rest = bare.slice(1).normalize("NFC"), said = rest.toLocaleLowerCase();
    const name = people.find((p) => fold(p).includes(" ") && said.startsWith(fold(p)) && !/^[\p{L}\p{N}]/u.test(rest.slice(fold(p).length)));
    if (name) return { person: name, text: capital(rest.slice(fold(name).length).replace(/^[\s*_:,–—-]+/, "")) || text };
  }
  const who = personOf(text);
  if (!who.person || !bare.replace(/^@/, "").toLocaleLowerCase().startsWith(who.person.toLocaleLowerCase())) return null;
  const find = whoIs(people), named = who.person.split(/, | and | & |\//);
  const person = named.map((n) => find(bare.startsWith("@") ? n.replace(/[._]/g, " ") : n)).find((n) => n !== undefined);
  return person === undefined ? null : { person, text: named.length > 1 ? text : who.text };
}

/** `when`: for ordering, when the note was last changed. */
export type AboutFound = AboutTodo & { when: number };

/** The to-dos of `notes` for these people. `meetings` is what is kept about which note is for which meeting, as stored. */
export function todosAbout(notes: readonly Pick<Note, "id" | "text" | "createdAt" | "updatedAt">[], people: readonly string[], meetings: ReadonlyMap<string, string>): AboutFound[] {
  return notes.flatMap((n) => todosIn([n], dayOf(new Date())).flatMap((t): AboutFound[] => {
    const found = todoFor(withoutPictures(t.text) || t.text, people);
    if (!found) return [];
    const date = meetings.get(n.id) ?? (Number.isFinite(n.createdAt) ? dayOf(new Date(n.createdAt)) : undefined);
    return [{ noteId: n.id, note: t.note, text: plainWords(found.text).slice(0, WORDS_MOST), open: openParam(t), person: found.person, ...(date ? { date } : {}), when: n.updatedAt }];
  }));
}

/** The day of the meeting each note is for. */
export const meetingDays = (stored: unknown): Map<string, string> => new Map(meetingBook(stored).map((m) => [m.noteId, meetingDay(m)]));

/** The notes changed last come first, each note's to-dos in the order written. */
export const aboutAnswer = (all: readonly AboutFound[], limit: number): { todos: AboutTodo[] } =>
  ({ todos: [...all].sort((a, b) => b.when - a.when || (a.noteId < b.noteId ? -1 : a.noteId > b.noteId ? 1 : 0)).slice(0, limit).map(({ when: _when, ...t }) => t) });
