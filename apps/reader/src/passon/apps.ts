// Turn words into a task, event or card (Labs: `labsPassOn`): exactly what goes to Board, Schedule and Flashcards, and how their
// answers are read. Every id here is named in the manifest's `actions.invoke`. An answer is another app's data: each part is
// checked, cut and shown as text. Pure: no DOM, no SDK.
import type { Context } from "@mini/types";
import { isTeamWorkspace } from "@mini/types/workspace";
import { BOARD_APP, line, rec, SCHEDULE_APP } from "../neighbours/client";
import { isStamp, itemId, KIND_WORD, type Kind, type Mark } from "./model";
import { PASS_TASK } from "./switch";
import { clipWords, oneClean } from "./text";
import { eventNotes, taskNotes } from "./words";

export const FLASHCARDS_APP = "dev.mini.flashcards";
export const READER_APP = "dev.mini.reader";
export const ACTIONS = {
  addTask: "teamboard.task.create.v1", tasks: "teamboard.tasks.list.v1",
  addEvent: "schedule.event.create.v1", undoEvent: "schedule.event.undo.v1", openTimes: "schedule.time.open.v1", events: "schedule.about.list.v1",
  addCard: "flashcards.cards.add.v1", dropCard: "flashcards.cards.delete.v1",
} as const;
/** What each kind needs to be offered at all. */
export const NEEDS: Record<Kind, string> = { task: ACTIONS.addTask, event: ACTIONS.addEvent, card: ACTIONS.addCard };
export const WANTED: readonly string[] = Object.values(ACTIONS);
export const KIND_ICON: Record<Kind, string> = { task: "kanban", event: "cal", card: "layers" };
export const APP_OF: Record<Kind, string> = { task: BOARD_APP, event: SCHEDULE_APP, card: FLASHCARDS_APP };
export const APP_NAME: Record<Kind, string> = { task: "Board", event: "Schedule", card: "Flashcards" };

// ------------------------------------------------------------------ what is sent

/** The passage as it is handed over: its words, and the PDF's title and page. Never the file or its place. */
export interface From { pdf: string; page: number; passage: string }
export const EVENT_MINUTES = 30;
export const SIDE_MAX = 1000;

export const taskInput = (from: From, title: string, due: string) => ({ title, notes: taskNotes(from, from.passage, title), ...(due ? { due } : {}) });
export const eventInput = (from: From, id: string, title: string, date: string, time: string) =>
  ({ title, date, time, minutes: EVENT_MINUTES, notes: eventNotes(from, from.passage), about: { app: READER_APP, task: `${PASS_TASK}${id}`, title } });
export const cardInput = (front: string, back: string) => ({ front: clipWords(oneClean(front), SIDE_MAX), back: clipWords(oneClean(back), SIDE_MAX) });
export const timesInput = { minutes: EVENT_MINUTES, limit: 3 };

/** The button that sends it, and the line under it: where it goes and who sees what there. */
export const addWords = (kind: Kind, team: boolean): string => (kind === "task" ? (team ? "Add to the team board" : "Add to your board") : kind === "event" ? "Add to your schedule" : "Add to Flashcards");
export const whoSees = (kind: Kind, team: boolean): string =>
  kind === "card" ? "Goes to the deck you changed last. Nothing else goes with it."
  : `${kind === "task" && team ? "Everyone there can see it" : "Only you see it"}, with these words, the PDF’s title and the page.`;

// ------------------------------------------------------------------ what comes back

/** What was made, or why nothing was, in one sentence. */
export type Made = { item: string; status?: Status; start?: string; end?: string; deck?: string; undo?: { action: string; input: Record<string, unknown> }; said: string } | { problem: string };

const ODD = (kind: Kind) => `${APP_NAME[kind]} answered something Reader could not read. Look there before you add it again.`;
/** Another app's sentence, when it is one a person can read. */
const theirs = (v: unknown, otherwise: string): string => line(v, 200) || otherwise;

export function readMade(kind: Kind, answer: unknown, now: number): Made {
  const r = rec(answer);
  if (kind === "task") {
    const t = rec(r.task), item = itemId(t.id), column = line(t.column, 60);
    return item ? { item, said: "Added to Board", ...(column ? { status: { word: column } } : {}) } : { problem: ODD(kind) };
  }
  if (kind === "event") {
    const item = itemId(r.id);
    // The same event again (a second try after a late answer) is said not to be created, and is this one.
    if (!item) return { problem: r.created === false ? theirs(r.message, "That event was not added. Try again.") : ODD(kind) };
    const start = isStamp(r.start) ? r.start : undefined, end = isStamp(r.end) ? r.end : undefined;
    return {
      item, said: `Added to Schedule${start ? `, ${whenWords(start, now)}` : ""}`, ...(start && end ? { start, end } : {}),
      ...(typeof r.version === "number" ? { undo: { action: ACTIONS.undoEvent, input: { id: item, version: r.version } } } : {}),
    };
  }
  const deck = rec(r.deck), name = line(deck.name, 60), id = itemId(deck.id);
  if (r.added === 0) return { problem: `${name || "That deck"} has this card already.` };
  const undo = rec(r.undo), input = rec(undo.input), ids = Array.isArray(input.cards) ? input.cards.map(itemId) : [];
  const item = ids[0] || id;
  if (!item) return { problem: ODD(kind) };
  // Only the one way back Flashcards is known to offer, and only for the card that was just made.
  const back = undo.action === ACTIONS.dropCard && ids.length === 1 && ids[0] && id && input.deck === id;
  return {
    item, said: `Added to ${name || "Flashcards"}`, ...(id ? { deck: id } : {}),
    ...(back ? { undo: { action: ACTIONS.dropCard, input: { deck: id, cards: ids, ...(input.emptyDeckToo === true ? { emptyDeckToo: true } : {}) } } } : {}),
  };
}

