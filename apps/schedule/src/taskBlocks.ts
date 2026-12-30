// Blocks of time made for Board tasks ("Fit my tasks", the River's planned blocks, Board's "Plan time") and for dated to-dos in
// Notes ("Fit my tasks"): what each one is for, and what has become of it. Pure. A block is an ordinary Only me event whose `about`
// names the task (model.ts); the Board, or Notes, says whether it is done. What neither says is never guessed: a task that is not
// in their answers has no state at all.
import { BOARD_APP, projectIn, thingsOf, todoKey, todoWords, type Ref, type Thing } from "./about";
import { NOTES_APP } from "./meetingNotes";
import { FIT_DAYS, deadlineOf } from "./fitTasks";
import { MINUTE, addDays, dayFromKey, daysBetween, eventProblem, expandEvents, isAbout, startOfDay, type Person, type ScheduleEvent, type Span, type Stored } from "./model";
import { boardRows, notesOverlays, type BoardRow, type OverlayItem } from "./overlays";
import { endWith, quickTitle } from "./quickThings";
import { listWords } from "./river";
import { holdLabel } from "./holdFocus";
import { slotLabel } from "./findTime";

/** Something to find time for: a task of the Board, or a to-do of a note. */
export interface PlanTask extends Omit<BoardRow, "assignee" | "column"> {
  /** One of the person's own: assigned to them, or on a board that is only theirs. */
  mine: boolean;
  /** The note a to-do is in; a task without one is the Board's. */
  note?: NoteLine;
}
export interface NoteLine { id: string; title: string; /** Where in the note, as Notes' own view param `todo` ("line:words"); left out for one that is ticked. */ at?: string; /** Only the person changes the note, in Notes. */ locked?: true }
/** A task of the Board. */
export type BoardTask = PlanTask & Pick<BoardRow, "column"> & { /** In a team, who else has it, as a person says it; left out for the person's own and one nobody has. */ with?: string };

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
    const bot = /^(?:bot|agent):/.test(assignee), others = ids && !ids.has(t.id) && assignee ? (bot ? "An agent" : assignee.slice(0, 60)) : "";
    return [{ ...t, mine: ids ? ids.has(t.id) : !bot, ...(others ? { with: others } : {}) }];
  });
}

/** How many days past its date a to-do is still offered. An old box is often one nobody meant to come back to; a Board task always is. */
export const TODO_DAYS = 14;

/** The dated to-dos in what `notes.todos.dated.v1` answers, soonest first. Two with the same words in one note are one: nothing tells them apart. Null when it is not an answer. */
export function noteTasks(answer: unknown): PlanTask[] | null {
  const items = notesOverlays(answer);
  return items && itemTasks(items);
}
/** The same from the to-dos the calendar shows on their days ("To-dos from your notes", Labs). */
export function itemTasks(items: readonly OverlayItem[]): PlanTask[] {
  const seen = new Set<string>();
  return items.filter((i) => i.source === "notes").flatMap((i): PlanTask[] => {
    const { noteId, todo } = (i.open.params ?? {}) as Record<string, string | undefined>, title = todoWords(i.title);
    const id = noteId ? todoKey(noteId, title) : "";
    if (!noteId || seen.has(id) || !isAbout({ app: NOTES_APP, task: noteId, title })) return [];
    seen.add(id);
    return [{ id, title, done: false, mine: true, due: i.day, note: { id: noteId, title: i.detail ?? "", ...(todo ? { at: todo } : {}), ...(i.locked ? { locked: true as const } : {}) } }];
  }).sort((a, b) => (a.due ?? "").localeCompare(b.due ?? ""));
}

/** The to-dos ticked lately, in what `notes.todos.ticked.v1` answers; none when it is not an answer. */
export function tickedTasks(answer: unknown): PlanTask[] {
  const list = (answer as { todos?: unknown } | null | undefined)?.todos;
  return (Array.isArray(list) ? list : []).flatMap((x: unknown): PlanTask[] => {
    const t = (typeof x === "object" && x !== null ? x : {}) as Record<string, unknown>, title = todoWords(t.text);
    return typeof t.noteId === "string" && t.noteId && title ? [{ id: todoKey(t.noteId, title), title, done: true, mine: true, note: { id: t.noteId, title: todoWords(t.note) } }] : [];
  });
}

/** What a block says it is for. */
export const refOf = (t: PlanTask): Ref => (t.note ? { app: NOTES_APP, task: t.note.id, title: t.title } : { app: BOARD_APP, task: t.id, title: t.title, ...projectIn(t.project) });

export interface TaskBlock {
  id: string; /** What it is for: one task, or a few quick to-dos. */ of: Thing[]; value: ScheduleEvent; private: boolean;
  /** One time of an event that repeats: it is time for the task, but it neither slips nor is moved or freed by itself. */
  repeating?: true;
}

