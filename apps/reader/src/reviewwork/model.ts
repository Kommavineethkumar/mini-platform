// See a review through (Labs: `labsReviewWork`): what goes to Board and Schedule, which task came from which comment, and how much
// of the review is settled. The Portal knows nothing of tasks, so a comment's task is known in two ways only: this device
// remembers the ones made here, and a reply "Made a task: …" that a person chose to write names one everybody can look up on the
// project's board. Every answer and every stored value is data: checked, cut and shown as text. Pure: no DOM, no SDK.
import { userAddress } from "@mini/types";
import { shownName } from "../live/people";
import { line, rec } from "../neighbours/client";
import { taskStatuses } from "../passon/apps";
import { itemId, LIMITS as MARK_LIMITS } from "../passon/model";
import { clipWords, oneClean, tidy } from "../passon/text";
import { dayIn, TITLE_MAX, titleOf } from "../passon/words";
import type { Note, ReviewView } from "../review";

export const PEOPLE = "teamboard.project.people.v1";

// ------------------------------------------------------------------ what is sent

/** How much of a comment goes with its task. */
const COMMENT_MAX = 2000;
const lines = (s: string): string => s.split(/\r?\n/).map(tidy).join("\n").replace(/\n{3,}/g, "\n\n").trim();

export const firstTitle = (note: Pick<Note, "body">): string => titleOf(oneClean(note.body));
export const firstDue = (note: Pick<Note, "body">, now: Date): string => dayIn(oneClean(note.body), now);

/** Where the task is from, and the comment. No file name, no link, no other comment. */
export const taskNotes = (review: string, note: Pick<Note, "body" | "anchor">): string =>
  `From the review of “${clipWords(oneClean(review), 150)}”, page ${note.anchor.page}\n\n${clipWords(lines(note.body), COMMENT_MAX)}`;

export interface TaskAsk { title: string; /** A person's id on that board, or "". */ who: string; /** `YYYY-MM-DD`, or "". */ due: string }
export function taskInput(review: string, note: Pick<Note, "body" | "anchor">, ask: TaskAsk): { title: string; notes: string; assignee?: string; due?: string } {
  const assignee = ask.who ? userAddress(ask.who) : null;
  return { title: ask.title, notes: taskNotes(review, note), ...(assignee ? { assignee } : {}), ...(/^\d{4}-\d{2}-\d{2}$/.test(ask.due) ? { due: ask.due } : {}) };
}
export const cleanTitle = (title: string): string => clipWords(oneClean(title), TITLE_MAX);

/** The person's own reply that tells the others. The words before the title are how another Reader knows it, so they stay as they are. */
const MADE = "Made a task: ";
export const replyWords = (title: string): string => MADE + title;

// ------------------------------------------------------------------ the board

export interface BoardSeen { /** The project's name, as Board says it. */ name: string; readOnly: boolean; answer: unknown }

/** Board's list, when it is a project's board. A workspace's own board is not where a project's review is worked on. */
export function readBoard(answer: unknown): BoardSeen | null {
  const { board, tasks } = rec(answer), b = rec(board), name = line(b.project, 80);
  return name && Array.isArray(tasks) ? { name, readOnly: b.readOnly !== undefined && b.readOnly !== false, answer } : null;
}

/** The list with the tasks just made here, which an answer already on its way may not have yet. */
export function withMade(seen: BoardSeen, made: readonly unknown[]): BoardSeen {
  const answer = rec(seen.answer), tasks = answer.tasks as unknown[], there = new Set(tasks.map((t) => rec(t).id));
  const more = made.filter((t) => !there.has(rec(t).id));
  return more.length ? { ...seen, answer: { ...answer, tasks: [...tasks, ...more] } } : seen;
}

