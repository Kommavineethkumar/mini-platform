// The Reader's own motion, on the kit's blocks (docs/design/design-system/motion.md). What a press opens around the page comes from where
// it belongs and leaves the way it came; the page itself, and the words being read, only ever fade in where they stand.
// Nothing here waits: focus, keys and the layout are as they were, and what closes leaves only a picture of itself.
import { SETTLE_SM, arrive, personActed, settle, useExit } from "@mini/kit";
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

/** A menu or panel of the bar grows out of the button that opened it, found by `opener`, and fades when it closes (`.pop` in styles.css). */
export function useDropsFrom(ref: RefObject<HTMLElement | null>, opener: string): void {
  useLayoutEffect(() => {
    const el = ref.current, button = document.querySelector<HTMLElement>(`[role="toolbar"] ${opener}`);
    if (!el || !button) return;
    const from = button.getBoundingClientRect(), box = el.getBoundingClientRect();
    // `box` is measured at the first step of its entrance, a few percent small: near enough for a point to grow from.
    if (box.width > 0) el.style.transformOrigin = `${Math.round(Math.min(Math.max(from.left + from.width / 2 - box.left, 0), box.width))}px 0`;
  }, []);
  useExit(ref);
}

/** A panel beside the page: it settles in when a press opened it, is simply there when it opened by itself, and leaves by its own edge. */
export function useSidePanel(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => { if (ref.current && personActed()) settle(ref.current, SETTLE_SM); }, []);
  useExit(ref);
}

/**
 * Another PDF, or the other view of the same one, fades in where it stands. `shown` names what the stage holds, "" while that is only a
 * wait. The heading for a screen reader and the skip button (`.sr`) are not drawn, so they are left out. Paging and scrolling change nothing here.
 */
export function useStageShown(stage: RefObject<HTMLElement | null>, shown: string): void {
  const last = useRef(shown);
  useLayoutEffect(() => {
    if (last.current === shown) return;
    last.current = shown;
    if (!shown || !stage.current || !personActed()) return;
    for (const el of stage.current.children) if (el instanceof HTMLElement && !el.classList.contains("sr")) arrive(el);
  }, [shown]);
}

/**
 * Whether a drag has left the Reader, and not only gone from one part of it to the next: every part it crosses says "leave" too, and
 * the card over the page blinked with each. An engine that names no next part is asked where the pointer is.
 */
export function dragLeft(e: Pick<DragEvent, "relatedTarget" | "clientX" | "clientY">, root: HTMLElement): boolean {
  if (e.relatedTarget) return !root.contains(e.relatedTarget as Node);
  const r = root.getBoundingClientRect();
  return e.clientX <= r.left || e.clientX >= r.right || e.clientY <= r.top || e.clientY >= r.bottom;
}