/** Every block of time made for a task, soonest first; of one that repeats, its times in the weeks ahead. `allMine`: a schedule of this person's alone. */
export function blocksOf(stored: Stored[], allMine: boolean, now: number): TaskBlock[] {
  const own = stored.filter((s) => (s.private || allMine) && thingsOf(s.value).length > 0);
  const block = (id: string, s: { value: ScheduleEvent; private: boolean }): TaskBlock => ({ id, of: thingsOf(s.value), value: s.value, private: s.private });
  const repeats = (s: Stored) => (s.value.repeat ?? "none") !== "none";
  return [
    ...own.filter((s) => !repeats(s)).map((s) => block(s.id, s)),
    ...expandEvents(own.filter(repeats), { start: startOfDay(now), end: addDays(startOfDay(now), FIT_DAYS) }).map((o) => ({ ...block(o.id, o), repeating: true as const })),
  ].sort((a, b) => a.value.start - b.value.start || (a.id < b.id ? -1 : 1));
}

/** The time set aside for a task that is still ahead, or going on now. */
export const setAside = (blocks: TaskBlock[], taskId: string, now: number): TaskBlock[] => blocks.filter((b) => b.value.end > now && b.of.some((t) => t.key === taskId));

/** How far back a block that slipped is still brought up. */
export const SLIPPED_DAYS = 28;

/**
 * Blocks whose time has passed while their task is still open. A task with more time ahead is left out: it is on its way, and
 * there is nothing to decide.
 */
export function slippedBlocks(blocks: TaskBlock[], tasks: PlanTask[], now: number): TaskBlock[] {
  return blocks.filter((b) => !b.repeating && b.value.end <= now && daysBetween(b.value.end, now) <= SLIPPED_DAYS && leftOf(b, blocks, tasks, now).length > 0);
}

/** What a block that passed was for and is still to do, with no more time ahead for it. */
export function leftOf(b: TaskBlock, blocks: TaskBlock[], tasks: PlanTask[], now: number): Thing[] {
  const open = new Set(tasks.filter((t) => !t.done).map((t) => t.id));
  return b.of.filter((t) => open.has(t.key) && setAside(blocks, t.key, now).length === 0);
}

/** A shared block for only some of its to-dos: the others are done, so it is shorter, and says how many it is for. */
export function keeping(b: TaskBlock, left: Thing[]): ScheduleEvent {
  const { value, of } = b, [first, ...rest] = left;
  if (!first || left.length === of.length || !value.about) return value;
  return {
    ...value, end: endWith(value, of.length, left.length), title: value.title === quickTitle(of.length) ? titleOf(left) : value.title,
    about: { app: first.app, task: first.task, title: first.title, ...projectIn(value.about.project), ...(rest.length ? { also: rest.map(({ task, title }) => ({ task, title })) } : {}) },
  };
}

/** Blocks still to come whose task is finished: time that can be freed. */
export function freeable(blocks: TaskBlock[], tasks: PlanTask[], now: number): TaskBlock[] {
  const done = new Set(tasks.filter((t) => t.done).map((t) => t.id));
  return blocks.filter((b) => !b.repeating && b.value.start > now && b.of.every((t) => done.has(t.key)));
}

/** What a block in the grid says of its task: finished, or not (once its time has passed). Null when there is nothing to say. */
export function blockSaid(e: ScheduleEvent, tasks: PlanTask[], now: number): { done: boolean; words: string } | null {
  const of = thingsOf(e), known = of.flatMap((t) => tasks.find((x) => x.id === t.key) ?? []);
  if (known.length === 0) return null;
  const what = known.every((t) => t.note) ? (of.length > 1 ? "To-dos" : "To-do") : "Task";
  // Every one of them has to be known as done; one that is known as open is enough for not.
  if (known.length === of.length && known.every((t) => t.done)) return { done: true, words: `${what} done` };
  if (e.end > now || known.every((t) => t.done)) return null;
  return { done: false, words: known.some((t) => t.done) ? "Some to-dos not done" : `${what} not done` };
}

// ------------------------------------------------------------------ the list

/** The tasks of the panel: due in the week shown or past their date, then the others, each by date with the undated last. A to-do of a note is only ever among the first, and for two weeks past its date. */
export function sortTasks(tasks: PlanTask[], week: Span, now: number): { first: PlanTask[]; others: PlanTask[] } {
  const open = tasks.filter((t) => t.mine && !t.done).map((t, order) => ({ t, order, by: deadlineOf(t) ?? Infinity }))
    .sort((a, b) => (a.by === b.by ? a.order - b.order : a.by - b.by));
  // Its own day is what counts, not the end of it: due on Sunday is due in the week that ends on Sunday.
  const day = (t: PlanTask) => (t.due ? dayFromKey(t.due) : null);
  const back = addDays(startOfDay(now), -TODO_DAYS);
  const soon = open.filter(({ t, by }) => { const d = day(t); return d !== null && (by <= now || d < startOfDay(now) || (d >= week.start && d < week.end)); });
  return { first: soon.flatMap(({ t }) => (t.note && (day(t) ?? 0) < back ? [] : [t])), others: open.filter((x) => !x.t.note && !soon.includes(x)).map((x) => x.t) };
}

