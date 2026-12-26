// Apps the person keeps off the island (the `quietApps` setting). What is urgent, like a call or something that waits for an answer
// now, still shows: keeping an app off is about its everyday progress.
import type { PresentedActivity } from "@mini/sdk/island";

export interface QuietApp { id: string; name: string }
const MAX_QUIET = 100;

/** The setting as a clean list, each app once. Anything else in it is left out. */
export function readQuiet(v: unknown): QuietApp[] {
  const out: QuietApp[] = [];
  for (const x of Array.isArray(v) ? v : []) {
    const { id, name } = (x ?? {}) as { id?: unknown; name?: unknown };
    if (typeof id !== "string" || !id || out.some((q) => q.id === id)) continue;
    out.push({ id, name: typeof name === "string" && name ? name : id });
    if (out.length === MAX_QUIET) break;
  }
  return out;
}

export const withoutQuiet = (items: readonly PresentedActivity[], quiet: readonly QuietApp[]): PresentedActivity[] =>
  items.filter((a) => a.priority === "urgent" || !quiet.some((q) => q.id === a.appId));

export const addQuiet = (quiet: readonly QuietApp[], app: QuietApp): QuietApp[] => readQuiet([...quiet, app]);
export const dropQuiet = (quiet: readonly QuietApp[], id: string): QuietApp[] => quiet.filter((q) => q.id !== id);
