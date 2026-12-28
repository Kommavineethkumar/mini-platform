// Two shared records that were made one (Builder's Records window): the one that stays says which it was joined from, beside its
// fields, and what was said about those is said about it now. The comments themselves stay as they are, so when it is taken back
// each record has its own again.
import type { RecordValue } from "./teamRecords";

/** The same name as in Builder (apps/builder/src/core/app/joined.ts). */
export const JOINED_FROM = "~:joined";

/** Which records this one was joined from. */
export function joinedFrom(value: unknown): string[] {
  const from = value && typeof value === "object" ? (value as Record<string, unknown>)[JOINED_FROM] : null;
  return Array.isArray(from) ? from.filter((id): id is string => typeof id === "string") : [];
}
/** The record with this id among those of its table, or the one it was joined into. */
export const homeIn = <E extends { id: string; value: unknown }>(rows: readonly E[], id: string): E | undefined => rows.find((e) => e.id === id) ?? rows.find((e) => joinedFrom(e.value).includes(id));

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
      for (const e of room.entries()) for (const one of joinedFrom(e.value)) of.set(one, e.id);
    }
    return of.get(id);
  };
}
