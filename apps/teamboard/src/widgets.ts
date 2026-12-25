// Widgets (CONTRACT § 3.7): "Due soon" and "My open tasks" on the board of the current workspace (or project), with a tick box
// to finish a task and a line to add one. Pure: the worker fetches the board and hands it here. No screen: it is bundled into
// worker.js.
import { assigneeKind, assigneeName, assignedUserId, boardDoneColumn, dayString, dueInfo, isBotTask, missingRequired } from "./core";
import type { BoardData, MyTask, Task } from "./core";
import { lengthWords } from "./todayPicks";
import type { TodayTask } from "./todayPicks";
import { openTodo } from "./noteTodos";
import { isUntouchedStarter } from "./personal";
import { addDays, weekStart } from "./plan";
import { dayWords } from "./report";
import { blockedByServer } from "./triage";
import { waitingColumns } from "./waiting";

export const APP_ID = "dev.mini.teamboard";
const UPDATE = "teamboard.task.update.v1";
const CREATE = "teamboard.task.create.v1";

type Tint = "accent" | "agent" | "ok" | "warn" | "danger";
/** Ticks a picked to-do in its note, through the worker, which has its line. */
export const TICK_TODO = "teamboard.today.todo.tick.v1";
/** `base`: what the card said it was. The board refuses the change when it is something else by now, so a press on an old card, or an Undo after another change, moves nothing. */
interface Move { id: string; column: string; base: { column: string }; /** Where it stood in its column. */ index?: number; project?: string }
type TickInput = Move | { id: string; done: boolean };
interface TickAction { id: string; label: string; icon: "check"; input: TickInput; done: string; undo: { id: string; input: TickInput } }
type Change = Move | { id: string; due: string | null; base: { due: string | null }; project?: string };
/** An entry of a row's "More" menu. */
interface RowAction { id: string; label: string; hint?: string; icon: string; input: Change; done: string; undo: { id: string; input: Change } }
export interface TaskWidget {
  kind: "list" | "empty"; title: string; subtitle?: string; updatedAt: number;
  /** How many there are, also when fewer are listed. `subtitle` is the word for it. */
  value?: number;
  items?: { id: string; title: string; subtitle?: string; tint?: Tint; icon: string; open: { app: string; view: string; params: { task: string; /** The project whose board it is on, when that is not the board the card is of. */ project?: string } | { noteId: string; todo: string } }; action?: TickAction; more?: RowAction[] }[];
  footer?: { text: string; open: { app: string; view: string; params?: { plan: "today" } | { section: string } } };
  empty?: { text: string; icon?: string };
  add?: { id: string; label: string; field: string; day: string; input: Record<string, string | string[]>; done: string };
  /** What the person chose it to show ("Website"), or which of their choices is not there any more. */
  chosen?: { text?: string; gone?: string };
  /** Counts only, never a title: shown in the menu bar, whoever is looking (CONTRACT § 3.7). */
  glance?: { text: string; icon: string };
}

/** The configured Done column (else last) is its "done" column (as the portal says, `MyTask.done`). */
export const isDone = (t: Task, data: BoardData) => boardDoneColumn(data.board) === t.column;

/**
 * Tasks that wait for this person: on a shared board the ones assigned to them (the board was read with `assignee=me`), on a
 * personal one everything that was not given to a bot, since a task added there names nobody. The cards a new personal board
 * starts with wait for no one until they are touched.
 */
export const mineOf = (data: BoardData): Task[] => (data.board.personal ? data.tasks.filter((t) => !isBotTask(t) && !isUntouchedStarter(t)) : data.tasks);

/** What a person chose a widget to show: another project's board, and one label. Both are left out for the board they are on, whole. */
export interface Chosen { project?: string; label?: string }
const sameLabel = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();
/** The board with only the tasks of the label that was chosen. */
export const chosenTasks = (data: BoardData, { label }: Chosen): BoardData => (label ? { ...data, tasks: data.tasks.filter((t) => t.labels.some((l) => sameLabel(l, label))) } : data);
/** "Website, home", for the card's title. */
const chosenWords = (data: BoardData, c: Chosen): Pick<TaskWidget, "chosen"> => {
  const text = [c.project ? data.board.project?.name : undefined, c.label].filter(Boolean).join(", ");
  return text ? { chosen: { text } } : {};
};
/** The labels of a board's open tasks, most used first, and how many tasks have each. The one chosen stays, also when nothing has it. */
export function labelChoices(data: BoardData, chosen?: string): { value: string; label: string; hint: string }[] {
  const found = new Map<string, { label: string; n: number }>();
  for (const t of data.tasks) for (const l of isDone(t, data) || (data.board.personal && isUntouchedStarter(t)) ? [] : t.labels) { const k = l.trim().toLowerCase(), at = found.get(k); if (at) at.n++; else if (k) found.set(k, { label: l.trim(), n: 1 }); }
  if (chosen && !found.has(chosen.trim().toLowerCase())) found.set(chosen.trim().toLowerCase(), { label: chosen.trim(), n: 0 });
  return [...found.values()].sort((a, b) => b.n - a.n || a.label.localeCompare(b.label)).slice(0, 100).map(({ label, n }) => ({ value: label, label, hint: `${n} open` }));
}

