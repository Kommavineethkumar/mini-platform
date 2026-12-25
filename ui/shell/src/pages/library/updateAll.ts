// Update all, one app at a time, for the Updates tab, the Library's line of updates and the launcher. It is the same one-click
// update as each app's icon, so an icon goes as its own update is in and one that fails keeps its icon and does not stop the
// others. An update that asks for more access is never part of it: it waits for its review, and if the host asks for one after
// all, Update all stops there with that review open.
import { signal } from "@preact/signals";
import { activeContext } from "../../state/store";
import { beginUpdateBatch, endUpdateBatch, offerFor, startUpdate } from "../../state/updates";
import type { UpdateOffer } from "../../state/updatesModel";
import { updateAllSummary } from "./installSteps";
import { contextKey } from "./savedCatalog";

interface Run { place: string; at: number; of: number }
const running = signal<Run | null>(null);
/** How far Update all is in this workspace, or null when it is not running here. */
export const updatingAll = (): { at: number; of: number } | null => (running.value?.place === contextKey(activeContext.value) ? running.value : null);

/** Runs through `offers` and says how it went; undefined when it was already running here, or the person left the workspace. */
export async function updateAll(offers: readonly UpdateOffer[], mayStart?: (o: UpdateOffer) => boolean): Promise<ReturnType<typeof updateAllSummary> | undefined> {
  const place = contextKey(activeContext.peek());
  if (running.peek()?.place === place) return undefined;
  // A return to the same workspace is a new visit, not permission to resume the old batch.
  let left = false;
  const unwatch = activeContext.subscribe((c) => { if (contextKey(c) !== place) left = true; });
  let run: Run = { place, at: 0, of: offers.length };
  const updated: string[] = [], failed: string[] = [], alreadyUpdating: string[] = [], unconfirmed: string[] = [];
  let stoppedForReview: string | undefined;
  beginUpdateBatch();
  try {
    for (const o of offers) {
      if (left) return undefined;
      const next = { ...run, at: run.at + 1 };
      if (running.peek() === null || running.peek() === run) running.value = next;
      run = next;
      if (!offerFor(o.appId, o) || mayStart?.(o) === false) continue; // its own icon was pressed meanwhile, or it may not start
      const outcome = await startUpdate(o.appId, o, { quiet: "all", skipRefresh: true });
      if (outcome === "review") { stoppedForReview = o.name; break; }
      (outcome === "updated" ? updated : outcome === "already-updating" ? alreadyUpdating : outcome === "unconfirmed" ? unconfirmed : failed).push(o.name);
    }
    return left ? undefined : updateAllSummary({ updated, failed, alreadyUpdating, unconfirmed, stoppedForReview });
  } finally {
    endUpdateBatch();
    unwatch();
    if (running.peek() === run) running.value = null;
  }
}
