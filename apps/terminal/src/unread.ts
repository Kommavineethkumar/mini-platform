// Lists the person made in Terminal (profiles, snippets, set-ups, agent commands, planned commands). What is stored of one and
// cannot be read, cut short or written by a newer Terminal, is never written over. Pure.

/** `next` with the stored rows that `reads` does not know behind it. Throws, in words, when what is stored is no list at all. */
export function withUnread(next: readonly unknown[], stored: unknown, reads: (row: unknown) => boolean, what: string): unknown[] {
  if (stored === undefined || stored === null) return [...next];
  if (!Array.isArray(stored)) throw new Error(`${what} could not be read. Nothing was changed, and what was kept is still there. An update of Mini, or a backup, may bring them back.`);
  return [...next, ...stored.filter((row) => row !== null && !reads(row))];
}

/**
 * A change made here, put onto the rows as they are stored now. `was`: what this view showed before the change. Rows this view never
 * knew stay, and one it left alone is taken as it is stored: changed somewhere else, or gone.
 */
export function mergeRows<T extends { id: string }>(next: readonly T[], was: readonly T[], stored: readonly T[]): T[] {
  const same = (a: T | undefined, b: T) => a !== undefined && JSON.stringify(a) === JSON.stringify(b);
  const had = new Map(was.map((r) => [r.id, r])), kept = new Map(stored.map((r) => [r.id, r])), mine = new Set(next.map((r) => r.id));
  return [
    ...next.flatMap((r) => (same(had.get(r.id), r) ? kept.get(r.id) ?? [] : r)),
    ...stored.filter((r) => !had.has(r.id) && !mine.has(r.id)),
  ];
}
