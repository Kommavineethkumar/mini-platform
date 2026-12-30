// To-dos from notes in Plan today (Labs, on a personal board): the open checkboxes in Notes whose line names a date that is today
// or has passed, to pick beside the board's tasks. Pure: what Notes answered, what is kept of one that is picked, and how it
// stands now. useNoteTodos.ts asks Notes for the board and worker.ts for the Today's tasks widget; PlanToday.tsx draws them.
//
// A to-do never becomes a task of the board. It is known by its note and its words, not by its line, since lines move; a line
// that reads differently is another to-do. What is kept of a picked one stays on this device with the other picks.
import type { Task } from "./core";
import { addDays, isDay } from "./plan";

export const NOTES_APP = "dev.mini.notes";
export const DATED = "notes.todos.dated.v1", TICKED = "notes.todos.ticked.v1", TICK = "notes.todo.set.v1";
/** How far back a date is still looked for, in days. */
const BACK_DAYS = 366;
/** A longer line is not offered: it could not be kept whole, and a cut one would not be found again. */
const LINE_MAX = 2000;

export interface NoteTodo {
  noteId: string;
  /** "<line>:<the words as written>", Notes' own view param `todo`: opens the note there, and finds the line to tick. */
  at: string;
  /** Its words as people read them, without the date they end with. */
  title: string;
  due: string;
}
/** What is kept of a picked one. `done`: it was ticked from here. */
export interface PickedTodo extends NoteTodo { done?: true }
/** One that can be picked, with the title of its note. `locked`: only the person changes that note, in Notes, so a tick from here would be refused. */
export interface OpenTodo extends NoteTodo { id: string; note: string; locked?: true }
export const LOCKED = "This note is locked for other apps. Tick it in Notes.";
/** Why a tick was refused, in words for a person: a Notes that does not say `locked` yet has only words for an agent. */
export const tickRefused = (said: string | undefined): string => (/agents can only read/i.test(said ?? "") ? LOCKED : said ?? "");

/** What Notes said last. `ticked`: picked ones that were ticked in Notes since the day began. `more`: there are to-dos it did not list. */
export interface NotesSaid { open: ReadonlyMap<string, OpenTodo>; ticked: ReadonlySet<string>; more: boolean }

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {});
const line = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max).replace(/[\ud800-\udbff]$/, "") : "");

/** The words of a to-do in a few characters, for its id (FNV-1a, with the length). */
function mark(words: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < words.length; i++) h = Math.imul(h ^ words.charCodeAt(i), 0x01000193);
  return `${(h >>> 0).toString(36)}${words.length.toString(36)}`;
}
/** The line and the words in `at`. */
export function lineOf(at: string): { line: number; text: string } | null {
  const m = /^(\d{1,6}):([\s\S]+)$/.exec(at);
  return m ? { line: Number(m[1]), text: m[2] ?? "" } : null;
}
/** What a picked to-do is kept under: no task of a board has an id like it. Null when it cannot be one. */
export function todoId(t: Pick<NoteTodo, "noteId" | "at">): string | null {
  const words = lineOf(t.at)?.text, id = `notes:${t.noteId}:${mark(words ?? "")}`;
  return words && t.noteId && !/\s/.test(t.noteId) && id.length <= 200 ? id : null;
}

/** A to-do as it can be trusted, from Notes' answer or from what was kept; null when a part is missing or odd. */
function todoOf(noteId: unknown, at: unknown, title: unknown, due: unknown): (NoteTodo & { id: string }) | null {
  if (typeof noteId !== "string" || typeof at !== "string" || at.length > LINE_MAX || typeof due !== "string" || !isDay(due)) return null;
  const words = line(title, 200), id = todoId({ noteId, at });
  return id && words ? { id, noteId, at, title: words, due } : null;
}
/** What was kept of a picked to-do, for the pick with this id. */
export function readPicked(raw: unknown, pickId: string): PickedTodo | null {
  const r = rec(raw), t = todoOf(r.noteId, r.at, r.title, r.due);
  if (!t || t.id !== pickId) return null;
  const { id: _id, ...rest } = t;
  return { ...rest, ...(r.done === true ? { done: true as const } : {}) };
}