const tintOf = (tone: string | undefined): Tint | undefined => (tone === "overdue" ? "danger" : tone === "today" ? "warn" : tone === "soon" ? "accent" : undefined);
const clampInt = (v: unknown, def: number, min: number, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.floor(v))) : def);

/** This person's or nobody's. A task somebody else is on is theirs to finish, so it gets no tick box here. */
const isMineOrFree = (t: Task, meId: string): boolean => !assigneeKind(t) || (!!meId && assignedUserId(t) === meId);

/** To another column, and back to its own place there. */
function toColumn(t: Task, column: string, data: BoardData, at: At): { input: Move; undo: { id: string; input: Move } } {
  const on = at.project ? { project: at.project } : {}, whole = at.whole ?? data;
  // Only a personal board is always read whole here; on a shared one the portal puts it at the end of the column.
  let index = {};
  if (whole.board.personal) { let n = 0; for (const x of whole.tasks) if (x.column === t.column && x.order < t.order) n++; index = { index: n }; }
  return { input: { id: t.id, column, base: { column: t.column }, ...on }, undo: { id: UPDATE, input: { id: t.id, column: t.column, base: { column }, ...index, ...on } } };
}
/** `whole`: the board before a label was chosen, to know where a task stands in its column. */
interface At { project?: string; whole?: BoardData }

/**
 * The tick box that finishes a task, with the way back to the column it was in. None when the board would not take the move as it
 * is: a task that needs a review or waits for unfinished work is finished on its own card, where the board says why.
 */
function tick(t: Task, data: BoardData, at: At): TickAction | undefined {
  const done = boardDoneColumn(data.board);
  if (!done || t.column === done || !data.can.write || data.board.reviewWorkflow || blockedByServer(t)) return undefined;
  return { id: UPDATE, label: "Mark done", icon: "check", done: "Marked done", ...toColumn(t, done, data, at) };
}

/**
 * What else is done with a task in passing, each with its way back: "not now" moves it to tomorrow or to next week's Monday, and one
 * nobody has begun is started. A day it has already, or is past, is not offered. The days are written out, so a card drawn before
 * midnight does what it says. Starting obeys what the tick box obeys; a date is free to change even where moves are reviewed.
 */
function moreFor(t: Task, data: BoardData, today: string, at: At): RowAction[] {
  if (!data.can.write) return [];
  const on = at.project ? { project: at.project } : {}, was = t.due ?? null;
  const tomorrow = addDays(today, 1), monday = addDays(weekStart(today), 7);
  const to = (due: string, words: string): RowAction[] => (t.due && t.due >= due ? [] : [{
    id: UPDATE, label: `${t.due ? "Move to" : "Due"} ${words}`, hint: dayWords(due), icon: "cal", input: { id: t.id, due, base: { due: was }, ...on }, done: `${t.due ? "Moved to" : "Due"} ${words}`, undo: { id: UPDATE, input: { id: t.id, due: was, base: { due }, ...on } },
  }]);
  const done = boardDoneColumn(data.board), waits = waitingColumns(data.board.columns, done);
  const begin = data.board.reviewWorkflow || blockedByServer(t) || !waits.has(t.column) ? undefined : data.board.columns.find((c) => !waits.has(c.id) && c.id !== done);
  return [
    // A task due later this week is not pulled forward to tomorrow by "not now".
    ...(t.due && t.due > tomorrow ? [] : to(tomorrow, "tomorrow")),
    ...(monday === tomorrow ? [] : to(monday, "next week")),
    ...(begin ? [{ id: UPDATE, label: "Start", icon: "play", done: "Started", ...toColumn(t, begin.id, data, at) }] : []),
  ];
}

/** The line to add a task, unless the board asks for more than a title: then the task is added on the board, which has the form. */
function addLine(data: BoardData, label: string, input: Record<string, string>, c: Chosen = {}): TaskWidget["add"] {
  if (!data.can.write || missingRequired(data.board.fields ?? [], {}).length) return undefined;
  return { id: CREATE, label, field: "title", day: "due", input: { ...input, ...(c.project ? { project: c.project } : {}), ...(c.label ? { labels: [c.label] } : {}) }, done: "Task added" };
}

