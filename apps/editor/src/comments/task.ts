// Comments on a line (Labs, `labsComments`): one comment becomes one task on the Board, and everyone sees that it did. The same
// steps as Creative's cards (apps/creative/src/cardTasks.ts): the comment's place for a task is taken first, and only if nobody else
// has it, then the task is made, then the place names it. A place that was taken and never finished is free again after a while; the
// Board is then asked whether that task was made after all.
import { type CollabScope, mini } from "@mini/sdk";
import { itemLink } from "@mini/types/itemLink";
import { capabilities } from "../../manifest.json";
import { basename } from "../paths";
import type { Named } from "./mentions";
import { type Author, type Entry, drawn, linesWords, linkKey, nameOf, type TaskOf, type TaskValue, taskKey, type Thread } from "./model";
import { ONLY_SUGGESTED } from "./suggest";

const EDITOR_APP = "dev.mini.editor", BOARD_APP = "dev.mini.teamboard";
const LIST_TASKS = "teamboard.tasks.list.v1", CREATE_TASK = "teamboard.task.create.v1", LIST_PEOPLE = "teamboard.project.people.v1";
/** What the Board takes. */
export const TITLE_MAX = 200;
const LIST_MAX = 500, READ_MS = 15_000;
/** How long a comment stays taken by someone whose task never came (they closed Mini in the middle of it). */
export const MAKING_MS = 120_000;
/** Shorter than that, so a task that waits for an approval is given up before someone else may start. */
const CREATE_MS = MAKING_MS - 30_000;

/** The Editor may open another app's view only with the permission for it; until it asks for that, a task is reached by its link. */
export const MAY_OPEN = capabilities.some((c: { id: string }) => c.id === "shell.views");

// ---------------------------------------------------------------- words

