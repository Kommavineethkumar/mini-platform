// Finished work of a made app, out of the way (docs/design/builder-app-archive.md). The record stays where it is and says so itself,
// beside its fields, so what looks for it or links to it still finds it. Whoever draws a list of work leaves it out. Pure.

/** Where a record says that it is archived. `recordTools` (apps/builder/src/core/app/records.ts) has the same word written out: it is one closed function. */
export const ARCHIVED = "~:old";

/** Whether the stored value of a record says that it is archived. */
export function isArchived(value: unknown): boolean {
  const mark = value && typeof value === "object" ? (value as Record<string, unknown>)[ARCHIVED] : null;
  return !!mark && typeof mark === "object" && typeof (mark as { at?: unknown }).at === "number";
}