export interface Teammate { id: string; name: string }
const PEOPLE_MAX = 200;
/** The people the board can give a task to, by name. One with an id that no address can hold is left out. */
export function readPeople(answer: unknown): Teammate[] {
  const { people } = rec(answer), out = new Map<string, Teammate>();
  for (const raw of Array.isArray(people) ? people.slice(0, PEOPLE_MAX) : []) {
    const id = itemId(rec(raw).id);
    if (id && userAddress(id) && !out.has(id)) out.set(id, { id, name: shownName(rec(raw).name) });
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
}

// ------------------------------------------------------------------ what this device remembers

/** A task made here from a comment. */
export interface Link { note: string; item: string; title: string }
/** `told`: how many comments the review had when it was last said that all of it is settled, so that it is said once. */
export interface Kept { links: readonly Link[]; told: number }
export const LINKS_MAX = 200;
const NOTE_ID = /^[A-Za-z0-9_-]{1,80}$/;
export const NOTHING: Kept = { links: [], told: 0 };

export const workKey = (workspace: string, reviewId: string): string => `mini.reader.reviewwork.v1:${encodeURIComponent(workspace)}:${encodeURIComponent(reviewId)}`;

/** What was stored, each link checked by itself: a bad one is left out, never the lot. */
export function readKept(stored: unknown): Kept {
  const r = rec(stored), links = new Map<string, Link>();
  if (r.v !== 1) return NOTHING;
  for (const raw of Array.isArray(r.links) ? r.links.slice(-LINKS_MAX) : []) {
    const { note, item, title } = rec(raw), id = itemId(item);
    if (typeof note === "string" && NOTE_ID.test(note) && id) links.set(note, { note, item: id, title: line(title, MARK_LIMITS.title) || "Task" });
  }
  return { links: [...links.values()], told: typeof r.told === "number" && Number.isSafeInteger(r.told) && r.told > 0 ? r.told : 0 };
}
export const writeKept = (k: Kept) => ({ v: 1 as const, links: k.links, ...(k.told ? { told: k.told } : {}) });
/** A comment has one task here: the last one made. */
export const withLink = (k: Kept, link: Link): Kept => ({ ...k, links: [...k.links.filter((l) => l.note !== link.note), link].slice(-LINKS_MAX) });

// ------------------------------------------------------------------ which comment has which task, and how it stands

export interface NoteWork {
  /** The task on the board, or "" for one that is not there any more. */
  item: string;
  title: string;
  /** Its column, "Done", or "" while Board has not said. */
  word: string;
  who: string;
  due: string;
  done: boolean;
}

/** The titles that replies to this comment say a task was made with, the last one first. */
const claimsOf = (note: Note): string[] => note.replies.flatMap((r) => (typeof r.body === "string" && r.body.startsWith(MADE) ? [oneClean(r.body.slice(MADE.length))] : [])).filter(Boolean).reverse();

/** What teammates' replies say, for comments with no task from here: when it changes, the board is looked at again. */
export const claimsKey = (view: ReviewView, links: readonly Link[]): string => {
  const own = new Set(links.map((l) => l.note));
  return JSON.stringify(view.comments.filter((n) => !own.has(n.id)).flatMap((n) => claimsOf(n).map((title) => [n.id, title])));
};

/** Board cuts the notes it lists. What is left is enough to know them by. */
const KNOWN_BY = 400;

export function workOf(view: ReviewView, links: readonly Link[], board: BoardSeen | null): Map<string, NoteWork> {
  const out = new Map<string, NoteWork>(), here = new Map(links.map((l) => [l.note, l]));
  const all = rec(board?.answer).tasks, tasks = Array.isArray(all) ? all.map(rec) : [];
  const byId = new Map(tasks.map((t) => [itemId(t.id), t]));
  // Looked up by title, so that a long board is gone through once.
  const byTitle = new Map<string, Record<string, unknown>[]>();
  for (const t of tasks) { const title = oneClean(t.title); byTitle.set(title, [...byTitle.get(title) ?? [], t]); }
  /** The one task on the board with that title and this comment in its notes. Two of them, or none, and nothing is said. */
  const claimed = (note: Note): string => {
    const from = oneClean(taskNotes(view.review.title, note)).slice(0, KNOWN_BY);
    for (const title of claimsOf(note)) {
      const found = (byTitle.get(title) ?? []).filter((t) => oneClean(t.notes).startsWith(from));
      const id = found.length === 1 ? itemId(found[0]?.id) : "";
      if (id) return id;
    }
    return "";
  };
  const items: { id: string; item: string }[] = [];
  for (const note of view.comments) {
    const own = here.get(note.id), item = own && (!board || byId.has(own.item) || !claimsOf(note).length) ? own.item : claimed(note) || own?.item || "";
    if (item) items.push({ id: note.id, item });
  }
  const statuses = board ? taskStatuses(board.answer, items) : null;
  for (const { id, item } of items) {
    const said = statuses?.get(id), t = byId.get(item), due = line(t?.due, 10);
    out.set(id, {
      item: said?.gone ? "" : item, title: said?.title ?? here.get(id)?.title ?? "Task", word: said?.word ?? "", done: said?.done === true,
      who: line(t?.assignee, 60), due: /^\d{4}-\d{2}-\d{2}$/.test(due) ? due : "",
    });
  }
  return out;
}

/** Every comment of the review as it is read, by page: true when it is settled. Null while there is nothing true to say. */
export function progressOf(view: ReviewView, work: ReadonlyMap<string, NoteWork>, board: BoardSeen | null): boolean[] | null {
  if (!board || ![...work.values()].some((w) => w.item)) return null;
  return byPage(view.comments).map((n) => work.get(n.id)?.done === true);
}
const byPage = (notes: readonly Note[]): Note[] => notes.map((n, i) => ({ n, i })).sort((a, b) => a.n.anchor.page - b.n.anchor.page || a.i - b.i).map((x) => x.n);

export const settledWords = (all: readonly boolean[]): string => `${all.filter(Boolean).length} of ${all.length} settled`;
export const ALL_SETTLED = "Everything in this review is settled.";

/** "Jan 9", with the year when it is another one. */
export function dayWords(due: string, now: Date): string {
  const at = new Date(`${due}T12:00`);
  return Number.isNaN(at.getTime()) ? "" : new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", ...(at.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) }).format(at);
}

// ------------------------------------------------------------------ going over it together

/** The comments nothing says are settled. */
export const openNotes = (view: ReviewView, work: ReadonlyMap<string, NoteWork>): Note[] => byPage(view.comments).filter((n) => !work.get(n.id)?.done);

/** Three minutes a comment, to the next five, from a quarter of an hour to an hour. */
export const minutesFor = (comments: number): number => Math.min(60, Math.max(15, Math.ceil((comments * 3) / 5) * 5));

/** What an event of Schedule holds (`apps/schedule/src/model.ts`, LIMITS), with a little room. */
const EVENT_TITLE = 120, EVENT_NOTES = 1900, POINT_MAX = 160;
const two = (n: number) => String(n).padStart(2, "0");
const stamp = (at: Date): string => `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}T${two(at.getHours())}:${two(at.getMinutes())}`;

/** The comments as a list to go through: page, who wrote it, and its first words. */
export function agendaOf(title: string, notes: readonly Note[]): string {
  let out = `From the review of “${title}”. ${notes.length} comments to settle:`;
  for (const [i, n] of notes.entries()) {
    const point = `\n${i + 1}. Page ${n.anchor.page}, ${shownName(n.author?.name)}: ${clipWords(oneClean(n.body), POINT_MAX)}`, rest = `\nAnd ${notes.length - i} more in the review.`;
    if (out.length + point.length + rest.length > EVENT_NOTES) return out + rest;
    out += point;
  }
  return out;
}

/** A `create.event` for Schedule's own form. `open`: the next time it said is open; without one, the next half hour, as a new event there has. */
export function meetingData(view: ReviewView, notes: readonly Note[], open: { date: string; time: string } | undefined, now: number) {
  const { id, latestRevision } = view.review, title = clipWords(oneClean(view.review.title), 100);
  const said = open ? new Date(`${open.date}T${open.time}`) : null;
  const start = said && said.getTime() > now ? said : new Date(Math.ceil((now + 1) / 1_800_000) * 1_800_000);
  return {
    title: `Go over “${title}”`.slice(0, EVENT_TITLE), notes: agendaOf(title, notes),
    start: stamp(start), end: stamp(new Date(start.getTime() + minutesFor(notes.length) * 60_000)),
    back: { view: "main", params: { review: { reviewId: id, revision: latestRevision, page: 1 } } },
  };
}
