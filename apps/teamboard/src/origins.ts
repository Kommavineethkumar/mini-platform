// Where tasks of a personal board came from, as this device keeps it beside them (useArrivals.ts writes it, never on a task): the
// key, and the one question another app may ask of it. Pure, and shared with the worker.
export const ORIGINS = "teamboard.from";

/** The way back in the app that sent a task here: the view params it gave, ids only. */
export interface WayBack { view: string; params: Record<string, unknown> }

/** The tasks that `app` itself sent, with the way back it gave. What any other app sent is not for it to know. */
export function sentBy(raw: unknown, app: string): Map<string, WayBack> {
  const out = new Map<string, WayBack>();
  for (const row of Array.isArray(raw) ? raw : []) {
    const [id, from] = Array.isArray(row) ? row : [];
    const back = from?.app === app ? from.back : undefined;
    if (typeof id === "string" && typeof back?.view === "string" && typeof back.params === "object" && back.params !== null) out.set(id, { view: back.view, params: back.params });
  }
  return out;
}
