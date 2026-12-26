// The task a Board view has open, in Mini's sidebar: its row is marked as shown by that view, so a press goes back to it.
// A task assigned to me has a row already (sidebar.ts) and that row carries the mark; any other task gets a row of its own while
// it is open (`open:<task id>`, the SDK's open items). So a task has one row, never two.
//
// A view shows one task. Pressing another one's row changes the sheet when nothing in it is unsaved; else the answer is
// `{another: {task}}` and Mini opens a second Board view, while this one keeps its draft. A task on another project's board goes
// with that project's `context`: Mini shows it in a pane beside, and this board stays where it is.
import type { MiniSidebar, SidebarEntry } from "@mini/sdk";
import { openItems, setRest } from "@mini/sdk/openItems";
import { boardDoneColumn, isAssignedTo } from "./core";
import type { Board, Task } from "./core";
import type { Context } from "@mini/types";

/** Starts the id of the row of an open task that has no "My tasks" row. */
export const OPEN = "open:";
/** The task an `open:` row is for, or null for any other row. */
export const openRowTask = (id: string): string | null => (id.startsWith(OPEN) && id.length > OPEN.length ? id.slice(OPEN.length) : null);

export interface ShownTask { id: string; title: string; subtitle: string; /** It has a "My tasks" row, which takes the mark. */ mine: boolean }

/** What the rows need to know of the task whose sheet is open. A personal board publishes no "My tasks" rows, so nothing is `mine` there. */
export function shownTask(task: Task, board: Board, meId: string): ShownTask {
  const column = board.columns.find((c) => c.id === task.column)?.name;
  return {
    id: task.id, title: task.title, subtitle: [board.project?.name ?? board.workspace?.name, column].filter(Boolean).join(" · "),
    mine: !board.personal && isAssignedTo(task, meId) && task.column !== boardDoneColumn(board),
  };
}

/**
 * `entry` as it should be published, given the row stored now: marked as shown by the view that shows it. Each view knows only
 * its own task, so a mark another view made is carried over, and one this view made is taken back once it shows something else.
 */
export function withOwner(entry: SidebarEntry, was: SidebarEntry | undefined, shown: string | null, me: string | undefined): SidebarEntry {
  const owner = me && entry.id === shown ? me : was?.ownerInstance;
  if (!owner) return entry;
  if (owner === me && entry.id !== shown) return { ...entry, ownerInstance: "" };
  return { ...entry, state: { ...entry.state, active: true }, ownerInstance: owner };
}

type Rows = Pick<MiniSidebar, "upsert" | "remove" | "list">;

// What this view shows of the "My tasks" rows. One document is one view, so this is the view's own.
let shownMine: string | null = null;
let line: Promise<unknown> = Promise.resolve();
/** One change of these rows at a time: a publish and a mark read the stored rows first. */
function inTurn<T>(fn: () => Promise<T>): Promise<T> {
  const done = line.then(fn);
  line = done.catch(() => {});
  return done;
}

/** Publish the "My tasks" rows, leaving the `open:` rows and every view's mark in place. */
export function publishMine(sidebar: Rows, instance: string | undefined, entries: SidebarEntry[]): Promise<void> {
  return inTurn(async () => {
    const stored = new Map((await sidebar.list()).map((r) => [r.id, r]));
    await setRest(sidebar, OPEN, entries.map((e) => withOwner(e, stored.get(e.id), shownMine, instance)));
  });
}

/** This view shows my task `id` now, or none of mine: put the mark right on the rows that are there. */
export function markMine(sidebar: Rows, instance: string | undefined, id: string | null): Promise<void> {
  shownMine = id;
  return inTurn(async () => {
    if (!instance) return;
    const wrong = (await sidebar.list()).filter((r) => openRowTask(r.id) === null && (r.id === shownMine) !== (r.ownerInstance === instance));
    if (wrong.length) await sidebar.upsert(wrong.map((r) => withOwner({ ...r, state: { ...r.state, active: false } }, r, shownMine, instance)));
  });
}

