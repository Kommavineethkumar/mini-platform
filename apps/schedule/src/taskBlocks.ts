// Blocks of time made for Board tasks ("Fit my tasks", the River's planned blocks, Board's "Plan time") and, by "Fit my tasks", for dated
// to-dos in notes (noteTodos.ts): which task each one is for, and what has become of it. Pure. A block is an ordinary Only me event whose `about` names the task (model.ts); the Board says whether the task is
// done. What the Board does not say is never guessed: a task that is not in its answer has no state at all.
import { BOARD_APP, taskKeyOf } from "./about";
import { aboutTodo, type TodoPlace } from "./noteTodos";
import { FIT_DAYS, deadlineOf } from "./fitTasks";
import { MINUTE, addDays, dayFromKey, daysBetween, eventProblem, expandEvents, startOfDay, type Person, type ScheduleEvent, type Span, type Stored } from "./model";
import { boardRows, type BoardRow } from "./overlays";
import { listWords } from "./river";
import { holdLabel } from "./holdFocus";
import { slotLabel } from "./findTime";

export interface BoardTask extends Omit<BoardRow, "assignee"> {
  /** One of the person's own: assigned to them, or on a board that is only theirs. */
  mine: boolean;
  /** Set for a to-do in a note: where it is. Such a "task" is not on the Board, and only open ones are known. */
  todo?: TodoPlace;
}

/**
 * The tasks in the Board's answers. `all` is the whole board; `mine` the same question for the person's own, asked only in a team
 * (null on a board that is theirs alone, where every task but a bot's is their own). Null when an answer is not one.
 */
export function boardTasks(all: unknown, mine: unknown | null): BoardTask[] | null {
  const rows = boardRows(all);
  const own = mine === null ? null : boardRows(mine);
  if (!rows || (mine !== null && !own)) return null;
  const ids = own && new Set(own.map((t) => t.id));
  const seen = new Set<string>();
  // The person's own first: when the whole board is more than one answer holds, theirs are still all here.
  return [...(own ?? []), ...rows].flatMap(({ assignee, ...t }) => {
    if (seen.has(t.id)) return [];
    seen.add(t.id);
    return [{ ...t, mine: ids ? ids.has(t.id) : !/^(?:bot|agent):/.test(assignee) }];
  });
}

export interface TaskBlock {
  id: string; taskId: string; value: ScheduleEvent; private: boolean;
  /** One time of an event that repeats: it is time for the task, but it neither slips nor is moved or freed by itself. */
  repeating?: true;
}

/** Every block of time made for a task, soonest first; of one that repeats, its times in the weeks ahead. `allMine`: a schedule of this person's alone. */
export function blocksOf(stored: Stored[], allMine: boolean, now: number): TaskBlock[] {
  const own = stored.filter((s) => (s.private || allMine) && taskKeyOf(s.value) !== null);
  const block = (id: string, s: { value: ScheduleEvent; private: boolean }): TaskBlock => ({ id, taskId: taskKeyOf(s.value) ?? "", value: s.value, private: s.private });
  const repeats = (s: Stored) => (s.value.repeat ?? "none") !== "none";
  return [
    ...own.filter((s) => !repeats(s)).map((s) => block(s.id, s)),
    ...expandEvents(own.filter(repeats), { start: startOfDay(now), end: addDays(startOfDay(now), FIT_DAYS) }).map((o) => ({ ...block(o.id, o), repeating: true as const })),
  ].sort((a, b) => a.value.start - b.value.start || (a.id < b.id ? -1 : 1));
}

/** The time set aside for a task that is still ahead, or going on now. */
export const setAside = (blocks: TaskBlock[], taskId: string, now: number): TaskBlock[] => blocks.filter((b) => b.taskId === taskId && b.value.end > now);

/** How far back a block that slipped is still brought up. */
export const SLIPPED_DAYS = 28;

/**
 * Blocks whose time has passed while their task is still open. A task with more time ahead is left out: it is on its way, and
 * there is nothing to decide.
 */
export function slippedBlocks(blocks: TaskBlock[], tasks: BoardTask[], now: number): TaskBlock[] {
  const open = new Set(tasks.filter((t) => !t.done).map((t) => t.id));
  return blocks.filter((b) => !b.repeating && b.value.end <= now && daysBetween(b.value.end, now) <= SLIPPED_DAYS && open.has(b.taskId) && setAside(blocks, b.taskId, now).length === 0);
}

/** Blocks still to come whose task is finished: time that can be freed. */
export function freeable(blocks: TaskBlock[], tasks: BoardTask[], now: number): TaskBlock[] {
  const done = new Set(tasks.filter((t) => t.done).map((t) => t.id));
  return blocks.filter((b) => !b.repeating && b.value.start > now && done.has(b.taskId));
}

/** What a block in the grid says of its task: finished, or not (once its time has passed). Null when there is nothing to say. */
export function blockSaid(e: ScheduleEvent, tasks: BoardTask[], now: number): { done: boolean; words: string } | null {
  const id = taskKeyOf(e);
  const t = id === null ? undefined : tasks.find((x) => x.id === id);
  if (!t) return null;
  if (t.done) return { done: true, words: "Task done" };
  return e.end <= now ? { done: false, words: t.todo ? "To-do not done" : "Task not done" } : null;
}

