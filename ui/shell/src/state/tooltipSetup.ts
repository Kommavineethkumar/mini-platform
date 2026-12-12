// The shell's one-time set-up of the kit tooltip (kit/src/tooltip.tsx). The kit defaults to the OS `title`, which is what
// the apps (separate bundles) keep; the shell, which owns the page the buttons are on, switches to the kit's tooltip.
// Inside the desktop window a native page can sit under where a tooltip would land and would hide it, so the page
// rects are given to the kit, which then hands that one tooltip to the OS `title` (drawn above native pages) instead of
// swapping the page for a picture. Nothing here runs on a timer or on pointer move: the rects are read when a tooltip is
// about to open.
import { setTooltipMode, setTooltipObstacles } from "@mini/kit";

/** Where native pages are drawn, in the viewport's CSS pixels (the space a tooltip's box is placed in): their iframes.
 *  A parked frame (frame/layer/layer.css: hidden, and it keeps its last place) has no page on screen, so it is left out. */
export const nativePageRects = (doc: Document = document): DOMRect[] =>
  [...doc.querySelectorAll("iframe[data-native]")].filter((f) => f.checkVisibility({ visibilityProperty: true })).map((f) => f.getBoundingClientRect());

export function installTooltips(desktop: boolean): void {
  setTooltipMode("kit");
  setTooltipObstacles(desktop ? () => nativePageRects() : null);
}
