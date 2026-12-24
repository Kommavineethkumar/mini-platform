// Team goals that count themselves from tasks on Board. Pure: the rule a goal keeps, what Board's answer holds of it, what the goal
// comes to for this person, and the words. goalTasksState.ts reads the boards, goals.ts has the goals somebody moves by hand.
//
// The shared entry keeps the rule and nothing else: which project (its id) and which label. Never a count, and never the name of a
// project or a task. Everyone counts with their own access, so nobody reads a number, or a name, from a board they may not open,
// no two Minis take turns at writing a count, and a count is never older than the reader's own last look at the board.
import { ONE_MORE } from "./amounts";
import type { Goal } from "./goals";
import { dayWords } from "./teamLinks";
import { plain } from "./teamToday";

/** The last counts this device read, in `storage.kv` (per workspace): numbers and when, no names. */
export const COUNTS_KEY = "dashboard.goals.counts.last";
/** The most one read of a board returns (`teamboard.tasks.list.v1`). A board with more is read by column. */
export const TASKS_READ = 500;
/** Columns read one by one at most; Board's own limit is below it. */
export const COLUMNS_MAX = 20;
/** Tasks a goal's sheet lists of each kind. */
export const LISTED = 5;
const LABEL_MAX = 24, NAME_MAX = 80, WEEK_MS = 7 * 24 * 3_600_000;

/** `project`: another board than the one of the place the goal is in. `label`: only tasks with it, however it is capitalised. */
export interface TaskRule { project?: string; label?: string }
const PROJECT = /^[A-Za-z0-9_.:-]{1,80}$/;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

/** The rule as it may be kept, or null when it is none. */
export function ruleOf(v: unknown): TaskRule | null {
  if (!isObj(v) || (v.project !== undefined && (typeof v.project !== "string" || !PROJECT.test(v.project)))) return null;
  const label = v.label === undefined ? "" : plain(v.label, LABEL_MAX);
  if (v.label !== undefined && (!label || label !== v.label)) return null;
  return { ...(v.project === undefined ? {} : { project: v.project as string }), ...(label ? { label } : {}) };
}
/** Capitals make no difference to a label on Board, and only those of a to z. */
export const sameLabel = (v: string): string => v.trim().replace(/[A-Z]/g, (c) => c.toLowerCase());
export const ruleKey = (r: TaskRule): string => `${r.project ?? ""}|${sameLabel(r.label ?? "")}`;
export const sameRule = (a: TaskRule | undefined, b: TaskRule | undefined): boolean => (a && b ? ruleKey(a) === ruleKey(b) : a === b);

// ---------------------------------------------------------------- what Board answers

/** `who`: what to call the one who has it, "" for nobody. `changed`: when it was last touched; Board keeps no time of finishing. */
export interface BoardTask { id: string; title: string; who: string; due: string; done: boolean; labels: string[]; changed: number }
export interface BoardRead {
  name: string; doneName: string; columns: { id: string; done: boolean }[]; tasks: BoardTask[];
  /** There are more tasks that are open, or done, than were read. */
  moreOpen: boolean; moreDone: boolean;
}

/** An address or an agent is never shown as it is kept. */
function whoOf(v: unknown): string {
  const s = plain(v, 200);
  if (s.startsWith("agent:")) return plain(s.slice(6), NAME_MAX) || "An agent";
  return s.startsWith("bot:") ? "A bot" : plain(s, NAME_MAX);
}

/** One answer of `teamboard.tasks.list.v1`, or null when it is not one. `column`: it was asked for this column only. */
export function readBoard(out: unknown, column?: string): BoardRead | null {
  if (!isObj(out) || !Array.isArray(out.tasks) || !isObj(out.board) || !Array.isArray(out.board.columns)) return null;
  const board = out.board, ids = (board.columns as unknown[]).flatMap((c) => (isObj(c) && typeof c.id === "string" ? [{ id: c.id, name: plain(c.name, 40) }] : []));
  const last = ids.find((c) => c.id === board.doneColumn) ?? ids.at(-1);
  if (!last) return null;
  const tasks = out.tasks.flatMap((t): BoardTask[] => {
    if (!isObj(t) || typeof t.id !== "string" || !t.id || t.id.length > 200) return [];
    return [{
      id: t.id, title: plain(t.title, 200) || "A task without a title", who: whoOf(t.assignee), done: t.columnId === last.id,
      due: typeof t.due === "string" && /^\d{4}-\d{2}-\d{2}$/.test(t.due) ? t.due : "",
      labels: (Array.isArray(t.labels) ? t.labels : []).flatMap((l) => plain(l, LABEL_MAX) || []),
      changed: typeof t.updatedAt === "number" && Number.isFinite(t.updatedAt) ? t.updatedAt : 0,
    }];
  });
  const full = out.tasks.length >= TASKS_READ;
  return {
    name: plain(board.project, NAME_MAX) || plain(board.workspace, NAME_MAX), doneName: last.name || "Done",
    columns: ids.slice(0, COLUMNS_MAX).map((c) => ({ id: c.id, done: c.id === last.id })), tasks,
    moreOpen: full && column !== last.id, moreDone: full && (column === undefined || column === last.id),
  };
}
/** The answers for each column as one. A task that moved in between is in two of them: the later change counts. */
export function joined(first: BoardRead, parts: readonly BoardRead[]): BoardRead {
  const tasks = new Map<string, BoardTask>();
  for (const t of parts.flatMap((p) => p.tasks)) if ((tasks.get(t.id)?.changed ?? -1) <= t.changed) tasks.set(t.id, t);
  return { ...first, tasks: [...tasks.values()], moreOpen: parts.some((p) => p.moreOpen), moreDone: parts.some((p) => p.moreDone) };
}
/** The labels on a board, as they were first written, by name. */
export function labelsOf(b: BoardRead): string[] {
  const seen = new Map<string, string>();
  for (const l of b.tasks.flatMap((t) => t.labels)) if (!seen.has(sameLabel(l))) seen.set(sameLabel(l), l);
  return [...seen.values()].sort((a, z) => a.localeCompare(z)).slice(0, 200);
}

