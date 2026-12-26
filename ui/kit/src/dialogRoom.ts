// A dialog the person has open changes what it holds: a part opens in it, or it goes on to its next step. It has its new size at once
// and takes keys and presses there; only its ground (fill, rim and shadow) and its foot are seen to travel from the old edge to the
// new, on the curve what is inside slides on (unfold.ts). The ground is drawn by an empty copy for that moment, as a menu's is
// (menuSize.ts). A new step also settles into place, and starts at its top: the scrolled place of the step before says nothing here.
//
// Both answer a press. What comes by itself, or while the person types, is simply there. Reduced motion keeps the fade of a new step
// and moves nothing; motion off does nothing.
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { personActed } from "./acted";
import { land, play, underWay } from "./flight";
import { motionLevel } from "./motion";
import { toMs } from "./ms";
import { SETTLE_SM, settle } from "./settle";

/** Smaller steps than this are a line of text that wrapped; the eye does not lose its place. */
const LEAST = 8;
/** The most the ground is squeezed or stretched: from further away its round corners would be seen to bend. */
const MOST = 0.35;

const lent = new WeakMap<HTMLElement, HTMLElement>();

/** The dialog has its own ground again. */
export function dialogGroundBack(el: HTMLElement): void { const copy = lent.get(el); if (copy) land(copy); }

/** `el` was `was` tall and is laid out `now` tall: its lower edge, and the foot on it, go there. */
export function growDialog(el: HTMLElement, was: number, now: number): void {
  // Where the edge is seen now, when it is still on its way from the press before.
  const seen = lent.get(el)?.getBoundingClientRect().height;
  dialogGroundBack(el);
  const from = Math.min(Math.max(seen ?? was, now * (1 - MOST)), now * (1 + MOST));
  if (!el.parentElement || !(from > 0 && now > 0) || Math.abs(from - now) < LEAST) return;
  if (typeof el.animate !== "function" || motionLevel() !== "full" || document.visibilityState === "hidden" || !personActed()) return;
  // Still arriving: it takes its size on the way.
  if (el.getAnimations?.().length) return;
  const cs = getComputedStyle(el), base = cs.transform && cs.transform !== "none" ? `${cs.transform} ` : "";
  const how = { duration: toMs(cs.getPropertyValue("--dur-settle"), 320), easing: cs.getPropertyValue("--ease-settle").trim() || "cubic-bezier(.22,1,.36,1)" };
  const copy = el.cloneNode(false) as HTMLElement;
  for (const { name } of [...copy.attributes]) if (name !== "class" && name !== "style") copy.removeAttribute(name);
  copy.setAttribute("aria-hidden", "true");
  copy.setAttribute("data-dialog-ground", "");
  Object.assign(copy.style, { height: `${now}px`, maxHeight: "none", width: `${el.offsetWidth}px`, transformOrigin: "0 0" });
  el.after(copy);
  el.setAttribute("data-ground-lent", "");
  lent.set(el, copy);
  play(copy, [{ transform: `${base}scaleY(${from / now})` }, { transform: base.trim() || "none" }], how, () => { copy.remove(); el.removeAttribute("data-ground-lent"); lent.delete(el); });
  // The foot rides on the edge. A fold that opened above it has sent it on its way already (unfold.ts).
  const foot = el.querySelector<HTMLElement>(":scope > .df");
  if (foot && !foot.getAnimations?.().length) play(foot, [{ transform: `translateY(${from - now}px)` }, { transform: "none" }], how);
}

/** Something inside is arriving by a motion of its own that covers most of the body, so the body adds none. */
function arrivesItself(body: HTMLElement): boolean {
  if (underWay(body)) return true;
  const most = body.clientHeight / 2;
  return !!body.getAnimations?.({ subtree: true }).some((a) => { const t = (a.effect as KeyframeEffect | null)?.target; return t instanceof HTMLElement && t !== body && t.offsetHeight >= most; });
}

/**
 * For a surface with a title and a scrolled body. `step` says which of its steps it shows (its title); undefined for a surface whose
 * title is no plain text. `still` keeps its size changes unseen: a surface whose buttons must be where they are drawn.
 */
export function useDialogRoom(ref: RefObject<HTMLElement | null>, body: RefObject<HTMLElement | null>, step: string | undefined, still = false): void {
  const last = useRef(step);
  useLayoutEffect(() => {
    if (last.current === step) return;
    last.current = step;
    const el = body.current;
    if (!el || !personActed()) return;
    if (el.scrollTop) el.scrollTop = 0;
    if (!arrivesItself(el)) settle(el, SETTLE_SM);
  }, [step]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || still || typeof ResizeObserver === "undefined") return;
    let was = el.offsetHeight, room = window.innerHeight;
    const seen = new ResizeObserver(() => {
      const now = el.offsetHeight, before = was, same = window.innerHeight === room;
      was = now; room = window.innerHeight;
      if (same && now !== before) growDialog(el, before, now);
    });
    seen.observe(el);
    return () => { seen.disconnect(); dialogGroundBack(el); };
  }, [still]);
}
