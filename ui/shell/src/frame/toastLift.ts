// Keeps the shell's toasts off what an app asked to keep clear (state/keepClear.ts): measures where the stack rests and how tall
// its front card is, and moves it up by `--toast-lift` when it would cover a message box. It is measured folded, so pointing at
// the stack or tabbing into it, which fans it out upward, never moves it away from under the pointer.
import { motionLevel } from "@mini/kit";
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect } from "preact/hooks";
import { type ClearRect, keepClearBoxes, keepClearFrames, keepClearRev, toastLift } from "../state/keepClear";
import { layout, sidebarMode, sidebarWidth, winH, winW } from "../state/store";

/** A folded stack shows this many cards behind the front one, each this much higher (kit `.mini-toasts > .mini-toast`). */
const PEEK = 2, PEEK_STEP = 10;
/** "2 more", over a stack with more cards than it shows. */
const MORE = 22;
/** Panes glide to their place for about this long after the layout changes. */
const SETTLE_MS = 400;

const tokenMs = (raw: string, fallback: number): number => { const m = /^([\d.]+)(ms|s)$/.exec(raw.trim()); return m ? Number(m[1]) * (m[2] === "s" ? 1000 : 1) : fallback; };

/** Taller than this, what has the focus is a page or a text to write in, not a row or a button, and no notice hides all of it. */
const FOCUS_TALL = 160;
/** What has the focus in Mini's own pages: under a notice, the person would not see where they are, or what they just pressed. */
function focusBox(stack: HTMLElement): ClearRect[] {
  const el = document.activeElement;
  if (!(el instanceof HTMLElement) || el === document.body || el.tagName === "IFRAME" || stack.contains(el)) return [];
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && r.height <= FOCUS_TALL ? [{ x: r.left, y: r.top, w: r.width, h: r.height }] : [];
}

/** At phone widths the commands button rests in the corner where a message box has its Send (frame/PhoneShell.tsx): it goes up
 *  by `--fan-lift` as a notice does, and the notices then stay off it too. Its box, or none when there is no such button. */
export function placeFan(): ClearRect[] {
  const fan = document.querySelector<HTMLElement>(".phone-fan");
  const btn = fan?.querySelector<HTMLElement>(".pf-button");
  if (!fan || !btn) return [];
  const r = btn.getBoundingClientRect();
  const scale = btn.offsetWidth > 0 && r.width > 0 ? r.width / btn.offsetWidth : 1; // window zoom
  const lifted = (Number.parseFloat(fan.style.getPropertyValue("--fan-lift")) || 0) * scale;
  const lift = Math.round(toastLift({ x: r.left, w: r.width, bottom: r.bottom + lifted, h: r.height }, keepClearBoxes()) / scale);
  if (lift) fan.style.setProperty("--fan-lift", `${lift}px`); else fan.style.removeProperty("--fan-lift");
  return lift ? [{ x: r.left, y: r.top + lifted - lift * scale, w: r.width, h: r.height }] : [];
}

/** Places the button when what is to stay clear changes, and as its frame changes size (the box grows with what is typed). */
export function useFanLift(): void {
  const rev = keepClearRev.value;
  const moved = [winW.value, winH.value, layout.value];
  useLayoutEffect(() => { placeFan(); });
  useEffect(() => {
    const h = setTimeout(placeFan, SETTLE_MS);
    if (typeof ResizeObserver !== "function") return () => clearTimeout(h);
    const sizes = new ResizeObserver(() => { placeFan(); });
    for (const el of keepClearFrames()) sizes.observe(el);
    return () => { clearTimeout(h); sizes.disconnect(); };
  }, [rev, ...moved]);
}

/** The way each stack is on, up off a message box or back down. */
const glides = new WeakMap<HTMLElement, Animation>();
/** Stacks that showed something when they were last placed: a first notice rises in its place, it does not come from another. */
const resting = new WeakSet<HTMLElement>();

/** The stack stood `by` px lower (or, below 0, higher) than it does now, and is seen to go there. Its place is final at once. */
function glide(stack: HTMLElement, by: number): void {
  if (Math.abs(by) < 1 || typeof stack.animate !== "function" || motionLevel() !== "full" || document.visibilityState === "hidden") return;
  const cs = getComputedStyle(stack);
  const anim = stack.animate([{ translate: `0 ${by}px` }, { translate: "0 0" }], { duration: tokenMs(cs.getPropertyValue("--dur-settle"), 320), easing: cs.getPropertyValue("--ease-settle").trim() || "ease-out" });
  glides.set(stack, anim);
  anim.onfinish = () => { if (glides.get(stack) === anim) glides.delete(stack); };
}

