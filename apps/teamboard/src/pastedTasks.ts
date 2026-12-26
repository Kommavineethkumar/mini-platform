// Several lines pasted into the box a new task is typed in: a task each. The box holds one line, so they would run together as one
// long title. Bullets, numbers and empty boxes go, a day in a line is read as it is when the line is typed. Pure.
import type { DayRead } from "./dayWords";
import { LIST_MAX, LIST_NOTES_MAX, LIST_TITLE_MAX, stripMarks } from "./listTasks";

export interface PastedTask { title: string; due?: string; /** The whole line, when it is too long for a title. */ notes?: string }

export interface PastedTasks { tasks: PastedTask[]; /** Lines past the most that are taken at once. */ over: number; /** Lines left out because they were ticked off already. */ done: number }

/** The tasks in `text`, or null when it is no list: one line, or nothing. */
export function pastedTasks(text: string, readDay: (line: string) => DayRead | null): PastedTasks | null {
  const lines = text.split(/\r\n|\n|\r/).map(stripMarks).filter((l) => l.text);
  if (lines.length < 2) return null;
  const open = lines.filter((l) => !l.done), take = open.length ? open : lines;
  const tasks = take.slice(0, LIST_MAX).map(({ text: line }): PastedTask => {
    if (line.length > LIST_TITLE_MAX) return { title: `${line.slice(0, LIST_TITLE_MAX - 1).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…`, notes: line.slice(0, LIST_NOTES_MAX) };
    const read = readDay(line);
    return read ? { title: read.title, due: read.due } : { title: line };
  });
  return { tasks, over: take.length - tasks.length, done: lines.length - take.length };
}
