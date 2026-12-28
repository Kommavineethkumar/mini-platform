// Tasks made from what is on the board. A sticky, any shape with words, or a frame can become one task on the team's Board, and
// everyone on the board then sees where that task stands (TaskMark.tsx). The task itself lives on the Board and is never copied
// here: this file keeps which shape became which task, and reads the Board for the rest.
//
// The links are in their own shared room, keyed by board and shape, not in the shape: a copy of a sticky is a new thought, not a
// second sight of the same task, and an older Canvas does not lose the link when it writes the shape.
//
// Once only, as Check-ins makes a task from a blocker (apps/checkin/src/blockerTask.ts): the shape's place in the room is taken
// first, and only if nobody else has it, then the task is made, then the place names it. A place that was taken and never
// finished is free again after a while; the Board is then asked whether that task was made after all.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini, type CollabEntry } from "@mini/sdk";
import type { CollabScope } from "@mini/types";
import { cardOf } from "./cards";
import { isBox, textOf, type Shape, type ShapeId } from "./model";
import { thingOf } from "./things";
import { isTeamBoard } from "./teamBoards";

export const TASKS_ROOM = "canvas-tasks";
export const BOARD_APP = "dev.mini.teamboard";
export const LIST_TASKS = "teamboard.tasks.list.v1", CREATE_TASK = "teamboard.task.create.v1", UPDATE_TASK = "teamboard.task.update.v1", LIST_PEOPLE = "teamboard.project.people.v1";
/** The most the Board lists at once. A task that is missing from a full list may still be there. */
export const LIST_MAX = 500;
export const TITLE_MAX = 200, NOTES_MAX = 4000;

// ------------------------------------------------------------------ the links

export type LinkValue = { kind: "task"; shape: string; title: string; /** Who made it, as they were called then. */ name: string } & ({ state: "making" } | { state: "made"; task: string });
export type LinkEntry = Pick<CollabEntry<LinkValue>, "id" | "value" | "seq" | "by" | "at" | "pending">;

/** The team's own board. A copy board on one device has no room of links. */
const TEAM_BOARD = "canvas";
export const linkKey = (shape: string): string => `${TEAM_BOARD}:${shape}`;
const text = (v: unknown, max: number, min = 1): v is string => typeof v === "string" && v.trim().length >= min && v.length <= max;

/** Why a value cannot be kept, or null: what does not fit is refused on the way out and left out on the way in. */
export function linkProblem(id: string, value: unknown): string | null {
  const v = value as Partial<Record<string, unknown>> | null;
  if (!v || typeof v !== "object" || v.kind !== "task" || !text(v.shape, 64) || id !== linkKey(v.shape)) return "not a task link";
  if (!text(v.title, TITLE_MAX) || !text(v.name, 80, 0)) return "a task link needs its title";
  return v.state === "making" || (v.state === "made" && text(v.task, 200)) ? null : "a task link needs its task";
}

/** How long a shape stays taken by someone whose task never came (they closed Mini in the middle of it). */
export const MAKING_MS = 2 * 60_000;
export const abandoned = (e: Pick<LinkEntry, "value" | "at">, now: number): boolean => e.value.state === "making" && now - e.at >= MAKING_MS;

export type ShapeTask = { shape: ShapeId; title: string; name: string; mine: boolean } & ({ state: "making" } | { state: "made"; task: string });
export function linksOf(entries: readonly LinkEntry[], me: string, now: number): Map<ShapeId, ShapeTask> {
  const out = new Map<ShapeId, ShapeTask>();
  for (const e of entries) {
    if (abandoned(e, now)) continue;
    const v = e.value, shape = v.shape as ShapeId, base = { shape, title: v.title, name: v.name.trim() || "Someone", mine: e.by === me };
    out.set(shape, v.state === "made" ? { ...base, state: "made", task: v.task } : { ...base, state: "making" });
  }
  return out;
}

// ------------------------------------------------------------------ what a shape says

const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();
/** Never ends in half a character. */
const cut = (s: string, max: number): string => s.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");

/** Whether a task can come from this shape: a frame, or anything with a box that has words of its own. A card of another app's thing (things.ts) has none. */
export const canBeTask = (s: Shape | undefined): boolean => isBox(s) && !thingOf(s, false) && (s.kind === "frame" || !!oneLine(textOf(s) ?? "") || !!cardOf(s));

