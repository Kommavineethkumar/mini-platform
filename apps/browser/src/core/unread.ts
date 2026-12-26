// What a person kept in the Browser and cannot be read here, cut short or written by a newer Browser, is never written over. Pure.

/** Why a change is refused then, in words for the person. */
export const unread = (what: string): Error => Object.assign(new Error(`${what} could not be read. Nothing was changed, and what was kept is still there. An update of Mini, or a backup, may bring them back.`), { code: "conflict" });

/** The rows of a stored list that `reads` does not know, to be stored again behind the others. Throws when it is no list at all. */
export function oddRows(rows: unknown, reads: (row: unknown) => boolean, what: string): unknown[] {
  if (rows === undefined || rows === null) return [];
  if (!Array.isArray(rows)) throw unread(what);
  return rows.filter((row) => row !== null && !reads(row));
}
