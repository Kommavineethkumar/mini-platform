// See a review through (Labs: `labsReviewWork`): how the tasks made from a review's comments (tasks/) stand on the project's board,
// how much of the review is settled by that, and what goes to Schedule to go over the rest. A comment is
// settled when its task is done, and nothing else counts: resolving one is a person's word, and is counted in tasks/. Every answer is
// data: checked, cut and shown as text.
// Pure: no DOM, no SDK.
import { shownName } from "../live/people";
import { line, rec } from "../neighbours/client";
import { taskStatuses } from "../passon/apps";
import { itemId } from "../passon/model";
import { clipWords, oneClean } from "../passon/text";
import type { Note, ReviewView } from "../review";

/** The task made from each comment that has one. */
export type Made = readonly (readonly [comment: string, task: string])[];

/** Where one task stands, as Board says it. */
export interface Life {
  /** Its column, "Done", or that it is not there any more. */
  word: string;
  /** Its own title now. */
  title: string;
  who: string;
  /** `YYYY-MM-DD`, or "". */
  due: string;
  done: boolean;
  gone: boolean;
}

/**
 * Board's list, for these tasks. Null when it is no list of a project's board: a workspace's own board is not where a project's
 * review is worked on. A task it may have left out of a long list has no life here, rather than a wrong one.
 */
export function livesOf(answer: unknown, made: Made): Map<string, Life> | null {
  const { board, tasks } = rec(answer);
  if (!line(rec(board).project) || !Array.isArray(tasks)) return null;
  const by = new Map(tasks.map((t) => [itemId(rec(t).id), rec(t)])), out = new Map<string, Life>();
  for (const [task, said] of taskStatuses(answer, made.map(([, task]) => ({ id: task, item: task })))) {
    const t = by.get(task), due = line(t?.due, 10);
    out.set(task, { word: said.word, title: said.title ?? "", who: line(t?.assignee, 60), due: /^\d{4}-\d{2}-\d{2}$/.test(due) ? due : "", done: said.done === true, gone: said.gone === true });
  }
  return out;
}

export const settledOf = (made: Made, lives: ReadonlyMap<string, Life> | null): Set<string> => new Set(made.flatMap(([comment, task]) => (lives?.get(task)?.done ? [comment] : [])));

const byPage = (notes: readonly Note[]): Note[] => notes.map((n, i) => ({ n, i })).sort((a, b) => a.n.anchor.page - b.n.anchor.page || a.i - b.i).map((x) => x.n);
/** Every comment of the review as it is read, by page: true when it is settled. Null while no task of it is known to be on the board. */
export function progressOf(view: ReviewView, made: Made, lives: ReadonlyMap<string, Life> | null): boolean[] | null {
  if (!made.some(([, task]) => lives?.get(task)?.gone === false)) return null;
  const settled = settledOf(made, lives);
  return byPage(view.comments).map((n) => settled.has(n.id));
}
export const settledWords = (all: readonly boolean[]): string => `${all.filter(Boolean).length} of ${all.length} settled`;
export const ALL_SETTLED = "Everything in this review is settled.";

/** Remembered on this device: how many comments the review had when it was last said that all of it is settled, so that it is said once. */
export const toldKey = (workspace: string, reviewId: string): string => `mini.reader.reviewwork.v1:${encodeURIComponent(workspace)}:${encodeURIComponent(reviewId)}`;
export const readTold = (stored: unknown): number => { const { v, told } = rec(stored); return v === 1 && typeof told === "number" && Number.isSafeInteger(told) && told > 0 ? told : 0; };

/** "Jan 9", with the year when it is another one. */
export function dayWords(due: string, now: Date): string {
  const at = new Date(`${due}T12:00`);
  return Number.isNaN(at.getTime()) ? "" : new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", ...(at.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) }).format(at);
}

// ------------------------------------------------------------------ going over it together

/** The comments nothing says are settled, by page. */
export const openNotes = (view: ReviewView, settled: ReadonlySet<string>): Note[] => byPage(view.comments).filter((n) => !settled.has(n.id));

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
