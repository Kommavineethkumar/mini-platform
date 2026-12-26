// What the menu of one task offers: another column, or another day. Pure; CardMenu.tsx draws it.
import type { Column, Task } from "./core";
import { addDays, shortDay, weekStart } from "./plan";

/** With the four days, still a menu that is read at a glance. */
const MOST_COLUMNS = 5;

/** The columns to offer, in the board's order: the nearest ones when there are many, and always the one work ends in. */
export function columnsFor(task: Pick<Task, "column">, columns: readonly Column[], done: string | undefined): Column[] {
  const at = columns.findIndex((c) => c.id === task.column), others = columns.filter((c) => c.id !== task.column);
  if (others.length <= MOST_COLUMNS) return others;
  const far = (c: Column) => (c.id === done ? 0 : Math.abs(columns.indexOf(c) - at));
  const near = new Set([...others].sort((a, b) => far(a) - far(b)).slice(0, MOST_COLUMNS));
  return others.filter((c) => near.has(c));
}

/** The days the open task offers beside its date: the same three, by their short names. */
export function dueChoices(today: string): { label: string; day?: string; due: string }[] {
  return daysFor({ due: null }, today).flatMap((d) => (d.due ? [{ label: d.label.replace(/^Due (.)/, (_m, c: string) => c.toUpperCase()), ...(d.day ? { day: d.day } : {}), due: d.due }] : []));
}

export interface DayChoice { label: string; /** The day itself, where the words do not say it. */ day?: string; due: string | null }
/** The days to offer: not the one it has. "Next week" is its Monday; when that is tomorrow, tomorrow says it. */
export function daysFor(task: Pick<Task, "due">, today: string): DayChoice[] {
  const tomorrow = addDays(today, 1), monday = addDays(weekStart(today), 7);
  return [
    { label: "Due today", due: today },
    { label: "Due tomorrow", due: tomorrow },
    ...(monday === tomorrow ? [] : [{ label: "Due next week", day: shortDay(monday), due: monday }]),
    ...(task.due ? [{ label: "No due date", due: null }] : []),
  ].filter((d) => d.due !== task.due || d.due === null);
}
