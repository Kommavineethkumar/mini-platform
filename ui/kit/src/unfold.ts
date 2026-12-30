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
// For a part of a page that a press shows, takes away or replaces with no heading of its own (a form behind a button, a field
// that a choice asks for), there is useMakesRoom.
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { personActed } from "./acted";
import { leaveRow } from "./exit";
import { carry, further, land, play, pushedSince, slide, slidesBegun } from "./flight";
import { namedGround } from "./lift";
import { toMs } from "./ms";
import { motionLevel } from "./motion";
import { ASIDE, beside, isEl, landIfScrolled, placedElsewhere, places, type Place } from "./neighbours";

/** A place read longer ago than this is no longer where a thing stands (a save that took its time, a scroll in between). */
const FRESH_MS = 400;
/** Where the things around a fold stood when its heading was pressed. */
export interface Unfold { fold: HTMLElement; open: boolean; at: number; stood: Map<HTMLElement, Place>; read?: number }

const now = () => (typeof performance === "undefined" ? Date.now() : performance.now());

/**
 * Read where the heading of `fold` and everything beside it, and beside what holds it, stands now. What follows comes
 * first; what comes before only moves when the whole is centred (a dialog that grows). The walk ends at a surface that is
 * out of the flow, since that pushes nothing.
 */
export function beforeUnfold(fold: HTMLElement, open: boolean): Unfold | null {
  const level = motionLevel();
  if (level === "off" || document.visibilityState === "hidden" || typeof fold.animate !== "function" || !personActed()) return null;
  const stood = new Map<HTMLElement, Place>();
  if (level === "full") {
    const head = fold.firstElementChild;
    places([...(head ? [head] : []), ...beside(fold)], stood);
  }
  return { fold, open, at: now(), stood, read: slidesBegun() };
}

/**
 * Pure: the clip of something that opens at `top` to `bottom` while what stands under it goes down from `from` to `to`, as keyframes over
 * the way of that slide (played with its duration and easing). Its lower edge is where the thing above which it opens is drawn, so the
 * words of the two never cross, and nothing has to be painted between them: on a sidebar that is seen through there is no colour for it.
 * Null when they do not meet. The other sides stay open for a ring or a shadow.
 */
export function uncover(top: number, bottom: number, from: number, to: number): Keyframe[] | null {
  if (to <= from || from >= bottom || bottom <= top) return null;
  const at = (p: number): Keyframe => ({ offset: p, clipPath: `inset(-4px -4px ${Math.min(Math.max(bottom - (from + (to - from) * p), 0), bottom - top)}px -4px)` });
  const begins = Math.max(0, (top - from) / (to - from)), ends = Math.min(1, (bottom - from) / (to - from));
  return [...new Set([0, begins, ends, 1])].map(at);
}

