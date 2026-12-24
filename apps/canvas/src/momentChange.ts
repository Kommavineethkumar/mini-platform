// Board history, from one moment to the next: the picture of the moment before fades out over the new one, so a shape
// that was added comes up, one that was removed goes, and one that moved is seen leaving its old place, while everything
// the two moments share stands still. The new moment is drawn in full at once; what fades is a still copy laid over it that
// takes no presses. A scrubber dragged through moments shows each as it is, and less motion than full keeps the fade.
import { motionLevel } from "@mini/kit";

/** Moments that follow each other faster than this are being scrubbed or stepped through: no fade can be followed then. */
export const SCRUB_MS = 200;
/** Marks the copy, so the next change takes the last one away. */
const COPY = "data-moment-before";

/** Call before `canvas` is drawn anew: leaves a fading copy of what it shows. `since` is how long the last moment was up. */
export function showMomentChange(canvas: HTMLCanvasElement, since: number): HTMLCanvasElement | null {
  const stage = canvas.parentElement;
  stage?.querySelector(`[${COPY}]`)?.remove();
  if (!stage || since < SCRUB_MS || motionLevel() === "off" || document.visibilityState === "hidden" || typeof canvas.animate !== "function" || !canvas.width || !canvas.height) return null;
  const copy = document.createElement("canvas");
  copy.width = canvas.width;
  copy.height = canvas.height;
  const g = copy.getContext("2d");
  if (!g) return null;
  g.drawImage(canvas, 0, 0);
  copy.setAttribute(COPY, "");
  copy.setAttribute("aria-hidden", "true");
  stage.append(copy);
  const said = /^([\d.]+)(ms|s)$/.exec(getComputedStyle(canvas).getPropertyValue("--dur-slow").trim());
  const ms = said ? Number(said[1]) * (said[2] === "s" ? 1000 : 1) : 240;
  const fade = copy.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, easing: "ease-out", fill: "forwards" });
  const gone = () => copy.remove();
  fade.onfinish = gone;
  fade.oncancel = gone;
  // A hidden window runs no animations: the copy must not stay over the moment.
  setTimeout(gone, ms + 120);
  return copy;
}
