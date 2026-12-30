// A card becomes one task on the Board, and everyone in the session then sees where that task stands (CardTask.tsx). It follows
// Canvas's tasks from shapes (apps/canvas/src/boardTasks.ts); here the links stand in the session's own room (cardTaskItems.ts), and it
// works on this device's own Board too, in a personal workspace.
//
// Once only: the card's place in the room is taken first, and only if nobody else has it, then the task is made, then the place
// names it. A place that was taken and never finished is free again after a while; the Board is then asked whether that task was
// made after all. Action items (Labs, actionItems.ts) go the same way; one sent before they did kept its own task, and that is its
// card's task too.
//
// A card that was made from a Board task (cardSource.ts) has that task from the start: `tasksOf` reads it off the card, so nobody makes a
// second one, and everything that asks for a card's task needs to know of no difference.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { CollabScope } from "@mini/types";
import { actionId } from "./actionItems";
import { sourceTask } from "./cardSource";
import { cardTaskId, TASK_TITLE_MAX, type CardTask, type CardTaskHere, type MadeCardTask } from "./cardTaskItems";
import { cut } from "./cut";
import type { Item, Person } from "./model";
import { roomNow } from "./roomClock";
import { dayOf, dueLong, dueWords, isDay } from "./whoWhen";

export const BOARD_APP = "dev.mini.teamboard";
export const LIST_TASKS = "teamboard.tasks.list.v1", CREATE_TASK = "teamboard.task.create.v1", UPDATE_TASK = "teamboard.task.update.v1", LIST_PEOPLE = "teamboard.project.people.v1";
/** The most the Board lists at once. A task that is missing from a full list may still be there. */
export const LIST_MAX = 500;
export const NOTES_MAX = 4000;
/** How long a card stays taken by someone whose task never came (they closed Mini in the middle of it). */
export const MAKING_MS = 2 * 60_000;
/** Shorter than that, so a task that waits for an approval is given up before someone else may start. */
export const CREATE_MS = MAKING_MS - 30_000;
const READ_MS = 15_000;

// ------------------------------------------------------------------ the links

export interface TaskEntry { id: string; value: Item; seq: number; at: number; pending?: boolean }
type Kept = TaskEntry & { value: CardTask };
const isKept = (e: TaskEntry | undefined): e is Kept => e?.value.t === "task";
export const abandoned = (e: { value: CardTask; at: number }, now: number): boolean => e.value.state === "making" && now - e.at >= MAKING_MS;

/** The tasks that action items were sent as before a card had one task, by card: each as the card's task it is. */
export function sentOf(entries: readonly TaskEntry[]): Map<string, MadeCardTask> {
  const sent = entries.flatMap(({ id, value: v }) => (v.t === "todo" && v.task && id === actionId(v.card) ? [{ card: v.card, task: v.task }] : []));
  if (!sent.length) return new Map();
  const cards = new Map(entries.flatMap((e) => (e.value.t === "card" ? [[e.id, e.value.text] as const] : [])));
  return new Map(sent.flatMap(({ card, task }) => {
    const text = cards.get(card);
    return text === undefined ? [] : [[card, { t: "task" as const, card, title: cardTaskWords(text, "").title || "Task", by: task.by, at: task.at, state: "made" as const, task: task.id }]];
  }));
}
/** Whoever put a card on the board without a name. Said nowhere: a task a card came from is not somebody's here (`takenWords`). */
const NOBODY: Person = { id: "", name: "Someone" };
/** Each card's task, by card, without places that were taken and never finished, and without cards that are gone: the one made from it,
 *  else the one its action item was sent as, else the one the card was made from. */
