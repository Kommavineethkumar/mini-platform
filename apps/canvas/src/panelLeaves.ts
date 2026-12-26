// What stands over or beside the board and goes when it is closed: it is gone at once, so the keyboard and the board move on in the
// same frame, and only a picture of it fades back the way it came (the kit's exit, docs/design/design-system/motion.md, "Exits").
// The bars over the board opt in with `--exit` in boardMotion.css and need no more than the kit's `useLeaving`. A panel beside the
// board is in the flow, so its picture is first held where the panel stood, and the board takes the room under it.
import type { RefCallback } from "preact";
import { useRef } from "preact/hooks";
import { useLeaving } from "@mini/kit";

/** Hold `el`, about to go, out of the flow exactly where it is drawn now. */
export function holdPlace(el: HTMLElement): void {
  const from = el.offsetParent;
  if (!from) return;
  const at = el.getBoundingClientRect(), to = from.getBoundingClientRect();
  Object.assign(el.style, {
    position: "absolute", gridArea: "auto", margin: "0", boxSizing: "border-box", right: "auto", bottom: "auto", maxWidth: "none", maxHeight: "none",
    left: `${at.left - to.left - from.clientLeft}px`, top: `${at.top - to.top - from.clientTop}px`, width: `${at.width}px`, height: `${at.height}px`,
  });
}

/** The ref of a panel beside the board: closed, it leaves a picture that slides out and fades. `ref` is filled too. */
export function usePanelLeaves<T extends HTMLElement>(ref?: { current: T | null }): RefCallback<T> {
  const leaves = useLeaving<T>(ref), cb = useRef<RefCallback<T> | null>(null);
  cb.current ??= (el) => {
    const gone = leaves(el);
    return () => { if (el) holdPlace(el); if (typeof gone === "function") gone(); };
  };
  return cb.current;
}
