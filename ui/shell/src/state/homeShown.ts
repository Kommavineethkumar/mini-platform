// Which waiting requests the home page (frame/Home.tsx) is showing right now, so a toast does not say the same thing on top
// of it (frame/Overlays.tsx). Empty while there is no home page on screen, or while its titles are held back.
import { signal } from "@preact/signals";

const NONE: ReadonlySet<string> = new Set();
export const homeRequests = signal<ReadonlySet<string>>(NONE);

/** Says what the page shows; keeps the same set when nothing changed, so nothing redraws for it. */
export function showHomeRequests(ids: readonly string[]): void {
  const was = homeRequests.peek();
  if (was.size === ids.length && ids.every((id) => was.has(id))) return;
  homeRequests.value = ids.length ? new Set(ids) : NONE;
}
