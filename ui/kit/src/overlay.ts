// Overlay holds: kit overlays (Popover, Dialog, Sheet) announce that they are open, so a host can make room
// for them. In the Mini shell this is how pop-ups get above native pages (CONTRACT § 5, "Pop-ups over native
// pages"): the shell installs its `occlude` here. Elsewhere nothing is installed and holding is a no-op.
import { useEffect } from "preact/hooks";

/** Called when an overlay opens; returns the function to call once when it closes. */
export type OverlayHold = (reason: string) => () => void;

let current: OverlayHold | null = null;

/** Install (or with `null` remove) the host's hold function. */
export function setOverlayHold(fn: OverlayHold | null): void {
  current = fn;
}

/** Hold for an overlay that is open now; call the result once when it closes. */
export function holdOverlay(reason: string): () => void {
  if (!current) return () => {};
  let release: (() => void) | null = current(reason);
  return () => { const r = release; release = null; r?.(); };
}

/** Hold while the component is mounted (and `active`). */
export function useOverlayHold(reason: string, active = true): void {
  useEffect(() => (active ? holdOverlay(reason) : undefined), [reason, active]);
}
