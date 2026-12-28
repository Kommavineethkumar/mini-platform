// What a record says of the ones it was made one with (bulk.ts `join`; docs/design/builder-app-records-table.md, "The same one twice").
//
// Two records of the same customer become one. Whatever knew the other one by its id keeps finding it: a comment, a link in Mini,
// a hand-over, a field in another app. So the one that stays says itself which it was joined from, and nothing else has to be kept,
// in Mini or in the Portal. It is part of the same act, so Undo takes it away with the rest.
import type { AppRecord } from "./records";

/** Where it says so, beside the app's own fields. What starts with `~` never reaches the app (records.ts `aside`), and no field can have this name. */
export const JOINED_FROM = "~:joined";
/** More than anyone joins into one. The oldest go first. */
export const JOINED_MOST = 60;

/** The record that `id` was joined into, among those of its table. */
export function joinedInto<R extends AppRecord>(rows: Iterable<R>, id: string): R | undefined {
  for (const r of rows) {
    const from = (r as Record<string, unknown>)[JOINED_FROM];
    if (Array.isArray(from) && from.includes(id)) return r;
  }
  return undefined;
}