export function tasksOf(entries: readonly TaskEntry[], now: number): Map<string, CardTaskHere> {
  const tasks = new Map<string, CardTaskHere>(), cards = new Set<string>();
  for (const { id, value: c } of entries) {
    if (c.t !== "card") continue;
    cards.add(id);
    const s = sourceTask(c);
    if (s) tasks.set(id, { t: "task", card: id, title: s.title ?? cardTaskWords(c.text, "").title, by: c.by ?? NOBODY, at: c.at, state: "made", task: s.task, from: true });
  }
  for (const [card, task] of sentOf(entries)) tasks.set(card, task);
  for (const e of entries) {
    if (!isKept(e) || abandoned(e, now) || !cards.has(e.value.card)) continue;
    const own = tasks.get(e.value.card), same = own?.state === "made" && e.value.state === "made" && own.task === e.value.task;
    tasks.set(e.value.card, same ? { ...e.value, from: true } : e.value);
  }
  return tasks;
}
/** When the next taken place is free again; null when none is taken. */
export function nextFree(entries: readonly TaskEntry[], now: number): number | null {
  const at = entries.filter(isKept).flatMap((e) => (e.value.state === "making" && !abandoned(e, now) ? [e.at + MAKING_MS] : []));
  return at.length ? Math.min(...at) : null;
}

// ------------------------------------------------------------------ the words of a card

const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();

/** The first line is the task. Its notes are what follows, or did not fit, what the card's own notes and checklist say (`more`, cardDetails.ts), and which session it came from; `more`: there are words of the card in them. */
export function cardTaskWords(text: string, session: string, more = ""): { title: string; notes: string; more: boolean } {
  const lines = text.trim().split("\n"), line = oneLine(lines[0] ?? ""), long = line.length > TASK_TITLE_MAX;
  const rest = [long ? line : "", lines.slice(1).join("\n").trim(), more].filter(Boolean).join("\n\n");
  return { title: long ? `${cut(line, TASK_TITLE_MAX - 1).trimEnd()}…` : line, notes: [rest, `From the session “${oneLine(session)}”.`].filter(Boolean).join("\n\n"), more: rest !== "" };
}

// ------------------------------------------------------------------ what the Board says

export interface TaskState { id: string; title: string; /** The column's own name. */ column: string; done: boolean; holder?: string; /** Its day, `YYYY-MM-DD`. */ due?: string }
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
    const column = columns.find((c) => (str(t.columnId) ? c.id === str(t.columnId) : c.name === str(t.column))), holder = holderOf(t.assignee);
    tasks.set(id, { id, title: str(t.title), column: column?.name || str(t.column), done: !!column && column.id === done, ...(holder ? { holder } : {}), ...(isDay(t.due) ? { due: t.due } : {}) });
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

/** "Priya · In progress · Fri", "To do" when nobody has it and it has no day, "Done", or "Task" when where it stands is not known. */
export const standingWords = (s: Standing, today = dayOf(Date.now())): string =>
  s.is !== "known" ? "Task" : s.state.done ? "Done" : [s.state.holder, s.state.column, s.state.due && dueWords(s.state.due, today)].filter(Boolean).join(" · ") || "Task";
/** The same as a sentence, for the chip's name. */
export function standingSentence(s: Standing): string {
  if (s.is !== "known") return "";
  const { done, holder, column, due } = s.state, day = due ? `Due ${dueLong(due)}.` : "";
  return done ? "Done." : [holder ? `${holder} has it${column ? `, in ${column}` : ""}.` : column ? `In ${column}.` : "", day].filter(Boolean).join(" ");
}

// ------------------------------------------------------------------ making one

