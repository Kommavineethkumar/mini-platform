// A list the person made is never written over when it could not be read: cut short, or written by a newer Canvas. Pure.

/**
 * The rows of a stored list that were left out when it was read (`readable` says which were not), to be stored again with a change.
 * `rows` is the list as it is stored, nothing for a first one; throws when it is not a list, and nothing is written then.
 */
export function leftOut(rows: unknown, readable: (row: unknown) => boolean, what: string): unknown[] {
  if (rows === undefined || rows === null) return [];
  if (!Array.isArray(rows)) throw new Error(`${what} could not be read. Nothing was changed, and what was kept is still there. An update of Canvas, or a backup, may bring it back.`);
  return rows.filter((r) => r !== null && !readable(r));
}
/** The list under `name` of a stored `{ v: 1 }`: absent where nothing is stored, and no list (`leftOut` throws) where it is something else. */
export const listIn = (raw: unknown, name: string): unknown => {
  if (raw === undefined || raw === null) return undefined;
  const o = raw as Record<string, unknown>;
  return typeof raw === "object" && o.v === 1 && Array.isArray(o[name]) ? o[name] : false;
};
