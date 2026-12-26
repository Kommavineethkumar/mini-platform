// A finger that rests on a card selects it (picked.ts), as it does in most lists on a phone; from then on a tap selects others. With
// "Move cards by holding them" (Labs, HoldCarry.tsx) on, holding a card carries it instead, and Select is in the card's menu.
import { useEffect, useRef } from "preact/hooks";
import { stillResting } from "./holdMove";

/** How long the finger rests, in ms: about as long as phones take for a long press. */
export const HOLD_PICK_MS = 450;

/** Calls `onPick` with a card's id once a finger has rested on it. Its buttons and fields keep their own presses. */
export function useHoldPick(lanesRef: { current: HTMLElement | null }, on: boolean, onPick: (id: string) => void): void {
  const pick = useRef(onPick);
  pick.current = onPick;
  useEffect(() => {
    const lanes = lanesRef.current;
    if (!on || !lanes) return;
    let press: { card: HTMLElement; x: number; y: number; timer: ReturnType<typeof setTimeout> } | null = null;
    // This touch has selected a card: letting go is not a tap on it as well.
    let picked = false;
    const end = () => {
      if (!press) return;
      clearTimeout(press.timer);
      press.card.removeAttribute("data-hold-pick");
      press = null;
    };
    const start = (e: TouchEvent) => {
      end();
      picked = false;
      const t = e.touches[0], target = e.target;
      if (e.touches.length !== 1 || !t || !(target instanceof Element)) return;
      const card = target.closest<HTMLElement>(".card[data-card]");
      if (!card || !lanes.contains(card) || card.querySelector(".card-edit")) return;
      const control = target.closest("button, a, input, textarea, select, form, [contenteditable], [role=menu]");
      if (control && card.contains(control)) return;
      card.setAttribute("data-hold-pick", "");
      press = { card, x: t.clientX, y: t.clientY, timer: setTimeout(() => {
        end();
        if (!card.isConnected) return;
        picked = true;
        try { (navigator as Navigator & { vibrate?: (ms: number) => boolean }).vibrate?.(10); } catch { /* no vibration */ }
        pick.current(card.dataset.card ?? "");
      }, HOLD_PICK_MS) };
    };
    const move = (e: TouchEvent) => {
      const t = e.touches[0];
      // Moving first is a scroll or a swipe.
      if (press && (!t || !stillResting(t.clientX - press.x, t.clientY - press.y))) end();
    };
    const up = (e: TouchEvent) => { end(); if (picked && e.cancelable) e.preventDefault(); };
    const click = (e: MouseEvent) => { if (!picked) return; picked = false; e.preventDefault(); e.stopPropagation(); };
    // The system's own long-press menu (copy, share) stays away while the finger rests here.
    const menu = (e: Event) => { if (press || picked) e.preventDefault(); };
    // A mouse or a pen after the touch is a new press.
    const other = (e: PointerEvent) => { if (e.pointerType !== "touch") picked = false; };
    lanes.addEventListener("touchstart", start, { passive: true });
    lanes.addEventListener("touchmove", move, { passive: true });
    lanes.addEventListener("touchend", up, { passive: false });
    lanes.addEventListener("touchcancel", end);
    lanes.addEventListener("click", click, true);
    lanes.addEventListener("contextmenu", menu);
    lanes.addEventListener("pointerdown", other, true);
    return () => {
      end();
      lanes.removeEventListener("touchstart", start);
      lanes.removeEventListener("touchmove", move);
      lanes.removeEventListener("touchend", up);
      lanes.removeEventListener("touchcancel", end);
      lanes.removeEventListener("click", click, true);
      lanes.removeEventListener("contextmenu", menu);
      lanes.removeEventListener("pointerdown", other, true);
    };
  }, [on, lanesRef]);
}
