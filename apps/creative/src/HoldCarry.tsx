// Move cards by holding them (Labs; rules in holdMove.ts). A finger that rests on a card picks it up: the card follows the
// finger, leaning a little into the move, and goes down where the finger lets go. Lanes take it the way a dragged card
// is taken with a mouse (the same drop line and "Drop here"), the middle of another card takes it into a stack, and a
// lane's name takes it into that lane. In a narrow window, resting over a lane's name or near the side of the screen
// opens that lane so the card can be put down in it. Near the top or bottom of the board, the board scrolls.
//
// Only a finger does this: a mouse and a pen keep the browser's own dragging, untouched.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { motionLevel } from "@mini/kit";
import type { CardView } from "./model";
import {
  EDGE_PAGE_MS, edgePage, HOLD_MS, holdMoveLab, holdWords, leanOf, NO_TARGET, overMiddle, sameTarget, scrollStep, stillResting,
  TAB_OPEN_MS, targetOf, type HoldTarget, type Under,
} from "./holdMove";
import "./holdMove.css";

/** The lab's switch, followed live (Creative's own `labsHoldMove`). */
export function useHoldMoveLab(): boolean {
  const [on, setOn] = useState(() => { try { return holdMoveLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(holdMoveLab(s))); } catch { return undefined; } }, []);
  return on;
}

export interface HoldMoveOptions {
  /** The lab is on and this person can move cards. */
  on: boolean;
  /** The board's lanes (`.lanes`): presses start here. */
  lanesRef: { current: HTMLElement | null };
  /** The lanes in the order their names show (the lane switch's tabs). */
  laneIds: readonly string[];
  /** A lane's name, for what a screen reader hears. */
  laneTitle: (lane: string) => string;
  /** The card by its id. */
  cardOf: (id: string) => CardView | undefined;
  /** Card stacks are on: the middle of a card takes the carried one into a stack. */
  stacks: boolean;
  /** Whether a card is in the same stack as the carried one (it can't go into a stack it is already in). */
  sameStack?: (carried: string, other: string) => boolean;
  /** One lane at a time: lane names and the sides of the screen open lanes. */
  narrow: boolean;
  /** The lane shown, one lane at a time. */
  at: number;
  showLane: (index: number) => void;
  /** The card is picked up (Session's drag starts), put down in a lane, into a stack with another, or back. */
  onLift: (c: CardView) => void;
  onDrop: (lane: string) => void;
  onStack?: (onto: CardView) => void;
  onCancel: () => void;
}

interface Carry {
  id: string; from: string; words: string;
  /** Where the finger holds the card, from its top left corner. */
  dx: number; dy: number;
  /** The card's box when it was picked up, to fly back to. */
  home: DOMRect;
  ghost: HTMLElement;
  x: number; y: number; vx: number; lean: number; t: number;
  target: HoldTarget;
  /** When the finger came to rest over a lane name or a side of the screen, for opening lanes. */
  restSince: number; restKey: string;
  marked: Element | null;
}

const TAB_SELECTOR = '.lane-switch [role="tab"]';

/** A short tap of the phone, where it has one; never more than a moment. */
function tick(ms: number): void {
  try { (navigator as Navigator & { vibrate?: (p: number) => boolean }).vibrate?.(ms); } catch { /* no vibration */ }
}

/** The nearest box around `el` that scrolls up and down (a lane's list on a wide window, the session on a narrow one). */
function scrollerOf(el: Element | null): HTMLElement | null {
  for (let n = el instanceof HTMLElement ? el : el?.parentElement ?? null; n; n = n.parentElement) {
    if (n.scrollHeight <= n.clientHeight + 1) continue;
    const y = getComputedStyle(n).overflowY;
    if (y === "auto" || y === "scroll") return n;
  }
  return null;
}

/** A copy of the card to carry under the finger: it looks the same, nobody can press it and nothing reads it twice. */
function ghostOf(card: HTMLElement, box: DOMRect): HTMLElement {
  const ghost = document.createElement("div");
  ghost.className = "hold-ghost";
  ghost.setAttribute("aria-hidden", "true");
  ghost.setAttribute("inert", "");
  const copy = card.cloneNode(true) as HTMLElement;
  copy.removeAttribute("id");
  copy.removeAttribute("tabindex");
  for (const n of copy.querySelectorAll("[id]")) n.removeAttribute("id");
  copy.classList.remove("dragging", "lifting", "back", "menu-open");
  copy.removeAttribute("data-hold-press");
  ghost.style.width = `${box.width}px`;
  ghost.appendChild(copy);
  return ghost;
}