/** The first line is the task, and what follows, or did not fit, its notes. */
export const taskWords = (s: Shape | undefined): { title: string; notes: string } => wordsAsTask(cardOf(s)?.title ?? (s ? textOf(s) : "") ?? "");
export function wordsAsTask(text: string): { title: string; notes: string } {
  const lines = text.split("\n"), first = lines.findIndex((l) => oneLine(l));
  if (first < 0) return { title: "", notes: "" };
  const line = oneLine(lines[first] ?? ""), long = line.length > TITLE_MAX;
  const rest = lines.slice(first + 1).join("\n").trim();
  return {
    title: long ? `${cut(line, TITLE_MAX - 1).trimEnd()}…` : line,
    notes: cut([long ? line : "", rest].filter(Boolean).join("\n\n"), NOTES_MAX),
  };
}

/** A task of a comment (feedback.ts) is kept as one of a shape is, under the comment's own id, which no shape has. A Canvas that does not know of these finds no such shape and shows nothing of it. */
export const isThreadLink = (id: string): boolean => /^t:[a-z0-9]{8,32}$/.test(id);
/** What a comment gives its task: its words, and where they were said. */
export function threadWords(text: string, who: string, frame: string): { title: string; notes: string } {
  const { title, notes } = wordsAsTask(text), from = `From ${who}’s comment on “${cut(oneLine(frame), 120)}”.`;
  return { title, notes: cut([notes, from].filter(Boolean).join("\n\n"), NOTES_MAX) };
}

// ------------------------------------------------------------------ what the Board says

export interface TaskState { id: string; title: string; /** The column's own name. */ column: string; done: boolean; holder?: string; /** `YYYY-MM-DD`. */ due?: string }
/** One look at the Board. `whole`: it listed every task it has. `asked`: the tasks somebody wanted to know of when it was read. */
export interface BoardRead { tasks: ReadonlyMap<string, TaskState>; whole: boolean; asked: ReadonlySet<string> }

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** Who has it, as the Board's list says: a name, `agent:<name>`, or a bot's address, which nobody reads. */
function holderOf(assignee: unknown): string | undefined {
  const a = str(assignee);
  return !a ? undefined : a.startsWith("bot:") ? "A bot" : a.startsWith("agent:") ? str(a.slice(6)) || "An agent" : a;
}

/** What `teamboard.tasks.list.v1` answered, or null when it is not a list of tasks. */
export function readBoard(answer: unknown, asked: Iterable<string> = []): BoardRead | null {
  const r = rec(answer), board = rec(r?.board);
  if (!r || !board || !Array.isArray(r.tasks) || !Array.isArray(board.columns)) return null;
  const columns = board.columns.flatMap((c) => { const o = rec(c); return o && str(o.id) ? [{ id: str(o.id), name: str(o.name) }] : []; });
  // A board says which column is done, or the last one is; a board with a single column has none.
  const done = str(board.doneColumn) || (columns.length > 1 ? columns[columns.length - 1]?.id : undefined);
  const tasks = new Map<string, TaskState>();
  for (const x of r.tasks) {
    const t = rec(x), id = str(t?.id);
    if (!t || !id) continue;
    const column = columns.find((c) => (str(t.columnId) ? c.id === str(t.columnId) : c.name === str(t.column))), holder = holderOf(t.assignee), due = str(t.due);
    tasks.set(id, { id, title: str(t.title), column: column?.name || str(t.column), done: !!column && column.id === done, ...(holder ? { holder } : {}), ...(due ? { due } : {}) });
  }
  return { tasks, whole: r.tasks.length < LIST_MAX, asked: new Set(asked) };
}

/** Where one task stands: known, gone from the Board for certain, or not known, which says nothing about the task. */
export type Standing = { is: "known"; state: TaskState } | { is: "gone" } | { is: "unknown" };
export function standing(read: BoardRead | null, task: string): Standing {
  const state = read?.tasks.get(task);
  if (state) return { is: "known", state };
  // A task made after the Board was read is missing from that reading and not from the Board.
  return read?.whole && read.asked.has(task) ? { is: "gone" } : { is: "unknown" };
}

/** "Ben · Doing", "To do" when nobody has it, "Done", or "Task" when where it stands is not known. */
export const standingWords = (s: Standing): string =>
  s.is !== "known" ? "Task" : s.state.done ? "Done" : [s.state.holder, s.state.column].filter(Boolean).join(" · ") || "Task";
