// Pop-ups over native pages (CONTRACT.md § 5, "Pop-ups over native pages").
//
// Native pages (host.webview) are drawn above the shell's HTML. Any shell overlay that can sit over
// them — menus, the palette, dialogs, sheets, the voice stage — calls `occlude(reason)` while it is
// open and the returned function when it closes. The desktop then swaps the native pages for
// snapshots until the last overlay closes. Outside the desktop window this is a no-op.
import { computed, signal } from "@preact/signals";

const holders = signal<ReadonlyMap<symbol, string>>(new Map());

/** True while at least one overlay holds occlusion. */
export const occluded = computed(() => holders.value.size > 0);

/** Reasons currently holding occlusion (for debugging and tests). */
export const occlusionReasons = computed(() => [...holders.value.values()]);

/** Hold occlusion while an overlay is open; call the returned function once when it closes. */
export function occlude(reason: string): () => void {
  const key = Symbol(reason);
  const next = new Map(holders.value);
  next.set(key, reason);
  holders.value = next;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const after = new Map(holders.value);
    after.delete(key);
    holders.value = after;
  };
}
