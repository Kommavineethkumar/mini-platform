// Start from your tasks (Labs, Focus's own `labsFocusTasks` setting, off by default). Before a block starts, the person's own
// open tasks on the Team board are offered as intentions, and a finished block that came from one knows its task (what can be
// done with it then is taskStanding.ts). Pure: FocusTasksView.tsx draws and asks.

import { taskIdOf } from "./planned";

export const TASKS_ACTION = "teamboard.tasks.list.v1";
/** The `storage.kv` key that says which task the current block came from. */
export const LINK_KEY = "focus.taskLink";
/** How many tasks show before "Show more", and how many more each press shows. */
export const FIRST_TASKS = 3, MORE_TASKS = 10;
/** A due date counts as soon up to this many days ahead. */
const SOON_DAYS = 7;

export interface OfferedTask {
  id: string;
  title: string;
  /** The board column it stands in, as the board names it. */
  column: string;
  /** `YYYY-MM-DD`, when it has a date. */
  due?: string;
}

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** The ids of the actions installed apps offer (`actions.invoke/list`), or null when the answer is not a list. */
export function actionIds(listing: unknown): ReadonlySet<string> | null {
  const list = Array.isArray(listing) ? listing : rec(listing)?.actions;
  if (!Array.isArray(list)) return null;
  return new Set(list.flatMap((a) => { const id = str(rec(a)?.id); return id ? [id] : []; }));
}

/** Whole days from the local day `now` is in to a `YYYY-MM-DD` date (below 0 when it has passed); calendar days, so a clock change does not shift it. */
export function daysTo(due: string, now: number): number {
  const [y = 0, m = 1, d = 1] = due.split("-").map(Number);
  const today = new Date(now);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())) / 86_400_000);
}

const isDay = (v: string): boolean => {
  const [y = 0, m = 0, d = 0] = v.split("-").map(Number);
  const at = new Date(Date.UTC(y, m - 1, d));
  return at.getUTCMonth() === m - 1 && at.getUTCDate() === d;
};

/**
 * The open tasks in what `teamboard.tasks.list.v1` answers (`{board: {columns, doneColumn?}, tasks}`), in the order they are
 * offered: past their date or due within a week, by date; then those already under way (in a column after the first); then the
 * rest, dated ones first. Within a group the board's own order holds. Null when the answer does not have that shape.
 */
export function offeredTasks(answer: unknown, now: number, personal = false): OfferedTask[] | null {
  const r = rec(answer);
  if (!r || !Array.isArray(r.tasks)) return null;
  const board = rec(r.board);
  const columns = (Array.isArray(board?.columns) ? board.columns : []).flatMap((c) => { const o = rec(c); return o && str(o.id) ? [{ id: str(o.id), name: str(o.name) }] : []; });
  // A board says which column is done, or the last one is; a board with a single column has none.
  const done = str(board?.doneColumn) || (columns.length > 1 ? columns[columns.length - 1]?.id : undefined);
  const seen = new Set<string>();
  const rows = r.tasks.flatMap((x, order) => {
    const t = rec(x);
    const id = str(t?.id), title = str(t?.title).replace(/\s+/g, " ").trim();
    if (!t || !id || !title || seen.has(id)) return [];
    // A personal board is read whole, since its cards are mostly the person's without saying so: only a bot's are left out.
    if (personal && /^(?:bot|agent):/.test(str(t.assignee))) return [];
    const at = columns.findIndex((c) => (str(t.columnId) ? c.id === str(t.columnId) : c.name === str(t.column)));
    if (at >= 0 && columns[at]?.id === done) return [];
    seen.add(id);
    const day = /^\d{4}-\d{2}-\d{2}/.exec(str(t.due))?.[0];
    const due = day && isDay(day) ? day : undefined;
    const group = due && daysTo(due, now) <= SOON_DAYS ? 0 : at > 0 ? 1 : 2;
    const task: OfferedTask = { id, title, column: columns[at]?.name || str(t.column), ...(due ? { due } : {}) };
    return [{ task, group, order }];
  });
  const later = "9999-99-99"; // after every date
  return rows
    .sort((a, b) => a.group - b.group || (a.task.due ?? later).localeCompare(b.task.due ?? later) || a.order - b.order)
    .map((x) => x.task);
}

/** The date in words: "Was due Dec 20", "Due today", "Due tomorrow", "Due Fri" within a week, else "Due Jan 8". */
export function dueWords(due: string, now: number): string {
  const n = daysTo(due, now);
  if (n === 0) return "Due today";
  if (n === 1) return "Due tomorrow";
  const [y = 0, m = 1, d = 1] = due.split("-").map(Number);
  const at = new Date(y, m - 1, d);
  if (n > 1 && n < 7) return `Due ${at.toLocaleDateString([], { weekday: "short" })}`;
  const far = y !== new Date(now).getFullYear();
  const day = at.toLocaleDateString([], { month: "short", day: "numeric", ...(far ? { year: "numeric" } : {}) });
  return n < 0 ? `Was due ${day}` : `Due ${day}`;
}

// ------------------------------------------------------------------ which task a block came from

/** Where the board the task is on lives. */
export interface TaskPlace { account?: string; org?: string; workspace: string; project?: string }
/** The task one block came from: `startedAt` is the block's own start, which no other block has. */
export interface TaskLink { startedAt: string; taskId: string; place: TaskPlace }

export function placeOf(v: unknown): TaskPlace | undefined {
  const o = rec(v);
  if (!o || !str(o.workspace)) return undefined;
  return {
    ...(str(o.account) ? { account: str(o.account) } : {}), ...(str(o.org) ? { org: str(o.org) } : {}),
    workspace: str(o.workspace), ...(str(o.project) ? { project: str(o.project) } : {}),
  };
}

/** A workspace that belongs to no organisation: its board has nobody else on it. */
export const personalPlace = (p: TaskPlace): boolean => !p.account || p.workspace.startsWith("local:");

export const samePlace = (a: TaskPlace | undefined, b: TaskPlace | undefined): boolean =>
  !!a && !!b && a.account === b.account && a.org === b.org && a.workspace === b.workspace && a.project === b.project;

/** The stored link, or undefined for anything that is not one. */
export function parseLink(v: unknown): TaskLink | undefined {
  const o = rec(v), place = placeOf(o?.place);
  if (!o || !place || !str(o.taskId) || !Number.isFinite(Date.parse(str(o.startedAt)))) return undefined;
  return { startedAt: str(o.startedAt), taskId: str(o.taskId), place };
}

/** The link a block carries by itself, when it was started for a task by the Team board, Schedule or this screen. */
export function linkOf(block: { startedAt?: string; linkedTaskId?: unknown; linkedPlace?: unknown } | undefined, fallback: TaskPlace | undefined): TaskLink | undefined {
  const place = placeOf(block?.linkedPlace) ?? fallback, taskId = taskIdOf(block?.linkedTaskId);
  return block?.startedAt && place && taskId ? { startedAt: block.startedAt, taskId, place } : undefined;
}

/**
 * What a link is to the block the timer reads: `yours` when it is that block's, `over` when that block was cancelled or a
 * later one has started (the link is then forgotten), and `wait` while the timer still reads an earlier block, or none.
 */
export function linkTo(link: TaskLink, block: { startedAt?: string; status: string } | undefined): "yours" | "over" | "wait" {
  if (!block?.startedAt) return "wait";
  if (block.startedAt === link.startedAt) return block.status === "cancelled" ? "over" : "yours";
  return Date.parse(block.startedAt) > Date.parse(link.startedAt) ? "over" : "wait";
}