/** The same as a sentence, for the button's name. */
export function standingSentence(s: Standing): string {
  if (s.is !== "known") return "";
  const { done, holder, column } = s.state;
  return done ? "Done." : holder ? `${holder} has it${column ? `, in ${column}` : ""}.` : column ? `Nobody has it yet, in ${column}.` : "";
}

// ------------------------------------------------------------------ making one

export interface NewTask { title: string; notes?: string; assignee?: string; due?: string }
/** The way back from a task to its shape: what `teamboard.task.create.v1` takes as `work` and shows on the task, with Open. */
export interface TaskWork { from: "canvas"; title: string; back: { go: ShapeId; /** Another of the team's boards, by its room; without it the first one. */ board?: string } }
const WORK_TITLE_MAX = 120;
export const madeFrom = (board: string | undefined, shape: ShapeId, room?: string): TaskWork => {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the Board refuses a title with one
  const title = oneLine(`From the canvas ${board ?? ""}`.replace(/[\u0000-\u001f\u007f-\u009f]/g, " "));
  return { from: "canvas", title: title.length > WORK_TITLE_MAX ? `${cut(title, WORK_TITLE_MAX - 1).trimEnd()}…` : title, back: { go: shape, ...(isTeamBoard(room) ? { board: room } : {}) } };
};
export interface LinkRoom {
  readonly status: string;
  get(id: string): LinkEntry | undefined;
  entries(): readonly LinkEntry[];
  update(id: string, value: LinkValue, o?: { ifSeq?: number }): Promise<LinkEntry>;
  remove(id: string, o?: { ifSeq?: number }): Promise<void>;
}
export interface MakeShapeTask {
  room: LinkRoom; shape: ShapeId; name: string; input: NewTask;
  /** The Board as it is now. */
  read(): Promise<BoardRead>;
  create(input: NewTask): Promise<unknown>;
  /** This is still the board the person pressed on. */
  current(): boolean;
  now?: () => number;
}
export type Outcome =
  /** `found`: a task that was made before, without anyone hearing of it, was on the Board. */
  | { is: "made"; task: string; found: boolean }
  /** Someone else has it: the room says who, or which task it is. */
  | { is: "taken" }
  | { is: "gone" }
  | { is: "refused"; why: string };

const refused = (why: string): Outcome => ({ is: "refused", why });
const OFFLINE = "You are offline, so no task was made. Try again when you are back online.";
/** Failures after which the task may be there all the same: only the answer was lost. */
export const UNSURE = new Set(["timeout", "network_error", "upstream_error"]);
export const codeOf = (e: unknown): string => String((e as { collabCode?: unknown; code?: unknown } | null)?.collabCode ?? (e as { code?: unknown } | null)?.code ?? "");
const sentence = (e: unknown): string => { const s = oneLine(e instanceof Error ? e.message : String(e)); return !s ? "" : /[.?!]$/.test(s) ? s : `${s}.`; };
const sameWords = (a: string, b: string): boolean => oneLine(a).toLowerCase() === oneLine(b).toLowerCase();

