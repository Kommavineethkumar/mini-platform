// Going back from a session to the list: the list is shown at once, and a still picture of the session slides off to
// the side over it. The picture takes no presses, is hidden from screen readers and is gone within a fifth of a second.
import { motionLevel } from "@mini/kit";

/** How long the session takes to slide out; the CSS animation is the same length. */
export const SLIDE_OUT_MS = 170; // = var(--dur-enter), the token the CSS slide uses

/** Leave a sliding picture of `el` over whatever is shown next. Does nothing under reduced motion. */
export function slideOut(el: Element | null): HTMLElement | null {
  if (!(el instanceof HTMLElement) || motionLevel() !== "full") return null;
  const r = el.getBoundingClientRect();
  const ghost = el.cloneNode(true) as HTMLElement;
  ghost.classList.remove("slide-in");
  ghost.classList.add("slide-out");
  ghost.setAttribute("aria-hidden", "true");
  ghost.setAttribute("inert", "");
  // A copy must not answer for the original: no ids, no live regions, nothing to tab to.
  for (const n of [ghost, ...ghost.querySelectorAll<HTMLElement>("[id], [role=status], [role=alert], [aria-live]")]) {
    n.removeAttribute("id");
    if (n !== ghost) { n.removeAttribute("role"); n.removeAttribute("aria-live"); }
  }
  // style-ok: the ghost sits just above the list it slides over, under every shell layer (no app-level z token)
  Object.assign(ghost.style, { position: "fixed", top: `${r.top}px`, left: `${r.left}px`, width: `${r.width}px`, height: `${r.height}px`, pointerEvents: "none", zIndex: "10" });
  document.body.appendChild(ghost);
  const done = () => ghost.remove();
  // Cards in the copy play their own arrival; only the slide's own end counts.
  ghost.addEventListener("animationend", (e) => { if (e.target === ghost) done(); });
  setTimeout(done, SLIDE_OUT_MS + 120);
  return ghost;
}