/** The board says "Due Jan 8"; here the day comes first, as in the other widgets. */
const dueWords = (label: string | undefined): string | undefined => label?.replace(/^Due ([A-Z][a-z]{2}) (\d+)(?:,( \d{4}))?$/, "Due $2 $1$3");

/**
 * One row: the title gets the width, and under it when it is due, then who has it (`who`, a name) or else the column it is in. The
 * first column, where every task starts, goes without saying.
 */
function item(t: Task, data: BoardData, today: string, o: { who?: string; tick: boolean } & At) {
  const d = dueInfo(t.due, today);
  const tint = tintOf(d?.tone);
  const at = data.board.columns.findIndex((c) => c.id === t.column), column = at === 0 ? "" : data.board.columns[at]?.name ?? t.column;
  const due = dueWords(d?.label);
  const sub = [due, o.who || column].filter(Boolean).join(" · ");
  const action = o.tick ? tick(t, data, o) : undefined, more = o.tick ? moreFor(t, data, today, o) : [];
  return {
    id: t.id, title: t.title, ...(sub ? { subtitle: sub } : {}), ...(tint ? { tint } : {}), icon: "kanban",
    open: { app: APP_ID, view: "main", params: { task: t.id, ...(o.project ? { project: o.project } : {}) } }, ...(action ? { action } : {}), ...(more.length ? { more } : {}),
  };
}

/** "3 open, 1 overdue", or without the number, for the word beside it. */
const counted = (word: string, overdue: number): string => `${word}${overdue ? `, ${overdue} overdue` : ""}`;
// Days compare as plain text; comparing them as words of a language is many times slower, and a long board has thousands.
const byDue = (a: Task, b: Task): number => { const x = a.due ?? "9999", y = b.due ?? "9999"; return x < y ? -1 : x > y ? 1 : a.order - b.order; };
/** As a card shows them, which has room for a few: what slipped over a week ago stands last, newest first, so that a long backlog does not push today off the card. */
function nowFirst(tasks: readonly Task[], today: string): Task[] {
  const stale = addDays(today, -7), old = (t: Task) => !!t.due && t.due < stale;
  return [...tasks.filter((t) => !old(t)).sort(byDue), ...tasks.filter(old).sort((a, b) => -byDue(a, b))];
}

/**
 * This person's open tasks on the projects of the workspace, for its own board's cards: whoever hands out work does it on a project's
 * board, and a card that says "nothing due" beside three late ones is wrong. `rows`: their tasks in the whole organisation.
 */
export function onProjects(rows: readonly MyTask[], data: BoardData, workspace: string, { label }: Chosen = {}): MyTask[] {
  const here = new Set(data.tasks.map((t) => t.id));
  return rows.filter((t) => !t.done && !!t.scope?.project && t.scope.workspace.id === workspace && !here.has(t.id) && (!label || t.labels.some((l) => sameLabel(l, label))));
}
/** One of those: when it is due and which project it is on. It is finished on its own board, which knows what that takes. */
function away(t: MyTask, today: string) {
  const d = dueInfo(t.due, today), tint = tintOf(d?.tone);
  return { id: t.id, title: t.title, subtitle: [dueWords(d?.label), t.scope.project?.name].filter(Boolean).join(" · "), ...(tint ? { tint } : {}), icon: "kanban", open: { app: APP_ID, view: "main", params: { task: t.id, ...(t.scope.project ? { project: t.scope.project.id } : {}) } } };
}

/**
 * Open tasks due within `days` (overdue first, then soonest), anyone's, and this person's own on the workspace's projects (`mine`,
 * see `onProjects`). `meId`: whose tasks may be ticked here, besides nobody's.
 */
export function dueSoonWidget(whole: BoardData, input: ({ days?: number; limit?: number } & Chosen) | undefined, now = Date.now(), meId = "", mine: readonly MyTask[] = []): TaskWidget {
  const days = clampInt(input?.days, 7, 1, 60), limit = clampInt(input?.limit, 6, 1, 20);
  const c = input ?? {}, data = chosenTasks(whole, c);
  const today = dayString(new Date(now));
  const until = addDays(today, days);
  const last = boardDoneColumn(data.board);
  const others = new Map(mine.map((t) => [t.id, t]));
  const due = nowFirst([...data.tasks.filter((t) => t.column !== last), ...mine].filter((t) => t.due && t.due <= until), today);
  const add = addLine(data, "Add a task for today", { due: "today" }, c);
  const base = { title: "Due soon", updatedAt: now, ...chosenWords(data, c), ...(add ? { add } : {}) };
  if (!due.length) return { ...base, kind: "empty", empty: { text: days === 1 ? "Nothing due in the next day." : `Nothing due in the next ${days} days.`, icon: "check" } };
  const words = counted("due", due.filter((t) => t.due && t.due < today).length);
  return {
    ...base, kind: "list", value: due.length, subtitle: words, items: due.slice(0, limit).map((t) => { const o = others.get(t.id); return o ? away(o, today) : item(t, data, today, { who: assigneeKind(t) && !isMineOrFree(t, meId) ? assigneeName(t) : undefined, tick: isMineOrFree(t, meId), project: c.project, whole }); }),
    glance: { text: `${due.length} ${words}`, icon: "flag" },
  };
}

