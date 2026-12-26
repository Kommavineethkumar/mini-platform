// The kit's useFlip, measuring where things will rest rather than where an entrance has them for the moment.
//
// useFlip records each element's place from getBoundingClientRect, which includes a running CSS animation's transform.
// A card or row that has just arrived is drawn 6px low by its entrance (creative-in), so its place was recorded 6px off,
// and at the next change of the list every such element jumped 6px down and slid back up (seen on film: a whole lane
// shifting when the first card after loading arrived). Around useFlip's measuring, each entrance is moved to its end
// for that instant and put back where it was, in the same task, so nothing is painted in between.
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { useFlip } from "@mini/kit";

/** Entrances that move an element while it arrives (styles.css). */
const ENTRANCES = new Set(["creative-in", "creative-back", "creative-stick", "creative-deal"]);

type Held = [Animation, number | null];

function settle(root: HTMLElement | null, selector: string): Held[] {
  const held: Held[] = [];
  if (!root || typeof root.querySelectorAll !== "function") return held;
  for (const el of root.querySelectorAll<HTMLElement>(selector)) {
    if (typeof el.getAnimations !== "function") continue;
    for (const a of el.getAnimations()) {
      const name = (a as Animation & { animationName?: string }).animationName;
      if (!name || !ENTRANCES.has(name) || a.effect?.getComputedTiming?.().activeDuration === undefined) continue;
      const end = Number(a.effect.getComputedTiming().endTime ?? 0);
      const at = a.currentTime === null ? null : Number(a.currentTime);
      if (at !== null && at >= end) continue;
      held.push([a, at]);
      a.currentTime = end;
    }
  }
  return held;
}

/** useFlip(keys, container, { selector }) with entrances set aside while it measures. */
export function useFlipSettled<T extends HTMLElement>(keys: readonly string[], container: RefObject<T>, opts: { selector: string }): void {
  const held = useRef<Held[]>([]);
  const sig = keys.join("\u0001");
  // Layout effects run in the order they are declared: this one, then useFlip's, then the one below.
  useLayoutEffect(() => { held.current = settle(container.current, opts.selector); }, [sig, opts.selector]);
  useFlip(keys, container, opts);
  useLayoutEffect(() => {
    for (const [a, at] of held.current) a.currentTime = at ?? 0;
    held.current = [];
  }, [sig, opts.selector]);
}
