// To-dos for other apps, recipes and agents (`notes.todos.open.v1`, `notes.todos.done.v1`). Pure: bundled into worker.js.
//
// Open ones are read from the notes as they are. Ticked ones are harder: a note does not store when a box was ticked, only
// the note's text now and up to ten earlier texts, each with when it was last edited (`at`) and when it was replaced
// (`savedAt`). So a tick is told only by comparing two texts that follow each other: the same words open in one and ticked in
// the next were ticked after the first was replaced and by the time the next was last edited. A to-do is answered only when
// all of that stretch is inside the days asked for; a tick that may fall inside them but cannot be placed is counted in
// `unsure`, never listed.
import { TASK_LINE, clampLimit, scanLines, type Note, type Revision } from "../core";
import { filterTodos, noteName, plainWords, todosIn } from "./model";

const DAY = 86_400_000;
/** A to-do's words in an answer, at most. */
const WORDS_MAX = 200;
const TODOS = 200, TODOS_MOST = 500;
const cut = (s: string): string => (s.length > WORDS_MAX ? `${s.slice(0, WORDS_MAX - 1)}…` : s);

export interface OpenTodosInput { olderThanDays?: number; limit?: number; query?: string }
export interface OpenTodo {
  noteId: string; noteTitle: string; text: string;
  /** The line in the note, counted from 1. */
  line: number;
  /** The date the line names, as YYYY-MM-DD. */
  due?: string;
  /** When its note was last changed. */
  updatedAt: number;
}
/** `count` and `notes`: every match and the notes they are in, also when `limit` cut the list. */
export interface OpenTodosAnswer { todos: OpenTodo[]; count: number; notes: number; text: string }

export interface DoneTodosInput { days?: number; sinceMs?: number; untilMs?: number; limit?: number }
export interface DoneTodo { noteId: string; noteTitle: string; text: string; /** The latest it can have been ticked (ms). */ doneAt: number }
export interface DoneTodosAnswer { todos: DoneTodo[]; count: number; notes: number; unsure: number; text: string }

/** A whole number of days, or undefined when left out. */
function daysOf(v: unknown, what: string, least: number): number | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "number" || !Number.isInteger(v) || v < least || v > 36_500) throw new Error(`"${what}" must be a whole number of days, ${least} or more`);
  return v;
}
export function msOf(v: unknown, what: string): number | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0) throw new Error(`"${what}" must be a time in milliseconds`);
  return v;
}

/** To-dos under their note's title, as plain points: saved in a note, they do not become to-dos a second time. */
function byNote(items: readonly { noteId: string; noteTitle: string; text: string }[], left: number): string {
  const parts: string[] = [];
  let last = "";
  for (const t of items) {
    if (t.noteId !== last) parts.push(`${parts.length ? "\n" : ""}### ${plainWords(t.noteTitle)}\n`);
    last = t.noteId;
    parts.push(`- ${t.text}`);
  }
  if (left > 0) parts.push(`\nAnd ${left} more.`);
  return parts.join("\n");
}

export interface OpenAsk { before: number; limit: number; query: string }
export function openAsk(input: OpenTodosInput | undefined, now: number): OpenAsk {
  const older = daysOf(input?.olderThanDays, "olderThanDays", 0);
  if (input?.query !== undefined && input.query !== null && typeof input.query !== "string") throw new Error('"query" must be a string');
  return { before: older ? now - older * DAY : Number.POSITIVE_INFINITY, limit: clampLimit(input?.limit, TODOS, TODOS_MOST), query: input?.query ?? "" };
}

/** The open to-dos of `notes` that fit `ask`, note by note. */
export function openTodos(notes: readonly Note[], ask: OpenAsk, today: string): OpenTodo[] {
  return notes.filter((n) => n.updatedAt <= ask.before).flatMap((n) => filterTodos(todosIn([n], today), ask.query).map((t) => ({
    noteId: t.noteId, noteTitle: t.note, text: cut(t.shown), line: t.line + 1, ...(t.due ? { due: t.due } : {}), updatedAt: n.updatedAt,
  })));
}

/** The answer: the notes changed last come first, each note's to-dos in the order written. */
export function openAnswer(all: OpenTodo[], limit: number): OpenTodosAnswer {
  const sorted = [...all].sort((a, b) => b.updatedAt - a.updatedAt || (a.noteId < b.noteId ? -1 : a.noteId > b.noteId ? 1 : a.line - b.line));
  const todos = sorted.slice(0, limit);
  return { todos, count: all.length, notes: new Set(all.map((t) => t.noteId)).size, text: all.length ? byNote(todos, all.length - todos.length) : "No open to-dos." };
}

