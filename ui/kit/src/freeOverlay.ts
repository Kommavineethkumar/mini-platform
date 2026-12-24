// A dialog drawn inside a panel covers the whole pane, not just that panel. While an arrival (or the filled end of one) moves an
// element, the browser places every `position: fixed` thing inside it against that element: a dialog opened from a panel that slid
// in would sit off centre, cut off at the edge, with only the panel dimmed. So as a dialog opens, the arrivals around it that have
// finished are let go of, and one still running is let go of as it ends. Nothing is seen to move: an arrival ends where the
// element rests, and one that does not is left as it was.
import { useLayoutEffect } from "preact/hooks";
import type { RefObject } from "preact";

const TRAPS = ["transform", "translate", "scale", "rotate", "filter", "backdropFilter", "perspective"] as const;
const UNMOVED = /^(none|normal|auto|matrix\(1, 0, 0, 1, 0, 0\)|0(px)?|1|0deg)?$/;

const look = (el: Element): string => {
  const cs = getComputedStyle(el) as unknown as Record<string, string | undefined>;
  return [...TRAPS.map((k) => { const v = cs[k] ?? ""; return UNMOVED.test(v) ? "" : v; }), cs.opacity ?? "", cs.visibility ?? ""].join("|");
};

const traps = (a: Animation): boolean => {
  const effect = a.effect as KeyframeEffect | null;
  if (!effect || typeof effect.getKeyframes !== "function") return false;
  return effect.getKeyframes().some((k) => TRAPS.some((p) => k[p] !== undefined));
};

/** Drop a finished arrival's hold on `el`; put it back if that shows. */
function letGo(el: Element, a: Animation): void {
  if (a.playState !== "finished") return;
  const before = look(el);
  a.cancel();
  if (look(el) === before) return;
  a.play();
  a.finish();
}

/** Let go of every finished arrival around `el`, and of the running ones as they end. Returns what stops waiting for those. */
export function freeFromArrivals(el: Element | null): () => void {
  let waiting = true;
  for (let p = el?.parentElement ?? null; p; p = p.parentElement) {
    const around = p;
    for (const a of around.getAnimations?.() ?? []) {
      if (!traps(a)) continue;
      if (a.playState === "finished") letGo(around, a);
      else if (a.effect?.getTiming().iterations !== Infinity) void a.finished.then(() => { if (waiting && around.isConnected) letGo(around, a); }, () => { /* cancelled: nothing holds it */ });
    }
  }
  return () => { waiting = false; };
}

/** The fixed element in `ref` covers the pane it is in, whatever panel it is drawn inside (see the file comment). */
export function useFreeOfArrivals(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => freeFromArrivals(ref.current), []);
}
