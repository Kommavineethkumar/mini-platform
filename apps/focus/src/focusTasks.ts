// Start from your tasks (Labs, Focus's own `labsFocusTasks` setting, off by default). Before a block starts, the person's own
// open tasks on the Team board are offered as intentions, and a finished block that came from one offers to open it. Pure:
// FocusTasksView.tsx draws and asks, and this list only reads the board. What a block that ends does with its task is in
// taskDone.ts.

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

export const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
export const str = (v: unknown): string => (typeof v === "string" ? v : "");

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

export interface BoardColumn { id: string; name: string }

/** The board in what `teamboard.tasks.list.v1` answers (`{board: {columns, doneColumn?}, tasks}`), or null when it is not one. */
export function boardOf(answer: unknown): { columns: BoardColumn[]; done: BoardColumn | undefined; /** Only on the board itself can a task be finished. */ onBoard: boolean; tasks: Record<string, unknown>[] } | null {
  const r = rec(answer);
  if (!r || !Array.isArray(r.tasks)) return null;
  const board = rec(r.board);
  const columns = (Array.isArray(board?.columns) ? board.columns : []).flatMap((c) => { const o = rec(c); return o && str(o.id) ? [{ id: str(o.id), name: str(o.name) }] : []; });
  // A board says which column is done, or the last one is; a board with a single column has none.
  const named = str(board?.doneColumn);
  const done = named ? columns.find((c) => c.id === named) : columns.length > 1 ? columns[columns.length - 1] : undefined;
  return { columns, done, onBoard: board?.finishOnBoard === true, tasks: r.tasks.map(rec).filter((t) => t !== null) };
}

/** The column a task stands in: by id, or by name in an older answer. */
export const columnAt = (columns: readonly BoardColumn[], t: Record<string, unknown>): BoardColumn | undefined =>
  columns.find((c) => (str(t.columnId) ? c.id === str(t.columnId) : c.name === str(t.column)));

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
  const board = boardOf(answer);
  if (!board) return null;
  const { columns, done } = board;
  const seen = new Set<string>();
  const rows = board.tasks.flatMap((t, order) => {
    const id = str(t.id), title = str(t.title).replace(/\s+/g, " ").trim();
    if (!id || !title || seen.has(id)) return [];
    // A personal board is read whole, since its cards are mostly the person's without saying so: only a bot's are left out.
    if (personal && /^(?:bot|agent):/.test(str(t.assignee))) return [];
    const stands = columnAt(columns, t), at = stands ? columns.indexOf(stands) : -1;
    if (stands && stands === done) return [];
    // One of the cards a new board starts with, which nobody has touched.
    if (t.starter === true) return [];
    seen.add(id);
    const day = /^\d{4}-\d{2}-\d{2}/.exec(str(t.due))?.[0];
    const due = day && isDay(day) ? day : undefined;
    const group = due && daysTo(due, now) <= SOON_DAYS ? 0 : at > 0 ? 1 : 2;
    const task: OfferedTask = { id, title, column: stands?.name || str(t.column), ...(due ? { due } : {}) };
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

// ------------------------------------------------------------------ a block set up from a task elsewhere in Mini

/**
 * The task a hand-off names. `place` is left out when it is not on a board of the workspace in front, so it gets no link.
 * `until` is when the time planned for it ends.
 */
export interface HandedTask { title: string; taskId: string; place?: TaskPlace; until?: number }

const TITLE_MAX = 200;
/** A hand-off older than this came back with a restored window, and the person did not just ask for it. */
export const HANDED_MS = 10 * 60_000;

/** The minutes a hand-off may ask for. */
const isLength = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 10 && v <= 180;

/**
 * View params that start from a task: `{ task: { id, title, place? }, minutes?, at? }`, `at` being when it was sent (ms) and
 * `minutes` how long from then a block for it should last. Only these fields are read, and `minutes` only when it is a length a
 * block may have. Null for anything else: a wrong id, no title, a place that is not one, or one sent more than 10 minutes ago.
 */
export function handedTask(params: unknown, here: TaskPlace | undefined, now: number): HandedTask | null {
  const p = rec(params), t = rec(p?.task);
  if (!p || !t || !here) return null;
  if (p.at !== undefined && !(typeof p.at === "number" && Math.abs(now - p.at) <= HANDED_MS)) return null;
  const id = str(t.id), title = str(t.title).replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();
  if (!/^tsk_[a-z0-9]{1,80}$/i.test(id) || !title) return null;
  const place = t.place === undefined ? here : placeOf(t.place);
  if (!place) return null;
  const cut = title.length <= TITLE_MAX ? title : title.slice(0, TITLE_MAX).replace(/[\uD800-\uDBFF]$/, "").trimEnd();
  return {
    title: cut, taskId: id, ...(place.workspace === here.workspace ? { place } : {}),
    ...(isLength(p.minutes) && typeof p.at === "number" ? { until: p.at + p.minutes * 60_000 } : {}),
  };
}
