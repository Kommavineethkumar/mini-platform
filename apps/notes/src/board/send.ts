// "Add to-dos to Board": the calls to Board and the record Notes keeps of what it sent. A line is written down before it is
// sent (`board:<note id>` in Notes' own storage, on this device), so whatever happens to the answer, the app or the window,
// the same line is never sent twice without the person asking for it. When Board does not say whether a task was made, the
// board is read again and the task looked for before anything else.
import type { Context, InvokeResponse } from "@mini/sdk";
import { ID, SENT_MAX, arrived, needsOf, peopleOf, sentOf, surelySent, tasksOf, type BoardNow, type BoardTask, type Sent } from "./model";

export const CREATE = "teamboard.task.create.v1";
/** Moving a task to the board's last column, and back (finish.ts). */
export const UPDATE = "teamboard.task.update.v1";
export const TASKS = "teamboard.tasks.list.v1";
const PEOPLE = "teamboard.project.people.v1", FIELDS = "teamboard.fields.list.v1";
/** Every action of Board that Notes calls (manifest.json lists the same). */
export const BOARD_ACTIONS: readonly string[] = [TASKS, PEOPLE, FIELDS, CREATE, UPDATE];
/** The most tasks Board lists at once. */
const MOST = 500;

export const sentKey = (noteId: string): string => `board:${noteId}`;
/** The ways back to what a note was made of in other apps (wayBack.ts). */
export const wayKey = (noteId: string): string => `way:${noteId}`;
/** Which board a place shows: a project's own, else the workspace's. */
export const boardKey = (at: Pick<Context, "workspace" | "project">): string => `${at.workspace}/${at.project ?? ""}`;

export interface BoardDeps {
  /** `signal` ends only a wait for the person's OK, never a call that is under way. */
  call(action: string, input: unknown, waiting?: (now: boolean) => void, signal?: AbortSignal): Promise<InvokeResponse>;
  kv: {
    get(key: string): Promise<unknown>;
    /** False: the value is not `was` any more. Undefined: this Mini cannot compare as it writes. */
    swap(key: string, was: unknown, next: unknown): Promise<boolean | undefined>;
    set(key: string, value: unknown): Promise<unknown>;
  };
  now?: () => number;
  newKey?: () => string;
}

const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});

/** Codes that say Board or Mini turned the call down, so nothing was made. After any other the task may be there all the same. */
const REFUSED = new Set(["request_denied", "request_expired", "denied_by_rule", "forbidden", "unauthenticated", "invalid_input", "not_found", "conflict", "capability_not_granted", "capability_not_declared"]);

export function why(e: unknown): string {
  const code = rec(e).code, said = String(rec(e).message ?? "").replace(/^(?:Error|worker_error):\s*/i, "").trim().slice(0, 300);
  if (code === "request_denied") return "You chose not to allow it.";
  if (code === "request_expired") return "Nobody answered the question in Requests in time.";
  if (code === "denied_by_rule") return /organi[sz]ation/i.test(said) ? "Your organisation does not let Notes do this on Board." : "One of your rules does not let Notes do this on Board.";
  if (code === "capability_not_granted" || code === "capability_not_declared" || rec(rec(e).detail).reason === "action_not_declared") return "Notes is not allowed to use Board yet. Allow it in Settings, under Notes.";
  if (code === "not_found" && /action|installed|provides/i.test(said)) return "Board is not installed or is switched off here.";
  if (code === "network_error") return "Mini could not be reached.";
  if (code === "timeout") return "Board took too long to answer.";
  return said || "Board did not say why.";
}

async function read(deps: BoardDeps, action: string, input: unknown): Promise<unknown> {
  const r = await deps.call(action, input);
  if (r.status === "ok") return r.output;
  throw r.status === "denied" ? r.error : Object.assign(new Error("It waits for your OK in Requests."), { code: "pending" });
}

async function readTasks(deps: BoardDeps, query?: string) {
  const got = tasksOf(await read(deps, TASKS, { limit: MOST, ...(query ? { query } : {}) }), MOST);
  if (!got) throw new Error("Board answered something Notes cannot read.");
  return got;
}

/** The board now. Its tasks are needed; people or fields that could not be read are left out, and Board still checks them. */
export async function readBoard(deps: BoardDeps, personal: boolean): Promise<BoardNow> {
  const [tasks, people, needs] = await Promise.all([readTasks(deps), read(deps, PEOPLE, {}).then(peopleOf, () => []), read(deps, FIELDS, {}).then(needsOf, () => [])]);
  return { ...tasks, personal, people, needs };
}

export const readSent = async (deps: Pick<BoardDeps, "kv">, noteId: string, board: string): Promise<Sent[]> => sentOf(await deps.kv.get(sentKey(noteId))).filter((s) => s.board === board);

/** Change the record from what is stored now. `change` answers null to leave it, and then so does this. */
async function changeSent(deps: BoardDeps, noteId: string, change: (all: Sent[]) => Sent[] | null): Promise<Sent[] | null> {
  const key = sentKey(noteId);
  for (let i = 0; i < 6; i++) {
    const stored = await deps.kv.get(key) ?? undefined, next = change(sentOf(stored));
    if (!next) return null;
    const value = { v: 1, lines: next.slice(-SENT_MAX) }, swapped = await deps.kv.swap(key, stored, value);
    if (swapped === undefined) await deps.kv.set(key, value);
    if (swapped !== false) return next;
  }
  throw new Error("Another window is changing it.");
}
const settleSent = (deps: BoardDeps, noteId: string, key: string, id: string | null) =>
  changeSent(deps, noteId, (all) => (id ? all.map((s) => (s.key === key ? { key, board: s.board, words: s.words, title: s.title, id, at: s.at, ...(s.decision ? { decision: true as const } : {}) } : s)) : all.filter((s) => s.key !== key)));

