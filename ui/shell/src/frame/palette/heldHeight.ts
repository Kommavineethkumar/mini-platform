// Where the launcher is as tall as its rows (over a pane, in a small window), its middle keeps the height it had while the person
// types and the apps are being asked, so it does not shrink at a letter and grow again a moment later. It changes once, a moment
// after the last answer.
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

/** How long nothing more has come before the height follows the rows again: longer than the gap between two letters. */
export const LET_GO_MS = 220;

export function useHeldHeight(root: RefObject<HTMLElement>, hold: boolean): void {
  const last = useRef(0);
  useLayoutEffect(() => {
    const body = root.current?.querySelector<HTMLElement>(".pal-root > .pal-body");
    if (!body) return;
    if (hold) {
      // A basis, not a height: the launcher's own most (styles.css) still wins, so the foot stays in sight.
      if (last.current && !body.style.flexBasis) body.style.flexBasis = `${last.current}px`;
      return;
    }
    // Read while it stands free: as the hold begins the rows of before are gone already.
    let seen: ResizeObserver | undefined;
    const free = () => {
      if (body.style.flexBasis) body.style.flexBasis = "";
      if (typeof ResizeObserver === "undefined") return;
      seen = new ResizeObserver(([e]) => { if (e) last.current = Math.round(e.contentRect.height); });
      seen.observe(body);
    };
    if (!body.style.flexBasis) free();
    const t = body.style.flexBasis ? setTimeout(free, LET_GO_MS) : undefined;
    return () => { clearTimeout(t); seen?.disconnect(); };
  }, [hold]);
}
