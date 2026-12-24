// "Sort this out…": making what the sheet lists, and taking it all back. Tasks go the way "Add to-dos to Board" sends them
// (board/send.ts), so Board's record of the note knows them and none is made twice. An event is an Only me event that says which
// note it is for, so Schedule can open the note from it and lets Notes take back that one event, only while it is as it was made.
import { fromNote, taskInput } from "../board/model";
import { TASKS, addOne, forgetSent, why, type BoardDeps } from "../board/send";
import type { Planned, SortRow } from "./model";

const NOTES = "dev.mini.notes";
export const PLANNED = "schedule.about.list.v1", ADD_EVENT = "schedule.event.create.v1", UNDO_EVENT = "schedule.event.undo.v1", DELETE_TASK = "teamboard.task.delete.v1";

export interface MadeTask { id: string; /** Board's own stamp on it right after, when it said one: a task changed since is left alone. */ stamp: number | null }
export interface MadeEvent { id: string; /** Null while it still waits for a connection: Schedule cannot take it back then. */ version: number | null }
export interface Made { noteId: string; tasks: MadeTask[]; events: MadeEvent[] }
export type Got = { is: "added"; id: string; version?: number | null } | { is: "there" } | { is: "failed"; why: string };

const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.map(rec) : []);
async function ask(call: BoardDeps["call"], action: string, input: unknown, waiting?: (now: boolean) => void, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const r = await call(action, input, waiting, signal);
  if (r.status === "ok") return rec(r.output);
  throw r.status === "denied" ? r.error : { code: "request_expired" };
}
/** The words `why` has are Board's. */
const eventWhy = (e: unknown): string => why(e).replace(/\bBoard\b/g, "Schedule");

/** This note's times on Schedule that are still to come. */
export async function readPlanned(call: BoardDeps["call"], noteId: string): Promise<Planned[]> {
  return list((await ask(call, PLANNED, { app: NOTES, tasks: [noteId] })).events).flatMap((e) => (typeof e.eventId === "string" && typeof e.start === "string" ? [{ id: e.eventId, start: e.start }] : []));
}

export interface Making { noteId: string; board: string; today: string; text: string; /** What a decision's task gets in its notes (board/decided.ts). */ decided: string | null; seen: Set<string>; tasks: Parameters<typeof addOne>[1]["tasks"]; waiting?: (now: boolean) => void; signal?: AbortSignal }
export async function makeRow(deps: BoardDeps, r: SortRow, m: Making): Promise<Got> {
  const from = fromNote(m.text), extra = { ...(m.waiting ? { waiting: m.waiting } : {}), ...(m.signal ? { signal: m.signal } : {}) };
  if (r.is === "task") {
    const got = await addOne(deps, { noteId: m.noteId, board: m.board, today: m.today, words: r.words, decision: r.as === "Decision", input: taskInput({ ...r, decision: r.as === "Decision" }, from, {}, m.decided), seen: m.seen, instead: r.sent, tasks: m.tasks, ...extra });
    return got.is === "failed" ? { is: "failed", why: got.why } : got.is === "there" ? { is: "there" } : { is: "added", id: got.id };
  }
  try {
    const title = r.title.replace(/\s+/g, " ").trim();
    const out = await ask(deps.call, ADD_EVENT, { title, date: r.date, time: r.time, minutes: Math.min(1440, Math.max(5, Math.round(r.minutes))), ...(from ? { notes: `From ${from}` } : {}), about: { app: NOTES, task: m.noteId, title } }, m.waiting, m.signal);
    if (out.created === true && typeof out.id === "string") return { is: "added", id: out.id, version: typeof out.version === "number" ? out.version : null };
    if (typeof out.id === "string") return { is: "there" };
    return { is: "failed", why: typeof out.message === "string" ? out.message.slice(0, 300) : "Schedule did not say why." };
  } catch (e) { return { is: "failed", why: m.signal?.aborted ? "You stopped before it was allowed." : eventWhy(e) }; }
}

/** Board's stamps on the tasks just made, read once. Without them every one still counts as unchanged by its own title. */
export async function stamps(call: BoardDeps["call"], ids: readonly string[]): Promise<Map<string, number>> {
  if (!ids.length) return new Map();
  try { return new Map(list((await ask(call, TASKS, { limit: 500 })).tasks).flatMap((t) => (typeof t.id === "string" && ids.includes(t.id) && typeof t.updatedAt === "number" ? [[t.id, t.updatedAt] as const] : []))); }
  catch { return new Map(); }
}

export interface Undone { tasks: number; events: number; /** Made here and still there: changed since, or not Notes' to take back. */ left: number; no: string | null }
/** Takes back what was made. Something that was changed since is left where it is. `personal`: a team's tasks are deleted on Board only. */
export async function undoMade(deps: BoardDeps, made: Made, personal: boolean): Promise<Undone> {
  let events = 0, tasks = 0, no: string | null = null;
  for (const e of made.events) {
    if (e.version === null) continue;
    try { if ((await ask(deps.call, UNDO_EVENT, { id: e.id, version: e.version })).removed === true) events++; } catch (err) { no = eventWhy(err); }
  }
  if (personal && made.tasks.length) {
    const gone: string[] = [];
    try {
      const now = new Map(list((await ask(deps.call, TASKS, { limit: 500 })).tasks).map((t) => [t.id, t]));
      for (const t of made.tasks) {
        const at = now.get(t.id);
        if (!at) { gone.push(t.id); continue; }
        if (t.stamp !== null && at.updatedAt !== t.stamp) continue;
        await ask(deps.call, DELETE_TASK, { id: t.id });
        gone.push(t.id); tasks++;
      }
    } catch (err) { no = why(err); }
    if (gone.length) await forgetSent(deps, made.noteId, gone).catch(() => undefined);
  }
  return { tasks, events, left: made.tasks.length + made.events.length - tasks - events, no };
}
