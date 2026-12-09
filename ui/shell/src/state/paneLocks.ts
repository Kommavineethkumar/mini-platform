// Panes the person may look at but not use: a view-only lend on this device (Passing paper, state/paperRoomsStore.ts). The frame
// layer makes a locked pane's frame inert and the pane makes its own body inert, so clicks and keys never reach it.
import { signal } from "@preact/signals";

/** View item ids whose frame and body take no input. */
export const lockedPanes = signal<ReadonlySet<string>>(new Set());

export function setLockedPanes(ids: ReadonlySet<string>): void {
  const now = lockedPanes.peek();
  if (now.size === ids.size && [...ids].every((id) => now.has(id))) return;
  lockedPanes.value = new Set(ids);
}
