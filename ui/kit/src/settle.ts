// A surface that arrives settles into its place: it grows the last few percent around its own centre while it fades in,
// on a long soft landing, so it reads as sitting down where it belongs and not as flying in from a side. Used when what
// a surface shows is replaced (another page, another item, another step) and when a surface takes a new size (a pane
// filling the window). The CSS form is `.mini-settle` (motion.css): a keyed element plays it when it mounts. This file
// is the form for an element that stays mounted while its content changes.
// Reduced motion keeps a short fade and no scale; motion off does nothing. Nothing is left behind: the animation never
// fills forwards, so an interrupted one is just the element as it is drawn, and input is never held back.
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { motionLevel } from "./motion";

const FALLBACK_MS = 320;
const FALLBACK_EASE = "cubic-bezier(.22,1,.36,1)";
/** The scale a settling surface grows from when no token says otherwise (`--motion-settle`). */
export const SETTLE_SCALE = 0.97;

function toMs(raw: string, fallback: number): number {
  const m = /^([\d.]+)(ms|s)$/.exec(raw.trim());
  if (!m) return fallback;
  const n = Number(m[1]) * (m[2] === "s" ? 1000 : 1);
  return Number.isFinite(n) ? n : fallback;
}

/** The scale content replaced inside a surface grows from when no token says otherwise (`--motion-settle-sm`). */
export const SETTLE_SCALE_SM = 0.985;

export interface SettleOptions {
  /** `"sm"`: the smaller step (`--motion-settle-sm`, .985), for content replaced inside a surface that stays: a tab's panel, a section, a detail. */
  size?: "sm";
  /** The scale to grow from, when neither token fits. Defaults to the `--motion-settle` token (.97), or the smaller one with `size: "sm"`. */
  scale?: number;
  /** The opacity to start from (0 by default; higher for a surface that was already on screen). */
  opacity?: number;
  /** Something slides out of its place at the same time (useMakesRoom): it comes a beat later (`--dur-fast`), so words do not cross. */
  after?: boolean;
}

/**
 * How far the centre of the part of `el` that shows in the window is from the element's own centre. A surface taller than
 * the window (a long settings section) settles around the middle of what the person sees, so its visible edges move by the
 * same small amount as a short one's, and not by a share of a height that is mostly off screen.
 */
function seenCentre(el: HTMLElement): [number, number] {
  try {
    const r = el.getBoundingClientRect();
    const vw = window.innerWidth, vh = window.innerHeight;
    if (!(r.width > 0 && r.height > 0 && vw > 0 && vh > 0)) return [0, 0];
    const l = Math.max(r.left, 0), t = Math.max(r.top, 0), rt = Math.min(r.right, vw), b = Math.min(r.bottom, vh);
    if (rt <= l || b <= t) return [0, 0];
    const dx = Math.round((l + rt) / 2 - (r.left + r.width / 2)), dy = Math.round((t + b) / 2 - (r.top + r.height / 2));
    return [Math.abs(dx) > 1 ? dx : 0, Math.abs(dy) > 1 ? dy : 0];
  } catch { return [0, 0]; }
}

/** The options for content replaced inside a surface that stays: `useSettle(ref, tab, SETTLE_SM)`. */
export const SETTLE_SM: SettleOptions = { size: "sm" };

/** Settle `el` into place once (see the file comment). Returns the animation, or null when nothing was played. */
export function settle(el: HTMLElement, opts: SettleOptions = {}): Animation | null {
  if (typeof document === "undefined" || typeof el.animate !== "function" || !el.isConnected) return null;
  const level = motionLevel();
  if (level === "off" || document.visibilityState === "hidden") return null;
  let cs: CSSStyleDeclaration;
  try { cs = getComputedStyle(el); } catch { return null; }
  const token = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
  const from = opts.opacity ?? 0;
  try {
    if (level === "reduced") return el.animate([{ opacity: Math.max(from, 0.35) }, { opacity: 1 }], { duration: toMs(token("--dur-base", ""), 90), easing: "linear" });
    const scale = opts.scale ?? (opts.size === "sm" ? Number(token("--motion-settle-sm", "")) || SETTLE_SCALE_SM : Number(token("--motion-settle", "")) || SETTLE_SCALE);
    const base = cs.transform && cs.transform !== "none" ? `${cs.transform} ` : "";
    const [ox, oy] = seenCentre(el);
    const grow = ox || oy ? `translate(${ox}px, ${oy}px) scale(${scale}) translate(${-ox}px, ${-oy}px)` : `scale(${scale})`;
    return el.animate(
      [{ opacity: from, transform: `${base}${grow}` }, { opacity: 1, transform: base.trim() || "none" }],
      { duration: toMs(token("--dur-settle", ""), FALLBACK_MS), easing: token("--ease-settle", FALLBACK_EASE), ...(opts.after ? { delay: toMs(token("--dur-fast", ""), 70), fill: "backwards" as const } : {}) },
    );
  } catch { return null; }
}

/** The element in `ref` settles into place whenever `key` changes after it first rendered (what it shows was replaced). */
export function useSettle(ref: RefObject<HTMLElement | null>, key: unknown, opts?: SettleOptions): void {
  const last = useRef(key);
  useLayoutEffect(() => {
    if (Object.is(last.current, key)) return;
    last.current = key;
    if (ref.current) settle(ref.current, opts);
  }, [key]);
}