export interface DoneAsk { since: number; until: number; limit: number }
export function doneAsk(input: DoneTodosInput | undefined, now: number): DoneAsk {
  const days = daysOf(input?.days, "days", 1);
  const since = msOf(input?.sinceMs, "sinceMs");
  if (days !== undefined && since !== undefined) throw new Error('Give "days" or "sinceMs", not both');
  const ask = { since: since ?? now - (days ?? 7) * DAY, until: msOf(input?.untilMs, "untilMs") ?? now, limit: clampLimit(input?.limit, TODOS, TODOS_MOST) };
  if (ask.since > ask.until) throw new Error('"untilMs" must be after the start');
  return ask;
}

/** How many boxes hold each to-do's words, open and ticked. The same words may stand on several lines. */
function tally(markdown: string): Map<string, { open: number; done: number }> {
  const out = new Map<string, { open: number; done: number }>();
  for (const { text, code } of markdown.includes("[") ? scanLines(markdown) : []) {
    const m = code ? null : text.match(TASK_LINE);
    const words = m ? (m[3] ?? "").slice(1).trim() : "";
    if (!m || !words) continue;
    const at = out.get(words) ?? { open: 0, done: 0 };
    if (m[2] === " ") at.open++; else at.done++;
    out.set(words, at);
  }
  return out;
}

const NONE = { open: 0, done: 0 };
/** One box found ticked: some time after `after` and no later than `by`. `seen` when the text before had it open. */
interface Tick { words: string; after: number; by: number; seen: boolean }

/** The to-dos of one note ticked from `since` to `until`, and how many more may have been. `revs` oldest first, as stored. */
export function doneTodos(note: Pick<Note, "id" | "text" | "createdAt" | "updatedAt">, revs: readonly Revision[], ask: Pick<DoneAsk, "since" | "until">): { todos: DoneTodo[]; unsure: number } {
  const texts = [...revs.map((r) => ({ text: r.text, at: r.at, gone: r.savedAt })), { text: note.text, at: note.updatedAt, gone: note.updatedAt }];
  const ticks: Tick[] = [];
  let before = new Map<string, { open: number; done: number }>();
  // Before the first text there is nothing to compare with: a box ticked there was ticked since the note was made.
  let after = Math.min(note.createdAt, texts[0]?.at ?? note.createdAt);
  for (const t of texts) {
    const now = tally(t.text);
    for (const words of new Set([...before.keys(), ...now.keys()])) {
      const was = before.get(words) ?? NONE, is = now.get(words) ?? NONE;
      const more = is.done - was.done, fewerOpen = was.open - is.open;
      for (let i = 0; i < more; i++) ticks.push({ words, after, by: t.at, seen: i < fewerOpen });
      // Unticked again: the newest tick of these words no longer stands. A ticked line taken out of the note was still done.
      for (let i = 0; i < Math.min(-more, -fewerOpen); i++) {
        for (let k = ticks.length - 1; k >= 0; k--) if (ticks[k]?.words === words) { ticks.splice(k, 1); break; }
      }
    }
    before = now;
    after = t.gone;
  }
  const todos: DoneTodo[] = [];
  let unsure = 0;
  for (const t of ticks) {
    if (t.by < ask.since || t.after > ask.until) continue;
    if (t.seen && t.after >= ask.since && t.by <= ask.until) todos.push({ noteId: note.id, noteTitle: noteName(note.text), text: cut(plainWords(t.words)), doneAt: t.by });
    else unsure++;
  }
  return { todos, unsure };
}

/** The answer: the note with the newest tick first, each note's to-dos in the order they were ticked. */
export function doneAnswer(all: DoneTodo[], unsure: number, limit: number): DoneTodosAnswer {
  const newest = new Map<string, number>();
  for (const t of all) newest.set(t.noteId, Math.max(newest.get(t.noteId) ?? 0, t.doneAt));
  const sorted = [...all].sort((a, b) => (newest.get(b.noteId) ?? 0) - (newest.get(a.noteId) ?? 0) || (a.noteId < b.noteId ? -1 : a.noteId > b.noteId ? 1 : a.doneAt - b.doneAt));
  const todos = sorted.slice(0, limit);
  const said = all.length ? byNote(todos, all.length - todos.length) : "No to-dos were seen being ticked in this time.";
  const also = unsure ? `\n\n${unsure} more ticked ${unsure === 1 ? "to-do" : "to-dos"} may belong here: Notes keeps no earlier version that shows when.` : "";
  return { todos, count: all.length, notes: newest.size, unsure, text: `${said}${also}` };
}
