// What an archived record says of itself (docs/design/builder-app-archive.md).
//
// Finished work gets out of the way without going anywhere: the record stays where it is, with its links, its comments and what
// was handed over, and says itself that it is archived, when and by whom. Whoever draws a list leaves it out; whoever looks for it,
// or follows a link to it, still finds it. Taking the mark off brings it back as it was. An older version of the app does not know
// the mark, keeps it, and simply goes on showing the record.
//
// The code that reads and writes it is in `recordTools` (records.ts: `old`, `shelve`), which the page, the worker, jobs and tools all have.
import { ARCHIVED } from "@mini/types/archivedRecords";
import type { AppRecord } from "./records";

export { ARCHIVED };
/** How long finished work stays untouched before the Records window offers to archive it. */
export const ARCHIVE_AFTER_DAYS = 90;

export interface ArchivedMark {
  /** When, in milliseconds. */
  at: number;
  /** Who, by name; "" where the app is not shared. */
  by: string;
}
/** A record's mark, or null where it is not archived. */
export function archivedMark(r: AppRecord | Record<string, unknown>): ArchivedMark | null {
  const v = (r as Record<string, unknown>)[ARCHIVED] as { at?: unknown; by?: unknown } | null | undefined;
  return v && typeof v === "object" && typeof v.at === "number" ? { at: v.at, by: typeof v.by === "string" ? v.by : "" } : null;
}
