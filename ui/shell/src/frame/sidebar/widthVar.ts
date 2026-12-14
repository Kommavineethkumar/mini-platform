// `--sbw`, the sidebar's width as the shell's stylesheet reads it, written by a signal effect on the shell's root.
// A width drag sets `sidebarWidth` once per animation frame; a root that read the signal in its render would render
// its whole tree (sidebar, top band, panes, overlays) on each of those frames. Here the frame costs one property write
// and one placement of the app frames, in that same frame, so the views keep to the sidebar's edge.
import { effect } from "@preact/signals";
import type { RefObject } from "preact";
import { useLayoutEffect } from "preact/hooks";
import { sidebarResizing, sidebarWidth } from "../../state/store";
import { syncFrameLayerNow } from "../layer/placeNow";

/** The value a root renders with: read without subscribing, since `useSidebarWidthVar` keeps it current. */
export const sidebarWidthPx = (): string => `${sidebarWidth.peek()}px`;

/** Keep `--sbw` on `root` at the sidebar's width while `on` (the sidebar is shown at its full width). */
export function useSidebarWidthVar(root: RefObject<HTMLElement>, on: boolean): void {
  useLayoutEffect(() => {
    if (!on) return;
    return effect(() => {
      const width = `${sidebarWidth.value}px`;
      const el = root.current;
      // The glide owns the visible width until it commits the latest preference.
      // A second writer here can move the pane while the sidebar is still offscreen.
      if (!el || el.classList.contains("sb-sliding") || el.style.getPropertyValue("--sbw") === width) return;
      el.style.setProperty("--sbw", width);
      if (sidebarResizing.peek()) syncFrameLayerNow();
    });
  }, [on]);
}
