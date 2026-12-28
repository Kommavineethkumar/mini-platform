// What the hand-over parts of My tasks read besides the tasks: a few tasks' comments, and the boards tasks are on. Nothing is
// read before the part that needs it is on screen, two or three at a time, and comments only once for each state of a task.
import { useEffect, useReducer, useRef } from "preact/hooks";
import { apiFor } from "./api";
import { givenAt, cameOf, likelyGiven, roundOf, type Back, type Given } from "./cameBack";
import { assigneeName } from "./core";
import { namesById } from "./boardPeople";
import type { Comment, Ctx, MyTask } from "./core";
import { few } from "./few";
import { factsOf, MOST, MOST_BOARDS, placeCtx, placeOf, type BoardFacts } from "./handSeveral";
import type { BoardApi } from "./portal";

// ---------------------------------------------------------------- comments

interface Kept { mark: string; comments: Comment[] }
const kept = new Map<string, Kept>();
const KEPT_MAX = 150;
function keep(key: string, value: Kept): void {
  kept.delete(key);
  kept.set(key, value);
  for (const old of kept.keys()) { if (kept.size <= KEPT_MAX) break; kept.delete(old); }
}
/** A comment alone does not touch `updatedAt`, so both are looked at. */
type Said = Pick<MyTask, "id" | "updatedAt" | "commentCount">;
const markOf = (t: Said): string => `${t.updatedAt}:${t.commentCount ?? "?"}`;

/** The comments of these tasks, read while `on`. `of` is undefined for a task whose comments are not known: say nothing then. */
export function useSaid(api: Pick<BoardApi, "comments">, who: string, tasks: readonly Said[], on: boolean, asked = 0) {
  const [, redraw] = useReducer((n: number) => n + 1, 0), [turn, readOn] = useReducer((n: number) => n + 1, 0);
  const now = useRef(tasks);
  now.current = tasks;
  const keyOf = (id: string) => `${who} ${id}`;
  const marks = tasks.map((t) => `${t.id} ${markOf(t)}`).join("\n");
  useEffect(() => {
    if (!on || !who) return;
    let live = true;
    const todo = now.current.filter((t) => kept.get(keyOf(t.id))?.mark !== markOf(t));
    // A count from before what was written here (`add`) says nothing of it.
    const none = (t: Said) => t.commentCount === 0 && kept.get(keyOf(t.id))?.mark !== "", some = todo.filter((t) => !none(t));
    for (const t of todo) if (none(t)) keep(keyOf(t.id), { mark: markOf(t), comments: [] });
    if (some.length < todo.length) redraw(0);
    void few(some, 2, () => live, async (t) => {
      // One that fails is read again when the task changes or the person refreshes; until then the row says less, and nothing untrue.
      try {
        const comments = await api.comments(t.id);
        if (!live || !Array.isArray(comments)) return;
        keep(keyOf(t.id), { mark: markOf(t), comments });
        redraw(0);
      } catch { /* said above */ }
    });
    return () => { live = false; };
  }, [api, who, marks, on, asked, turn]);
  return {
    of: (id: string): Comment[] | undefined => kept.get(keyOf(id))?.comments,
    /** Comments that something else just read. */
    put: (t: Said, comments: Comment[]) => { keep(keyOf(t.id), { mark: markOf(t), comments }); redraw(0); },
    /** Reads one task's comments again: something may have been written there that nobody here heard of. */
    again: (id: string) => { const had = kept.get(keyOf(id)); if (had) keep(keyOf(id), { ...had, mark: "" }); readOn(0); },
    /** What this person just wrote, until the task is read again. */
    add: (id: string, author: string, body: string) => {
      const had = kept.get(keyOf(id));
      if (!had) return;
      keep(keyOf(id), { mark: "", comments: [...had.comments, { id: `sent:${id}:${Date.now()}`, taskId: id, author: { id: author, name: "" }, via: null, body, createdAt: Date.now() }] });
      redraw(0);
    },
  };
}
/** Test hook: forget what was read. */
export function forgetReads(): void { kept.clear(); boards.clear(); }

// ---------------------------------------------------------------- boards

const boards = new Map<string, { at: number; facts: BoardFacts }>();
const FRESH_MS = 5 * 60_000;
const boardKey = (ctx: Ctx, place: string) => JSON.stringify([ctx.account, ctx.org, place]);

