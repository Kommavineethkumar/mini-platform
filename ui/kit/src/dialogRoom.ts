// A dialog the person has open changes what it holds: a part opens in it, or it goes on to its next step. It has its new size at once
// and takes keys and presses there; only its ground (fill, rim and shadow) and its foot are seen to travel from the old edge to the
// new, on the curve what is inside slides on (unfold.ts). The ground is drawn by an empty copy for that moment, as a menu's is
// (menuSize.ts). A new step also settles into place, and starts at its top: the scrolled place of the step before says nothing here.
//
// Often the next step is another dialog: "Add a word" in a list of words. It is drawn in the same render that takes the first one
// away, and is seen as one dialog that goes on: the backdrop stays as it is, nothing closes or opens, and the ground travels from
// the one's lower edge to the other's. Its width is the new one at once: what it holds would hang over a side on its way.
//
// They answer a press. What comes by itself, or while the person types, is simply there. Reduced motion keeps the fade of a new step
// and moves nothing; motion off does nothing.
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { personActed } from "./acted";
import { dropGhosts } from "./exit";
import { land, play, underWay } from "./flight";
import { motionLevel } from "./motion";
import { toMs } from "./ms";
import { SETTLE_SM, settle } from "./settle";

/** Smaller steps than this are a line of text that wrapped; the eye does not lose its place. */
const LEAST = 8;
/** The most the ground is squeezed or stretched: from further away its round corners would be seen to bend. */
const SHORTEST = 0.5, TALLEST = 1.9;

const lent = new WeakMap<HTMLElement, HTMLElement>();

/** The dialog has its own ground again. */
export function dialogGroundBack(el: HTMLElement): void { const copy = lent.get(el); if (copy) land(copy); }

/** `el` was `was` tall and is laid out `now` tall: its lower edge, and the foot on it, go there. */
export function growDialog(el: HTMLElement, was: number, now: number): void {
  // Where the edge is seen now, when it is still on its way from the press before.
  const seen = lent.get(el)?.getBoundingClientRect().height;
  dialogGroundBack(el);
  const whole = seen ?? was, from = Math.min(Math.max(whole, now * SHORTEST), now * TALLEST);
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
  // The foot rides on the edge. What opened or went above it has sent it on its way already, the whole of it (unfold.ts, listMotion.ts).
  const foot = el.querySelector<HTMLElement>(":scope > .df");
  if (!foot || (from === whole && foot.getAnimations?.().length)) return;
  land(foot);
  play(foot, [{ transform: `translateY(${from - now}px)` }, { transform: "none" }], how);
}

/** Something inside is arriving by a motion of its own that covers most of the body, so the body adds none. */
function arrivesItself(body: HTMLElement): boolean {
  if (underWay(body)) return true;
  const most = body.clientHeight / 2;
  return !!body.getAnimations?.({ subtree: true }).some((a) => { const t = (a.effect as KeyframeEffect | null)?.target; return t instanceof HTMLElement && t !== body && t.offsetHeight >= most; });
}

/** The dialog that went in the render under way, for the one that takes its place in it. */
let went: { parent: HTMLElement; tall: number } | null = null;

/** It goes: should another stand in its place before this render is over, that one goes on from it. */
function leavesPlace(el: HTMLElement | null): void {
  if (!el?.parentElement || !el.isConnected) return;
  const it = { parent: el.parentElement, tall: el.offsetHeight };
  went = it;
  queueMicrotask(() => { if (went === it) went = null; });
}

function takesPlace(el: HTMLElement, body: HTMLElement | null): void {
  const from = went;
  went = null;
  if (!from || from.parent !== el.parentElement) return;
  let scrim = el.previousElementSibling;
  while (scrim && !scrim.matches(".mini-scrim:not([data-exit])")) scrim = scrim.previousElementSibling;
  // Neither came in: the backdrop is as dark as it was, and the dialog is there.
  for (const it of [el, scrim]) it?.setAttribute("data-goes-on", "");
  dropGhosts((copy) => copy.parentElement === from.parent && copy.matches(".mini-dialog, .mini-scrim"));
  if (body && personActed()) settle(body, SETTLE_SM);
  growDialog(el, from.tall, el.offsetHeight);
}

/**
 * For a surface with a title and a scrolled body. `step` says which of its steps it shows (its title); undefined for a surface whose
 * title is no plain text. `still` keeps its size changes unseen: a surface whose buttons must be where they are drawn.
 * A question (`alert`) always comes and goes as itself.
 */
export function useDialogRoom(ref: RefObject<HTMLElement | null>, body: RefObject<HTMLElement | null>, step: string | undefined, still = false, alone = still): void {
  const last = useRef(step);
  useLayoutEffect(() => {
    if (alone) return;
    if (ref.current) takesPlace(ref.current, body.current);
    const el = ref.current;
    return () => leavesPlace(el);
  }, [alone]);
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

/**
 * The buttons in the foot stand where the longest word of each lets them: "Save" that becomes "Saving…" pushes "Cancel" aside. The
 * ones that are pushed slide there after a press, and back. A step with other buttons starts afresh.
 */
export function useFootRoom(ref: RefObject<HTMLElement | null>, step: string | undefined): void {
  const held = useRef<{ step: string | undefined; all: Element[] }>({ step, all: [] }), seen = useRef<ResizeObserver | null>(null);
  useLayoutEffect(() => () => seen.current?.disconnect(), []);
  useLayoutEffect(() => {
    const all = [...(ref.current?.querySelector(":scope > .df")?.children ?? [])], was = held.current;
    if (typeof ResizeObserver === "undefined" || (was.step === step && was.all.length === all.length && all.every((el, i) => el === was.all[i]))) return;
    held.current = { step, all };
    seen.current?.disconnect();
    const at = new Map<HTMLElement, { x: number; w: number }>();
    seen.current = new ResizeObserver(() => {
      const moves = motionLevel() === "full" && personActed();
      for (const el of all) {
        if (!(el instanceof HTMLElement)) continue;
        const now = { x: el.offsetLeft, w: el.offsetWidth }, from = at.get(el);
        at.set(el, now);
        // The one with the new word takes its room at once: it is what was pressed.
        if (!moves || !from || from.w !== now.w || Math.abs(from.x - now.x) < 2) continue;
        const cs = getComputedStyle(el);
        play(el, [{ transform: `translateX(${from.x - now.x}px)` }, { transform: "none" }], { duration: toMs(cs.getPropertyValue("--dur-settle"), 320), easing: cs.getPropertyValue("--ease-settle").trim() || "cubic-bezier(.22,1,.36,1)" });
      }
    });
    for (const el of all) seen.current.observe(el);
  });
}