export function placeToasts(root: HTMLElement): void {
  const stack = root.querySelector<HTMLElement>(".mini-toasts");
  // Still on its way: it is measured where it rests, and goes on from where it is seen.
  const under = stack && glides.get(stack), seen = under ? stack.getBoundingClientRect().bottom : 0;
  if (under) { under.cancel(); glides.delete(stack); }
  const cards = stack ? stack.querySelectorAll<HTMLElement>(".mini-toast:not(.leaving)") : [];
  const front = [...cards].find((c) => !c.inert) ?? cards[0];
  if (!stack || !front) { root.style.removeProperty("--toast-lift"); if (stack) resting.delete(stack); return; }
  const box = stack.getBoundingClientRect();
  const scale = stack.offsetWidth > 0 && box.width > 0 ? box.width / stack.offsetWidth : 1; // window zoom
  const lifted = (Number.parseFloat(root.style.getPropertyValue("--toast-lift")) || 0) * scale;
  const behind = Math.min(cards.length - 1, PEEK) * PEEK_STEP + (stack.querySelector(".more") ? MORE : 0);
  const lift = Math.round(toastLift({ x: box.left, w: box.width, bottom: box.bottom + lifted, h: (front.offsetHeight + behind) * scale }, [...keepClearBoxes(), ...placeFan(), ...focusBox(stack)]) / scale);
  if (lift) root.style.setProperty("--toast-lift", `${lift}px`); else root.style.removeProperty("--toast-lift");
  const from = (under ? seen : box.bottom) / scale, off = from - stack.getBoundingClientRect().bottom / scale;
  // A divider or the window being dragged takes the notices along as they are, and a request's buttons are pressed where they are.
  if (resting.has(stack) && !stack.querySelector(".mini-toast.needs") && !document.querySelector(".shell.is-resizing, .shell.win-resizing")) glide(stack, off);
  resting.add(stack);
}

/** Where the notices rest now, folded and with their lift, or null with none. */
export function restingToasts(): ClearRect | null {
  const stack = document.querySelector<HTMLElement>(".mini-toasts");
  const cards = stack ? [...stack.querySelectorAll<HTMLElement>(".mini-toast:not(.leaving)")] : [];
  const front = cards.find((c) => !c.inert) ?? cards[0];
  if (!stack || !front || stack.hasAttribute("data-yield")) return null;
  const b = stack.getBoundingClientRect(), h = front.offsetHeight + Math.min(cards.length - 1, PEEK) * PEEK_STEP + (stack.querySelector(".more") ? MORE : 0);
  return b.width > 0 && h > 0 ? { x: b.left, y: b.bottom - h, w: b.width, h } : null;
}

/** `ids`: which toasts show, so the stack is placed again when one comes or goes. */
export function useToastLift(ref: RefObject<HTMLElement>, ids: string): void {
  const rev = keepClearRev.value;
  void winW.value; void winH.value;
  const place = () => { if (ref.current) placeToasts(ref.current); };
  useLayoutEffect(place);
  // A card that grows (its text wraps, larger text) and a pane that is dragged wider move nothing in the shell's state.
  useEffect(() => {
    const root = ref.current;
    if (!ids || !root || typeof ResizeObserver !== "function") return;
    let raf = 0;
    const sizes = new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(place); });
    for (const el of [...root.querySelectorAll<HTMLElement>(".mini-toast"), ...keepClearFrames()]) sizes.observe(el);
    return () => { cancelAnimationFrame(raf); sizes.disconnect(); };
  }, [ids, rev]);
  // The keyboard moves on, and the page scrolls to where it went, while a notice shows.
  useEffect(() => {
    if (!ids) return;
    let raf = 0;
    const soon = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(place); };
    document.addEventListener("focusin", soon);
    return () => { cancelAnimationFrame(raf); document.removeEventListener("focusin", soon); };
  }, [ids]);
  const moved = [layout.value, sidebarMode.value, sidebarWidth.value];
  useEffect(() => {
    if (!ids || !keepClearFrames().length) return;
    const h = setTimeout(place, SETTLE_MS);
    return () => clearTimeout(h);
  }, [ids, ...moved]);
}