/** This person's tasks that are not done (`mineOf`), with those on the workspace's projects (`mine`): just overdue first, then soonest due, then board order. */
export function myOpenWidget(whole: BoardData, input: ({ limit?: number } & Chosen) | undefined, now = Date.now(), mine: readonly MyTask[] = []): TaskWidget {
  const limit = clampInt(input?.limit, 6, 1, 20);
  const c = input ?? {}, data = chosenTasks(whole, c);
  const today = dayString(new Date(now));
  const last = boardDoneColumn(data.board);
  const others = new Map(mine.map((t) => [t.id, t]));
  const open = nowFirst([...mineOf(data).filter((t) => t.column !== last), ...mine], today);
  const add = addLine(data, "Add a task", { assignee: "me" }, c);
  const base = { title: "My open tasks", updatedAt: now, ...chosenWords(data, c), ...(add ? { add } : {}) };
  if (!open.length) return { ...base, kind: "empty", empty: { text: data.board.personal ? "Nothing open. Add a task when one comes up." : "Nothing assigned to you is open.", icon: "check" } };
  const words = counted("open", open.filter((t) => t.due && t.due < today).length);
  return {
    ...base, kind: "list", value: open.length, subtitle: words, items: open.slice(0, limit).map((t) => { const o = others.get(t.id); return o ? away(o, today) : item(t, data, today, { tick: true, project: c.project, whole }); }),
    glance: { text: `${open.length} ${words}`, icon: "kanban" },
  };
}

/** One that was picked: how long it takes, and the column it is in or that it is from Notes. Its tick box does what Plan today's does. */
function pickedItem({ task: t, minutes, done, todo }: TodayTask, data: BoardData, canTick: boolean) {
  const from = todo ? "Notes" : data.board.columns.find((c) => c.id === t.column)?.name ?? t.column;
  const action: TickAction | undefined = !todo ? tick(t, data, {})
    : canTick && !done ? { id: TICK_TODO, label: "Mark done", icon: "check", input: { id: t.id, done: true }, done: "Ticked in its note", undo: { id: TICK_TODO, input: { id: t.id, done: false } } } : undefined;
  return {
    id: t.id, title: t.title, subtitle: done ? "Done" : `${lengthWords(minutes)} · ${from}`, icon: done ? "check" : todo ? "note" : "kanban",
    open: todo ? openTodo(todo) : { app: APP_ID, view: "main", params: { task: t.id } }, ...(action ? { action } : {}),
  };
}

/** What the person picked for today, in their order (Labs: Plan today), to-dos from notes with the tasks. What is done stays, and says so. `data` is null when nothing is picked. */
export function todayWidget({ list: tasks, data, canTick }: { list: TodayTask[]; data: BoardData | null; canTick: boolean }, on: boolean, now = Date.now()): TaskWidget {
  const base = { title: "Today's tasks", updatedAt: now };
  if (!on) return { ...base, kind: "empty", empty: { text: "Plan today is off. Turn it on in Settings › Advanced › Labs.", icon: "sun" }, footer: { text: "Open Labs", open: { app: "core", view: "settings", params: { section: "labs" } } } };
  if (!data || !tasks.length) return { ...base, kind: "empty", empty: { text: "Nothing is picked for today. On the board, open More, then Plan today.", icon: "sun" } };
  const done = tasks.filter((t) => t.done).length;
  return {
    ...base, kind: "list",
    items: tasks.map((t) => pickedItem(t, data, canTick)),
    footer: { text: `${done} of ${tasks.length} done`, open: { app: APP_ID, view: "main", params: { plan: "today" } } },
  };
}

/** What a widget shows outside an organisation workspace. */
export const notInOrganisation = (title: string, now = Date.now()): TaskWidget => ({ kind: "empty", title, updatedAt: now, empty: { text: "The team board lives in a team workspace. Switch to one to see its tasks.", icon: "org" } });
/** A personal board that could not be read (Mini locked, or storage not granted): it exists, so the widget does not send you to an organisation. */
export const personalUnreadable = (title: string, now = Date.now()): TaskWidget => ({ kind: "empty", title, updatedAt: now, empty: { text: "Your board can't be read right now.", icon: "kanban" } });