export interface NewTask { title: string; notes?: string; assignee?: string; due?: string; labels?: string[] }
export interface TaskRoom {
  readonly status: string;
  get(id: string): TaskEntry | undefined;
  entries(): readonly TaskEntry[];
  update(id: string, value: Item, o?: { ifSeq?: number }): Promise<TaskEntry>;
  remove(id: string, o?: { ifSeq?: number }): Promise<void>;
}
export interface MakeCardTask {
  room: TaskRoom; card: string; by: Person; input: NewTask;
  /** What to make instead when the Board says no to `input`, as to someone who is no longer on it. */
  spare?: NewTask;
  /** The Board as it is now. */
  read(): Promise<BoardRead>;
  create(input: NewTask): Promise<unknown>;
  /** This is still the session the person pressed in. */
  current(): boolean;
  now?: () => number;
}
export type Outcome =
  /** `found`: a task that was made before, without anyone hearing of it, was on the Board. `spare`: it is the one made instead. */
  | { is: "made"; task: string; found: boolean; spare?: true }
  /** Someone else has it: the room says who, or which task it is. */
  | { is: "taken" }
  | { is: "gone" }
  | { is: "refused"; why: string };

const refused = (why: string): Outcome => ({ is: "refused", why });
const OFFLINE = "You are offline, so no task was made. Try again when you are back online.";
/** Failures after which the task may be there all the same: only the answer was lost. */
const UNSURE = new Set(["timeout", "network_error", "upstream_error"]);
const codeOf = (e: unknown): string => String((e as { collabCode?: unknown; code?: unknown } | null)?.collabCode ?? (e as { code?: unknown } | null)?.code ?? "");
const sentence = (e: unknown): string => { const s = oneLine(e instanceof Error ? e.message : String(e)); return !s ? "" : /[.?!]$/.test(s) ? s : `${s}.`; };
const sameWords = (a: string, b: string): boolean => oneLine(a).toLowerCase() === oneLine(b).toLowerCase();

/** The task an action item was sent as before a card had one task. */
const sentAs = (e: TaskEntry | undefined): string | undefined => (e?.value.t === "todo" ? e.value.task?.id : undefined);

export async function makeCardTask(o: MakeCardTask): Promise<Outcome> {
  const { room, card, input } = o, now = o.now ?? roomNow, key = cardTaskId(card), title = cut(oneLine(input.title), TASK_TITLE_MAX);
  if (room.status !== "live") return refused(OFFLINE);
  const there = room.get(key), before = isKept(there) ? there : undefined;
  if (before?.value.state === "making" && !abandoned(before, now())) return { is: "taken" };
  const board = await o.read().catch(() => null);
  if (!o.current() || !room.get(card)) return { is: "gone" };
  // It has a task, unless the Board no longer has that one.
  const has = [before?.value.state === "made" ? before.value.task : undefined, sentAs(room.get(actionId(card)))].filter((t) => t !== undefined);
  if (has.some((t) => !(board?.whole && !board.tasks.has(t)))) return { is: "taken" };

  const base = { t: "task" as const, card, title, by: { id: o.by.id, name: o.by.name }, at: now() };
  let place: TaskEntry;
  try { place = await room.update(key, { ...base, state: "making" }, { ifSeq: before?.seq ?? 0 }); }
  catch (e) { return codeOf(e) === "collab_conflict" ? { is: "taken" } : refused(`No task was made. ${sentence(e)}`); }
  // The Portal says when it took both. A computer whose clock is ahead takes a place too early that somebody still works on: it is theirs again.
  if (before?.value.state === "making" && !place.pending && abandoned(before, now()) && !abandoned(before, room.get(key)?.at ?? place.at)) {
    await room.update(key, before.value, { ifSeq: place.seq }).catch(() => { /* they finished it meanwhile */ });
    return { is: "taken" };
  }
  const giveUp = () => room.remove(key, { ifSeq: place.seq }).catch(() => { /* free again after MAKING_MS */ });
  // Kept on this device only: nobody else knows yet, so two people could both go on.
  if (place.pending) { await room.remove(key).catch(() => {}); return refused(OFFLINE); }
  if (!o.current()) { await giveUp(); return { is: "gone" }; }

  /** A task on the Board under these words that no other card here has, or was made from. */
  const find = (read: BoardRead | null, words: string, old?: BoardRead): string | undefined => {
    const linked = new Set(room.entries().flatMap((e) => (e.value.t === "card" ? sourceTask(e.value)?.task ?? [] : e.id !== key && e.value.t === "task" && e.value.state === "made" ? e.value.task : sentAs(e) ?? [])));
    return [...(read?.tasks.values() ?? [])].find((t) => !t.done && sameWords(t.title, words) && !linked.has(t.id) && !old?.tasks.has(t.id))?.id;
  };
  // Someone's Mini closed in the middle of this: their task may be there.
  let task = before?.value.state === "making" ? find(board, before.value.title) : undefined;
  const found = !!task;
  let spare = false;
  while (!task) {
    let failed: unknown;
    try { task = str(rec(rec(await o.create({ ...(spare && o.spare ? o.spare : input), title }))?.task)?.id) || undefined; } catch (e) { failed = e; }
    if (task) break;
    // The answer can be lost, or be an error from after the task was stored, so the Board has the last word: one that was
    // not there before is this one.
    const after = await o.read().catch(() => null);
    task = board ? find(after, title, board) : undefined;
    if (task) break;
    const unsure = failed === undefined || !after || !board || UNSURE.has(codeOf(failed));
    if (!unsure && o.spare && !spare) { spare = true; continue; }
    await giveUp();
    return refused(unsure ? "Mini could not confirm the task. Look on the Board before you try again." : `No task was made. ${sentence(failed)}`);
  }
  const made = { ...base, state: "made" as const, task };
  try {
    await room.update(key, made, { ifSeq: place.seq }).catch((e: unknown) => {
      // Someone's fast clock took the place for a moment and gave it back.
      const is = room.get(key), v = is?.value;
      if (!is || v?.t !== "task" || v.state !== "making" || v.by.id !== base.by.id || v.at !== base.at) throw e;
      return room.update(key, made, { ifSeq: is.seq });
    });
  }
  catch (e) {
    const theirs = room.get(key)?.value;
    if (theirs?.t === "task" && theirs.state === "made") return { is: "made", task: theirs.task, found };
    if (codeOf(e) === "collab_closed") return { is: "gone" };
    return refused("The task is on the Board, but the card could not be linked to it. Look on the Board before you make another.");
  }
  return { is: "made", task, found, ...(spare ? { spare } : {}) };
}

