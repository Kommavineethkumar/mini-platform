// FLIP for reorderable lists (launcher pinned grid, sidebar pinned row): remember where each keyed element was, and when
// the order changes, start each moved element at its old place and let it travel to the new one. Timing comes from the
// kit motion tokens (--dur-layout, --ease). Under reduced motion nothing is animated: elements are simply in place.
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { reducedMotion } from "./motion";

interface Point { x: number; y: number }

const FALLBACK_MS = 280;
/** Ends the flight of an element now (styles restored). */
const flights = new WeakMap<HTMLElement, () => void>();

/** `--dur-layout` as milliseconds, for the timer that tidies up if `transitionend` never comes. */
function tokenMs(el: HTMLElement): number {
  let raw = "";
  try { raw = getComputedStyle(el).getPropertyValue("--dur-layout").trim(); } catch { raw = ""; }
  const m = /^([\d.]+)(ms|s)$/.exec(raw);
  if (!m) return FALLBACK_MS;
  const n = Number(m[1]) * (m[2] === "s" ? 1000 : 1);
  return Number.isFinite(n) ? n : FALLBACK_MS;
}

function fly(el: HTMLElement, dx: number, dy: number, duration: number | undefined, timeout: number, landed: () => void): void {
  const saved = { transform: el.style.transform, transition: el.style.transition };
  el.style.transition = "none";
  el.style.transform = `translate(${dx}px, ${dy}px)${saved.transform ? ` ${saved.transform}` : ""}`;
  let timer = 0;
  let raf = 0;
  const onEnd = (e: Event) => { if (e.target === el) finish(); };
  const finish = () => {
    cancelAnimationFrame(raf);
    clearTimeout(timer);
    el.removeEventListener("transitionend", onEnd);
    el.removeEventListener("transitioncancel", onEnd);
    el.style.transition = saved.transition;
    el.style.transform = saved.transform;
    flights.delete(el);
    landed();
  };
  flights.set(el, finish);
  raf = requestAnimationFrame(() => {
    el.style.transition = `transform ${duration === undefined ? `var(--dur-layout, ${FALLBACK_MS}ms)` : `${duration}ms`} var(--ease, cubic-bezier(.2,.8,.2,1))`;
    el.style.transform = saved.transform;
    el.addEventListener("transitionend", onEnd);
    el.addEventListener("transitioncancel", onEnd);
    timer = window.setTimeout(finish, timeout + 120);
  });
}

/**
 * Record rects before a reorder; after render, animate each moved element from its old place. Does nothing under reduced motion.
 *
 * `keys` is the rendered order: the i-th matched element belongs to `keys[i]` (an element's own `data-flip-key` wins).
 * Elements are the container's children, or what `selector` matches inside it. Places are measured relative to the
 * container, so scrolling the page between renders is not mistaken for a move.
 */
export function useFlip<T extends HTMLElement>(keys: readonly string[], container: RefObject<T>, opts: { selector?: string; duration?: number } = {}): void {
  const places = useRef(new Map<string, Point>());
  const flying = useRef(new Set<HTMLElement>());
  const sig = keys.join("\u0001");
  const lastSig = useRef(sig);
  const { selector, duration } = opts;

  useLayoutEffect(() => {
    const root = container.current;
    const reordered = lastSig.current !== sig;
    lastSig.current = sig;
    if (!root) { places.current = new Map(); return; }
    // An unrelated render in mid-flight: the places recorded at the reorder are still the layout, leave the flight alone.
    if (!reordered && flying.current.size) return;
    const els = selector ? [...root.querySelectorAll<HTMLElement>(selector)] : ([...root.children] as HTMLElement[]);
    for (const el of els) flights.get(el)?.(); // measure layout, not a place half-way through an earlier flight
    const origin = root.getBoundingClientRect();
    const next = new Map<string, Point>();
    const animate = reordered && !reducedMotion();
    const viewportHeight = window.innerHeight;
    const moved: [HTMLElement, number, number, number][] = [];
    let resolvedTimeout: number | undefined = duration;
    els.forEach((el, i) => {
      const k = el.dataset?.flipKey ?? keys[i];
      if (k === undefined) return;
      const r = el.getBoundingClientRect();
      const at = { x: r.left - origin.left, y: r.top - origin.top };
      next.set(k, at);
      const was = places.current.get(k);
      if (!animate || !was || (was.x === at.x && was.y === at.y)) return;
      const dy = was.y - at.y;
      // Keep tracking offscreen rows. Only animate paths that can enter the viewport.
      if (Math.max(r.bottom, r.bottom + dy) <= 0 || Math.min(r.top, r.top + dy) >= viewportHeight) return;
      if (resolvedTimeout === undefined) resolvedTimeout = tokenMs(root);
      moved.push([el, was.x - at.x, dy, resolvedTimeout]);
    });
    places.current = next;
    for (const [el, dx, dy, timeout] of moved) {
      flying.current.add(el);
      fly(el, dx, dy, duration, timeout, () => flying.current.delete(el));
    }
    // Commit all starting transforms together before the animation frame.
    if (moved.length) void root.getBoundingClientRect();
  }, [sig, selector, duration]);

  useLayoutEffect(() => () => { for (const el of [...flying.current]) flights.get(el)?.(); }, []);
}
