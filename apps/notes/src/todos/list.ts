// Every open to-do across the notes, for other apps, recipes and agents (`notes.todos.open.v1`). Pure: bundled into worker.js.
// (The ones ticked lately are ticked.ts.)
import { clampLimit, type Note } from "../core";
import { filterTodos, plainWords, todosIn, withoutDate } from "./model";

const DAY = 86_400_000;
/** A to-do's words in an answer, at most. */
const WORDS_MAX = 200;
const TODOS = 200, TODOS_MOST = 500;
const cut = (s: string): string => (s.length > WORDS_MAX ? `${s.slice(0, WORDS_MAX - 1)}…` : s);

export interface OpenTodosInput { olderThanDays?: number; limit?: number; query?: string; /** Only the to-dos of this note. */ noteId?: string }
export interface OpenTodo {
  noteId: string; noteTitle: string; text: string;
  /** The same as people say it: a date at its end in words ("Pay the deposit, due 25 Dec"). */
  said: string;
  /** The line in the note, counted from 1. */
  line: number;
  /** The date the line names, as YYYY-MM-DD. */
  due?: string;
  /** When its note was last changed. */
  updatedAt: number;
}
/** `count` and `notes`: every match and the notes they are in, also when `limit` cut the list. */
export interface OpenTodosAnswer { todos: OpenTodo[]; count: number; notes: number; text: string }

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

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Pay the deposit 2026-12-25" as people say it, with the year when it is another one. */
function saidOf(shown: string, due: string | null, today: string): string {
  const words = due ? withoutDate(shown, due, today) : shown;
  // Written in words already ("Ship by 5 Jan"), it stays as the person put it.
  if (!due || !shown.slice(words.length).includes(due)) return cut(shown);
  const [y = "", m = "", d = ""] = due.split("-");
  return `${cut(words)}, due ${Number(d)} ${MONTHS[Number(m) - 1]}${y === today.slice(0, 4) ? "" : ` ${y}`}`;
}

/** To-dos under their note's title, as plain points: saved in a note, they do not become to-dos a second time. */
function byNote(items: readonly { noteId: string; noteTitle: string; said: string }[], left: number): string {
  const parts: string[] = [];
  let last = "";
  for (const t of items) {
    if (t.noteId !== last) parts.push(`${parts.length ? "\n" : ""}### ${plainWords(t.noteTitle)}\n`);
    last = t.noteId;
    // A box in the words themselves stays words.
    parts.push(`- ${t.said.replace(/^\[(?=[ xX]\])/, "\\[")}`);
  }
  if (left > 0) parts.push(`\nAnd ${left} more.`);
  return parts.join("\n");
}

export interface OpenAsk { before: number; limit: number; query: string; noteId?: string }
export function openAsk(input: OpenTodosInput | undefined, now: number): OpenAsk {
  const older = daysOf(input?.olderThanDays, "olderThanDays", 0);
  if (input?.query !== undefined && input.query !== null && typeof input.query !== "string") throw new Error('"query" must be a string');
  if (input?.noteId !== undefined && input.noteId !== null && typeof input.noteId !== "string") throw new Error('"noteId" must be a string');
  return { ...(input?.noteId ? { noteId: input.noteId } : {}), before: older ? now - older * DAY : Number.POSITIVE_INFINITY, limit: clampLimit(input?.limit, TODOS, TODOS_MOST), query: input?.query ?? "" };
}

/** The open to-dos of `notes` that fit `ask`, note by note. */
export function openTodos(notes: readonly Note[], ask: OpenAsk, today: string): OpenTodo[] {
  return notes.filter((n) => n.updatedAt <= ask.before && (!ask.noteId || n.id === ask.noteId)).flatMap((n) => filterTodos(todosIn([n], today), ask.query).map((t) => ({
    noteId: t.noteId, noteTitle: t.note, text: cut(t.shown), said: saidOf(t.shown, t.due, today), line: t.line + 1, ...(t.due ? { due: t.due } : {}), updatedAt: n.updatedAt,
  })));
}

/** The answer: the notes changed last come first, each note's to-dos in the order written. */
export function openAnswer(all: OpenTodo[], limit: number): OpenTodosAnswer {
  const sorted = [...all].sort((a, b) => b.updatedAt - a.updatedAt || (a.noteId < b.noteId ? -1 : a.noteId > b.noteId ? 1 : a.line - b.line));
  const todos = sorted.slice(0, limit);
  return { todos, count: all.length, notes: new Set(all.map((t) => t.noteId)).size, text: all.length ? byNote(todos, all.length - todos.length) : "No open to-dos." };
}