const oneLine = (s: string): string => drawn(s).replace(/\s+/g, " ").trim();
const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…` : s);

/** The first line of the comment, or what a suggestion without words asks for. */
export function titleOf(t: Thread): string {
  const line = oneLine(t.first?.text.trim().split("\n", 1)[0] ?? "");
  return cut(line && line !== ONLY_SUGGESTED ? line : `Look at the ${t.suggest === null ? "comment on" : "change suggested in"} ${drawn(basename(t.path))}`, TITLE_MAX);
}
/** The task's description: the file and the line, the lines only when the person chose to, and the way back at its end. */
export function notesFor(t: Thread, line: number | null, withLines: boolean, link: string | null): string {
  const at = line ?? t.anchor.line, where = linesWords(at, at + t.anchor.to - t.anchor.line).toLowerCase();
  return [`From a comment on ${drawn(t.path)}, ${where}.`, withLines ? `${drawn(t.anchor.quote)}${t.anchor.cut ? "…" : ""}` : "", link ? `Open the comment: ${link}` : ""].filter(Boolean).join("\n\n");
}

/** The Portal's own id: an account's or an organization's in front of it means nothing on another computer. */
const portalId = (id: string): string => id.slice(Math.max(id.lastIndexOf(":"), id.lastIndexOf("/")) + 1);
const linkTo = (scope: CollabScope, app: string, key: string): string | null => itemLink({ app, key, workspace: portalId(scope.workspaceId), ...(scope.projectId ? { project: portalId(scope.projectId) } : {}) });
export const commentLink = (scope: CollabScope, thread: string): string | null => linkTo(scope, EDITOR_APP, linkKey(thread));
export const taskLink = (scope: CollabScope, task: string): string | null => linkTo(scope, BOARD_APP, `task:${task}`);

// ---------------------------------------------------------------- making one

export const abandoned = (t: Pick<TaskOf, "state" | "at">, now: number): boolean => t.state === "making" && now - t.at >= MAKING_MS;

export interface BoardTask { id: string; title: string; done: boolean }
export interface BoardRead { tasks: ReadonlyMap<string, BoardTask> }
export interface NewTask { title: string; notes: string; assignee?: string }
export interface TaskRoom {
  readonly status: string;
  get(id: string): (Entry & { seq: number }) | undefined;
  entries(): readonly Entry[];
  update(id: string, value: TaskValue, o?: { ifSeq?: number }): Promise<Entry & { seq: number }>;
  remove(id: string, o?: { ifSeq?: number }): Promise<unknown>;
}
export interface MakeTask { room: TaskRoom; thread: string; by: Author; input: NewTask; read(): Promise<BoardRead>; create(input: NewTask): Promise<unknown>; /** The person is still where they pressed, and the comment is there. */ current(): boolean; now?: () => number }
export type Outcome = { is: "made"; task: string } | { is: "taken" } | { is: "gone" } | { is: "refused"; why: string };

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const codeOf = (e: unknown): string => str(rec(e)?.collabCode) || str(rec(e)?.code);
const refused = (why: string): Outcome => ({ is: "refused", why });
const OFFLINE = "You are offline, so no task was made. Try again when you are back online.";
const NOT_MADE = "No task was made. Try again in a moment.";
const LOOK = "Mini could not confirm the task. Look on the Board before you try again.";
/** Failures after which the task may be there all the same: only the answer was lost. */
const UNSURE = new Set(["", "timeout", "network_error", "upstream_error"]);
const taskIn = (e: Entry | undefined): TaskValue | null => { const v = e?.value as TaskValue | undefined; return v?.t === "task" ? v : null; };

export async function makeTask(o: MakeTask): Promise<Outcome> {
  const { room } = o, now = o.now ?? Date.now, key = taskKey(o.thread), title = cut(oneLine(o.input.title), TITLE_MAX);
  if (!title) return refused("Give the task a title.");
  if (room.status !== "live") return refused(OFFLINE);
  const before = room.get(key), was = taskIn(before);
  if (was && !(was.state === "making" && before && abandoned({ state: was.state, at: before.at }, now()))) return { is: "taken" };
  const board = await o.read().catch(() => null);
  if (!o.current()) return { is: "gone" };
  if (!board) return refused("The Board could not be read, so no task was made. Try again in a moment.");

  const base = { t: "task" as const, on: o.thread, title, by: { id: o.by.id, name: o.by.name }, at: now() };
  let place: Entry & { seq: number };
  try { place = await room.update(key, { ...base, state: "making" }, { ifSeq: before?.seq ?? 0 }); }
  catch (e) { return codeOf(e) === "collab_conflict" ? { is: "taken" } : codeOf(e) === "collab_closed" ? { is: "gone" } : refused(NOT_MADE); }
  const giveUp = () => room.remove(key, { ifSeq: place.seq }).catch(() => { /* free again after MAKING_MS */ });
  // Kept on this device only: nobody else knows yet, so two people could both go on.
  if (place.pending) { await room.remove(key, { ifSeq: before?.seq ?? 0 }).catch(() => {}); return refused(OFFLINE); }
  if (!o.current()) { await giveUp(); return { is: "gone" }; }

  /** A task under these words that no other comment has. `old`: and that was not there at that reading. */
  const find = (read: BoardRead | null, words: string, old?: BoardRead): string | undefined => {
    const linked = new Set(room.entries().flatMap((e) => (e.id === key ? [] : taskIn(e)?.task ?? [])));
    return [...(read?.tasks.values() ?? [])].find((t) => !t.done && oneLine(t.title).toLowerCase() === words.toLowerCase() && !linked.has(t.id) && !old?.tasks.has(t.id))?.id;
  };
  // Someone's Mini closed in the middle of this: their task may be there.
  let task = was ? find(board, oneLine(was.title)) : undefined;
  if (!task) {
    let failed: unknown;
    try { task = str(rec(rec(await o.create({ ...o.input, title }))?.task)?.id) || undefined; } catch (e) { failed = e; }
    if (!task) {
      // The answer can be lost, or be an error from after the task was stored, so the Board has the last word.
      const after = await o.read().catch(() => null);
      task = find(after, title, board);
      if (!task) {
        // Not known: the place stays taken for its two minutes, so nobody makes a second one straight away.
        if (failed === undefined || !after || UNSURE.has(codeOf(failed))) return refused(LOOK);
        await giveUp();
        return refused(codeOf(failed) === "forbidden" ? "You can't add tasks to this Board." : NOT_MADE);
      }
    }
  }
  try { await room.update(key, { ...base, state: "made", task }, { ifSeq: place.seq }); }
  catch (e) {
    const theirs = taskIn(room.get(key));
    if (theirs?.state === "made" && theirs.task) return { is: "made", task: theirs.task };
    return codeOf(e) === "collab_closed" ? { is: "gone" } : refused("The task is on the Board, but the comment could not be linked to it. Look on the Board before you make another.");
  }
  return { is: "made", task };
}

// ---------------------------------------------------------------- the Board app

/** Whose Board: a switch of workspace in between cannot send a call to another one. */
const inPlace = (s: CollabScope) => (s.account ? { context: { account: s.account, ...(s.orgId ? { org: s.orgId } : {}), workspace: s.workspaceId, ...(s.projectId ? { project: s.projectId } : {}) } } : {});

/** Whether the Board app is here and makes tasks; null when that could not be asked. */
export async function boardHere(): Promise<boolean | null> {
  try {
    const list = rec(await mini.cap<unknown>("actions.invoke", "list", {}))?.actions, ids = new Set(Array.isArray(list) ? list.map((a) => str(rec(a)?.id)) : []);
    return ids.has(LIST_TASKS) && ids.has(CREATE_TASK);
  } catch { return null; }
}
/** What `teamboard.tasks.list.v1` answered, or null when it is not a list of tasks. */
export function readBoard(answer: unknown): BoardRead | null {
  const r = rec(answer), board = rec(r?.board);
  if (!r || !board || !Array.isArray(r.tasks) || !Array.isArray(board.columns)) return null;
  const columns = board.columns.flatMap((c) => str(rec(c)?.id) || []), done = str(board.doneColumn) || (columns.length > 1 ? columns.at(-1) : "");
  const tasks = r.tasks.flatMap((x): [string, BoardTask][] => { const t = rec(x), id = str(t?.id); return t && id ? [[id, { id, title: str(t.title), done: !!done && str(t.columnId) === done }]] : []; });
  return { tasks: new Map(tasks) };
}
export async function boardNow(scope: CollabScope): Promise<BoardRead> {
  const read = readBoard(await mini.call<unknown>(LIST_TASKS, { limit: LIST_MAX }, { ...inPlace(scope), timeoutMs: READ_MS }));
  if (!read) throw new Error("not a list of tasks");
  return read;
}
export const createOn = (scope: CollabScope) => (input: NewTask): Promise<unknown> => mini.call(CREATE_TASK, { ...input }, { ...inPlace(scope), timeoutMs: CREATE_MS });

export interface Member extends Named { email?: string }
/** The people of the workspace or project, as the Portal lists them, through the Board app: the Editor cannot ask the Portal itself. */
export async function membersOf(scope: CollabScope): Promise<Member[]> {
  const list = rec(await mini.call<unknown>(LIST_PEOPLE, {}, { ...inPlace(scope), timeoutMs: READ_MS }))?.people;
  if (!Array.isArray(list)) throw new Error("no list of people");
  return list.flatMap((x): Member[] => { const p = rec(x), id = str(p?.id), name = str(p?.name), email = str(p?.email); return id && id.length <= 256 && name ? [{ id, name: nameOf({ name }), ...(email ? { email } : {}) }] : []; });
}
/** Me first, then by name. Two people of one name are told apart by their address. */
export function whoOptions(people: readonly Member[], me: string): { value: string; label: string }[] {
  const twice = (p: Member) => people.some((x) => x.id !== p.id && x.name === p.name);
  return [{ value: "", label: "No one yet" }, ...[...people].sort((a, b) => Number(b.id === me) - Number(a.id === me) || a.name.localeCompare(b.name)).map((p) => ({ value: p.id, label: `${p.name}${p.id === me ? " (you)" : ""}${twice(p) && p.email ? `, ${p.email}` : ""}` }))];
}
/** Opens the task on the Board; false when it could not be. */
export function openTask(task: string): boolean {
  try { mini.ui.openView({ app: BOARD_APP, view: "main", params: { task } }); return true; } catch { return false; }
}