export async function makeShapeTask(o: MakeShapeTask): Promise<Outcome> {
  const { room, shape, input } = o, now = o.now ?? Date.now, key = linkKey(shape), title = cut(oneLine(input.title), TITLE_MAX);
  if (room.status !== "live") return refused(OFFLINE);
  const before = room.get(key);
  if (before?.value.state === "making" && !abandoned(before, now())) return { is: "taken" };
  const board = await o.read().catch(() => null);
  if (!o.current()) return { is: "gone" };
  // It has a task, unless the Board no longer has that one.
  if (before?.value.state === "made" && !(board?.whole && !board.tasks.has(before.value.task))) return { is: "taken" };

  const base = { kind: "task" as const, shape, title, name: cut(oneLine(o.name), 80) };
  let place: LinkEntry;
  try { place = await room.update(key, { ...base, state: "making" }, { ifSeq: before?.seq ?? 0 }); }
  catch (e) {
    if (codeOf(e) === "collab_conflict") return { is: "taken" };
    return refused(codeOf(e) === "collab_too_large" ? "This board keeps as many task links as it can, so no task was made. Add it on the Board instead." : `No task was made. ${sentence(e)}`);
  }
  const giveUp = () => room.remove(key, { ifSeq: place.seq }).catch(() => { /* free again after MAKING_MS */ });
  // Kept on this device only: nobody else knows yet, so two people could both go on.
  if (place.pending) { await room.remove(key, { ifSeq: before?.seq ?? 0 }).catch(() => {}); return refused(OFFLINE); }
  if (!o.current()) { await giveUp(); return { is: "gone" }; }

  /** A task on the Board under these words that no other shape has. */
  const find = (read: BoardRead | null, words: string, old?: BoardRead): string | undefined => {
    const linked = new Set(room.entries().flatMap((e) => (e.id !== key && e.value.state === "made" ? [e.value.task] : [])));
    return [...(read?.tasks.values() ?? [])].find((t) => !t.done && sameWords(t.title, words) && !linked.has(t.id) && !old?.tasks.has(t.id))?.id;
  };
  // Someone's Mini closed in the middle of this: their task may be there.
  let task = before?.value.state === "making" ? find(board, before.value.title) : undefined;
  const found = !!task;
  if (!task) {
    let failed: unknown;
    try { task = str(rec(rec(await o.create({ ...input, title }))?.task)?.id) || undefined; } catch (e) { failed = e; }
    if (!task) {
      // The answer can be lost, or be an error from after the task was stored, so the Board has the last word: one that was
      // not there before is this one.
      const after = await o.read().catch(() => null);
      task = board ? find(after, title, board) : undefined;
      if (!task) {
        await giveUp();
        return refused(failed === undefined || !after || !board || UNSURE.has(codeOf(failed)) ? "Mini could not confirm the task. Look on the Board before you try again." : `No task was made. ${sentence(failed)}`);
      }
    }
  }
  try { await room.update(key, { ...base, state: "made", task }, { ifSeq: place.seq }); }
  catch (e) {
    const theirs = room.get(key)?.value;
    if (theirs?.state === "made") return { is: "made", task: theirs.task, found };
    if (codeOf(e) === "collab_closed") return { is: "gone" };
    return refused("The task is on the Board, but its mark could not be saved here. Try again in a few minutes to show it.");
  }
  return { is: "made", task, found };
}

// ------------------------------------------------------------------ the host

/** Where the Board is that the tasks are on: the board's own workspace, or its project. */
export interface TaskPlace { account?: string; org?: string; workspace: string; project?: string }
export const taskPlace = (scope: CollabScope | undefined): TaskPlace | undefined => (!scope || scope.kind === "personal" || !scope.account ? undefined : {
  account: scope.account, ...(scope.orgId ? { org: scope.orgId } : {}), workspace: scope.workspaceId, ...(scope.projectId ? { project: scope.projectId } : {}),
});
export const samePlace = (a: TaskPlace, b: Partial<TaskPlace> | null): boolean => !!b && a.account === b.account && a.org === b.org && a.workspace === b.workspace && a.project === b.project;
export const contextNow = (): Partial<TaskPlace> | null => { try { return mini.context as Partial<TaskPlace>; } catch { return null; /* not hosted yet */ } };

/** Opens the task on its Board: the one at `place`, or where Canvas is now. Says why when it could not, else null. */
export function openTask(place: TaskPlace | undefined, task: string): string | null {
  try { mini.ui.openView({ app: BOARD_APP, view: "main", params: { task }, ...(!place || samePlace(place, contextNow()) ? {} : { context: { ...place } }) }); return null; }
  catch (e) { return `The Board could not be opened. ${sentence(e)}`; }
}

export const READ_MS = 15_000;
export async function boardNow(place: TaskPlace, asked: Iterable<string> = []): Promise<BoardRead> {
  const read = readBoard(await mini.call<unknown>(LIST_TASKS, { limit: LIST_MAX }, { context: { ...place }, timeoutMs: READ_MS }), asked);
  if (!read) throw new Error("The Board answered something Canvas cannot read.");
  return read;
}

/** The actions installed apps offer, or null when that cannot be told. */
export async function offered(): Promise<ReadonlySet<string> | null> {
  try {
    const list = rec(await mini.cap<unknown>("actions.invoke", "list", {}))?.actions;
    return Array.isArray(list) ? new Set(list.map((a) => str(rec(a)?.id))) : null;
  } catch { return null; }
}

