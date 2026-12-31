// Undo for a move (a drag, Alt+Arrow or a status change), a date changed on the timeline, and a deleted
// task. One level, eight seconds; a deleted task takes more to make again, so it can be put back for longer. Pure.
import type { Origin } from "./arrive";
import type { LinePlan } from "./lineTime";
import { groupByColumn, moveLocal, taskAbove } from "./core";
import type { Column, Task } from "./core";
import { freedWords, type TimeLeft } from "./timeLeft";
import type { DeletedTask, ProjectMade } from "./personal";
import type { CellSet } from "./tableCells";
import { shortDay } from "./plan";
import type { RowChange } from "./rows";

export const UNDO_MS = 8000;
export const UNDO_DELETE_MS = 20_000;

export interface UndoMove {
  kind?: undefined;
  id: string;
  title: string;
  fromColumn: string;
  fromName: string;
  /** Where the task was in its column (counting the whole column, filters aside): the index to move it back to. */
  fromIndex: number;
  /** The task it was under there: a teammate may change that column before Undo. */
  fromAbove?: string;
  toColumn: string;
  toName: string;
  /** Where it landed, and how many tasks the target column then holds. */
  toIndex: number;
  toCount: number;
  /** The task is done and still has time to come on the person's Schedule (timeLeft.ts): said with the move, in the same message. */
  time?: TimeLeft;
  /** Then, when the message would have gone without it: it is still the same one. */
  since?: number;
  /** It went to another row too (rows.ts): what that made of it, and what it was. */
  row?: { change: RowChange; back: RowChange };
  expires: number;
}

/** A due date moved on the timeline, in the week or in a task's menu, or taken away there. */
export interface UndoDue { kind: "due"; id: string; title: string; from: string | null; to: string | null; expires: number }
/** A task renamed on its card (RenameCard.tsx). `title` is the new name. */
export interface UndoTitle { kind: "title"; id: string; title: string; from: string; expires: number }
/** A task nobody had, taken by the person in its menu. */
export interface UndoMine { kind: "mine"; id: string; title: string; expires: number }
/** A deleted task. From the personal board: as it was, kept only while the bar shows, never stored. From a team's: null, the Portal keeps it. */
export interface UndoDelete { kind: "delete"; id: string; title: string; deleted: DeletedTask | null; /** Where it came from (useArrivals.ts), put back with it. */ from?: Origin | undefined; /** It was a request (forms.ts), and this is who asked and is told, "" when they are not on the board any more. */ asker?: string; expires: number }
/** Tasks added in one press, from a list or from what another app sent. `updatedAt`: as they were made; one changed since stays. */
export interface UndoAdded { kind: "added"; id: string; title: string; to: string; made: { id: string; updatedAt: number }[]; /** One line as a task (Labs, TaskLine.tsx): the time set aside for it, or why there is none. */ plan?: LinePlan; expires: number }
/** A project set up on the personal board (projectPlan.ts). `id` is its milestone. */
export interface UndoProject { kind: "project"; id: string; title: string; made: ProjectMade; expires: number }
/** The same for a task that was marked done in its own sheet, or for several at once: there is no move to take back here. `title` is "" for several. */
export interface TimeOffer { kind: "time"; id: string; title: string; time: TimeLeft; expires: number }
/** That time was freed: `key` is what Schedule puts it back by. */
export interface UndoFreed { kind: "freed"; id: string; title: string; key: string; freed: number; expires: number }
/** Cells changed in the table (useTableEdits.ts). `title` is "" for several tasks; `words` say what was done, `made` what each task was given and had. */
export interface UndoCells { kind: "cells"; id: string; title: string; words: string; made: { id: string; title: string; set: CellSet; back: CellSet; /** Its place in the column it was moved out of. */ index?: number }[]; expires: number }
/** What the undo bar can take back. */
export type UndoStep = UndoMove | UndoDue | UndoTitle | UndoMine | UndoDelete | UndoProject | UndoAdded | TimeOffer | UndoFreed | UndoCells;

/** How long the bar for a step stays. */
export const undoFor = (u: UndoStep): number => (u.kind === "due" || u.kind === "title" || u.kind === "mine" || (u.kind === "cells" && u.made.length === 1) || (!u.kind && !u.time) ? UNDO_MS : UNDO_DELETE_MS);

