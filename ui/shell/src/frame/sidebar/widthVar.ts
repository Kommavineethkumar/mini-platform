// `--sbw`, the sidebar's width as the shell's stylesheet reads it, written by a signal effect on the shell's root.
// A width drag sets `sidebarWidth` once per animation frame; a root that read the signal in its render would render
// its whole tree (sidebar, top band, panes, overlays) on each of those frames. Here the frame costs one property write
// and one placement of the app frames, in that same frame, so the views keep to the sidebar's edge.
import { motionLevel } from "@mini/kit";
import { effect } from "@preact/signals";
import type { RefObject } from "preact";
import { useLayoutEffect } from "preact/hooks";
import { sidebarResizing, sidebarWidth } from "../../state/store";
import { syncFrameLayerNow } from "../layer/placeNow";
import { easeSidebarGlide } from "../sidebarSlide";
import { msOf } from "./sidebarMotion";

/** The width on screen while a step glides there, else null: a root that renders on the way must not jump ahead. */
let shown: number | null = null;
let stepping = false;

/** Set the width by a key or a double-click on the grip. It takes effect at once; the edge glides there (docs/design/design-system/motion.md). */
export function stepSidebarWidth(width: number): void {
  stepping = true;
  try { sidebarWidth.value = width; } finally { stepping = false; }
}

/** The value a root renders with: read without subscribing, since `useSidebarWidthVar` keeps it current. */
export const sidebarWidthPx = (): string => `${shown ?? sidebarWidth.peek()}px`;

/** Keep `--sbw` on `root` at the sidebar's width while `on` (the sidebar is shown at its full width). */
export function useSidebarWidthVar(root: RefObject<HTMLElement>, on: boolean): void {
  useLayoutEffect(() => {
    if (!on) return;
    let raf = 0;
    const stop = () => { cancelAnimationFrame(raf); raf = 0; shown = null; };
    const write = (el: HTMLElement, width: number) => { el.style.setProperty("--sbw", `${width}px`); };
    // A step from where the edge is now, so a second press on the way carries on from there. The app frames follow in each of its frames.
    const glide = (el: HTMLElement, to: number) => {
      const from = Number.parseFloat(el.style.getPropertyValue("--sbw"));
      const ms = msOf(getComputedStyle(el), "--dur-layout", 140);
      stop();
      if (!Number.isFinite(from) || from === to || ms <= 0 || motionLevel() !== "full" || document.visibilityState === "hidden") return false;
      let start = 0;
      shown = from;
      const step = (now: number) => {
        // The sidebar's own slide owns the width from here; a drag starts from the width that was set.
        if (el.classList.contains("sb-sliding")) return stop();
        start ||= now;
        const t = sidebarResizing.peek() ? 1 : Math.min(1, (now - start) / ms);
        const at = Math.round(from + (to - from) * easeSidebarGlide(t));
        if (t < 1) { shown = at; raf = requestAnimationFrame(step); } else stop();
        write(el, at);
        syncFrameLayerNow();
      };
      raf = requestAnimationFrame(step);
      return true;
    };
    const off = effect(() => {
      const to = sidebarWidth.value;
      const el = root.current;
      // The glide owns the visible width until it commits the latest preference.
      // A second writer here can move the pane while the sidebar is still offscreen.
      if (!el || el.classList.contains("sb-sliding") || (!raf && el.style.getPropertyValue("--sbw") === `${to}px`)) return;
      if (stepping && glide(el, to)) return;
      stop();
      write(el, to);
      if (sidebarResizing.peek()) syncFrameLayerNow();
    });
    return () => { off(); stop(); };
  }, [on]);
}
