// A change that repaints the whole window (light to dark, another theme pack, a saved Look) cross-fades instead of
// flashing: some elements carry colour transitions and most do not, so without this half the window fades while the
// other half jumps. Built on the View Transitions API: the old pixels are held as a picture and fade into the new ones.
//
// - The change runs inside the transition's update step, at most one frame after it was asked for, never later: if the
//   browser has no View Transitions, motion is off, or the window is hidden, it runs at once, as it always did.
// - Changes asked for in the same tick share one fade (a Look sets theme, accent and density together), and a change
//   asked for from inside another runs straight away.
// - Input is never blocked: the transition's layer takes no pointer events (motion.css), and a new change simply
//   starts a new fade from whatever is on screen.
// Leaf module: no store, so state files can use it.
import { motionLevel } from "@mini/kit";

interface ViewTransitionLike { finished: Promise<unknown>; ready?: Promise<unknown>; skipTransition?: () => void }
type Starter = (update: () => unknown) => ViewTransitionLike;

/** The mark on <html> while a cross-fade runs; motion.css sets its length and easing from tokens. */
export const CROSSFADE_ATTR = "data-crossfade";
/** If the browser never calls the update step (it should, even for a skipped transition), the change still happens. */
export const CROSSFADE_GUARD_MS = 300;

let queue: (() => void)[] | null = null;
let inside = false;
let running = 0;

function starter(): Starter | null {
  if (typeof document === "undefined") return null;
  const f = (document as unknown as { startViewTransition?: Starter }).startViewTransition;
  if (typeof f !== "function") return null;
  if (motionLevel() === "off" || document.visibilityState !== "visible") return null;
  return f.bind(document) as Starter;
}

function flush(): void {
  const q = queue;
  queue = null;
  if (!q) return;
  inside = true;
  try { for (const change of q) { try { change(); } catch (e) { console.error("[mini] a change under a cross-fade failed", e); } } }
  finally { inside = false; }
}

/** Run `change` under a cross-fade of the window (see the file comment). `change` must be synchronous. */
export function crossfade(change: () => void): void {
  if (inside) { change(); return; }
  if (queue) { queue.push(change); return; }
  const start = starter();
  if (!start) { change(); return; }
  queue = [change];
  const root = document.documentElement;
  const guard = setTimeout(flush, CROSSFADE_GUARD_MS);
  let vt: ViewTransitionLike;
  try {
    root.setAttribute(CROSSFADE_ATTR, "");
    // The picture of the new state is taken when the returned promise settles: after the components that follow the
    // changed signals have rendered (Preact renders in a microtask; a task later is after all of them).
    vt = start(() => { clearTimeout(guard); flush(); return new Promise<void>((done) => setTimeout(done, 0)); });
  } catch {
    clearTimeout(guard);
    root.removeAttribute(CROSSFADE_ATTR);
    flush();
    return;
  }
  running++;
  const end = () => { if (--running <= 0) { running = 0; root.removeAttribute(CROSSFADE_ATTR); } };
  // `finished` rejects only if the update step threw; a skipped transition (a newer one started) resolves it.
  vt.finished.then(end, end);
  vt.ready?.catch(() => { /* skipped before it started: nothing to animate, the change is already made */ });
}

/** For tests: forget a queued change and the running count. */
export function resetCrossfadeForTests(): void { queue = null; inside = false; running = 0; }
