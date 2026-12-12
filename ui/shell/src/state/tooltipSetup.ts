// The shell's one-time set-up of the kit tooltip (kit/src/tooltip.tsx). The kit defaults to the OS `title`, which is what
// the apps (separate bundles) keep; the shell, which owns the page the buttons are on, switches to the kit's tooltip.
// Give the kit the live page bounds so it can place the tooltip beside a toolbar button or use the OS title
// when no space remains. Hovering never swaps the page for a picture.
import { setTooltipMode, setTooltipObstacles } from "@mini/kit";
import { isFrameVisible } from "./frameVisibility";

/** Where native pages are drawn, in the viewport's CSS pixels (the space a tooltip's box is placed in): their iframes.
 *  A parked frame (frame/layer/layer.css: hidden, and it keeps its last place) has no page on screen, so it is left out. */
export const nativePageRects = (doc: Document = document): DOMRect[] =>
  [...doc.querySelectorAll("iframe[data-native]")].filter(isFrameVisible).map((f) => f.getBoundingClientRect());

export function installTooltips(desktop: boolean): void {
  setTooltipMode("kit");
  setTooltipObstacles(desktop ? () => nativePageRects() : null);
}
