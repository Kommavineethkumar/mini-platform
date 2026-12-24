// What a fold opens, and what it pushes. A row that opens ("More options", "Technical details") used to put its content
// on the page in one frame and everything under it somewhere else in the same frame, so the eye had to find its place
// again. Now what opened fades in and drops the last few pixels from its heading, and what stands under it slides the
// distance it was pushed; closed again, what was under it slides back up into the room.
//
// The layout is final before anything moves (FLIP, as in listMotion.ts): no height is animated, nothing is waited on and
// every control takes presses at once. It runs only as the answer to a press on the heading: never on first paint, nor
// when code opens the fold. Reduced motion keeps a fade of what opened and slides nothing; motion off does nothing.
//
// Two ways in: the kit's Disclosure (useUnfold), and every native <details> in the document, through one listener that is
// installed when the kit is imported (package.json names this file under sideEffects for that). An app has nothing to add.
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { personActed } from "./acted";
import { land, play, toMs } from "./flight";
import { motionLevel } from "./motion";

/** How far up from the fold its neighbours are followed, and how many of them at most. */
const LEVELS = 8;
const FEW = 48;
/** A place read longer ago than this is no longer where a thing stands (a save that took its time, a scroll in between). */
const FRESH_MS = 400;
/** Moved sideways by more than this, a thing went to another place in the row and not up or down: it is not slid there. */
const ASIDE = 24;

/** Where the things around a fold stood when its heading was pressed. */
export interface Unfold { fold: HTMLElement; open: boolean; at: number; stood: Map<HTMLElement, { x: number; y: number }> }

const now = () => (typeof performance === "undefined" ? Date.now() : performance.now());
const isEl = (n: Element): n is HTMLElement => typeof (n as HTMLElement).animate === "function" && (n as HTMLElement).style !== undefined && !n.hasAttribute("data-exit");

/** The boxes a neighbour draws: itself, or its children when it has no box of its own (`display: contents`). */
function boxes(el: Element): HTMLElement[] {
  if (!isEl(el)) return [];
  if (el.childElementCount > 0 && getComputedStyle(el).display === "contents") return [...el.children].flatMap(boxes);
  return [el];
}

/**
 * Read where the heading of `fold` and everything beside it, and beside what holds it, stands now. What follows comes
 * first; what comes before only moves when the whole is centred (a dialog that grows). The walk ends at a surface that is
 * out of the flow, since that pushes nothing.
 */
export function beforeUnfold(fold: HTMLElement, open: boolean): Unfold | null {
  const level = motionLevel();
  if (level === "off" || document.visibilityState === "hidden" || typeof fold.animate !== "function" || !personActed()) return null;
  const stood: Unfold["stood"] = new Map();
  if (level === "full") {
    const after: Element[] = [], ahead: Element[] = [];
    let at: HTMLElement | null = fold;
    for (let i = 0; at && at !== document.body && i < LEVELS; i++, at = at.parentElement) {
      if (/^(fixed|absolute)$/.test(getComputedStyle(at).position)) break;
      let n = after.length + ahead.length;
      for (let s = at.nextElementSibling; s && n < FEW * 2; s = s.nextElementSibling, n++) after.push(s);
      for (let s = at.previousElementSibling; s && n < FEW * 2; s = s.previousElementSibling, n++) ahead.push(s);
    }
    const vh = window.innerHeight;
    const head = fold.firstElementChild;
    // What stands up to a window away can come into sight, or leave it.
    for (const el of [...(head ? [head] : []), ...after, ...ahead].flatMap(boxes)) {
      if (stood.size >= FEW) break;
      const r = el.getBoundingClientRect();
      if ((r.width > 0 || r.height > 0) && r.bottom > -vh && r.top < 2 * vh) stood.set(el, { x: r.left, y: r.top });
    }
  }
  return { fold, open, at: now(), stood };
}

/** The scrolled surfaces around `el`, and where each is scrolled to. */
function scrolled(el: HTMLElement): [HTMLElement, number][] {
  const out: [HTMLElement, number][] = [];
  for (let n = el.parentElement; n; n = n.parentElement) if (n.scrollHeight > n.clientHeight + 1) out.push([n, n.scrollTop]);
  return out;
}

/**
 * A surface that keeps itself at its end (a chat) answers the new height by scrolling, now or a frame later, and what is
 * sliding would then start from the wrong place. When that happens in the first two frames everything lands at once.
 * A size observer made last is heard last, after all of that and still before the frame is drawn.
 */
function landIfScrolled(fold: HTMLElement, moved: HTMLElement[]): void {
  if (typeof ResizeObserver !== "function") return;
  const at = scrolled(fold);
  if (!at.length) return;
  const look = (again: boolean) => {
    const ro = new ResizeObserver(() => {
      ro.disconnect();
      if (at.some(([el, top]) => Math.abs(el.scrollTop - top) > 1)) for (const el of moved) land(el);
      else if (again) requestAnimationFrame(() => look(false));
    });
    ro.observe(fold);
  };
  look(true);
}

