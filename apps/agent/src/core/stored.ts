// A list the person made is never written over when it could not be read: cut short, or written by a newer Mini. Pure.

/**
 * The rows of a stored list that its reader leaves out, to be stored again beside a change. `readable` answers whether a row can be
 * read. Throws when what is stored is not a list at all, so that nothing is written then.
 */
export function leftOut(stored: unknown, readable: (row: unknown) => boolean, what: string): unknown[] {
  if (stored === undefined || stored === null) return [];
  if (!Array.isArray(stored)) throw new Error(`${what} could not be read. Nothing was changed, and what was kept is still there. An update of Mini, or a backup, may bring them back.`);
  return stored.filter((row) => row !== null && !readable(row));
}
