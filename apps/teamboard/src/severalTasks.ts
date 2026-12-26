// Change several tasks (Labs, Board's own `labsSeveralTasks` setting, off by default): one change for the selected tasks,
// made one after another through the board's own saves. Pure: which tasks take the change, why one does not, and the words.
// SelectBar.tsx holds the selection and runs it.
import { assigneeFromValue, assigneeValue, explain, groupByColumn, moveLocal } from "./core";
import type { Board, Task } from "./core";
import { blockedGate, shortDay } from "./plan";
import { blockedByServer, openBlockers } from "./triage";

/** What is asked of every selected task. `hand` names a person as the assignee picker does ("" is nobody). */
export type Change = { kind: "move"; to: string } | { kind: "hand"; to: string } | { kind: "due"; to: string | null };
type Rules = Pick<Board, "columns" | "reviewWorkflow">;

/** One task that was changed: what it had before, and the board's own stamp on it right after. */
export interface Changed { id: string; title: string; column: string; index: number; assignee: string; assigneeLabel: string | null; due: string | null; /** Null: the answer was lost, so it may not have been changed. */ stamp: number | null }

/** The selection from one task to another, in the order they are on screen. Without a start it is the one task. */
export function rangeOf(order: readonly string[], from: string | null, to: string): string[] {
  const a = from === null ? -1 : order.indexOf(from), b = order.indexOf(to);
  if (a < 0 || b < 0) return [to];
  return order.slice(Math.min(a, b), Math.max(a, b) + 1);
}

/** What a change is about, read from a task: its column, person or date. */
export const partOf = (t: Task, kind: Change["kind"]): string | null => (kind === "move" ? t.column : kind === "hand" ? assigneeValue(t) : t.due);

const quoted = (title: string): string => `“${title}”`;
function waitsFor(titles: string[]): string {
  const [first, ...more] = titles;
  return first === undefined ? "waits for work you cannot see" : `waits for ${quoted(first)}${more.length ? ` and ${more.length} more` : ""}`;
}

/**
 * Why a task is left as it is: null when the change can be made, "same" when it already is so, else a sentence that names it.
 * `seen` is the task as it was on screen, `now` as the board has it. A task that waits for unfinished work goes no further
 * along, and one that needs a review is not marked done from here: both are for its own card.
 */
export function whyNot(seen: Task, now: Task | undefined, change: Change, board: Rules, undoing = false): string | null {
  const name = quoted(now?.title ?? seen.title);
  if (!now) return `${name} is no longer on this board.`;
  if (partOf(now, change.kind) === change.to) return "same";
  if (partOf(now, change.kind) !== partOf(seen, change.kind)) return changedSince(now.title);
  if (change.kind !== "move") return null;
  const place = (id: string) => board.columns.findIndex((c) => c.id === id);
  if (place(change.to) < 0) return `${name} was not moved: that column is no longer on this board.`;
  const rule = board.reviewWorkflow;
  if (rule && change.to === rule.doneColumn) {
    const review = board.columns.find((c) => c.id === rule.reviewColumn)?.name ?? "Review";
    return now.column === rule.reviewColumn ? `${name} needs its own review. Move its card to mark it done.` : `${name} needs a review first. Move it to ${review}.`;
  }
  if (!undoing && place(change.to) > place(now.column) && blockedByServer(now)) return `${name} ${waitsFor(openBlockers(now).map((b) => b.title))}.`;
  return null;
}

/** Answers that say a save was turned down. After any other failure it may have been made all the same. */
const REFUSED = new Set(["conflict", "not_found", "invalid_input", "forbidden", "unauthenticated", "request_denied", "request_expired", "capability_not_granted", "capability_not_declared", "not_ready"]);
export const mayHaveSaved = (e: unknown): boolean => !REFUSED.has(String((e as { code?: unknown } | null)?.code));

const changedSince = (title: string): string => `${quoted(title)} was changed a moment ago, so it was left as it is.`;
/** A save that failed, in words that name the task, and whether it says anything about the tasks after it. */
export function failure(title: string, e: unknown): { text: string; goOn: boolean } {
  const gate = blockedGate(e);
  if (gate) return { text: `${quoted(title)} ${waitsFor(gate.blockers.map((b) => b.title))}.`, goOn: true };
  const { code, detail } = (e ?? {}) as { code?: unknown; detail?: { reason?: unknown } | null };
  if (detail?.reason === "field_conflict") return { text: changedSince(title), goOn: true };
  return { text: `${quoted(title)}: ${explain(e)}`, goOn: code === "conflict" || code === "not_found" || code === "invalid_input" };
}

