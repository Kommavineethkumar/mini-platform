// Where tasks of a personal board came from, as this device keeps it beside them (useArrivals.ts writes it, never on a task): the
// key, and which tasks were made of one note, canvas or session. Pure, and shared with the worker.
import { WORK_APPS, isSameWork, readBack } from "./linkedWork";
import type { Work } from "./linkedWork";

export const ORIGINS = "teamboard.from";

/** The tasks that were made of `work`, by its app's id and the way back it gave. */
export function sentBy(raw: unknown, work: Pick<Work, "from" | "back">): string[] {
  return (Array.isArray(raw) ? raw : []).flatMap((row): string[] => {
    const [id, from] = Array.isArray(row) ? row : [];
    const back = typeof id === "string" && from?.app === WORK_APPS[work.from].id && from.back?.view === "main" ? readBack(work.from, from.back.params) : null;
    return back && isSameWork({ back }, work) ? [id] : [];
  });
}