// ------------------------------------------------------------------ the host

type Context = { account: string; org?: string; workspace: string; project?: string };
/** Whose Board the tasks are on: the session's workspace or project, or, with no context to name, this device's own. */
export interface TaskPlace { key: string; context?: Context }
export function taskPlace(scope: CollabScope | undefined): TaskPlace | undefined {
  if (!scope) return undefined;
  if (scope.kind === "personal") return { key: scope.key };
  if (!scope.account) return undefined;
  return { key: scope.key, context: { account: scope.account, ...(scope.orgId ? { org: scope.orgId } : {}), workspace: scope.workspaceId, ...(scope.projectId ? { project: scope.projectId } : {}) } };
}
/** The place, for a call: a switch of workspace in between cannot send it to another Board. */
export const inPlace = (p: TaskPlace): { context?: Context } => (p.context ? { context: { ...p.context } } : {});
const isHere = (p: Context): boolean => {
  try { const c = mini.context as Partial<Context> | undefined; return !!c && c.account === p.account && c.org === p.org && c.workspace === p.workspace && c.project === p.project; } catch { return false; /* not hosted yet */ }
};

/** The place, for a view that opens: named only when it is not where the person is. */
export const openedIn = (p: TaskPlace): { context?: Context } => (p.context && !isHere(p.context) ? { context: { ...p.context } } : {});

/** Opens the task on its Board. Says why when it could not, else null. */
export function openTask(place: TaskPlace, task: string): string | null {
  try { mini.ui.openView({ app: BOARD_APP, view: "main", params: { task }, ...openedIn(place) }); return null; }
  catch (e) { return `The Board could not be opened. ${sentence(e)}`; }
}

