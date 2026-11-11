// Undo for a move (a drag, Alt+Arrow or a status change). One level, eight seconds. Pure.
import { groupByColumn, moveLocal } from "./core";
import type { Column, Task } from "./core";

export const UNDO_MS = 8000;

export interface UndoMove {
  id: string;
  title: string;
  fromColumn: string;
  fromName: string;
  /** Where the task was in its column (counting the whole column, filters aside): the index to move it back to. */
  fromIndex: number;
  toColumn: string;
  toName: string;
  /** Where it landed, and how many tasks the target column then holds. */
  toIndex: number;
  toCount: number;
  expires: number;
}

/** Plan the undo of moving `id` to `column` at `index` (default the end), before the move is made. Null when it would change nothing. */
export function planUndo(tasks: Task[], columns: Column[], id: string, column: string, index: number | undefined, now: number): UndoMove | null {
  const t = tasks.find((x) => x.id === id);
  if (!t) return null;
  const before = groupByColumn(columns, tasks);
  const fromIndex = (before[t.column] ?? []).findIndex((x) => x.id === id);
  const after = groupByColumn(columns, moveLocal(tasks, id, column, index));
  const toIndex = (after[column] ?? []).findIndex((x) => x.id === id);
  if (toIndex < 0 || (t.column === column && fromIndex === toIndex)) return null;
  const name = (c: string) => columns.find((x) => x.id === c)?.name ?? c;
  return {
    id, title: t.title, fromColumn: t.column, fromName: name(t.column), fromIndex: Math.max(0, fromIndex),
    toColumn: column, toName: name(column), toIndex, toCount: (after[column] ?? []).length, expires: now + UNDO_MS,
  };
}

export function undoLive(u: UndoMove | null, now: number): u is UndoMove {
  return !!u && now < u.expires;
}

/** "Moved to Review", or "Reordered in Review" when the card stayed in its column. */
export function undoMessage(u: UndoMove): string {
  return u.fromColumn === u.toColumn ? `Reordered in ${u.toName}` : `Moved to ${u.toName}`;
}

/** For screen readers, which hear no drop: where the card went. */
export function moveAnnouncement(u: UndoMove): string {
  return `Moved ${u.title} to ${u.toName}, position ${u.toIndex + 1} of ${u.toCount}`;
}

export function undoAnnouncement(u: UndoMove): string {
  return `Move undone. ${u.title} is back in ${u.fromName}, position ${u.fromIndex + 1}`;
}
