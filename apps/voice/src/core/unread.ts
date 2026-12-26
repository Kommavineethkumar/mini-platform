// What the person keeps in Voice and cannot be read here, cut short or written by a newer Voice, is never written over. Pure.

/** The rows of a stored list that `reads` does not know, to be stored again behind the others. Throws, in words, when it is no list. */
export function oddRows(stored: unknown, reads: (row: unknown) => boolean, what: string): unknown[] {
  if (stored === undefined || stored === null) return [];
  if (!Array.isArray(stored)) throw new Error(`${what} could not be read. Nothing was changed, and what was kept is still there. An update of Mini, or a backup, may bring them back.`);
  return stored.filter((row) => row !== null && !reads(row));
}
