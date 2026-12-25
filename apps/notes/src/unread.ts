// What is stored and cannot be read here (cut short, or written by a newer Notes) is never written over. Pure.

/** What a change is refused with then, in words for the person. */
export const unread = (what: string): Error => Object.assign(new Error(`${what} could not be read. Nothing was changed, and what was kept is still there. An update of Notes, or a backup, may bring it back.`), { code: "conflict" });

/** The rows of a stored list that `reads` does not know, to be stored again behind the others. Throws when it is not a list at all. */
export function oddRows(stored: unknown, reads: (row: unknown) => boolean, what: string): unknown[] {
  if (stored === undefined || stored === null) return [];
  if (!Array.isArray(stored)) throw unread(what);
  return stored.filter((row) => row !== null && !reads(row));
}
