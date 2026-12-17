import { signal } from "@preact/signals";

/**
 * Tabs whose page is sharing the screen right now (a `getDisplayMedia` video track is live), from the engine's `sharing`
 * events. The set keeps the same value until a tab starts or stops, so what reads it redraws only on a change.
 */
export const sharing = signal<ReadonlySet<string>>(new Set());

/** The page views that reported sharing, by view id, and the tab each belongs to (a tab may hold more than one view). */
const sharingViews = new Map<string, string>();

function publish() {
  const next = new Set(sharingViews.values());
  const now = sharing.value;
  if (next.size === now.size && [...next].every((t) => now.has(t))) return;
  sharing.value = next;
}

/** A native `sharing` event: this view's page started (`true`) or stopped (`false`) sharing the screen. */
export function handleSharing(id: string, tabId: string, e: { sharing?: boolean }) {
  if (e.sharing === true) sharingViews.set(id, tabId);
  else if (e.sharing === false) sharingViews.delete(id);
  else return; // an event without the flag says nothing
  publish();
}

/** A page view went away (closed, replaced, handed over or discarded): what it reported goes with it. */
export function forgetPageSharing(id: string) {
  if (sharingViews.delete(id)) publish();
}