export interface BoardReads {
  /** The Board app is installed here and answers. */
  installed: boolean;
  /** A look that asked for this task has ended, whatever came of it. Before that a mark would only flicker. */
  tried(task: string): boolean;
  read: BoardRead | null;
  /** Look again now, when the person asks. */
  again(): void;
}
/** A list of tasks that is on screen (`watch`) looks again this often: a teammate may finish one while somebody reads it. */
export const WATCH_MS = 30_000;
/** Coming back to the board twice in this time reads once. */
export const AGAIN_MS = 3000;
/** Answers that say this person may not read the Board (any more): what it said before is not shown either. */
export const REFUSED = new Set(["forbidden", "not_found", "unauthenticated", "capability_not_granted"]);
export const onScreen = (): boolean => { try { return (mini as { visible?: boolean }).visible !== false && !(typeof document !== "undefined" && document.hidden); } catch { return true; } };

/** Runs `back` when the person comes back to this view: it is shown again, or its window has the keyboard. Returns what stops it. */
export function whenBack(back: () => void): () => void {
  let first = true, off = () => {};
  try { off = (mini as Partial<typeof mini>).onActive?.((active) => { if (active && !first) back(); first = false; }) ?? off; } catch { /* not hosted yet */ }
  window.addEventListener("focus", back);
  return () => { off(); window.removeEventListener("focus", back); };
}

/**
 * Where these tasks stand on the Board at `place`: read once for all of them when it opens, when there is one it has not read
 * yet, when the person comes back to this view, and, with `watch`, every WATCH_MS while it is on screen. Nothing is read while nobody can see it, or while there is no task to show.
 */
export function useBoardReads(place: TaskPlace | undefined, tasks: readonly string[], watch = false): BoardReads {
  const here = place ? JSON.stringify([place.account, place.org, place.workspace, place.project]) : "";
  const want = [...new Set(tasks)].sort().join(" ");
  const [state, setState] = useState<{ here: string; installed: boolean; tried: ReadonlySet<string>; read: BoardRead | null }>({ here: "", installed: false, tried: new Set(), read: null });
  const now = useRef({ here, place, want });
  now.current = { here, place, want };
  const self = useMemo(() => {
    let alive = true, busy = false, again: "new" | "asked" | null = null, at = 0, last: { here: string; asked: Set<string> } | null = null;
    const load = async (why: "new" | "back" | "asked"): Promise<void> => {
      const { here: from, place: where, want: names } = now.current;
      if (!alive || !where || !onScreen()) return;
      const ids = names ? names.split(" ") : [], known = last?.here === from && ids.every((id) => last?.asked.has(id));
      if (why === "new" ? known : why === "back" && known && Date.now() - at < AGAIN_MS) return;
      if (busy) { if (why !== "back" && again !== "asked") again = why; return; }
      busy = true;
      at = Date.now();
      last = { here: from, asked: new Set(ids) };
      const actions = await offered(), can = actions?.has(LIST_TASKS) === true;
      let read: BoardRead | null | undefined;
      if (can && ids.length) read = await boardNow(where, ids).catch((e) => (REFUSED.has(codeOf(e)) ? null : undefined));
      busy = false;
      if (!alive) return;
      if (now.current.here === from) setState((was) => {
        const old = was.here === from ? was : null;
        // An answer that did not come says nothing: what was read before stays.
        return { here: from, installed: actions ? can : old?.installed ?? false, tried: new Set(ids), read: read === undefined ? old?.read ?? null : read };
      });
      if (again) { const next = again; again = null; void load(next); }
    };
    return { load, start: () => { alive = true; }, stop: () => { alive = false; } };
  }, []);
  useEffect(() => { self.start(); return self.stop; }, [self]);
  useEffect(() => { void self.load("new"); }, [self, here, want]);
  useEffect(() => {
    if (!watch || !want) return;
    const timer = setInterval(() => { void self.load("back"); }, WATCH_MS);
    return () => clearInterval(timer);
  }, [self, watch, !want]);
  useEffect(() => whenBack(() => { void self.load("back"); }), [self]);
  const mine = state.here === here ? state : null;
  return { installed: mine?.installed ?? false, tried: (task) => mine?.tried.has(task) === true, read: mine?.read ?? null, again: () => { void self.load("asked"); } };
}