/**
 * The person's tasks that the panel would tick for the week shown: due in it or earlier, with no time ahead of them. None when
 * nothing is due in that week itself: what is only late is no news about it.
 */
export function withoutTime(tasks: PlanTask[], blocks: TaskBlock[], week: Span, now: number): PlanTask[] {
  const none = sortTasks(tasks, week, now).first.filter((t) => setAside(blocks, t.id, now).length === 0);
  return none.some((t) => !isEarlier(t, week)) ? none : [];
}
/** Due before the week shown. */
export const isEarlier = (t: Pick<PlanTask, "due">, week: Span): boolean => ((t.due && dayFromKey(t.due)) || week.start) < week.start;

// ------------------------------------------------------------------ words

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const dateFmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

/** "Due today", "Due tomorrow", "Due Fri" within a week, "Due Mar 8"; "Was due Feb 2" once the day has passed. */
export function dueSaid(t: Pick<PlanTask, "due">, now: number): string {
  const day = t.due ? dayFromKey(t.due) : null;
  if (day === null) return "No due date";
  const n = daysBetween(now, day);
  if (n === 0) return "Due today";
  if (n === 1) return "Due tomorrow";
  if (n === -1) return "Was due yesterday";
  if (n < 0) return `Was due ${dateFmt.format(day)}`;
  return n < 7 ? `Due ${dayFmt.format(day)}` : `Due ${dateFmt.format(day)}`;
}

/** "Tue 10 – 11 AM" within a week either way, else with the date: "Tue, Mar 5, 10 – 11 AM". */
export const whenSaid = (s: Span, now: number, hour12: boolean): string => (Math.abs(daysBetween(now, s.start)) < 7 ? holdLabel(s, hour12) : slotLabel(s, now, hour12));

/** The times of one task: "Tue 10 – 11 AM and Wed 2 – 3 PM". */
export const timesSaid = (spans: Span[], now: number, hour12: boolean): string => listWords(spans.map((s) => whenSaid(s, now, hour12)));

/** "4 tasks due this week have no time set aside.", in the panel's own words for the week. `earlier`: some were due before it. `board`: only the Board was asked. */
export function noTimeSaid(count: number, thisWeek: boolean, { earlier = false, board = false } = {}): string {
  const when = thisWeek ? `this week${earlier ? " or earlier" : ""}` : earlier ? "by the end of the week shown" : "in the week shown";
  return `${count} ${board ? "Board " : ""}${count === 1 ? "task" : "tasks"} due ${when} ${count === 1 ? "has" : "have"} no time set aside.`;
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

/** What Fit my tasks writes in a block's notes. Not the words of a to-do: the notes stay with an event that is moved to a shared schedule, `about` does not. */
const noteOf = (of: Ref[]): string => `Set aside for ${of[0]?.app === NOTES_APP ? (of.length > 1 ? "to-dos in Notes" : "a to-do in Notes") : "a Board task"} with Fit my tasks.`;
/** What a block for these is called. */
export const titleOf = (of: Pick<Ref, "title">[]): string => (of.length > 1 ? quickTitle(of.length) : of[0]?.title.trim().slice(0, 120) || "Planned task");

/** The event a proposed time becomes: an Only me block with nobody else on it, like the River's. Null when it could not be stored. */
export function fitBlock(o: { of: Ref[]; me: Person; at: Span }): ScheduleEvent | null {
  const [first, ...rest] = o.of;
  if (!first) return null;
  const about = { app: first.app, task: first.task, title: titleOf([first]), ...projectIn(first.project), ...(rest.length ? { also: rest.map(({ task, title }) => ({ task, title })) } : {}) };
  const value: ScheduleEvent = { title: titleOf(o.of), kind: "build", start: o.at.start, end: o.at.end, host: o.me, attendees: [], notes: noteOf(o.of), about };
  return eventProblem(value) === null ? value : null;
}

/** How long a focus block started from a task's block runs: what is left of it now, else its length, within what Focus takes. */
export function focusMinutes(e: Span, now: number): number {
  const from = e.start <= now && e.end > now ? now : e.start;
  return Math.min(180, Math.max(15, Math.round((e.end - from) / MINUTE)));
}