/** A view that was loaded again shows nothing yet: the `open:` rows it left stay, to open again, but no view shows them. */
async function releaseLeft(sidebar: Rows, instance: string | undefined, shown: () => string | null): Promise<void> {
  if (!instance) return;
  const left = (await sidebar.list()).filter((r) => r.ownerInstance === instance && ![null, shown()].includes(openRowTask(r.id)));
  if (left.length) await sidebar.upsert(left.map((r) => ({ ...r, state: {}, ownerInstance: "" })));
}

export interface OpenTasksOptions {
  /** The open sheet cannot be left: something in it is unsaved or under way. */
  held(): boolean;
  /** Is this task on the board this view shows? */
  here(id: string): boolean;
  /** The board of a task that is on another one. Null when it can't be shown, which this has then said. */
  where(id: string, row: RowKind): Promise<Context | null>;
  /** Show the task of an `open:` row in this view. */
  open(id: string): void;
  /** Close the sheet of `id`, asking about a draft. False when it stays open. */
  close(id: string): boolean;
  /** Start a new task in this view. */
  create(): void;
}

/** A "My tasks" row, or the row of an open task that has none. */
export type RowKind = "mine" | "open";
export type PressAnswer = { another: { task: string }; context?: Context } | { opened: false };

export interface OpenTasks {
  show(task: ShownTask | null): void;
  /** Say the mark again, for a view that is back on screen. */
  again(): void;
  /** The answer to a press on the row of `id` while the open sheet cannot be left; undefined when this view can take the task. */
  press(id: string, row: RowKind): PressAnswer | Promise<PressAnswer> | undefined;
  /** The task is gone: so is its `open:` row. */
  forget(id: string): void;
  settled(): Promise<void>;
  stop(): void;
}

export function openTasks(host: { sidebar: MiniSidebar; instance: string | undefined; settleMs?: number }, o: OpenTasksOptions): OpenTasks {
  const { sidebar, instance } = host;
  let shown: ShownTask | null = null;
  const press: OpenTasks["press"] = (id, row) => {
    if (id === shown?.id || !o.held()) return undefined;
    if (o.here(id)) return { another: { task: id } };
    return o.where(id, row).then((context) => (context ? { another: { task: id }, context } : { opened: false }));
  };
  // The open items know only the task that has an `open:` row, but a draft in the sheet of one of my tasks holds this view too:
  // ask about the sheet before they answer.
  const on = (command: string, fn: (args: { id: string }) => unknown) => (sidebar.on as (c: string, f: typeof fn) => () => void)(command, (args) => {
    const id = command === "activate" ? openRowTask(args.id) : null;
    if (command === "create" && o.held()) return { another: { newTask: true } };
    return (id !== null && press(id, "open")) || fn(args);
  });
  const items = openItems({
    sidebar: { upsert: (e) => sidebar.upsert(e), remove: (ids) => sidebar.remove(ids), list: () => sidebar.list(), on: on as MiniSidebar["on"] },
    ...(instance ? { instance } : {}), ...(host.settleMs !== undefined ? { settleMs: host.settleMs } : {}),
  }, {
    prefix: OPEN, params: (id) => ({ task: id }), free: () => true, // `press` has asked
    open: (id) => { o.open(id); }, close: (id) => o.close(id), create: () => o.create(),
  });
  const mark = () => markMine(sidebar, instance, shown?.mine ? shown.id : null).catch(() => { /* the next publish says it */ });
  let marked: Promise<unknown> = Promise.all([mark(), releaseLeft(sidebar, instance, () => shown?.id ?? null).catch(() => {})]);
  return {
    press,
    show(task) {
      const mine = task?.mine ? task.id : null, before = shown?.mine ? shown.id : null;
      shown = task;
      // The sheet that was here is closed, so its row goes with it.
      items.show(task && !task.mine ? { key: task.id, title: task.title, subtitle: task.subtitle } : null, { instead: true });
      if (mine !== before) marked = mark();
    },
    again() { items.again(); if (shown?.mine) marked = mark(); },
    forget: (id) => items.forget(id),
    async settled() { await marked; await items.settled(); },
    stop() { items.stop(); },
  };
}