// ------------------------------------------------------------------ the list

/** The tasks of the panel: due in the week shown or past their date, then the others, each by date with the undated last. */
export function sortTasks(tasks: BoardTask[], week: Span, now: number): { first: BoardTask[]; others: BoardTask[] } {
  const open = tasks.filter((t) => t.mine && !t.done).map((t, order) => ({ t, order, by: deadlineOf(t) ?? Infinity }))
    .sort((a, b) => (a.by === b.by ? a.order - b.order : a.by - b.by));
  // Its own day is what counts, not the end of it: due on Sunday is due in the week that ends on Sunday.
  const day = (t: BoardTask) => (t.due ? dayFromKey(t.due) : null);
  const soon = open.filter(({ t, by }) => { const d = day(t); return d !== null && (by <= now || d < startOfDay(now) || (d >= week.start && d < week.end)); });
  return { first: soon.map((x) => x.t), others: open.filter((x) => !soon.includes(x)).map((x) => x.t) };
}

/** The person's open tasks due in the week shown that have no time ahead of them. */
export function withoutTime(tasks: BoardTask[], blocks: TaskBlock[], week: Span, now: number): BoardTask[] {
  return tasks.filter((t) => {
    const day = t.due ? dayFromKey(t.due) : null;
    return t.mine && !t.done && day !== null && day >= week.start && day < week.end && setAside(blocks, t.id, now).length === 0;
  });
}

// ------------------------------------------------------------------ words

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const dateFmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

/** "Due today", "Due tomorrow", "Due Fri" within a week, "Due Mar 8"; "Was due Feb 2" once the day has passed. */
export function dueSaid(t: Pick<BoardTask, "due">, now: number): string {
  const day = t.due ? dayFromKey(t.due) : null;
  if (day === null) return "No due date";
  const n = daysBetween(now, day);
  if (n === 0) return "Due today";
  if (n === 1) return "Due tomorrow";
  if (n < 0) return `Was due ${dateFmt.format(day)}`;
  return n < 7 ? `Due ${dayFmt.format(day)}` : `Due ${dateFmt.format(day)}`;
}

/** "Tue 10 – 11 AM" within a week either way, else with the date: "Tue, Mar 5, 10 – 11 AM". */
export const whenSaid = (s: Span, now: number, hour12: boolean): string => (Math.abs(daysBetween(now, s.start)) < 7 ? holdLabel(s, hour12) : slotLabel(s, now, hour12));

/** The times of one task: "Tue 10 – 11 AM and Wed 2 – 3 PM". */
export const timesSaid = (spans: Span[], now: number, hour12: boolean): string => listWords(spans.map((s) => whenSaid(s, now, hour12)));

/** "4 tasks due this week have no time set aside." */
export function noTimeSaid(count: number, thisWeek: boolean): string {
  return `${count} ${count === 1 ? "task" : "tasks"} due ${thisWeek ? "this week" : "in the week shown"} ${count === 1 ? "has" : "have"} no time set aside.`;
}
/** "2 blocks passed while their tasks are still open." */
export const slippedSaid = (count: number): string =>
  count === 1 ? "1 block of time passed while its task is still open." : `${count} blocks of time passed while their tasks are still open.`;

/** Why a task has no proposal, and what is nearest. */
export function shortSaid(o: { due: string | undefined; only: number | null; near: Span[]; now: number; hour12: boolean }): string {
  const day = o.only ?? (o.due ? dayFromKey(o.due) : null);
  const what = o.only !== null ? `No room on ${daysBetween(o.now, o.only) === 0 ? "today’s schedule" : dayFmt.format(o.only)}`
    : day === null ? "No open time was found" : `Does not fit before ${daysBetween(o.now, day) === 0 ? "the end of today" : daysBetween(o.now, day) < 7 ? `the end of ${dayFmt.format(day)}` : dateFmt.format(day)}`;
  return o.near.length ? `${what}. The nearest time after is ${timesSaid(o.near, o.now, o.hour12)}.` : `${what}, and nothing is open in the weeks after.`;
}

/** What Fit my tasks writes in a block's notes. */
export const FIT_NOTE = "Set aside for a Board task with Fit my tasks.";
const TODO_NOTE = "Set aside for a to-do in Notes with Fit my tasks.";

/** The event a proposed time becomes: an Only me block with nobody else on it, like the River's. Null when it could not be stored. */
export function fitBlock(o: { taskId: string; todo?: TodoPlace | undefined; title: string; me: Person; at: Span }): ScheduleEvent | null {
  const title = o.title.trim().slice(0, 120) || "Planned task";
  const value: ScheduleEvent = { title, kind: "build", start: o.at.start, end: o.at.end, host: o.me, attendees: [], notes: o.todo ? TODO_NOTE : FIT_NOTE, about: o.todo ? aboutTodo(o.todo, title) : { app: BOARD_APP, task: o.taskId, title } };
  return eventProblem(value) === null ? value : null;
}

/** How long a focus block started from a task's block runs: what is left of it now, else its length, within what Focus takes. */
export function focusMinutes(e: Span, now: number): number {
  const from = e.start <= now && e.end > now ? now : e.start;
  return Math.min(180, Math.max(15, Math.round((e.end - from) / MINUTE)));
}
