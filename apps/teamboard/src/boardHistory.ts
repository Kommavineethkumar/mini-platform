// When each task went into which column. A board only keeps the present: a task has its column, when it was made and when it last
// changed, and nothing says when it was moved. So this device writes down every move it sees, from the first time the board is
// opened with this in it. Insights (insights.ts) counts from here, and says on screen from which day.
//
// Pure. A move is never guessed at: what happened before the record began has no time (0), and a column nobody saw a task in is "".
import type { Column, Ctx, Task } from "./core";
import { bare } from "./core";

/** Into which column, and when. 0: it was there already when the record began. Column "": on the board, but not seen where. */
export type Move = readonly [column: string, at: number];
export interface TaskLog { m: readonly Move[]; /** Not on the board since then. It may come back from Recently deleted. */ g?: number }
export interface BoardHistory { v: 1; board: string; /** When the record began. */ from: number; /** When the board was last looked at. */ seen: number; tasks: Readonly<Record<string, TaskLog>> }

/** A card that went back within this time was dropped in the wrong place, or its move was undone. */
export const SLIP_MS = 2 * 60_000;
/** A task that is gone is forgotten after this long. */
export const GONE_MS = 30 * 86_400_000;
/** The record is one value of at most 1 MB: open tasks and the ones that changed last are kept, and the first and last moves of each. */
export const TASKS_MAX = 2_000, MOVES_MAX = 24;
/** An edit this soon after a task was made is part of making it. */
const MADE_MS = 60_000;

/** One record for each board: the workspace's own, or one project's (the store is the workspace's already). */
export const historyKey = (ctx: Pick<Ctx, "project">): string => `teamboard.history.${bare(ctx.project) || "workspace"}`;

/** When a task last changed. A change that was taken back is none. */
export const changedAt = (t: Pick<Task, "updatedAt" | "asOf">): number => (t.asOf?.at === t.updatedAt ? t.asOf.was : t.updatedAt);

const isMove = (v: unknown): v is Move => Array.isArray(v) && v.length === 2 && typeof v[0] === "string" && typeof v[1] === "number" && Number.isFinite(v[1]) && v[1] >= 0;
/** What was stored, or null when any of it is not what this file writes: then the record begins again. */
export function parseHistory(raw: unknown): BoardHistory | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Partial<Record<keyof BoardHistory, unknown>>;
  if (o.v !== 1 || typeof o.board !== "string" || typeof o.from !== "number" || typeof o.seen !== "number" || !(o.from > 0) || !(o.seen >= o.from)) return null;
  if (!o.tasks || typeof o.tasks !== "object" || Array.isArray(o.tasks)) return null;
  for (const log of Object.values(o.tasks) as (Partial<TaskLog> | null)[])
    if (!log || !Array.isArray(log.m) || log.m.length === 0 || !log.m.every(isMove) || (log.g !== undefined && typeof log.g !== "number")) return null;
  return o as BoardHistory;
}

const between = (at: number, from: number, to: number): number => Math.min(Math.max(at, from), to);

/** A task that is seen for the first time. */
function firstSeen(t: Task, h: Pick<BoardHistory, "from" | "seen">, now: number): Move[] {
  if (t.createdAt <= h.from) return [[t.column, 0]];
  const made = Math.min(t.createdAt, now), changed = changedAt(t);
  // It was changed before anyone here saw it, and that change may have been a move: where it was until then is not known.
  return changed - t.createdAt <= MADE_MS ? [[t.column, made]] : [["", made], [t.column, between(changed, Math.max(made, h.seen), now)]];
}

function moved(log: readonly Move[], t: Task, seen: number, now: number, columns: ReadonlySet<string>): Move[] {
  const last = log[log.length - 1] as Move, before = log[log.length - 2];
  // Its column was removed or replaced: the board changed, and the task did not get any further.
  if (last[0] !== "" && !columns.has(last[0])) return [...log.slice(0, -1), [t.column, last[1]]];
  const at = between(changedAt(t), Math.max(seen, last[1]), now);
  if (before && before[0] === t.column && last[1] > 0 && at - last[1] <= SLIP_MS) return log.slice(0, -1);
  const next: Move[] = [...log, [t.column, at]];
  return next.length > MOVES_MAX ? [next[0] as Move, ...next.slice(1 - MOVES_MAX)] : next;
}

/** The record with what the board shows now. The same object when there is nothing new, so that nothing is written. */
export function look(was: BoardHistory | null, board: string, tasks: readonly Task[], columns: readonly Column[], at: number): BoardHistory {
  const h: BoardHistory = was?.board === board ? was : { v: 1, board, from: at, seen: at, tasks: {} };
  // A clock that was set back never writes a move that is before the last one.
  const now = Math.max(at, h.seen), ids = new Set(columns.map((c) => c.id)), next: Record<string, TaskLog> = {};
  let changed = h !== was;
  for (const t of keep(tasks)) {
    const log = h.tasks[t.id];
    if (!log) { next[t.id] = { m: firstSeen(t, h, now) }; changed = true; continue; }
    const last = log.m[log.m.length - 1] as Move;
    if (last[0] === t.column && log.g === undefined) { next[t.id] = log; continue; }
    next[t.id] = { m: last[0] === t.column ? log.m : moved(log.m, t, h.seen, now, ids) };
    changed = true;
  }
  const here = new Set(tasks.map((t) => t.id));
  for (const [id, log] of Object.entries(h.tasks)) {
    if (next[id]) continue;
    if (here.has(id)) { changed = true; continue; } // over the cap
    const gone = log.g ?? now;
    if (now - gone > GONE_MS) { changed = true; continue; }
    if (log.g === undefined) changed = true;
    next[id] = log.g === undefined ? { ...log, g: gone } : log;
  }
  return changed ? { ...h, seen: now, tasks: next } : h;
}

/** What is written down of a board with more tasks than the record holds: the ones that changed last. */
const keep = (tasks: readonly Task[]): readonly Task[] => (tasks.length <= TASKS_MAX ? tasks : [...tasks].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, TASKS_MAX));

/** Where a task was at a moment, or null when it was not on the board yet. "" where nobody saw it. */
export function columnAt(t: Pick<Task, "createdAt">, log: TaskLog | undefined, at: number): string | null {
  if (t.createdAt > at) return null;
  let column = "";
  for (const [c, since] of log?.m ?? []) { if (since > at) break; column = c; }
  return column;
}
