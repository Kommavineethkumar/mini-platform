// A card that has just been kept goes to its row: a copy of it travels there, shrinking, while the row comes up under it.
// Only for a person who has not asked for less motion; the row is there either way.
import { motionLevel } from "@mini/kit";

export interface Parting { ghost: HTMLElement; from: DOMRect }

/** Taken before the page changes: how the card looks, and where it is. */
export function partFrom(card: HTMLElement | null): Parting | null {
  if (!card || motionLevel() !== "full" || typeof card.animate !== "function") return null;
  const from = card.getBoundingClientRect();
  if (!from.width) return null;
  const ghost = card.cloneNode(true) as HTMLElement;
  ghost.setAttribute("aria-hidden", "true");
  ghost.inert = true;
  ghost.classList.add("pp-ghost");
  Object.assign(ghost.style, { left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px` });
  return { ghost, from };
}

export function settleInto(row: HTMLElement | null, parting: Parting | null): void {
  if (!row || !parting) return;
  const to = row.getBoundingClientRect(), { ghost, from } = parting;
  if (!to.width) return;
  const css = getComputedStyle(document.documentElement);
  const duration = Number.parseFloat(css.getPropertyValue("--dur-settle")) || 320, easing = css.getPropertyValue("--ease-settle").trim() || "ease-out";
  document.body.append(ghost);
  const scale = Math.min(to.width / from.width, 1), x = to.left - from.left, y = to.top + to.height / 2 - from.top - (from.height * scale) / 2;
  const fly = ghost.animate([
    { transform: "none", opacity: 1 },
    { opacity: 1, offset: 0.55 },
    { transform: `translate(${x}px, ${y}px) scale(${scale})`, opacity: 0 },
  ], { duration: duration * 1.25, easing, fill: "forwards" });
  row.animate([{ opacity: 0 }, { opacity: 0, offset: 0.45 }, { opacity: 1 }], { duration: duration * 1.25, easing: "ease-out" });
  const gone = () => ghost.remove();
  fly.onfinish = gone; fly.oncancel = gone;
}