export async function boardNow(place: TaskPlace, asked: Iterable<string> = []): Promise<BoardRead> {
  const read = readBoard(await mini.call<unknown>(LIST_TASKS, { limit: LIST_MAX }, { ...inPlace(place), timeoutMs: READ_MS }), asked);
  if (!read) throw new Error("The Board answered something Creative cannot read.");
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
  /** The Board app is installed here and makes tasks. */
  installed: boolean;
  /** The tasks a finished look asked for, whatever came of it. Before that a chip would only flicker. */
  tried: ReadonlySet<string>;
  read: BoardRead | null;
  /** Looks again at once: something here just changed one of the tasks. */
  again(): void;
}
const NOTHING: BoardReads = { installed: false, tried: new Set(), read: null, again: () => {} };
/** Coming back twice in this time reads once. */
const AGAIN_MS = 3000;
/** Answers that say this person may not read the Board (any more): what it said before is not shown either. */
const REFUSED = new Set(["forbidden", "not_found", "unauthenticated", "capability_not_granted"]);
const onScreen = (): boolean => { try { return (mini as { visible?: boolean }).visible !== false && !document.hidden; } catch { return true; } };

/**
 * Where these tasks stand on the Board at `place`: read once for all of them when the session opens, when there is one it has not
 * read yet, and when the person comes back to this view; never on a timer. Nothing is read while nobody can see it, or while there
 * is no task to show.
 */
export function useBoardReads(place: TaskPlace | undefined, tasks: readonly string[]): BoardReads {
  const here = place?.key ?? "", want = [...new Set(tasks)].sort().join(" ");
  const [state, setState] = useState<BoardReads & { here: string }>({ here: "", ...NOTHING });
  const now = useRef({ here, place, want });
  now.current = { here, place, want };
  const self = useMemo(() => {
    let alive = true, busy = false, next: "new" | "again" | null = null, at = 0, last: { here: string; asked: Set<string> } | null = null;
    const load = async (why: "new" | "back" | "again"): Promise<void> => {
      const { here: from, place: where, want: names } = now.current;
      if (!alive || !where || !onScreen()) return;
      const ids = names ? names.split(" ") : [], known = last?.here === from && ids.every((id) => last?.asked.has(id));
      if (known && why !== "again" && (why === "new" || Date.now() - at < AGAIN_MS)) return;
      if (busy) { if (why === "again" || (why === "new" && !next)) next = why; return; }
      busy = true;
      at = Date.now();
      last = { here: from, asked: new Set(ids) };
      const actions = await offered(), can = !!actions?.has(LIST_TASKS) && actions.has(CREATE_TASK);
      let read: BoardRead | null | undefined;
      if (can && ids.length) read = await boardNow(where, ids).catch((e) => (REFUSED.has(codeOf(e)) ? null : undefined));
      busy = false;
      if (!alive) return;
      if (now.current.here === from) setState((was) => {
        const old = was.here === from ? was : NOTHING;
        // An answer that did not come says nothing: what was read before stays.
        return { here: from, installed: actions ? can : old.installed, tried: new Set(ids), read: read === undefined ? old.read : read, again };
      });
      if (next) { const then = next; next = null; void load(then); }
    };
    const again = () => { void load("again"); };
    return { load, start: () => { alive = true; }, stop: () => { alive = false; } };
  }, []);
  useEffect(() => { self.start(); return self.stop; }, [self]);
  useEffect(() => { void self.load("new"); }, [self, here, want]);
  useEffect(() => {
    const back = () => { void self.load("back"); };
    let first = true, off = () => {};
    try { off = (mini as Partial<typeof mini>).onActive?.((active) => { if (active && !first) back(); first = false; }) ?? off; } catch { /* not hosted yet */ }
    window.addEventListener("focus", back);
    return () => { off(); window.removeEventListener("focus", back); };
  }, [self]);
  return state.here === here ? state : NOTHING;
}
