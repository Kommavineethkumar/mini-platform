// Things the Browser asks of the shell that the SDK does not wrap yet. When the SDK grows `mini.ui.occlude` and
// `mini.sidebar.*` these two helpers can call them; until then they speak the documented wire format directly.
import { setOverlayHold, setOverlayReady } from "@mini/kit";
import { mini, standalone } from "./mini";

const post = (msg: Record<string, unknown>) => {
  if (standalone || typeof window === "undefined" || window.parent === window) return;
  try { window.parent.postMessage({ mini: 1, ...msg }, "*"); } catch { /* the shell is gone */ }
};

/** A message to the shell (the band's toolbar state and address-field requests). A no-op outside the shell. */
export const postShell = post;

// ---------------------------------------------------------------- occlusion (CONTRACT § 5, "Pop-ups over native pages")
//
// The shell answers `occlude` by painting pictures of the native pages *above* the app panes, which would put a picture
// of the Browser's own page on top of the Browser's own menu. So the Browser first takes its own page out of the way
// (pages.ts installs that step with `setLocalOcclusion`: a still in its page area, the view hidden), and only then tells
// the shell, for whatever other native pages the pop-up may cover. Kit overlays (Popover, Dialog, Sheet) hold it too and
// stay invisible until the page is out of the way (`setOverlayHold` / `setOverlayReady`), so a menu never flashes behind it.

const holders = new Map<symbol, string>();
let sent = false;
/** The Browser's own step for its native page: true when the first pop-up opens, false when the last one closes. */
type LocalOcclusion = (on: boolean) => Promise<void> | void;
let local: LocalOcclusion | null = null;
let ready: Promise<void> | null = null;
/** At the latest this long after a pop-up opens it is shown, even when the page could not be put away in time. */
export const OCCLUDE_READY_MS = 450;

export function setLocalOcclusion(fn: LocalOcclusion | null) { local = fn; }

function syncOcclusion() {
  const on = holders.size > 0;
  if (on === sent) return;
  sent = on;
  if (!on) {
    ready = null;
    post({ type: "occlude", on: false });
    try { void Promise.resolve(local?.(false)).catch(() => {}); } catch { /* best effort */ }
    return;
  }
  if (!local) { post({ type: "occlude", on: true }); ready = null; return; }
  let step: Promise<void>;
  try { step = Promise.resolve(local(true)).catch(() => {}); } catch { step = Promise.resolve(); }
  const done = Promise.race([step, new Promise<void>((r) => setTimeout(r, OCCLUDE_READY_MS))]);
  ready = done;
  void done.then(() => { if (sent && ready === done) post({ type: "occlude", on: true }); });
}

/** Hold the native pages out of the way while something of the Browser's own UI drops over them. Returns the release function. */
export function occlude(reason: string): () => void {
  const key = Symbol(reason);
  holders.set(key, reason);
  syncOcclusion();
  let done = false;
  return () => { if (done) return; done = true; holders.delete(key); syncOcclusion(); };
}
export const occlusionHolders = () => [...holders.values()];
/** Resolves once the page is out of the way for the pop-ups open now; null when there is nothing to wait for. */
export const occlusionReady = (): Promise<void> | null => (holders.size > 0 ? ready : null);

// Every kit overlay drawn in this view holds occlusion and waits for it (the shell does the same for its own overlays).
setOverlayHold(occlude);
setOverlayReady(occlusionReady);

if (typeof window !== "undefined") window.addEventListener("pagehide", () => { holders.clear(); syncOcclusion(); });

// ---------------------------------------------------------------- shell.sidebar (CONTRACT § 3.4)

export const sidebarCap = <T = any>(op: "set" | "upsert" | "remove" | "list", args: Record<string, unknown> = {}) => mini.cap<T>("shell.sidebar", op, args);
