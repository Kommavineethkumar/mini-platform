// Where the person was on a page they snooze, and back there when it is back. The spot is the kind pins keep (core/place.ts): the
// passage that stood at the top of the view, found again by its own words, so new text above it does not matter. When the passage is
// not on the page any more, the page simply opens at its top: a scroll offset would point at something else, and there is nothing the
// person has to do about it.
import { captureSpotScript, readRestore, readSpot, restoreSpotScript, type Spot } from "./core/place";
import type { Tab } from "./core/types";
import { dispatch, tabs } from "./state";

type Run = (script: string) => Promise<unknown>;
const READ_MS = 250, TOP = 200;
const TRIES_MS = [250, 900, 2400];
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const find = (id: string): Tab | undefined => tabs.peek().tabs.find((t) => t.id === id);

/** The spot, or null at the top of the page and when the page does not answer in time: snoozing never waits longer than that. */
export async function spotNow(run: Run): Promise<Spot | null> {
  const raw = await Promise.race([run(captureSpotScript()).catch(() => null), wait(READ_MS).then(() => null)]);
  const spot = readSpot(raw, Date.now());
  // Words the person had selected are no place to come back to.
  return spot && spot.y > TOP ? { x: spot.x, y: spot.y, at: spot.at, ...(spot.near && spot.nearTop !== undefined ? { near: spot.near, nearTop: spot.nearTop } : {}), ...(spot.h ? { h: spot.h } : {}) } : null;
}

/** A tab's page has loaded: when it was snoozed further down, go back there, once. */
export async function noteSnoozeLoaded(tabId: string, run: Run): Promise<void> {
  const start = find(tabId), spot = start?.snoozeSpot;
  if (!start || !spot) return;
  for (const [i, at] of TRIES_MS.entries()) {
    await wait(at - (TRIES_MS[i - 1] ?? 0));
    const t = find(tabId);
    // Gone, somewhere else, or put away again with a spot of its own.
    if (!t || t.url !== start.url || t.snoozeSpot?.at !== spot.at) return;
    const r = readRestore(await run(restoreSpotScript(spot, false)).catch(() => null));
    if (r && !r.moved) break;
  }
  await dispatch({ type: "snoozeSeen", id: tabId, what: "snoozeSpot" });
}
