// Two shared records that were made one (Builder's Records window): the one that stays says which it was joined from, beside its
// fields, and what was said about those is said about it now. The comments themselves stay as they are, so when it is taken back
// each record has its own again.
import type { RecordValue } from "./teamRecords";

/** The same name as in Builder (apps/builder/src/core/app/joined.ts). */
export const JOINED_FROM = "~:joined";

type Room = { get(id: string): unknown; entries(): readonly { id: string; value: RecordValue }[] };

/** Where a record is now: its own id, that of the one it was joined into, or undefined where neither is there. */
export function joinedHomes(rooms: ReadonlyMap<string, Room>): (table: string, id: string) => string | undefined {
  const into = new Map<string, Map<string, string>>();
  return (table, id) => {
    const room = rooms.get(table);
    if (!room || room.get(id)) return room && id;
    let of = into.get(table);
    if (!of) {
      of = new Map();
      into.set(table, of);
      for (const e of room.entries()) {
        const from = e.value[JOINED_FROM];
        if (Array.isArray(from)) for (const one of from) if (typeof one === "string") of.set(one, e.id);
      }
    }
    return of.get(id);
  };
}