/** The boards these tasks are on, read now, three at a time. One that cannot be read is left out. */
export async function readBoards(ctx: Ctx, tasks: readonly MyTask[], live: () => boolean = () => true): Promise<Map<string, BoardFacts>> {
  const out = new Map<string, BoardFacts>();
  const places = [...new Set(tasks.map(placeOf))].slice(0, MOST_BOARDS);
  await few(places, 3, live, async (place) => {
    try {
      const facts = factsOf(await apiFor(placeCtx(ctx, place)).board({ assignee: "me" }));
      out.set(place, facts);
      boards.set(boardKey(ctx, place), { at: Date.now(), facts });
    } catch { /* counted by whoever asked */ }
  });
  return out;
}

/** Whether the reader may change a task, from its board, read while `on`. False until it is known: a control waits for it. */
export function useMayWrite(ctx: Ctx, tasks: readonly MyTask[], on: boolean): (t: MyTask) => boolean {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const now = useRef(tasks);
  now.current = tasks;
  const places = [...new Set(tasks.map(placeOf))].sort().join("\n");
  useEffect(() => {
    if (!on || !places) return;
    let live = true;
    const old = now.current.filter((t) => !(Date.now() - (boards.get(boardKey(ctx, placeOf(t)))?.at ?? 0) < FRESH_MS));
    if (old.length) void readBoards(ctx, old, () => live).then(() => { if (live) redraw(0); });
    return () => { live = false; };
  }, [ctx.account, ctx.org, places, on]);
  return (t) => boards.get(boardKey(ctx, placeOf(t)))?.facts.write === true;
}

// ---------------------------------------------------------------- what came of the tasks I handed over

export interface BackRead {
  rows: Back[]; round: Given[];
  /** Deleted, or on a board this person can no longer see: only how many. */
  gone: number;
  /** Too many for one look: only the newest are read. */
  more: number;
  /** They could not be read just now. */
  unread: { id: string; title: string }[];
}
const gone = (e: unknown) => ["not_found", "forbidden"].includes(String((e as { code?: unknown } | null)?.code));
/**
 * The tasks of the last hand-over as they are now, three at a time. `known` are the ones this device remembers; without any,
 * the notes on the likely tasks say which they are. Fails when the list of tasks itself cannot be read.
 */
export async function readBack(o: { api: Pick<BoardApi, "orgTasks" | "task">; ctx: Ctx; meId: string; known: readonly Given[]; now: number; live: () => boolean; onStep: (done: number, of: number) => void }): Promise<BackRead> {
  const { api, ctx, meId, now, live } = o;
  const all = await api.orgTasks();
  if (!Array.isArray(all)) throw new Error("Board received an incomplete list.");
  const byId = new Map(all.map((t) => [t.id, t])), at = new Map(o.known.map((g) => [g.id, g.at]));
  const seen = o.known.flatMap((g) => byId.get(g.id) ?? []), tasks = o.known.length ? seen.slice(0, MOST) : likelyGiven(all, meId, now);
  const out: BackRead = { rows: [], round: [...o.known], gone: o.known.length - seen.length, more: Math.max(0, seen.length - MOST), unread: [] };
  const read: { task: MyTask; comments: Comment[]; at: number }[] = [];
  let done = 0;
  o.onStep(0, tasks.length);
  const [facts] = await Promise.all([readBoards(ctx, tasks, live), few(tasks, 3, live, async (t) => {
    try {
      const { task, comments } = await api.task(t.id), said = comments ?? [], when = at.get(t.id) ?? givenAt(said, meId);
      if (when !== undefined) read.push({ task: { ...t, ...task, columnName: task.column === t.column ? t.columnName : "" }, comments: said, at: when });
    } catch (e) {
      if (!gone(e)) out.unread.push({ id: t.id, title: t.title });
      else if (o.known.length) out.gone++;
    }
    if (live()) o.onStep(++done, tasks.length);
  })]);
  if (!o.known.length) out.round = roundOf(read.map((r) => ({ id: r.task.id, at: r.at })));
  const inRound = new Set(out.round.map((g) => g.id));
  for (const { task, comments, at: when } of read) {
    if (!inRound.has(task.id)) continue;
    const board = facts.get(placeOf(task));
    if (!board) { out.unread.push({ id: task.id, title: task.title }); continue; }
    const names = namesById(board.people, "");
    const nameOf = (id: string) => names.get(id) ?? comments.find((c) => c.author.id === id)?.author.name ?? (task.assignee === `user:${id}` ? assigneeName(task) : "A teammate");
    out.rows.push(cameOf(task, comments, board, { meId, at: when, now, nameOf }));
  }
  out.rows.sort((a, b) => (a.task.due ?? "9").localeCompare(b.task.due ?? "9") || a.task.title.localeCompare(b.task.title));
  return out;
}