/**
 * Carrying cards with a finger. Returns the lane the finger is over (for the drop line) and the words a screen reader
 * should hear now; mount `<HoldMoveSaid>` with them.
 */
export function useHoldMove(o: HoldMoveOptions): { over: string | null; said: string } {
  const opts = useRef(o);
  opts.current = o;
  const [over, setOver] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const carry = useRef<Carry | null>(null);

  const mark = useCallback((c: Carry, el: Element | null) => {
    if (c.marked === el) return;
    c.marked?.removeAttribute("data-hold-over");
    el?.setAttribute("data-hold-over", "");
    c.marked = el;
  }, []);

  const readUnder = useCallback((x: number, y: number): { under: Under; el: Element | null } => {
    const el = document.elementFromPoint(x, y);
    const under: Under = {};
    const tab = el?.closest(TAB_SELECTOR);
    if (tab) {
      const tabs = [...document.querySelectorAll(TAB_SELECTOR)];
      const index = tabs.indexOf(tab);
      const lane = opts.current.laneIds[index];
      if (lane) under.tab = { lane, index };
      return { under, el: tab };
    }
    const card = el?.closest<HTMLElement>(".card[data-card]");
    if (card && !card.closest(".hold-ghost")) {
      const r = card.getBoundingClientRect();
      under.card = { id: card.dataset.card ?? "", middle: overMiddle(y, r.top, r.bottom) };
    }
    const lane = el?.closest<HTMLElement>("section.lane[data-lane]");
    if (lane) under.lane = lane.dataset.lane;
    return { under, el };
  }, []);

  useEffect(() => {
    const lanes = o.lanesRef.current;
    if (!o.on || !lanes) return;
    const app = lanes.closest<HTMLElement>(".creative-app") ?? document.body;
    let press: { x: number; y: number; card: HTMLElement; target: EventTarget; timer: ReturnType<typeof setTimeout> } | null = null;
    let raf = 0;
    let unbind: (() => void) | null = null;
    const full = () => motionLevel() === "full";

    const place = (c: Carry) => {
      c.ghost.style.transform = `translate3d(${Math.round(c.x - c.dx)}px, ${Math.round(c.y - c.dy)}px, 0) rotate(${c.lean}deg) scale(${full() ? 1.04 : 1})`;
    };

    const settleTarget = (c: Carry, now: number) => {
      const { under, el } = readUnder(c.x, c.y);
      const o2 = opts.current;
      const same = o2.sameStack;
      const next = targetOf(under, c.from, c.id, { stacks: o2.stacks && o2.onStack !== undefined, sameStack: same ? (id) => same(c.id, id) : undefined });
      if (!sameTarget(next, c.target)) {
        c.target = next;
        setOver(next.kind === "lane" ? next.lane : null);
        mark(c, next.kind === "tab" ? el : next.kind === "stack" ? document.querySelector(`.lanes .card[data-card="${CSS.escape(next.card)}"]`) : null);
        if (next.kind === "lane" || next.kind === "tab") setSaid(holdWords.over(o2.laneTitle(next.lane)));
      }
      // One lane at a time: rest over a lane's name, or near the side of the screen, to open that lane.
      if (!o2.narrow) return;
      const rtl = getComputedStyle(lanes).direction === "rtl";
      const page = next.kind === "tab" ? 0 : edgePage(c.x, window.innerWidth, rtl);
      const key = next.kind === "tab" ? `tab:${next.index}` : page !== 0 ? `edge:${page}` : "";
      if (key !== c.restKey) { c.restKey = key; c.restSince = now; return; }
      if (!key) return;
      const wait = next.kind === "tab" ? TAB_OPEN_MS : EDGE_PAGE_MS;
      if (now - c.restSince < wait) return;
      c.restSince = now;
      const to = next.kind === "tab" ? next.index : Math.min(o2.laneIds.length - 1, Math.max(0, o2.at + page));
      if (to === o2.at) return;
      o2.showLane(to);
      tick(6);
      const lane = o2.laneIds[to];
      if (lane) setSaid(holdWords.opened(o2.laneTitle(lane)));
    };

    const frame = (now: number) => {
      raf = 0;
      const c = carry.current;
      if (!c) return;
      // The lean eases back to upright once the finger stops.
      c.vx *= 0.82;
      c.lean = full() ? leanOf(c.vx) : 0;
      place(c);
      settleTarget(c, now);
      // Near the top or bottom of what scrolls under the finger, it scrolls (not under reduced motion).
      if (full()) {
        const s = scrollerOf(document.elementFromPoint(c.x, c.y));
        if (s) {
          const r = s.getBoundingClientRect();
          const dy = scrollStep(c.y, Math.max(0, r.top), Math.min(window.innerHeight, r.bottom));
          if (dy !== 0) s.scrollTop += dy;
        }
      }
      raf = requestAnimationFrame(frame);
    };

    const endPress = () => {
      if (press) { clearTimeout(press.timer); press.card.removeAttribute("data-hold-press"); }
      press = null;
    };

    const finish = (drop: boolean) => {
      const c = carry.current;
      carry.current = null;
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      unbind?.();
      unbind = null;
      // The lanes stop treating the finger as a swipe only once this touch is over (LaneSwitch's useSwipe reads it).
      setTimeout(() => lanes.removeAttribute("data-carrying"), 0);
      app.removeAttribute("data-holding");
      setOver(null);
      if (!c) return;
      mark(c, null);
      const o2 = opts.current;
      const t = drop ? c.target : NO_TARGET;
      const onto = t.kind === "stack" ? o2.cardOf(t.card) : undefined;
      let to: DOMRect | null = null;
      if (t.kind === "lane") { o2.onDrop(t.lane); setSaid(holdWords.moved(o2.laneTitle(t.lane))); tick(8); }
      else if (t.kind === "tab") {
        to = document.querySelectorAll(TAB_SELECTOR)[t.index]?.getBoundingClientRect() ?? null;
        o2.onDrop(t.lane); setSaid(holdWords.moved(o2.laneTitle(t.lane))); tick(8);
      } else if (t.kind === "stack" && onto && o2.onStack) { o2.onStack(onto); setSaid(holdWords.stacked()); tick(8); }
      else { o2.onCancel(); setSaid(holdWords.back()); to = c.home; }
      flyAway(c, t.kind === "none" ? "home" : t.kind === "tab" ? "into" : "down", to);
    };

    // The copy under the finger goes: back to where the card was, into a lane's name, or down where it was let go.
    const flyAway = (c: Carry, how: "home" | "into" | "down", to: DOMRect | null) => {
      const g = c.ghost;
      const gone = () => g.remove();
      if (!full() || typeof g.animate !== "function") { gone(); return; }
      const from = g.style.transform;
      const end = how === "home" && to
        ? `translate3d(${Math.round(to.left)}px, ${Math.round(to.top)}px, 0) rotate(0deg) scale(1)`
        : how === "into" && to
          ? `translate3d(${Math.round(to.left + to.width / 2 - c.dx * 0.2)}px, ${Math.round(to.top + to.height / 2 - c.dy * 0.2)}px, 0) rotate(0deg) scale(.2)`
          : `${from} scale(.96)`;
      const ms = how === "home" ? 260 : how === "into" ? 300 : 140;
      // A card going home overshoots a hair and settles, as a spring would; going into a name it is swallowed.
      const easing = how === "home" ? "cubic-bezier(.34, 1.4, .64, 1)" : "cubic-bezier(.4, 0, .2, 1)";
      try {
        const a = g.animate([{ transform: from, opacity: 1 }, { transform: end, opacity: how === "home" ? 1 : 0 }], { duration: ms, easing, fill: "forwards" });
        a.onfinish = gone;
        a.oncancel = gone;
      } catch { gone(); }
      setTimeout(gone, ms + 120);
    };

    const lift = () => {
      const p = press;
      press = null;
      if (!p) return;
      p.card.removeAttribute("data-hold-press");
      const o2 = opts.current;
      const id = p.card.dataset.card ?? "";
      const view = o2.cardOf(id);
      if (!view || !p.card.isConnected || p.card.querySelector(".card-edit")) return;
      const box = p.card.getBoundingClientRect();
      const ghost = ghostOf(p.card, box);
      app.appendChild(ghost);
      const c: Carry = {
        id, from: view.card.lane, words: view.card.text, dx: p.x - box.left, dy: p.y - box.top, home: box, ghost,
        x: p.x, y: p.y, vx: 0, lean: 0, t: performance.now(), target: NO_TARGET, restSince: 0, restKey: "", marked: null,
      };
      carry.current = c;
      place(c);
      if (full() && typeof ghost.animate === "function") {
        // It comes up with a small spring: a touch under its size, then a hair over, then settled.
        try { ghost.animate([{ scale: ".96" }, { scale: "1" }], { duration: 180, easing: "cubic-bezier(.34, 1.56, .64, 1)" }); } catch { /* an older engine */ }
      }
      lanes.setAttribute("data-carrying", "");
      app.setAttribute("data-holding", "");
      tick(10);
      o2.onLift(view);
      setSaid(holdWords.lifted(view.card.text));
      raf = requestAnimationFrame(frame);
    };

    const onMove = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!t) return;
      const c = carry.current;
      if (c) {
        // Carrying: the page holds still and the card follows the finger.
        if (e.cancelable) e.preventDefault();
        const now = performance.now();
        const dt = Math.max(1, now - c.t);
        c.vx = c.vx * 0.6 + ((t.clientX - c.x) / dt) * 0.4;
        c.x = t.clientX; c.y = t.clientY; c.t = now;
        if (!raf) raf = requestAnimationFrame(frame);
        return;
      }
      // Moving before the hold is up is a scroll or a swipe: nothing is picked up.
      if (press && !stillResting(t.clientX - press.x, t.clientY - press.y)) { endPress(); unbind?.(); unbind = null; }
    };
    const onEnd = (e: TouchEvent) => {
      if (carry.current) {
        if (e.cancelable) e.preventDefault(); // no tap on whatever is under the finger
        finish(e.type === "touchend");
        return;
      }
      endPress();
      unbind?.();
      unbind = null;
    };

    const onStart = (e: TouchEvent) => {
      if (carry.current) { if (e.touches.length > 1) finish(false); return; }
      endPress();
      unbind?.();
      unbind = null;
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      const target = e.target;
      if (!t || !(target instanceof Element)) return;
      const card = target.closest<HTMLElement>(".card[data-card]");
      if (!card || !lanes.contains(card) || card.closest(".card-edit") || card.querySelector(".card-edit")) return;
      // Its buttons, fields and menus keep their own presses.
      const control = target.closest("button, a, input, textarea, select, form, [contenteditable], [role=menu]");
      if (control && card.contains(control)) return;
      card.setAttribute("data-hold-press", "");
      press = { x: t.clientX, y: t.clientY, card, target, timer: setTimeout(lift, HOLD_MS) };
      // A touch's later events go to where it started, even if the card is redrawn: listen there, and only for this touch.
      const node = target;
      node.addEventListener("touchmove", onMove as EventListener, { passive: false });
      node.addEventListener("touchend", onEnd as EventListener, { passive: false });
      node.addEventListener("touchcancel", onEnd as EventListener, { passive: false });
      unbind = () => {
        node.removeEventListener("touchmove", onMove as EventListener);
        node.removeEventListener("touchend", onEnd as EventListener);
        node.removeEventListener("touchcancel", onEnd as EventListener);
      };
    };
    // A long press would open the system's own menu (copy, share) over a card being picked up.
    const onMenu = (e: Event) => { if (press || carry.current) e.preventDefault(); };
    // The page losing the finger (a call, the app switcher) puts the card back.
    const onHide = () => { if (carry.current) finish(false); else endPress(); };

    lanes.addEventListener("touchstart", onStart, { passive: true });
    lanes.addEventListener("contextmenu", onMenu);
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("blur", onHide);
    return () => {
      lanes.removeEventListener("touchstart", onStart);
      lanes.removeEventListener("contextmenu", onMenu);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("blur", onHide);
      endPress();
      if (carry.current) finish(false);
      unbind?.();
    };
  }, [o.on, o.lanesRef, mark, readUnder]);

  return { over, said };
}

/** What a screen reader hears while a card is carried: polite, and only while the lab is on. */
export function HoldMoveSaid({ said }: { said: string }) {
  return <span class="sr-only hold-said" role="status" aria-live="polite">{said}</span>;
}
