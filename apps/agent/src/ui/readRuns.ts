// The runs a view shows but does not have yet, such as a sub-agent's, are read once: what a reply made (MadeRow.tsx), the apps it used
// (AppsUsed.tsx) and the side panel (panel/Thread.tsx) all look for the same ones as they open.
import type { Controller } from "./controller";

const reading = new WeakMap<object, Set<string>>();

/** Read the runs `ids` names, leaving out those being read already. One that cannot be read is asked for again by the next view that needs it. */
export function readRuns(c: Pick<Controller, "loadRun">, ids: readonly string[]): void {
  if (typeof c.loadRun !== "function") return;
  const now = reading.get(c) ?? new Set<string>();
  reading.set(c, now);
  for (const id of ids) {
    if (!id || now.has(id)) continue;
    now.add(id);
    void Promise.resolve(c.loadRun(id)).catch(() => undefined).then(() => { now.delete(id); });
  }
}