const taken = (sent: readonly Sent[]): Set<string> => new Set(sent.flatMap((s) => (s.id ? [s.id] : [])));

/** Lines whose adding was never answered, looked for among the board's tasks: one found there is remembered as added. */
export async function settleOpen(deps: BoardDeps, noteId: string, sent: readonly Sent[], tasks: readonly BoardTask[]): Promise<Sent[]> {
  const out = [...sent];
  for (const [i, s] of out.entries()) {
    const found = s.id ? undefined : arrived(s, tasks, taken(out));
    if (!found) continue;
    out[i] = { ...s, id: found.id };
    await settleSent(deps, noteId, s.key, found.id).catch(() => undefined);
  }
  return out;
}

export type Added =
  | { is: "added"; id: string; title: string }
  /** Another window, or an earlier try, had this line on Board already. */
  | { is: "there" }
  | { is: "failed"; why: string; /** Set when nobody knows whether the task was made: what the next try takes the place of. */ unsure?: Sent };

export interface Adding {
  noteId: string; board: string; today: string;
  /** The line as it stands in the note. */
  words: string;
  /** The line is a decision. */
  decision?: boolean;
  input: Record<string, unknown> & { title?: unknown };
  /** The remembered lines this sheet knows about, its own included; this one is added. A line remembered elsewhere since then stops the send. */
  seen: Set<string>;
  /** The remembered line this one takes the place of: it was never confirmed, or its task is gone. */
  instead: Sent | null;
  /** The board's tasks as the sheet has them. */
  tasks: readonly BoardTask[];
  waiting?: (now: boolean) => void;
  signal?: AbortSignal;
}

/** Add one task. It answers in words the person can act on and never throws. */
export async function addOne(deps: BoardDeps, a: Adding): Promise<Added> {
  const title = String(a.input.title ?? ""), key = (deps.newKey ?? newKey)(), before = a.tasks.flatMap((t) => (t.title === title ? [t.id] : [])).slice(0, 20);
  const mark: Sent = { key, board: a.board, words: a.words, title, id: null, at: (deps.now ?? Date.now)(), ...(before.length ? { before } : {}), ...(a.decision ? { decision: true } : {}) };
  let all: Sent[] | null;
  try {
    // Asked for before and never confirmed: it may have come since.
    if (a.instead && !a.instead.id) {
      const now = await readSent(deps, a.noteId, a.board), found = arrived(a.instead, await look(deps, a.instead.title), taken(now));
      if (found) { await settleSent(deps, a.noteId, a.instead.key, found.id); return { is: "added", id: found.id, title: found.title }; }
    }
    all = await changeSent(deps, a.noteId, (now) => (surelySent(a.words, now.filter((s) => s.board === a.board && !a.seen.has(s.key)), a.today, a.decision) ? null : [...now.filter((s) => s.key !== a.instead?.key), mark]));
  } catch (e) {
    return { is: "failed", why: `It was not sent, because Notes could not check first. ${why(e)}` };
  }
  if (!all) return { is: "there" };
  a.seen.add(key);
  let failed: unknown, asking = false;
  try {
    const r = await deps.call(CREATE, a.input, (now) => { asking = now; a.waiting?.(now); }, a.signal);
    const id = r.status === "ok" ? rec(rec(r.output).task).id : undefined;
    if (typeof id === "string" && ID.test(id)) {
      // Not written down: the mark stays, and the next opening finds the task by its title.
      await settleSent(deps, a.noteId, key, id).catch(() => undefined);
      return { is: "added", id, title };
    }
    failed = r.status === "denied" ? r.error : r.status === "ok" ? new Error("Board answered something Notes cannot read.") : { code: "request_expired" };
  } catch (e) { failed = e; }
  const drop = () => settleSent(deps, a.noteId, key, null).catch(() => undefined);
  if (asking && a.signal?.aborted) { await drop(); return { is: "failed", why: "You stopped before it was allowed." }; }
  if (REFUSED.has(String(rec(failed).code))) { await drop(); return { is: "failed", why: why(failed) }; }
  try {
    const found = arrived(mark, await look(deps, title), taken(all.filter((s) => s.board === a.board)));
    if (found) { await settleSent(deps, a.noteId, key, found.id).catch(() => undefined); return { is: "added", id: found.id, title }; }
    // Board itself said no, and the task is not there. After a lost answer it may still be on its way.
    if (rec(failed).code === "worker_error") { await drop(); return { is: "failed", why: why(failed) }; }
  } catch { /* the board cannot be read either */ }
  return { is: "failed", why: `${why(failed)} It may not have been added. Notes looks on Board before it sends it again.`, unsure: mark };
}

/** The board's tasks, wherever one with this title would be. */
async function look(deps: BoardDeps, title: string): Promise<BoardTask[]> {
  const all = await readTasks(deps);
  return all.whole ? all.tasks : [...all.tasks, ...(await readTasks(deps, title)).tasks];
}

const newKey = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

/** Tasks that were taken back: their lines are offered again. */
export const forgetSent = (deps: BoardDeps, noteId: string, ids: readonly string[]): Promise<unknown> =>
  changeSent(deps, noteId, (all) => all.filter((s) => !s.id || !ids.includes(s.id)));
