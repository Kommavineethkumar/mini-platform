// Loading becomes loaded. A skeleton that has been on screen for a while used to turn into the real rows in one frame,
// which reads as a flash. What takes its place now fades in where it stands, with no travel: it is about to be read, and
// text that is about to be read does not move. When the wait was too short for the eye to have settled on the skeleton
// nothing is added, and a refresh with the content still on screen draws no skeleton, so it never fades.
// Reduced motion keeps the fade; motion off does nothing. No fill: one that is cut short is simply the content as it is.
import type { JSX, RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { motionLevel } from "./motion";
import { FEEDBACK_MS } from "./pending";

const FALLBACK_MS = 170;
/** More new elements than this beside a skeleton is a long flat list; one fade each would cost more than it explains. */
const MANY = 24;
const now = () => (typeof performance === "undefined" ? Date.now() : performance.now());

function toMs(raw: string, fallback: number): number {
  const m = /^([\d.]+)(ms|s)$/.exec(raw.trim());
  if (!m) return fallback;
  const n = Number(m[1]) * (m[2] === "s" ? 1000 : 1);
  return Number.isFinite(n) ? n : fallback;
}

/** Fade `el` in once, in place. Leaves alone what already has an entrance of its own (a Banner, an empty state). */
export function arrive(el: HTMLElement): Animation | null {
  if (typeof document === "undefined" || typeof el.animate !== "function" || !el.isConnected) return null;
  const level = motionLevel();
  if (level === "off" || document.visibilityState === "hidden") return null;
  try {
    if (el.getAnimations?.().length) return null;
    const cs = getComputedStyle(el);
    return el.animate([{ opacity: 0 }, { opacity: cs.opacity || "1" }], {
      duration: toMs(cs.getPropertyValue("--dur-enter"), FALLBACK_MS),
      easing: level === "reduced" ? "linear" : cs.getPropertyValue("--ease").trim() || "cubic-bezier(.2,.8,.2,1)",
    });
  } catch { return null; }
}

/**
 * Call it inside a "Loading" component with a ref to its outer element. When that element goes after at least `min` ms,
 * whatever the same render puts beside it, in its place, fades in. Nothing plays when the page around it went as well.
 */
export function useHandover(ref: RefObject<HTMLElement | null>, min: number = FEEDBACK_MS.reveal): void {
  useLayoutEffect(() => {
    const from = now(), parent = ref.current?.parentElement;
    return () => {
      if (!parent || now() - from < min) return;
      const were = new Set<Element>(parent.children);
      // The render that removes the skeleton is still going; what replaces it is on the page once it ends, before a paint.
      queueMicrotask(() => {
        if (!parent.isConnected) return;
        const came = Array.from(parent.children).filter((el) => !were.has(el)) as HTMLElement[];
        if (came.length <= MANY) for (const el of came) arrive(el);
      });
    };
  }, []);
}

/** The box a skeleton stands in: a plain `div` whose content, once it is there, takes over with a fade (`useHandover`). */
export function Waiting({ children, ...rest }: Omit<JSX.HTMLAttributes<HTMLDivElement>, "ref">) {
  const ref = useRef<HTMLDivElement>(null);
  useHandover(ref);
  return <div {...rest} ref={ref}>{children}</div>;
}
