// How far a person has read the comments of each task: one small record a board, kept on this device for one person of one
// organisation (NewComments.tsx keeps it). Pure: what is kept, how two windows' records become one, and what is new.
//
// A task's comments are only ever added to, and always come oldest first, so "the first n are read" says everything. What
// somebody wrote themselves is not new to them, wherever they wrote it: a count alone cannot tell that, the comments can.
import { bare } from "./core";
import type { Comment, Task } from "./core";

export interface Marks {
  v: 1;
  /** A task without a number has nothing read. False once the record was cut to its size: then nothing is known about it. */
  whole: boolean;
  /** How many comments are read, by task id. */
  read: Readonly<Record<string, number>>;
}

/** Tasks in one record. On a bigger board those that changed longest ago are left out, and nothing is called new on them. */
export const MARKS_CAP = 2000;

export const marksKey = (org: string | undefined, meId: string, boardId: string): string => `teamboard.read.${bare(org)}.${bare(meId)}.${bare(boardId)}`;

const count = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;

/** What was stored, or null when any of it is not what this file writes: then the board is seen for the first time. */
export function parseMarks(raw: unknown): Marks | null {
  if (!raw || typeof raw !== "object") return null;
  const { v, whole, read } = raw as Partial<Record<keyof Marks, unknown>>;
  if (v !== 1 || typeof whole !== "boolean" || !read || typeof read !== "object" || Array.isArray(read)) return null;
  const rows = Object.entries(read);
  return rows.length <= MARKS_CAP * 2 && rows.every(([, n]) => count(n)) ? { v, whole, read: read as Marks["read"] } : null;
}

type Counted = Pick<Task, "id" | "commentCount" | "updatedAt">;

/** The first time a person sees a board: all that is written there counts as read. */
export const firstMarks = (tasks: readonly Counted[]): Marks =>
  fitMarks({ v: 1, whole: true, read: Object.fromEntries(tasks.filter((t) => t.commentCount > 0).map((t) => [t.id, t.commentCount])) }, tasks);

/** At most `MARKS_CAP` tasks: the ones that changed last stay. */
export function fitMarks(m: Marks, tasks: readonly Counted[]): Marks {
  const rows = Object.entries(m.read);
  if (rows.length <= MARKS_CAP) return m;
  const at = new Map(tasks.map((t) => [t.id, t.updatedAt]));
  return { v: 1, whole: false, read: Object.fromEntries(rows.sort((a, b) => (at.get(b[0]) ?? 0) - (at.get(a[0]) ?? 0)).slice(0, MARKS_CAP)) };
}

/** How many of a task's comments are read, or undefined when nothing is known about it. */
export const readOf = (m: Marks | null | undefined, id: string): number | undefined => !m ? undefined : Object.hasOwn(m.read, id) ? m.read[id] : m.whole ? 0 : undefined;

/** The first `n` comments of a task are read. Never fewer than before: another window may be further. */
export const markRead = (m: Marks, id: string, n: number): Marks => count(n) && n > (readOf(m, id) ?? -1) ? { ...m, read: { ...m.read, [id]: n } } : m;

/** Tasks that are gone from the board. */
export function forgetMarks(m: Marks, gone: Iterable<string>): Marks {
  const left = new Set(Object.keys(m.read)), before = left.size;
  for (const id of gone) left.delete(id);
  return left.size === before ? m : { ...m, read: Object.fromEntries(Object.entries(m.read).filter(([id]) => left.has(id))) };
}

type Written = Pick<Comment, "id" | "author" | "from">;
/** Which comments somebody else wrote, by their place. A bot's words are not its owner's. */
export const byOthers = (comments: readonly Written[], meId: string): number[] =>
  comments.flatMap((c, i) => (c.author?.id === bare(meId) && !c.from ? [] : [i]));
export const newAmong = (others: readonly number[], read: number): number => others.filter((i) => i >= read).length;
/** The first comment that is new, by its id. */
export const firstNew = (comments: readonly Written[], meId: string, read: number): string | null =>
  comments[byOthers(comments, meId).find((i) => i >= read) ?? -1]?.id ?? null;
