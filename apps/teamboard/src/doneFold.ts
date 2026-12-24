// The Done column keeps what was finished lately in sight. What has not changed for two weeks waits behind "Show n older
// tasks", so the column does not grow for ever. Nothing is moved or deleted, and a search or a filter looks at all of it. Pure.
import type { Task } from "./core";

/** Done cards that last changed this many days ago, or more, are older. */
export const OLDER_DAYS = 14;
/** This many stay in sight however old they are, and fewer older ones than this are not worth a fold. */
export const KEEP_DONE = 5;

const dayStart = (today: string): number => { const [y = 0, m = 1, d = 1] = today.split("-").map(Number); return new Date(y, m - 1, d - OLDER_DAYS).getTime(); };

/** The ids of the older tasks among `done`; none when there are too few to fold. */
export function olderDone(done: readonly Task[], today: string): ReadonlySet<string> {
  const before = dayStart(today);
  const newest = [...done].sort((a, b) => b.updatedAt - a.updatedAt || b.order - a.order);
  const older = newest.slice(KEEP_DONE).filter((t) => t.updatedAt < before);
  return new Set(older.length < KEEP_DONE ? [] : older.map((t) => t.id));
}

export const olderLabel = (n: number, open: boolean): string => (open ? `Hide ${n} older tasks` : `Show ${n} older tasks`);