/** Plan the undo of moving `id` to `column` at `index` (default the end), before the move is made. Null when it would change nothing. */
export function planUndo(tasks: Task[], columns: Column[], id: string, column: string, index: number | undefined, now: number, row?: UndoMove["row"]): UndoMove | null {
  const t = tasks.find((x) => x.id === id);
  if (!t) return null;
  const before = groupByColumn(columns, tasks);
  const fromIndex = (before[t.column] ?? []).findIndex((x) => x.id === id);
  const after = groupByColumn(columns, moveLocal(tasks, id, column, index));
  const toIndex = (after[column] ?? []).findIndex((x) => x.id === id);
  if (toIndex < 0 || (!row && t.column === column && fromIndex === toIndex)) return null;
  const name = (c: string) => columns.find((x) => x.id === c)?.name ?? c, fromAbove = taskAbove(tasks, id, t.column, fromIndex);
  return {
    id, title: t.title, fromColumn: t.column, fromName: name(t.column), fromIndex: Math.max(0, fromIndex), ...(fromAbove ? { fromAbove } : {}),
    toColumn: column, toName: name(column), toIndex, toCount: (after[column] ?? []).length, ...(row ? { row } : {}), expires: now + UNDO_MS,
  };
}

export function undoLive<U extends UndoStep>(u: U | null, now: number): u is U {
  return !!u && now < u.expires;
}

/** "Moved to Review", or "Reordered in Review" when the card stayed in its column. */
export function undoMessage(u: Exclude<UndoStep, TimeOffer>): string {
  if (u.kind === "freed") return freedWords(u.freed);
  if (u.kind === "delete") return u.asker ? `Turned down, ${u.asker} is told` : u.asker === "" ? "Turned down" : "Deleted";
  if (u.kind === "added") return addedWords(u);
  if (u.kind === "project") return `Added ${u.made.added.length} tasks`;
  if (u.kind === "title") return "Renamed";
  if (u.kind === "mine") return "Assigned to you";
  if (u.kind === "cells") return u.words;
  if (u.kind === "due") return u.to ? `Due ${shortDay(u.to)}` : "No due date";
  if (u.row) return u.fromColumn === u.toColumn ? u.row.change.said : `Moved to ${u.toName} · ${u.row.change.said}`;
  return u.fromColumn === u.toColumn ? `Reordered in ${u.toName}` : `Moved to ${u.toName}`;
}

/** For screen readers, which hear no drop: where the card went. */
export function moveAnnouncement(u: UndoMove): string {
  if (u.row && u.fromColumn === u.toColumn) return `${u.title}: ${u.row.change.said}`;
  if (u.row) return `Moved ${u.title} to ${u.toName}. ${u.row.change.said}`;
  return `Moved ${u.title} to ${u.toName}, position ${u.toIndex + 1} of ${u.toCount}`;
}

const tasks = (n: number): string => `${n} ${n === 1 ? "task" : "tasks"}`;
/** "5 tasks added to To do", and "Added to To do" for one, whose title stands beside it. */
export const addedWords = (u: Pick<UndoAdded, "made" | "to">): string => (u.made.length === 1 ? `Added to ${u.to}` : `${tasks(u.made.length)} added to ${u.to}`);

/** Which of the tasks just added may go again: one that somebody changed, opened or commented on since is theirs now. */
export function addedLeft(u: UndoAdded, now: readonly Pick<Task, "id" | "updatedAt" | "commentCount">[], open: string | null): { go: string[]; stay: number } {
  const made = new Map(u.made.map((m) => [m.id, m.updatedAt])), there = now.filter((t) => made.has(t.id));
  const go = there.filter((t) => t.id !== open && !t.commentCount && t.updatedAt === made.get(t.id)).map((t) => t.id);
  return { go, stay: there.length - go.length };
}
/** What Undo did, in words. */
export function addedBack(gone: number, stay: number): string {
  const kept = `${stay === 1 ? "one was" : `${stay} were`} changed since and ${stay === 1 ? "stays" : "stay"}`;
  return gone ? `${tasks(gone)} taken back${stay ? `; ${kept}` : ""}` : stay === 1 ? "This task was changed since, so it stays" : `Nothing was taken back: ${kept}`;
}

export function undoAnnouncement(u: Exclude<UndoStep, UndoAdded | TimeOffer | UndoFreed | UndoCells>): string {
  if (u.kind === "delete") return `${u.title} is back on the board`;
  if (u.kind === "project") return `${u.title} is off the board again`;
  if (u.kind === "title") return `Rename undone. It is “${u.from}” again`;
  if (u.kind === "mine") return `${u.title} is unassigned again`;
  if (u.kind === "due") return `Date change undone. ${u.title} is ${u.from ? `due ${shortDay(u.from)}` : "without a date"} again`;
  if (u.row && u.fromColumn === u.toColumn) return `Undone. ${u.title} is back in its row`;
  return `Move undone. ${u.title} is back in ${u.fromName}, position ${u.fromIndex + 1}`;
}