/** What is asked: open to-dos dated today or before. */
export const datedAsk = (day: string) => ({ today: day, from: addDays(day, -BACK_DAYS), to: day });
/** Notes' answer to it, the earliest date first; two lines of one note with the same words are one. Null when it is no answer. */
export function readDated(out: unknown, day: string): Pick<NotesSaid, "open" | "more"> | null {
  const r = rec(out);
  if (!Array.isArray(r.todos)) return null;
  const open = new Map<string, OpenTodo>();
  for (const x of r.todos) {
    const v = rec(x), t = todoOf(v.noteId, v.open, v.text, v.due);
    if (t && t.due <= day && !open.has(t.id)) open.set(t.id, { ...t, note: line(v.note, 120), ...(v.locked === true ? { locked: true as const } : {}) });
  }
  return { open, more: r.more === true };
}
/** Which of the picked ones are in Notes' list of to-dos ticked lately. It names the note and the words, without a line. */
export function readTicked(out: unknown, picked: readonly { id: string; todo?: PickedTodo }[]): Set<string> {
  const list = rec(out).todos, ticked = new Set((Array.isArray(list) ? list : []).map((x) => `${rec(x).noteId}\n${line(rec(x).text, 200)}`));
  return new Set(picked.flatMap((p) => (p.todo && ticked.has(`${p.todo.noteId}\n${p.todo.title}`) ? [p.id] : [])));
}

/** What Notes says of to-dos, and whether one can be ticked from here. */
export interface NotesRead { said: NotesSaid; canTick: boolean }
/**
 * Asks Notes for today's to-dos. "none": it is not here. Null: it gave no answer, or `still` said that nobody waits for it any more.
 * Which actions are here is asked first, so without Notes there is no failed request.
 */
export async function askNotes(o: { list: () => Promise<unknown>; call: (action: string, input: unknown) => Promise<unknown>; day: string; picks: () => readonly { id: string; todo?: PickedTodo }[]; still?: () => boolean }): Promise<NotesRead | "none" | null> {
  const still = o.still ?? (() => true), { actions } = rec(await o.list().catch(() => null));
  if (!still() || !Array.isArray(actions)) return null;
  const have = new Set(actions.map((a) => String(rec(a).id)));
  if (!have.has(DATED)) return "none";
  const dated = readDated(await o.call(DATED, datedAsk(o.day)).catch(() => null), o.day);
  if (!still() || !dated) return null;
  // Asked only when a picked one is not open any more and was not ticked from here.
  const missing = o.picks().filter((p) => p.todo && !p.todo.done && !dated.open.has(p.id));
  const ticked = missing.length && have.has(TICKED) ? await o.call(TICKED, { since: new Date(`${o.day}T00:00`).getTime() }).catch(() => null) : null;
  return still() ? { said: { ...dated, ticked: readTicked(ticked, missing) }, canTick: have.has(TICK) } : null;
}
/** What Notes is given to tick a to-do's line, or to open it again. Null for one whose line cannot be told. */
export function tickInput(t: PickedTodo, done: boolean, workspace: string | undefined) {
  const place = lineOf(t.at);
  return place && { id: t.noteId, line: place.line, text: place.text, done, expectedWorkspace: workspace };
}

/**
 * How a picked to-do stands: open in its note, done, or "gone" when no open line has its words any more and nothing shows that it
 * was ticked. What Notes left out of a long list is not taken for gone.
 */
export function standing(p: { id: string; todo: PickedTodo }, said: NotesSaid): "open" | "done" | "gone" {
  if (said.open.has(p.id)) return "open";
  if (p.todo.done || said.ticked.has(p.id)) return "done";
  return said.more ? "open" : "gone";
}

/** A to-do in the shape the lists of Plan today draw. It has no column, so no part of the board takes it for one of its tasks. */
export const todoTask = (id: string, t: Pick<NoteTodo, "title" | "due">): Task => ({
  id, title: t.title, due: t.due, boardId: "", workspaceId: "", projectId: null, notes: "", column: "", order: 0, labels: [], fields: {},
  assignee: null, assigneeLabel: null, createdBy: { id: "me", name: "You" }, via: null, createdAt: 0, updatedAt: 0, commentCount: 0,
});
/** The note's title beside a to-do, left out when the note is little more than the to-do itself. */
export const noteBeside = (t: Pick<OpenTodo, "title" | "note">): string => (t.note.startsWith(t.title) ? "" : t.note);

/** What opens the note at the to-do's line. */
export const openTodo = (t: Pick<NoteTodo, "noteId" | "at">) => ({ app: NOTES_APP, view: "main", params: { noteId: t.noteId, todo: t.at } });