/** Bring the page from where `was` found it to where it is now that the fold is open, or closed. `content`: what it opened. */
export function afterUnfold(was: Unfold, content: readonly HTMLElement[]): void {
  const { fold, open, stood } = was;
  const level = motionLevel();
  // Whatever is still under way from the press before this one was read where it was drawn: it carries on from there.
  const pushed = new Map([...stood.keys()].map((el) => [el, pushedSince(el, was.read)]));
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
  const slides: { el: HTMLElement; from: number; top: number; dy: number }[] = [];
  const reset: HTMLElement[] = [];
  if (full) for (const [el, { x, y: from }] of stood) {
    if (!el.isConnected) continue;
    const r = el.getBoundingClientRect(), dy = further(from - r.top, pushed.get(el) ?? 0), aside = Math.abs(x - r.left) > ASIDE;
    if ((Math.abs(dy) < 0.5 && !aside) || (r.width === 0 && r.height === 0)) continue;
    // One that travels only outside the window has nothing to show.
    if (Math.max(r.top, from) + r.height <= 0 || Math.min(r.top, from) >= vh) continue;
    if (placedElsewhere(el)) continue;
    // A form that lays its fields out anew (the button at the end of the row is now under it): sliding it would cross them.
    if (aside) reset.push(el); else slides.push({ el, from, top: r.top, dy });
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

  for (const { el, top, dy } of slides) {
    const by = dy > 0 ? dy - over : dy;
    if (Math.abs(by) < 0.5) continue;
    carry(el, top, by, was.read);
    slide(el, 0, by, { duration, easing });
  }
  // What opened waits a beat when something has to leave its place first, so words do not cross.
  const delay = slides.length ? toMs(token("--dur-fast", ""), 70) : 0;
  const drop = `translateY(-${token("--motion-shift", "6px")})`;
  // In a list that names its ground, what opens is seen only as far as what it pushes has gone: their words do not cross.
  const down = slides.filter((s) => s.dy < 0);
  for (const el of shown) {
    let clip: Animation | undefined;
    if (full && down.length && namedGround(el)) {
      const r = el.getBoundingClientRect(), next = down.filter((s) => s.top >= r.bottom - 1).sort((a, b) => a.top - b.top)[0];
      const frames = next && uncover(r.top, r.bottom, next.top + next.dy, next.top);
      if (frames) try { clip = el.animate(frames, { duration, easing }); } catch { /* it is simply there */ }
    }
    if (full) play(el, [{ opacity: 0, transform: drop }, { opacity: 1, transform: "none" }], { duration, easing, delay, fill: "backwards" }, () => clip?.cancel());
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

/**
 * For a part of a page that a press shows, takes away or replaces: a form behind a button, a panel above a text, a field that a
 * choice asks for, the rest of a short list. `shows` names what the part holds now ("" is nothing), and `ref` is the box around it,
 * which stays on the page while it is empty; what is in the box beside the part may be there too. `opened` finds the part in it: a
 * selector, everything in the box when left out.
 *
 * What the press put there fades in and drops as an opened fold does, and what stands around it slides the distance it was
 * pushed. The places are read while the old content is still there, in the render that changes `shows`, so nothing has to be called
 * at the press. It answers a press and nothing else: a change that comes by itself, or while the person types, is simply there.
 */
export function useMakesRoom(ref: RefObject<HTMLElement | null>, shows: string, opened = ":scope > *"): void {
  const last = useRef(shows);
  const was = useRef<Unfold | null>(null);
  if (shows !== last.current && !was.current && ref.current) {
    was.current = beforeUnfold(ref.current, !shows);
    // What is beside the part inside the box: moved when the part stands before it, or when the whole is centred.
    if (was.current?.stood.size) places([...ref.current.children], was.current.stood);
  }
  useLayoutEffect(() => {
    last.current = shows;
    const from = was.current, box = ref.current;
    was.current = null;
    if (!from || !box) return;
    const part = shows ? [...box.querySelectorAll(opened)].filter(isEl) : [];
    // The page keeps an element it can use again: what now belongs to the part arrives, and does not travel from what it was.
    for (const el of [...from.stood.keys()]) if (part.some((p) => p.contains(el))) from.stood.delete(el);
    afterUnfold({ ...from, open: !!shows }, part);
  }, [shows]);
}

/**
 * For a part of the page that goes with a press on one of its own buttons (a note put away with its cross). Call what this returns at
 * the press. If the part has left the page soon after, a copy of it fades where it stood and what was beside it slides into the room.
 * One that goes later, or by itself, is simply gone.
 */
export function useClosesUp(ref: RefObject<HTMLElement | null>): () => void {
  const was = useRef<{ from: Unfold; place: { x: number; y: number; w: number; h: number } } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    return () => {
      const last = was.current, parent = el?.parentElement ?? null;
      was.current = null;
      if (!el || !parent || !last || now() - last.from.at > FRESH_MS) return;
      // The render that takes it away is still going: its place is empty once that ends, before a paint.
      queueMicrotask(() => {
        if (el.isConnected || !parent.isConnected) return;
        leaveRow(el, parent, last.place);
        afterUnfold({ ...last.from, fold: parent, open: false }, []);
      });
    };
  }, []);
  return () => {
    const el = ref.current;
    if (!el || typeof el.animate !== "function") return;
    const from = beforeUnfold(el, true), r = el.getBoundingClientRect();
    if (from && r.width > 0 && r.height > 0) { from.stood.delete(el.firstElementChild as HTMLElement); was.current = { from, place: { x: r.left, y: r.top, w: r.width, h: r.height } }; }
  };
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
