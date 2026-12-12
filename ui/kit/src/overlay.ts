// Overlay holds: kit overlays (Popover, Dialog, Sheet) announce that they are open, so a host can make room
// for them. In the Mini shell this is how pop-ups get above native pages (CONTRACT § 5, "Pop-ups over native
// pages"): the shell installs its `occlude` here. Elsewhere nothing is installed and holding is a no-op.
import { useLayoutEffect, useState } from "preact/hooks";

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

/**
 * Hold while the component is mounted (and `active`). A layout effect, so the hold is requested before the first paint:
 * the native pages start being swapped for pictures in the same frame the overlay appears.
 */
export function useOverlayHold(reason: string, active = true): void {
  useLayoutEffect(() => (active ? holdOverlay(reason) : undefined), [reason, active]);
}

// ---------------------------------------------------------------- "may I show myself yet?"

/** Resolves when whatever is under the overlay has been moved out of the way (null: nothing to wait for). */
export type OverlayReady = () => Promise<void> | null;
let ready: OverlayReady | null = null;

/** Install (or with `null` remove) the host's readiness check. In the shell: the native pages are pictures now. */
export function setOverlayReady(fn: OverlayReady | null): void {
  ready = fn;
}

/**
 * The longest an overlay stays invisible waiting for the host. On macOS the answer to `occlude` is one IPC round trip
 * (the shell is lifted above the pages, or there are no pages to picture): well under 50 ms. Past this cap something
 * is wrong (a hidden window, a stuck desktop), and a menu that is present but invisible is worse than one that shows.
 */
export const OVERLAY_READY_CAP_MS = 250;

/**
 * For overlays that must never be seen behind a native page: false until the host says the pages are out of the way,
 * or `OVERLAY_READY_CAP_MS` has passed. Costs nothing when no host is installed or there is nothing to wait for.
 * While it is false the overlay takes no pointer events (see `.mini-menu[data-ready="0"]`): an invisible menu must not
 * swallow a click.
 */
export function useOverlayReady(capMs = OVERLAY_READY_CAP_MS): boolean {
  const [ok, setOk] = useState(() => !ready);
  // Declared after useOverlayHold in the overlay, so the hold is already requested when readiness is asked.
  useLayoutEffect(() => {
    if (ok) return;
    let live = true;
    const p = ready?.();
    if (!p) { setOk(true); return; }
    const t = setTimeout(() => { if (live) setOk(true); }, capMs);
    void p.then(() => { if (live) setOk(true); });
    return () => { live = false; clearTimeout(t); };
  }, []);
  return ok;
}
