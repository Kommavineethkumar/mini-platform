// Tabs whose page loaded by itself, before the person looked at it (pageSets.ts). Until they do, the page makes no sound (pageAudio.ts)
// and is no visit in History (state.ts). Kept for this view only.
import { signal } from "@preact/signals";

export const unseen = signal<ReadonlySet<string>>(new Set());

export function markUnseen(id: string): void {
  if (!unseen.peek().has(id)) unseen.value = new Set(unseen.peek()).add(id);
}
/** True when it was unseen until now. */
export function markSeen(id: string): boolean {
  if (!unseen.peek().has(id)) return false;
  const next = new Set(unseen.peek());
  next.delete(id);
  unseen.value = next;
  return true;
}
