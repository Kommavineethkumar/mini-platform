// A count that changed says so: a badge takes one small pop when its number changes, so the eye finds what moved
// without the number being announced by anything larger. Never on first paint (a badge that is simply there does not
// move), never while the window is hidden. Reduced motion dips the opacity instead of scaling; motion off does nothing.
// Nothing is left behind: the animation has no fill, so an interrupted one is just the badge as it is.
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { motionLevel } from "./motion";

const FALLBACK_MS = 240;
/** How far a badge grows at the top of its pop. */
export const BUMP_SCALE = 1.22;

function toMs(raw: string, fallback: number): number {
  const m = /^([\d.]+)(ms|s)$/.exec(raw.trim());
  if (!m) return fallback;
  const n = Number(m[1]) * (m[2] === "s" ? 1000 : 1);
  return Number.isFinite(n) ? n : fallback;
}

/** Pop `el` once (see the file comment). Returns the animation, or null when nothing was played. */
export function bump(el: HTMLElement): Animation | null {
  if (typeof document === "undefined" || typeof el.animate !== "function" || !el.isConnected) return null;
  const level = motionLevel();
  if (level === "off" || document.visibilityState === "hidden") return null;
  let cs: CSSStyleDeclaration;
  try { cs = getComputedStyle(el); } catch { return null; }
  const token = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
  try {
    if (level === "reduced") return el.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: toMs(token("--dur-base", ""), 90), easing: "linear" });
    const base = cs.transform && cs.transform !== "none" ? `${cs.transform} ` : "";
    return el.animate([{ transform: `${base}scale(${BUMP_SCALE})` }, { transform: base.trim() || "none" }], { duration: toMs(token("--dur-slow", ""), FALLBACK_MS), easing: token("--ease-pop", "cubic-bezier(.3,1.2,.5,1)") });
  } catch { return null; }
}

/** The element in `ref` pops once whenever `value` changes after it first rendered. */
export function useBump(ref: RefObject<HTMLElement | null>, value: unknown): void {
  const last = useRef(value);
  useLayoutEffect(() => {
    if (Object.is(last.current, value)) return;
    last.current = value;
    if (ref.current) bump(ref.current);
  }, [value]);
}
