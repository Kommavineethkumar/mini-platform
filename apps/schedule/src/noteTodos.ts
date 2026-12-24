// Dated to-dos from notes in "Fit my tasks" (Labs): open checkboxes in Notes whose line names a date, listed beside the Board's
// tasks and given time the same way. Pure: useNoteTodos.ts asks Notes. A to-do stays a line in its note: it is only read here, and
// its block is an Only me event whose `about` says which note and line it is for (model.ts).
import { NOTES_APP, isTaskId, todoKey } from "./about";
import { FIT_DAYS } from "./fitTasks";
import { ABOUT_AT_MAX, addDays, dayKey, startOfDay, type EventAbout } from "./model";
import { notesOverlays } from "./overlays";
import type { BoardTask } from "./taskBlocks";

export const DATED_ACTION = "notes.todos.dated.v1";
/** The length a to-do starts with, in minutes: a line in a note is usually smaller than a task. */
export const TODO_LENGTH = 30;
/** How far back a date is still looked for, in days. */
const BACK_DAYS = 366;

/** Where a to-do is: its note, and its line there ("<line>:<words>", Notes' own view param `todo`) unless that is too long to keep. */
export interface TodoPlace { noteId: string; at?: string }

/** What is asked: from a year back to the last day a time is looked for. */
export function datedAsk(now: number): { today: string; from: string; to: string } {
  const today = startOfDay(now);
  return { today: dayKey(today), from: dayKey(addDays(today, -BACK_DAYS)), to: dayKey(addDays(today, FIT_DAYS)) };
}

/** Notes' answer as tasks of the panel, all of them the person's own; two lines of one note with the same words are one. Null when it is no answer. */
export function noteTasks(out: unknown): BoardTask[] | null {
  const items = notesOverlays(out);
  if (!items) return null;
  const seen = new Set<string>();
  return items.flatMap((i): BoardTask[] => {
    const { noteId = "", todo: line = "" } = i.open.params ?? {};
    const todo: TodoPlace = { noteId, ...(line && line.length <= ABOUT_AT_MAX && !/\p{Cc}/u.test(line) ? { at: line } : {}) };
    const id = todoKey(noteId, todo.at, i.title);
    if (!isTaskId(id) || !isTaskId(noteId) || seen.has(id)) return [];
    seen.add(id);
    return [{ id, title: i.title, column: "", done: false, mine: true, due: i.day, todo }];
  });
}

/** What the block of a to-do is for. */
export const aboutTodo = (todo: TodoPlace, title: string): EventAbout => ({ app: NOTES_APP, task: todo.noteId, title, ...(todo.at ? { at: todo.at } : {}) });
