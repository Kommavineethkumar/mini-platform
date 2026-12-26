// A menu that takes another size while it is open: a row the person pressed gives way to its choices. The menu has its new size at
// once and takes keys and presses there; only its ground (fill, rim and shadow) is seen to grow from the old size to the new, on the
// curve the rows inside it slide on (unfold.ts). The ground of a menu cannot be scaled without its words, so for that moment an
// empty copy of the menu draws it, under the rows. Transform only, nothing is held back, and nothing is left behind.
// It answers a press: a filter field that shortens the menu while the person types, or rows that come by themselves, just resize it.
import { personActed } from "./acted";
import { land, play, slide } from "./flight";
import { isEl } from "./neighbours";
import { toMs } from "./ms";
import { motionLevel } from "./motion";

export interface MenuBox { left: number; top: number; w: number; h: number }

/** The ground each menu has lent to a copy now. */
const lent = new WeakMap<HTMLElement, HTMLElement>();

/** The menu has its own ground again (it closed, or it takes another size). */
export function groundBack(el: HTMLElement): void { const copy = lent.get(el); if (copy) land(copy); }

/** `el` was drawn as `was` and is laid out as `now`. */
export function growGround(el: HTMLElement, was: MenuBox, now: MenuBox): void {
  const host = el.parentElement;
  // Where it is seen now, when it is still on its way from the press before.
  const seen = lent.get(el)?.getBoundingClientRect();
  groundBack(el);
  const top = seen?.top ?? was.top, h = seen?.height ?? was.h;
  if (!host || !(h > 0 && now.h > 0) || (Math.abs(h - now.h) < 1 && Math.abs(top - now.top) < 1)) return;
  if (typeof el.animate !== "function" || motionLevel() !== "full" || document.visibilityState === "hidden" || !personActed()) return;
  // Still arriving: it grows from its button, and takes its size on the way.
  if (el.getAnimations?.().length) return;
  const cs = getComputedStyle(el);
  const copy = el.cloneNode(false) as HTMLElement;
  for (const a of ["id", "role", "aria-label", "data-keys"]) copy.removeAttribute(a);
  copy.setAttribute("aria-hidden", "true");
  copy.setAttribute("data-menu-ground", "");
  Object.assign(copy.style, { left: `${now.left}px`, top: `${now.top}px`, width: `${now.w}px`, height: `${now.h}px`, maxHeight: "none", transformOrigin: "0 0" });
  host.append(copy);
  el.setAttribute("data-ground-lent", "");
  lent.set(el, copy);
  const opts = { duration: toMs(cs.getPropertyValue("--dur-settle"), 320), easing: cs.getPropertyValue("--ease-settle").trim() || "cubic-bezier(.22,1,.36,1)" };
  // Low in the window there is no room under the menu, so it goes up as it grows: its rows go up with their ground, on top of the way
  // each has inside the menu, and are never seen above it.
  const up = was.top - now.top;
  if (Math.abs(up) >= 1) {
    const from = el.getBoundingClientRect().top + el.clientTop - el.scrollTop;
    const rows = [...el.children].filter(isEl).map((row) => ({ row, dy: row.offsetParent === el ? row.getBoundingClientRect().top - from - row.offsetTop : 0 }));
    for (const { row, dy } of rows) slide(row, 0, dy + up, opts);
  }
  play(copy, [{ transform: `translateY(${top - now.top}px) scaleY(${h / now.h})` }, { transform: "none" }], opts,
    () => { copy.remove(); el.removeAttribute("data-ground-lent"); lent.delete(el); });
}
