// A task of a handoff on the team's Board, with Board's own action: asked of the person as Mini asks for any app, and made once.
// The same steps as a comment's task in the Editor (apps/editor/src/comments/task.ts): the task's place in the room is taken first,
// and only if nobody else has it, then the Board makes it, then the place names it. A place whose maker went away is free again after
// a while; whoever goes on then looks for that task on the Board first.
import type { CollabScope, Mini } from "@mini/sdk";
import { itemLink } from "@mini/types/itemLink";
import { boardIn, isStuck, MAKING_MS, type BoardTask, type RoomEntry } from "../core/teamHandoff";
import { codeOf } from "./teamRoom";

const VOICE = "dev.mini.voice", BOARD = "dev.mini.teamboard";
const LIST = "teamboard.tasks.list.v1", CREATE = "teamboard.task.create.v1";
const LIST_MOST = 500, READ_MS = 15_000;
/** Shorter than the place is kept, so that a question nobody answered is over before a teammate may go on. */
const CREATE_MS = MAKING_MS - 30_000;

export interface BoardRead { tasks: ReadonlyMap<string, { title: string; notes: string; done: boolean }>; /** There are no more than these. */ whole: boolean }
export interface Board {
  read(): Promise<BoardRead>;
  /** The new task's id. */
  create(t: BoardTask): Promise<string>;
  /** The way back to a handoff, for the task. */
  link(handoff: string): string | null;
}

const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");
/** What the Board's list answered, or null when it is not one. */
export function readBoard(answer: unknown): BoardRead | null {
  const { board, tasks } = rec(answer), { columns, doneColumn } = rec(board);
  if (!Array.isArray(tasks) || !Array.isArray(columns)) return null;
  const last = columns.length > 1 ? str(rec(columns.at(-1)).id) : "", done = str(doneColumn) || last;
  return { tasks: new Map(tasks.map(rec).flatMap((t) => (str(t.id) ? [[str(t.id), { title: str(t.title), notes: str(t.notes), done: !!done && t.columnId === done }]] : []))), whole: tasks.length < LIST_MOST };
}

/** Whether Board is here and makes tasks; null when that could not be asked. */
export async function boardHere(mini: Pick<Mini, "actions">): Promise<boolean | null> {
  try {
    const all = await mini.actions.list({ ids: [LIST, CREATE] }), ids = new Set(Array.isArray(all) ? all.map((a: unknown) => rec(a).id) : []);
    return ids.has(LIST) && ids.has(CREATE);
  } catch { return null; }
}

/** The Board of this workspace or project, also when Voice is somewhere else by the time it is asked. */
export function boardOf(mini: Pick<Mini, "call">, s: CollabScope): Board {
  const at = s.account ? { context: { account: s.account, ...(s.orgId ? { org: s.orgId } : {}), workspace: s.workspaceId, ...(s.projectId ? { project: s.projectId } : {}) } } : {};
  // An account's or an organization's id in front of it means nothing on another computer.
  const portal = (id: string) => id.slice(Math.max(id.lastIndexOf(":"), id.lastIndexOf("/")) + 1);
  return {
    async read() {
      const r = readBoard(await mini.call<unknown>(LIST, { limit: LIST_MOST }, { ...at, timeoutMs: READ_MS }));
      if (!r) throw new Error("not a list of tasks");
      return r;
    },
    async create({ title, notes, forId }) {
      const out = await mini.call<unknown>(CREATE, { title, notes, ...(forId ? { assignee: forId.startsWith("user:") ? forId : `user:${forId}` } : {}) }, { ...at, timeoutMs: CREATE_MS });
      return str(rec(rec(out).task).id);
    },
    link: (handoff) => itemLink({ app: VOICE, key: handoff, workspace: portal(s.workspaceId), ...(s.projectId ? { project: portal(s.projectId) } : {}) }),
  };
}

/** False when Mini could not open it. */
export function openOnBoard(mini: Pick<Mini, "ui">, task: string): boolean {
  try { mini.ui.openView({ app: BOARD, view: "main", params: { task } }); return true; } catch { return false; }
}

// ------------------------------------------------------------------ making one