/** Whether the board's answer is this task with this change made. */
export const confirms = (saved: Task | null | undefined, t: Task, change: Change): saved is Task =>
  !!saved && saved.id === t.id && (partOf(saved, change.kind) ?? null) === change.to;

/** What to send for a change that is not a move. A bot keeps the name it had. */
export function patchOf(change: Exclude<Change, { kind: "move" }>, label?: string | null) {
  if (change.kind === "due") return { due: change.to };
  return { assignee: assigneeFromValue(change.to), ...(change.to.startsWith("bot:") && label ? { assigneeLabel: label } : {}) };
}

/** The tasks after one was saved, as the board shows them. */
export function withSaved(tasks: Task[], saved: Task, change: Change, index?: number): Task[] {
  const placed = change.kind === "move" ? moveLocal(tasks, saved.id, change.to, index) : tasks;
  return placed.map((t) => (t.id === saved.id && t.updatedAt <= saved.updatedAt ? { ...t, ...saved } : t));
}

/** What to keep of a task before it is changed, with its place in the whole column. */
export function before(tasks: Task[], t: Task, board: Rules): Omit<Changed, "stamp"> {
  const index = (groupByColumn(board.columns, tasks)[t.column] ?? []).findIndex((x) => x.id === t.id);
  return { id: t.id, title: t.title, column: t.column, index: Math.max(0, index), assignee: assigneeValue(t), assigneeLabel: t.assigneeLabel, due: t.due };
}
export const changeBack = (c: Changed, kind: Change["kind"]): Change =>
  kind === "move" ? { kind, to: c.column } : kind === "hand" ? { kind, to: c.assignee } : { kind, to: c.due };

/**
 * Why one of them is not put back, or null: only a task nobody has touched since is. "same" when it already is as it was.
 * One whose answer was lost has no stamp, so it goes by what it was changed to.
 */
export function whyNotBack(c: Changed, now: Task | undefined, made: Change): string | null {
  if (!now) return `${quoted(c.title)} is no longer on this board.`;
  if (partOf(now, made.kind) === changeBack(c, made.kind).to) return "same";
  if (c.stamp === null ? partOf(now, made.kind) === made.to : now.updatedAt === c.stamp) return null;
  return `${quoted(now.title)} has changed since, so it was left as it is.`;
}

const tasksWord = (n: number): string => `${n} ${n === 1 ? "task" : "tasks"}`;
export const selectedWords = (n: number): string => `${n} selected`;

/** "Moving 2 of 5": which one is being saved now. */
export function progressWords(kind: Change["kind"] | "undo", at: number, total: number): string {
  return `${{ move: "Moving", hand: "Handing over", due: "Setting the date of", undo: "Putting back" }[kind]} ${at} of ${total}`;
}

export interface Tally { done: number; same: number; not: number; left: number; stopped: boolean; /** Not answered, and the board could not be read to see. */ maybe?: number }
/** What happened, in one line. `name` is the column's or the person's. The tasks that were not changed are listed after it. */
export function resultWords(change: Change, name: string, t: Tally): string {
  const are = t.done === 1 ? "is" : "are";
  const main = !t.done ? (t.maybe ? "" : "Nothing was changed.")
    : change.kind === "move" ? `${tasksWord(t.done)} moved to ${name}.`
    : change.kind === "hand" ? `${tasksWord(t.done)} ${are} ${change.to ? `with ${name}` : "unassigned"} now.`
    : change.to ? `${tasksWord(t.done)} ${are} due ${shortDay(change.to)} now.` : `${tasksWord(t.done)} ${t.done === 1 ? "has" : "have"} no due date now.`;
  return [...(main ? [main] : []), ...(t.same ? [`${t.same} already ${t.same === 1 ? "was" : "were"}.`] : []), ...(t.maybe ? [`${t.maybe} may have changed.`] : []), ...rest(t)].join(" ");
}
export function undoneWords(t: Tally): string {
  return [...(t.done ? [`${tasksWord(t.done)} put back.`] : t.same || t.maybe ? [] : ["Nothing was put back."]), ...(t.same ? [`${t.same} already ${t.same === 1 ? "was" : "were"} back.`] : []), ...(t.maybe ? [`${t.maybe} may be back.`] : []), ...rest(t)].join(" ");
}
const rest = (t: Tally): string[] => [
  ...(t.not ? [`${t.not} ${t.not === 1 ? "was" : "were"} not.`] : []),
  ...(t.left ? [`${t.left} ${t.left === 1 ? "was" : "were"} not tried${t.stopped ? ", because you stopped" : ""}.`] : []),
];
