// What the person made is never written over when it could not be read: cut short, or written by a newer Reader. Reading leaves out what
// it does not know; a change asks here first. Pure.

/** Thrown when nothing of what is stored can be read. Said to the person as it is. */
export const UNREAD = "What was kept here could not be read. Nothing was changed, and it is still there. An update of Reader, or a backup, may bring it back.";
export const isUnread = (e: unknown): boolean => e instanceof Error && e.message === UNREAD;

/**
 * The rows of a stored `{ v: 1, [list]: rows }` that were left out when it was read (`read`: the ids that were not), to be stored again
 * with the change. Throws when there is something stored and it is not that.
 */
export function leftOut(stored: unknown, list: string, read: Iterable<string>): unknown[] {
  if (stored === undefined || stored === null) return [];
  const o = stored as Record<string, unknown>, rows = typeof stored === "object" && o.v === 1 ? o[list] : undefined;
  if (!Array.isArray(rows)) throw new Error(UNREAD);
  const ids = new Set<unknown>(read);
  return rows.filter((r) => r !== null && !ids.has((r as { id?: unknown }).id));
}
