// Lists the person made in Terminal (profiles, snippets, set-ups, agent commands, planned commands). What is stored of one and
// cannot be read, cut short or written by a newer Terminal, is never written over. Pure.

/** `next` with the stored rows that `reads` does not know behind it. Throws, in words, when what is stored is no list at all. */
export function withUnread(next: readonly unknown[], stored: unknown, reads: (row: unknown) => boolean, what: string): unknown[] {
  if (stored === undefined || stored === null) return [...next];
  if (!Array.isArray(stored)) throw new Error(`${what} could not be read. Nothing was changed, and what was kept is still there. An update of Mini, or a backup, may bring them back.`);
  return [...next, ...stored.filter((row) => row !== null && !reads(row))];
}