export interface OpenTime { date: string; time: string }
/** The next open times of Schedule's answer, at most three; none when it gave no usable answer. */
export function readOpenTimes(answer: unknown): OpenTime[] {
  const { times } = rec(answer);
  return (Array.isArray(times) ? times : []).map((t) => rec(t).start).filter(isStamp).slice(0, timesInput.limit).map((s) => ({ date: s.slice(0, 10), time: s.slice(11) }));
}

// ------------------------------------------------------------------ how it stands now

/** What the margin says after the kind's word. Nothing at all while the other app has not said. */
export interface Status { word: string; done?: boolean; gone?: boolean; /** The thing's own title now. */ title?: string; /** An event's start now. */ start?: string }
export type Statuses = ReadonlyMap<string, Status>;

/** The most tasks Board lists. An answer this long may have left some out. */
export const TASKS_MAX = 500;
/** The most tasks Schedule is asked about at once (`schedule.about.list.v1`). */
export const EVENTS_MAX = 100;

/** Board's list, for the marks on that board. */
export function taskStatuses(answer: unknown, marks: readonly Mark[]): Map<string, Status> {
  const out = new Map<string, Status>(), { tasks, board } = rec(answer);
  if (!Array.isArray(tasks)) return out;
  const b = rec(board), columns = Array.isArray(b.columns) ? b.columns : [];
  // Board's own rule: the review's last column, else the last one there is.
  const done = itemId(b.doneColumn) || itemId(rec(columns.at(-1)).id);
  const by = new Map(tasks.map((t) => [itemId(rec(t).id), rec(t)]));
  for (const m of marks) {
    const t = by.get(m.item), column = line(t?.column, 60), title = line(t?.title, 200);
    if (t && column) out.set(m.id, { word: done && t.columnId === done ? "Done" : column, ...(done && t.columnId === done ? { done: true } : {}), ...(title ? { title } : {}) });
    else if (!t && tasks.length < TASKS_MAX) out.set(m.id, { word: "no longer on the board", gone: true });
  }
  return out;
}

/** The marks to ask Schedule about: those still ahead first, then the last ones made. */
export const eventsToAsk = (marks: readonly Mark[], now: number): Mark[] =>
  marks.filter((m) => m.kind === "event").sort((a, b) => Number(ahead(b, now)) - Number(ahead(a, now)) || b.at - a.at).slice(0, EVENTS_MAX);
const ahead = (m: Mark, now: number): boolean => !m.end || new Date(m.end).getTime() > now;

/** Schedule's list, which has only what is on now or still to come. */
export function eventStatuses(answer: unknown, asked: readonly Mark[], now: number): Map<string, Status> {
  const out = new Map<string, Status>(), { events, incomplete } = rec(answer);
  if (!Array.isArray(events)) return out;
  const starts = new Map<string, string>();
  for (const e of events.map(rec)) if (typeof e.task === "string" && isStamp(e.start) && !starts.has(e.task)) starts.set(e.task, e.start);
  for (const m of asked) {
    const start = starts.get(`${PASS_TASK}${m.id}`);
    if (start) out.set(m.id, { word: whenWords(start, now), start });
    // Over: it is where it was made for, as far as anyone here knows.
    else if (!ahead(m, now)) { if (m.start) out.set(m.id, { word: `was ${whenWords(m.start, now)}`, start: m.start }); }
    else if (incomplete !== true) out.set(m.id, { word: "no longer coming up", gone: true });
  }
  return out;
}

const hour12 = (): boolean => { try { return new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 ?? true; } catch { return true; } };
/** "Today 2:00 PM", "Thu 2:00 PM", or "Thu, Jan 9, 2:00 PM" a week or more away. */
export function whenWords(stamp: string, now: number): string {
  const at = new Date(stamp), today = new Date(now);
  const days = Math.round((new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 86_400_000);
  const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: hour12() }).format(at).replace(/[\u2009\u202f\u00a0]/g, " ");
  if (days === 0) return `Today ${time}`;
  const day = new Intl.DateTimeFormat("en-US", days > 0 && days < 7 ? { weekday: "short" } : { weekday: "short", month: "short", day: "numeric" }).format(at);
  return `${day}${days > 0 && days < 7 ? "" : ","} ${time}`;
}

export const noteWords = (kind: Kind, status: Status | undefined): string => [KIND_WORD[kind], status?.word].filter(Boolean).join(" · ");

// ------------------------------------------------------------------ opening it there

/** The board in front: a project's id, or "" for the workspace's own. A personal workspace has one board, whatever is in front. */
export const boardHere = (at: Context | undefined): string => (isTeamWorkspace(at) ? itemId(at.project) : "");

/** Where a press opens it. A task put on another project's board opens there. */
export function openThere(m: Mark, status: Status | undefined, now: number, at: Context | undefined): { app: string; view: string; params: Record<string, unknown>; context?: Context } {
  const to = { app: APP_OF[m.kind], view: "main" };
  if (m.kind === "task") {
    if (!at || (m.board ?? "") === boardHere(at)) return { ...to, params: { task: m.item } };
    const { project: _here, ...rest } = at;
    return { ...to, params: { task: m.item }, context: { ...rest, ...(m.board ? { project: m.board } : {}) } };
  }
  const start = status?.start ?? m.start;
  if (m.kind === "event") return { ...to, params: start ? { day: start.slice(0, 10), at: now } : {} };
  return { ...to, params: m.deck ? { deck: m.deck } : {} };
}