/** Bring the page from where `was` found it to where it is now that the fold is open, or closed. `content`: what it opened. */
export function afterUnfold(was: Unfold, content: readonly HTMLElement[]): void {
  const { fold, open, stood } = was;
  const level = motionLevel();
  // Whatever is still under way from the press before this one was read where it was drawn: it carries on from there.
  for (const el of stood.keys()) land(el);
  for (const el of content) land(el);
  if (level === "off" || document.visibilityState === "hidden" || !fold.isConnected || now() - was.at > FRESH_MS) return;
  const cs = getComputedStyle(fold);
  const token = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
  const full = level === "full";
  const duration = full ? toMs(token("--dur-settle", ""), 320) : toMs(token("--dur-base", ""), 90);
  const easing = full ? token("--ease-settle", "cubic-bezier(.22,1,.36,1)") : "linear";
  const vh = window.innerHeight;

  // Work out every flight before starting one, so none disturbs what the next one measures.
  const slides: { el: HTMLElement; from: number; dy: number }[] = [];
  const reset: HTMLElement[] = [];
  if (full) for (const [el, { x, y: from }] of stood) {
    if (!el.isConnected) continue;
    const r = el.getBoundingClientRect(), dy = from - r.top, aside = Math.abs(x - r.left) > ASIDE;
    if ((Math.abs(dy) < 0.5 && !aside) || (r.width === 0 && r.height === 0)) continue;
    // One that travels only outside the window has nothing to show.
    if (Math.max(r.top, from) + r.height <= 0 || Math.min(r.top, from) >= vh) continue;
    const own = getComputedStyle(el);
    // Out of the flow, or placed or moved by something else: a virtual list, an entrance of its own.
    if (/^(fixed|absolute)$/.test(own.position) || (own.transform && own.transform !== "none")) continue;
    // A form that lays its fields out anew (the button at the end of the row is now under it): sliding it would cross them.
    if (aside) reset.push(el); else slides.push({ el, from, dy });
  }
  // What comes up from far below starts just under the window's edge: the rest of the way is not seen, only felt as speed.
  const rising = slides.filter((s) => s.dy > 0);
  const over = rising.length ? Math.max(0, Math.min(...rising.map((s) => s.from)) - vh) : 0;
  const shown = open ? content.filter((el) => {
    const r = el.getBoundingClientRect();
    if ((r.width === 0 && r.height === 0) || r.bottom <= 0 || r.top >= vh) return false;
    const t = getComputedStyle(el).transform;
    return !t || t === "none";
  }) : [];

  for (const { el, dy } of slides) {
    const by = dy > 0 ? dy - over : dy;
    if (Math.abs(by) >= 0.5) play(el, [{ transform: `translate(0px, ${by}px)` }, { transform: "none" }], { duration, easing });
  }
  // What opened waits a beat when something has to leave its place first, so words do not cross.
  const delay = slides.length ? toMs(token("--dur-fast", ""), 70) : 0;
  const drop = `translateY(-${token("--motion-shift", "6px")})`;
  for (const el of shown) {
    if (full) play(el, [{ opacity: 0, transform: drop }, { opacity: 1, transform: "none" }], { duration, easing, delay, fill: "backwards" });
    else play(el, [{ opacity: 0 }, { opacity: 1 }], { duration, easing });
  }
  // Something set in another place of the row fades in there; the heading that was just pressed does not wait.
  for (const el of reset) play(el, [{ opacity: 0 }, { opacity: 1 }], { duration, easing, delay: el.parentElement === fold ? 0 : delay, fill: "backwards" });
  if (slides.length) landIfScrolled(fold, [...slides.map((s) => s.el), ...reset, ...shown]);
}

/**
 * For a fold that is drawn by a component: `ref` is its root (the heading first, what it opens after it) and `open` its
 * state. Call what this returns when the heading is pressed, before the state changes.
 */
export function useUnfold(ref: RefObject<HTMLElement | null>, open: boolean): () => void {
  const was = useRef<Unfold | null>(null);
  const last = useRef(open);
  useLayoutEffect(() => {
    if (last.current === open) return;
    last.current = open;
    const from = was.current, fold = ref.current;
    was.current = null;
    if (from && fold && from.open !== open) afterUnfold({ ...from, open }, [...fold.children].slice(1).filter(isEl));
  }, [open]);
  return () => { if (ref.current) was.current = beforeUnfold(ref.current, last.current); };
}

/** A native <details>: read at the press, and answered in the same frame, once the browser has opened or closed it. */
function init(): void {
  if (typeof window === "undefined" || typeof document === "undefined" || typeof document.addEventListener !== "function" || typeof requestAnimationFrame !== "function") return;
  let waiting: Unfold | null = null;
  try {
    // Enter and Space on a heading arrive here as a click too.
    document.addEventListener("click", (e) => {
      const head = (e.target as Element | null)?.closest?.("summary");
      const fold = head?.parentElement;
      if (!head || fold?.tagName !== "DETAILS" || waiting?.fold === fold) return;
      const was = beforeUnfold(fold, (fold as HTMLDetailsElement).open);
      if (!was) return;
      waiting = was;
      requestAnimationFrame(() => {
        if (waiting === was) waiting = null;
        const { open } = fold as HTMLDetailsElement;
        // A press the page kept for itself (a button in the heading, a prevented default) opened nothing.
        if (open !== was.open) afterUnfold({ ...was, open }, [...fold.children].filter((c): c is HTMLElement => c.tagName !== "SUMMARY" && isEl(c)));
      });
    }, { capture: true, passive: true });
  } catch { /* a stubbed document */ }
}
init();
