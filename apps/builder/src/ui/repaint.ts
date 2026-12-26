// Mini on Linux shows its pages with WebKitGTK, which can load a frame's page and leave the frame blank until something else in the
// window moves: the page is there and has its size, and nothing of it is drawn (docs/design/builder-no-code.md, "A blank preview on
// Linux"). Drawing the frame once with another opacity makes the browser draw what is in it. Elsewhere this does nothing.
import { platformKind } from "@mini/kit";

/** WebKitGTK, and no Chromium: that one says AppleWebKit as well. */
export function leavesFramesBlank(n: { platform?: string; userAgent?: string } = navigator): boolean {
  const ua = n.userAgent ?? "";
  return /AppleWebKit/.test(ua) && !/Chrom/.test(ua) && platformKind(n) === "linux";
}

/** When it is drawn anew after its load, in milliseconds: at once, and again when the screen it opened with has settled. */
const TIMES = [0, 400, 1200] as const;
const NUDGE = "0.999";

/** Draws a frame anew once its page has loaded. For `onLoad`; a frame that is gone by then is left alone. */
export function drawFrame(frame: HTMLIFrameElement | null, needed = leavesFramesBlank()): void {
  if (!frame || !needed) return;
  for (const ms of TIMES) {
    setTimeout(() => {
      if (!frame.isConnected || frame.style.opacity) return;
      frame.style.opacity = NUDGE;
      // Two frames later, so the change is drawn before it is taken back.
      requestAnimationFrame(() => requestAnimationFrame(() => { if (frame.style.opacity === NUDGE) frame.style.opacity = ""; }));
    }, ms);
  }
}
