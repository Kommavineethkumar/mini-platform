// The app frames registered in this window, item id → app id: the frame bridge's own registry (frame/bridge.ts) mirrored
// into a signal so pages can follow it without importing the frame layer. Only the bridge writes it, on each register and
// unregister. A leaf module: it imports nothing from state/ or frame/ (see importOrder.ui.test.ts).
import { signal } from "@preact/signals";

export const liveFrames = signal<ReadonlyMap<string, string>>(new Map());

/** Replace the mirror; an unchanged set of frames leaves the signal as it is, so nothing that reads it re-renders. */
export function setLiveFrames(entries: Iterable<readonly [string, string]>): void {
  const next = new Map(entries);
  const cur = liveFrames.peek();
  if (cur.size === next.size && [...next].every(([id, app]) => cur.get(id) === app)) return;
  liveFrames.value = next;
}
