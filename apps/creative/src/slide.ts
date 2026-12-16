// Still pictures that leave the screen. Going back from a session to the list: the list is shown at once, and a still
// picture of the session slides off to the side over it. A session taken off the list: a still picture of its row fades
// where it was while the rows below move up into its place. A picture takes no presses, is hidden from screen readers
// and is gone within a fifth of a second.
import { motionLevel } from "@mini/kit";

/** How long the session takes to slide out; the CSS animation is the same length. */
export const SLIDE_OUT_MS = 170; // = var(--dur-enter), the token the CSS slide uses
/** The longest a row's fade may take before its picture is tidied away, whatever --dur-exit says. */
const ROW_OUT_MAX_MS = 400;

/** A copy of `el` that cannot answer for the original: no ids, names or live regions, nothing to press or tab to. */
function stillCopy(el: HTMLElement): HTMLElement {
  const ghost = el.cloneNode(true) as HTMLElement;
  ghost.setAttribute("aria-hidden", "true");
  ghost.setAttribute("inert", "");
  for (const n of [ghost, ...ghost.querySelectorAll<HTMLElement>("*")]) {
    for (const a of ["id", "aria-label", "aria-describedby", "aria-labelledby", "aria-live", "title", "data-session"]) n.removeAttribute(a);
    if (n !== ghost) n.removeAttribute("role");
  }
  return ghost;
}

/** `el`'s place on screen, pinned there, so the copy covers the original exactly. */
function pin(ghost: HTMLElement, r: DOMRect) {
  Object.assign(ghost.style, { position: "fixed", top: `${r.top}px`, left: `${r.left}px`, width: `${r.width}px`, height: `${r.height}px`, margin: "0", pointerEvents: "none" });
}

/** Leave a sliding picture of `el` over whatever is shown next. Does nothing under reduced motion. */
export function slideOut(el: Element | null): HTMLElement | null {
  if (!(el instanceof HTMLElement) || motionLevel() !== "full") return null;
  const ghost = stillCopy(el);
  ghost.classList.remove("slide-in");
  ghost.classList.add("slide-out");
  pin(ghost, el.getBoundingClientRect());
  // style-ok: the ghost sits just above the list it slides over, under every shell layer (no app-level z token)
  Object.assign(ghost.style, { zIndex: "10" });
  document.body.appendChild(ghost);
  const done = () => ghost.remove();
  // Cards in the copy play their own arrival; only the slide's own end counts.
  ghost.addEventListener("animationend", (e) => { if (e.target === ghost) done(); });
  setTimeout(done, SLIDE_OUT_MS + 120);
  return ghost;
}

/** --dur-exit as milliseconds, for the timer that tidies up if `animationend` never comes. */
function exitMs(from: Element): number {
  let raw = "";
  try { raw = getComputedStyle(from).getPropertyValue("--dur-exit").trim(); } catch { raw = ""; }
  const m = /^([\d.]+)(ms|s)$/.exec(raw);
  const n = m ? Number(m[1]) * (m[2] === "s" ? 1000 : 1) : ROW_OUT_MAX_MS;
  return Number.isFinite(n) ? Math.min(n, ROW_OUT_MAX_MS) : ROW_OUT_MAX_MS;
}

/**
 * Leave a fading picture of a list row where it is, inside the same app (so it keeps its look). Call while the row is
 * still in the document, as a layout-effect cleanup is. Does nothing under reduced motion, or in a hidden window.
 */
export function fadeOutRow(el: HTMLElement | null): HTMLElement | null {
  if (!el?.isConnected || motionLevel() !== "full" || document.visibilityState === "hidden") return null;
  const host = el.closest(".creative-app");
  if (!host) return null;
  const r = el.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return null;
  const ghost = stillCopy(el);
  ghost.classList.remove("arrive");
  ghost.classList.add("leave");
  pin(ghost, r);
  host.appendChild(ghost);
  const done = () => ghost.remove();
  ghost.addEventListener("animationend", (e) => { if (e.target === ghost) done(); });
  setTimeout(done, exitMs(host) + 120);
  return ghost;
}
