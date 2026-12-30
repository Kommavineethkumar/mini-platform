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
 * Emergency fallback for a stalled desktop. Allow the native snapshot deadline (1500 ms), the paint
 * acknowledgement deadline (600 ms) and IPC delivery. A responsive host resolves as soon as it is ready.
 */
export const OVERLAY_READY_CAP_MS = 2300;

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
    void p.then(() => { if (live) { clearTimeout(t); setOk(true); } });
    return () => { live = false; clearTimeout(t); };
  }, []);
  return ok;
}

/** Whether a menu that opens now is shown whole at once (the host is making room for it in a native page). */
let atOnce: (() => boolean) | null = null;
/** Install (or with `null` remove) that answer. */
export function setOverlayAtOnce(fn: (() => boolean) | null): void {
  atOnce = fn;
}
/**
 * The room a host makes in a native page is there in one step, with no fade of its own: a menu that fades in shows the dark
 * ground of that room first, and is whole over the page later than beside it. So such a menu has no entrance.
 * Declare it after `useOverlayHold`, which is what the host's answer goes by.
 */
export function useOverlayAtOnce(ref: { readonly current: HTMLElement | null }): void {
  useLayoutEffect(() => { if (atOnce?.()) ref.current?.setAttribute("data-at-once", ""); }, []);
}

// ---------------------------------------------------------------- where an overlay box is (for a host's mask)

/** A box in viewport CSS px. */
export interface OverlayEdges { left: number; top: number; right: number; bottom: number }

/** The `transform` an element comes to rest with: the last keyframe of the animation or transition that is moving it now.
 *  Null when nothing is moving it, so where it is drawn is where it rests. One that is over but still listed counts: WebKit
 *  can say "finished" while the box is still drawn part-way (a busy page), until it next works out the styles. */
function endTransform(el: Element): string | null {
  let end: string | null = null;
  for (const a of el.getAnimations?.() ?? []) {
    const fx = a.effect as KeyframeEffect | null;
    if ((a.playState !== "running" && a.playState !== "finished") || typeof fx?.getKeyframes !== "function" || fx.getTiming().iterations === Infinity) continue;
    const t = fx.getKeyframes().at(-1)?.transform;
    if (typeof t === "string") end = t; // later in the list wins, as it does on screen
  }
  return end;
}

/** `transform` with the percentages of its translations written in px (a matrix cannot be made from a percentage), for a box of `w` by `h`. */
function inPixels(transform: string, w: number, h: number): string {
  return transform.replace(/(translate(?:X|Y|3d)?)\(([^()]*)\)/g, (_, fn: string, args: string) => {
    const px = args.split(",").map((v, i) => (/^\s*-?[\d.]+(?:e-?\d+)?%\s*$/.test(v) ? `${(Number.parseFloat(v) / 100) * (fn === "translateY" || i === 1 ? h : w)}px` : v.trim()));
    return `${fn}(${px.join(", ")})`;
  });
}

/**
 * Where an overlay box is now and where it comes to rest, as one box. An entrance animation draws the box through a
 * transform (`.mini-menu` grows from `scale(0.97) translateY(-2px)`), so `getBoundingClientRect` is a little off its resting
 * place until it ends, and a mask cut from it would leave the edge of the menu under a native page until the next measure.
 *
 * A box that nothing is moving rests where it is drawn. Its transform is then what places it (`.palette` and `.mini-dialog`
 * are centred with `translateX(-50%)`), and taking it off would make room for the box half its width to the right as well.
 *
 * While it moves, its layout box is solved from the transform, not waited for. For `M = (a, 0, 0, d, e, f)` about the origin
 * `(ox, oy)` (px from the box's own top left) a point `x` of the box is drawn at `x' = L + ox + a·(x − L − ox) + e`, so the
 * drawn left edge is `B = L + ox·(1 − a) + e` and the width is `a·w`; hence `L = B − e − ox·(1 − a)` and `w = B.width / a`
 * (the same on y with `d`, `f`). The same sum the other way, with the transform the animation ends on, gives the resting box.
 * The union of the drawn and the resting box covers every frame of an animation that moves toward rest. Any other transform
 * (a rotation, a flip, a skew) or a missing `DOMMatrixReadOnly` leaves the drawn box as it is.
 */
export function restingBox(el: Element, drawn: DOMRect = el.getBoundingClientRect()): OverlayEdges {
  const out: OverlayEdges = { left: drawn.left, top: drawn.top, right: drawn.right, bottom: drawn.bottom };
  const view = el.ownerDocument?.defaultView;
  if (!view || typeof view.DOMMatrixReadOnly !== "function") return out;
  const end = endTransform(el);
  if (end === null) return out;
  const matrix = (t: string): { a: number; d: number; e: number; f: number } | null => {
    if (!t || t === "none") return { a: 1, d: 1, e: 0, f: 0 };
    try {
      const m = new view.DOMMatrixReadOnly(t);
      return m.is2D && m.b === 0 && m.c === 0 && m.a > 0 && m.d > 0 ? m : null;
    } catch { return null; }
  };
  const style = view.getComputedStyle(el);
  const now = matrix(style.transform);
  const [ox = 0, oy = 0] = style.transformOrigin.split(" ").map((v) => Number.parseFloat(v));
  if (!now || !Number.isFinite(ox) || !Number.isFinite(oy)) return out;
  const w = drawn.width / now.a, h = drawn.height / now.d;
  const rest = matrix(inPixels(end, w, h));
  if (!rest) return out;
  const left = drawn.left - now.e - ox * (1 - now.a) + rest.e + ox * (1 - rest.a);
  const top = drawn.top - now.f - oy * (1 - now.d) + rest.f + oy * (1 - rest.d);
  const right = left + w * rest.a, bottom = top + h * rest.d;
  if (![left, top, right, bottom].every(Number.isFinite)) return out;
  return { left: Math.min(out.left, left), top: Math.min(out.top, top), right: Math.max(out.right, right), bottom: Math.max(out.bottom, bottom) };
}

/** The longest a host waits for a frame before measuring anyway: a webview that is behind native pages, or idle, may run
 *  animation frames late (WebKit throttles them), and a mask that waits on one leaves part of a menu hidden for seconds. */
export const OVERLAY_FRAME_MS = 16;

/**
 * Calls `fn` once on the next animation frame, or after `OVERLAY_FRAME_MS` if no frame comes first. Returns the cancel
 * function. `win` defaults to the global window.
 */
export function nextOverlayFrame(fn: () => void, win: (Window & typeof globalThis) | null | undefined = typeof window === "undefined" ? undefined : window, capMs = OVERLAY_FRAME_MS): () => void {
  let done = false;
  let raf = 0;
  const run = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    if (raf) win?.cancelAnimationFrame?.(raf);
    fn();
  };
  const timer = setTimeout(run, capMs);
  if (typeof win?.requestAnimationFrame === "function") raf = win.requestAnimationFrame(run);
  return () => { if (done) return; done = true; clearTimeout(timer); if (raf) win?.cancelAnimationFrame?.(raf); };
}

/** A frame that draws something new can be a slow one, and must be waited for; only a webview that draws no frames at all is not. */
const OVERLAY_DRAWN_CAP_MS = 50;
/** Run once the next frame has been drawn: room made in a native page for an overlay before that would show with nothing in it yet. */
export function afterOverlayFrame(fn: () => void): () => void {
  let cancel = nextOverlayFrame(() => {
    const t = setTimeout(fn, 0);
    cancel = () => clearTimeout(t);
  }, undefined, OVERLAY_DRAWN_CAP_MS);
  return () => cancel();
}
