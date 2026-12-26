// The last step's installs: a few at a time, in order, with a way to put some first. Picking a goal while the starter apps are
// still going in moves that goal's apps to the front, so it opens as soon as they are here, and the others wait a moment more so
// that it also loads undisturbed. No DOM and no signals.
import type { CatalogEntry } from "@mini/types";
import type { InstallReview } from "../../api/client";
import type { RowState } from "./logic";

export interface QueueResult { reviews: InstallReview[]; failed: { id: string; name: string; error: string }[] }
export interface InstallQueue {
  /** Add apps (each once), or with `first` put them ahead of what still waits. One that failed before is tried again. */
  add: (entries: readonly CatalogEntry[], first?: boolean) => void;
}

/** How long the others wait once what was put first is in: about what an app takes to open. */
export const OPENING_MS = 2_500;

export function installQueue(o: {
  size?: number;
  install: (e: CatalogEntry) => Promise<InstallReview | null>;
  explain: (err: unknown) => string;
  onState: (id: string, state: RowState) => void;
  /** Nothing waits and nothing runs. Carries what needs a person since the last time. */
  onIdle: (r: QueueResult) => void;
}): InstallQueue {
  const states = new Map<string, RowState>();
  let waiting: CatalogEntry[] = [];
  let running = 0;
  /** What was put first: until all of it is settled, and `OPENING_MS` after, nothing else starts. */
  let ahead = new Set<string>();
  let held = false;
  let result: QueueResult = { reviews: [], failed: [] };
  const set = (id: string, s: RowState) => { states.set(id, s); o.onState(id, s); };
  const one = async (e: CatalogEntry) => {
    set(e.packageId, "installing");
    try {
      const review = await o.install(e);
      if (review) result.reviews.push(review);
      set(e.packageId, review ? "review" : "installed");
    } catch (err) {
      result.failed.push({ id: e.packageId, name: e.name, error: o.explain(err) });
      set(e.packageId, "failed");
    }
  };
  const pump = () => {
    while (running < (o.size ?? 3) && waiting[0] && (!held || ahead.has(waiting[0].packageId))) {
      const e = waiting.shift() as CatalogEntry;
      running++;
      void one(e).then(() => {
        running--;
        if (ahead.delete(e.packageId) && !ahead.size) setTimeout(() => { if (!ahead.size) { held = false; pump(); } }, OPENING_MS);
        pump();
        if (!running && !waiting.length) { const r = result; result = { reviews: [], failed: [] }; o.onIdle(r); }
      });
    }
  };
  return {
    add(entries, first) {
      const ids = new Set(entries.map((e) => e.packageId));
      const fresh = entries.filter((e) => { const s = states.get(e.packageId); return !s || s === "failed" || s === "waiting"; });
      if (!fresh.length) return;
      for (const e of fresh) if (states.get(e.packageId) !== "waiting") set(e.packageId, "waiting");
      const rest = waiting.filter((e) => !ids.has(e.packageId));
      waiting = first ? [...fresh, ...rest] : [...rest, ...fresh];
      if (first) { ahead = new Set(fresh.map((e) => e.packageId)); held = true; }
      pump();
    },
  };
}