const tasksOf = (b: BoardRead, r: TaskRule): BoardTask[] => { const l = sameLabel(r.label ?? ""); return l ? b.tasks.filter((t) => t.labels.some((x) => sameLabel(x) === l)) : b.tasks; };

/** What is left, the soonest due first and then as on the board; what changed in the done column in the last seven days, the latest first. */
export function listsOf(b: BoardRead, r: TaskRule, now: number): { left: BoardTask[]; week: BoardTask[] } {
  const all = tasksOf(b, r), due = (t: BoardTask) => t.due || "~";
  return {
    left: all.filter((t) => !t.done).sort((a, z) => (due(a) < due(z) ? -1 : due(a) > due(z) ? 1 : 0)),
    week: all.filter((t) => t.done && now - t.changed < WEEK_MS).sort((a, z) => z.changed - a.changed),
  };
}

// ---------------------------------------------------------------- what a goal comes to

/** `moved`: the last change among the done ones. `at`: when it was read. `more…`: there are more than one read returns. */
export interface Count { done: number; open: number; moreDone: boolean; moreOpen: boolean; moved: number; at: number }
export const countOf = (b: BoardRead, r: TaskRule, at: number): Count => {
  const all = tasksOf(b, r), done = all.filter((t) => t.done);
  return { done: done.length, open: all.length - done.length, moreDone: b.moreDone, moreOpen: b.moreOpen, moved: done.reduce((m, t) => Math.max(m, t.changed), 0), at };
};

/**
 * What this person's Mini knows of the tasks behind a goal. `reading`: nothing yet. `closed`: they may not see that board, or it is
 * gone; Mini is not told which. `none`: Board is not here. `failed`: nothing is known and the read failed. `count`: the numbers;
 * `old` when a later read failed or none was made yet.
 */
export type Look = { state: "reading" | "closed" | "none" | "failed" } | { state: "count"; count: Count; old: boolean; name: string };

/** The goal as this person's Mini counts it. `hand`: the same goal as somebody left it when it was still moved by hand. */
export function counted(g: Goal, look: Look): Goal {
  if (!g.tasks) return g;
  const c = look.state === "count" ? look.count : null, all = c ? c.done + c.open : 0;
  const reached = !!c && all > 0 && c.open === 0 && !c.moreOpen;
  return {
    ...g, hand: g, look, total: (c?.done ?? 0) * ONE_MORE, target: all * ONE_MORE, unit: all === 1 ? "task" : "tasks", down: false, reached,
    share: reached ? 1 : c && all ? c.done / all : 0, log: [], movedAt: Math.max(c?.moved ?? 0, g.at),
  };
}

// ---------------------------------------------------------------- the last known counts

export type Counts = Record<string, Count>;
/** What was kept, for a team and a person; anything that is not surely a count is left out. */
export function keptCounts(v: unknown, scope: string, me: string): Counts {
  if (!isObj(v) || v.v !== 1 || v.scope !== scope || v.me !== me || !isObj(v.counts)) return {};
  return Object.fromEntries(Object.entries(v.counts).slice(0, 50).flatMap(([k, c]): [string, Count][] =>
    (isObj(c) && isCount(c.done) && isCount(c.open) && isCount(c.moved) && isCount(c.at) && c.at > 0 ? [[k, { done: c.done, open: c.open, moreDone: c.moreDone === true, moreOpen: c.moreOpen === true, moved: c.moved, at: c.at }]] : [])));
}

// ---------------------------------------------------------------- words

const number = (n: number, locale?: string) => n.toLocaleString(locale);
/** "3 of 8 tasks", "No tasks yet"; short words in place of a number that is not known. */
export function taskWords(look: Look, locale?: string): string {
  if (look.state !== "count") return look.state === "reading" ? "Counting…" : "No number to show";
  const { done, open, moreDone, moreOpen } = look.count, all = done + open;
  if (!all) return "No tasks yet";
  return `${moreDone ? "At least " : ""}${number(done, locale)} of ${moreDone || moreOpen ? "more than " : ""}${number(all, locale)} ${all === 1 ? "task" : "tasks"}`;
}
/** The line under the number: which tasks, or why there is no number or an old one. No name is in it that this person's Mini did not just read. */
export function lookWords(r: TaskRule, look: Look, now: number): string {
  switch (look.state) {
    case "reading": return "Reading the tasks on Board";
    case "closed": return "You can't see the tasks this goal counts, or their project was removed.";
    case "none": return "Board is not on this Mini, so the tasks can't be counted here.";
    case "failed": return "The tasks could not be read. Mini tries again in a few minutes.";
    case "count": return look.old ? `As last read ${dayWords(look.count.at, now)}` : `Tasks${r.label ? ` with the label “${r.label}”` : ""}${look.name ? ` in ${look.name}` : ""}`;
  }
}
