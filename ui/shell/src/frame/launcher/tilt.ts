// Tiles that lean (labs.tilt; docs/design/launcher-tilt.md). From affectUI's cards that lean toward the pointer: a pinned
// tile in the launcher turns a few degrees toward where the pointer is over it, lifts a touch, and a soft light sits under
// the pointer. Leaving lets it spring back. It only ever writes CSS variables and one data attribute on the tile's icon, so
// launcher.css owns the look and its reduced-motion rules. Touch, a tile being dragged, and any motion level but full stay still.
import { motionLevel } from "@mini/kit";
import { labTilt } from "../../state/labs";

/** The most a tile turns, in degrees, at its very edge. Small on purpose: a lean, not a flip. */
export const TILT_MAX = 8;

const clamp = (n: number) => Math.min(1, Math.max(-1, n));

/** Where the pointer is over a box of w × h, as the turn about each axis and the light's place in per cent. */
export function tiltFrom(x: number, y: number, w: number, h: number): { turnX: number; turnY: number; lightX: number; lightY: number } {
  if (!(w > 0) || !(h > 0)) return { turnX: 0, turnY: 0, lightX: 50, lightY: 50 };
  const nx = clamp((x / w) * 2 - 1);
  const ny = clamp((y / h) * 2 - 1);
  // Right of centre turns the right side away (rotateY positive); below centre tips the bottom away (rotateX negative).
  return { turnX: nx * TILT_MAX, turnY: -ny * TILT_MAX, lightX: ((nx + 1) / 2) * 100, lightY: ((ny + 1) / 2) * 100 };
}

const iconOf = (el: EventTarget | null): HTMLElement | null =>
  el instanceof HTMLElement ? el.querySelector<HTMLElement>(".lc-ico") : null;

/** Let the tile go: it springs back to flat and the light fades. */
export function tiltRest(el: EventTarget | null): void {
  const ico = iconOf(el);
  if (!ico?.hasAttribute("data-tilt")) return;
  ico.style.setProperty("--tilt-x", "0deg");
  ico.style.setProperty("--tilt-y", "0deg");
  ico.setAttribute("data-tilt", "rest");
}

/** The pointer moved over a tile's open button. */
export function tiltMove(e: PointerEvent): void {
  const btn = e.currentTarget;
  if (!labTilt.value || e.pointerType === "touch" || motionLevel() !== "full" || !(btn instanceof HTMLElement) || btn.closest("[data-lift]")) {
    tiltRest(btn);
    return;
  }
  const ico = iconOf(btn);
  if (!ico) return;
  const r = btn.getBoundingClientRect();
  const t = tiltFrom(e.clientX - r.left, e.clientY - r.top, r.width, r.height);
  ico.style.setProperty("--tilt-x", `${t.turnX.toFixed(2)}deg`);
  ico.style.setProperty("--tilt-y", `${t.turnY.toFixed(2)}deg`);
  ico.style.setProperty("--light-x", `${t.lightX.toFixed(1)}%`);
  ico.style.setProperty("--light-y", `${t.lightY.toFixed(1)}%`);
  ico.setAttribute("data-tilt", "on");
}
