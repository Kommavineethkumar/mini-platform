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

/**
 * Tabs whose page Mini opened out of sight for a moment, or ahead of its time (loadAhead.ts, cardRefresh.ts, comparePages.ts): silent
 * while they are in here. In memory only, so that a refresh that is cut short never leaves a tab muted.
 */
export const quiet = signal<ReadonlySet<string>>(new Set());
export function setQuiet(id: string, on: boolean): void {
  if (quiet.peek().has(id) === on) return;
  const next = new Set(quiet.peek());
  if (on) next.add(id); else next.delete(id);
  quiet.value = next;
}