export type Put = { is: "made"; id: string } | { is: "taken" } | { is: "refused"; why: string };
type Entry = RoomEntry;
export interface PutRoom {
  readonly status: string;
  get(id: string): Entry | undefined;
  entries(): readonly Entry[];
  update(id: string, value: unknown, o: { ifSeq: number }): Promise<Entry>;
  remove(id: string, o?: { ifSeq: number }): Promise<void>;
}

const OFFLINE = "You are offline, so it is not on the Board yet. Try again when you are back online.";
const LOOK = "Voice could not find out whether it is on the Board. Look there before you try again.";
const AGAIN = "It is not on the Board. Try again in a moment.";
/** Failures after which the task may be there all the same: only the answer was lost. */
const UNSURE = new Set(["", "timeout", "network_error", "upstream_error"]);
const why = (code: string, t: BoardTask): string =>
  code === "request_denied" || code === "denied_by_rule" || code.startsWith("capability_") ? "That was not allowed, so it is not on the Board."
  : code === "forbidden" ? "You can't add tasks to this Board."
  : t.forId ? "The Board did not take it. The person it is for may not be here any more."
  : AGAIN;

/** `key`: the entry that says who has the task. `me` may have it already; anybody else may not. `back`: what is in the notes of its task and of no other handoff's. */
export async function putOnBoard(o: { room: PutRoom; board: Board; key: string; me: { id: string; name: string }; task: BoardTask; back: string | null; now?: () => number }): Promise<Put> {
  const { room, board, key, me, task } = o, now = o.now ?? Date.now, refused = (text: string): Put => ({ is: "refused", why: text });
  if (room.status !== "live") return refused(OFFLINE);
  const was = room.get(key), stuck = !!was && isStuck(was, now());
  if (was && !stuck && (was.by !== me.id || boardIn(was.value) !== null)) return { is: "taken" };
  const first = await board.read().catch(() => null);
  if (!first) return refused("The Board could not be read, so nothing was put there. Try again in a moment.");

  const base = { v: 1, by: me.name };
  let place: Entry;
  try { place = await room.update(key, { ...base, board: "" }, { ifSeq: was?.seq ?? 0 }); }
  catch (e) { return codeOf(e) === "collab_conflict" ? { is: "taken" } : refused(codeOf(e) === "collab_forbidden" ? "You can read these handoffs, but not change them." : AGAIN); }
  /** The task is as it was before: nobody's, or this person's. `ifSeq`: only over that, so what a teammate wrote meanwhile stays. */
  const letGo = (ifSeq: number) => (was && !stuck ? room.update(key, was.value, { ifSeq }) : room.remove(key, { ifSeq })).then(() => {}, () => { /* free again after MAKING_MS */ });
  // Kept on this device only: nobody else knows yet, so two people could both go on.
  if (place.pending) { await letGo(was?.seq ?? 0); return refused(OFFLINE); }

  /** A task with these words from this handoff that no other task here is. `old`: and that was not there at that reading. */
  const find = (read: BoardRead | null, old?: BoardRead): string => {
    const named = new Set(room.entries().flatMap((e) => (e.id === key ? [] : boardIn(e.value) || [])));
    return [...(read?.tasks ?? [])].find(([id, t]) => t.title.trim() === task.title && !!o.back && t.notes.includes(o.back) && !named.has(id) && !old?.tasks.has(id))?.[0] ?? "";
  };
  let id = stuck ? find(first) : "";
  if (!id) {
    let failed: unknown;
    try { id = await board.create(task); } catch (e) { failed = e; }
    if (!id) {
      // The answer can be lost, or be an error from after the task was made, so the Board has the last word.
      const after = await board.read().catch(() => null), code = str(rec(failed).code);
      id = find(after, first);
      if (!id && (!after?.whole || UNSURE.has(code))) return refused(LOOK); // its place stays kept for a while, so nobody makes a second one straight away
      if (!id) { await letGo(place.seq); return refused(why(code, task)); }
    }
  }
  try { await room.update(key, { ...base, board: id }, { ifSeq: place.seq }); }
  catch { if (boardIn(room.get(key)?.value) !== id) return refused("It is on the Board, but the handoff could not keep that. Look on the Board before you put it there again."); }
  return { is: "made", id };
}
