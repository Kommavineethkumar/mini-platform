// A button's icon that turned into another one with a press: "Copy" into a tick, Play into Pause, a pin into a pin that is out. Swapped
// in one frame the change is easy to miss, and it is all the answer some of these presses get. The new icon grows in over the last of
// its size; the button keeps its place and its size, and takes presses all along.
//
// It answers a press and nothing else: an icon that changes by itself (a sync that ended, the tick going back to "Copy") is simply there.
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { personActed } from "./acted";
import { motionLevel } from "./motion";
import { toMs } from "./ms";

const FALLBACK_MS = 140;

export function useIconChange(ref: RefObject<SVGElement | null>, name: string): void {
  const last = useRef(name);
  useLayoutEffect(() => {
    if (last.current === name) return;
    last.current = name;
    const el = ref.current, level = motionLevel();
    if (!el || typeof el.animate !== "function" || level === "off" || !personActed()) return;
    const cs = getComputedStyle(el);
    const full = level === "full";
    try {
      el.animate(full ? [{ opacity: 0, transform: "scale(.6)" }, { opacity: 1, transform: "none" }] : [{ opacity: 0 }, { opacity: 1 }], {
        duration: toMs(cs.getPropertyValue(full ? "--dur-layout" : "--dur-base"), FALLBACK_MS),
        easing: full ? cs.getPropertyValue("--ease-settle").trim() || "cubic-bezier(.22,1,.36,1)" : "linear",
      });
    } catch { /* an easing this engine does not take: the icon is simply the new one */ }
  }, [name]);
}
