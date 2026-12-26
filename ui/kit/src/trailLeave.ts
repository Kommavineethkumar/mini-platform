// Leave as one motion (Trail, Labs; docs/design/trail.md): the mirror of Arrive where you were sent (trailArrive.tsx). When a
// press hands work to another app (Make an app from this, Talk it over, Put on a board, a Trail chip's Open, Update), the thing
// sent gives one small send-off before the other app takes over, so a hand-off reads as one motion out of this room and into the
// next, and not as a page switch.
//
//      ╭ ─ ─ ─ ─ ─ ─ ─ ╮
//      ╭───────────────╮      a ring in the receiving app's tint gathers in from just outside the thing to its edge,
//      │  Make an app  │      the thing dips (a press) and lifts the first few pixels up, the way it will arrive,
//      ╰───────────────╯      and the ring goes up and out with it and clears
//
// One clock, --dur-settle: the arrival's landing (the first 14% of its --dur-loop-slow) played the other way. It never delays the
// hand-off: the app calls it at the press and sends at once; the send-off plays on the leaving window while the other app opens
// (in two panes the person sees both halves; in one, the shell hides this window and the send-off ends with it). Nothing waits
// on it and nothing is said: the arriving app says where the work came from.
//
// Where: the thing's box. An app that knows it passes it (`target`, an element; `rect`, a painted thing's box in window pixels,
// as Canvas's selection). Otherwise the control the person just pressed, as the kit saw the press once armed (a click on a button,
// a link, a menu row, in the capture phase, before a menu closes over it; before that, the focused control): its box is kept at the press, so a row in a menu that closes
// still has its ring where it was. Plays once per press: the press is used up by the first send-off; a second one for the same
// press plays nothing. Never takes focus or a pointer. A hidden window skips it (one hidden while it plays ends it). Reduced
// motion: the ring is drawn still and fades, nothing moves. Forced colours: a system-colour outline. Tokens only (trailLeave.css).
import { frameHidden, motionLevel, onFrameHidden } from "./motion";
import type { TrailApp } from "./trailModel";
import type { TrailArriveRect } from "./trailArrive";
import "./trailLeave.css";

export interface TrailSendOffOptions {
  /** The element sent (a button, a card): it dips and lifts, and the ring is drawn around it. */
  target?: Element | null;
  /** Where a painted thing is drawn now, in window pixels (a board's selection): the ring is drawn there. Wins over `target`'s box. */
  rect?: TrailArriveRect | null;
}

export interface TrailSendOff {
  /** False when nothing was played: no box to ring, a hidden window, or the press already sent off. */
  readonly played: boolean;
  /** Take the send-off down at once: the hand-off did not go (the other app is not installed, is turned off). */
  cancel(): void;
}

/** The attribute that plays the dip and the lift on the element sent (trailLeave.css). */
export const TRAIL_LEAVING_ATTR = "data-trail-leaving";
/** A press counts for a send-off this long after it: the app calls it from the press's own handler, or just after a menu closes. */
export const TRAIL_PRESS_FRESH_MS = 1000;
/** The send-off is --dur-settle long; past this, it is taken down even if no end was heard. */
const LEAVE_MS = 400;

const NONE: TrailSendOff = { played: false, cancel: () => {} };

interface Press { el: Element; rect: TrailArriveRect; at: number }
let lastPress: Press | null = null;

/** What counts as a press: a control the person can press, not the page around it. */
const PRESSABLE = "button, a[href], [role=\"button\"], [role=\"menuitem\"], [role=\"option\"], [role=\"tab\"], summary";

const boxOf = (el: Element): TrailArriveRect | null => {
  try {
    const b = el.getBoundingClientRect();
    const r = { x: b.left, y: b.top, w: b.width, h: b.height };
    return [r.x, r.y, r.w, r.h].every(Number.isFinite) && r.w >= 0 && r.h >= 0 ? r : null;
  } catch { return null; }
};

/** Keep the control a press landed on and where it was, before the handler runs (a menu closes over its row). */
function notePress(e: Event): void {
  try {
    const t = e.target as Element | null;
    const el = t && typeof t.closest === "function" ? t.closest(PRESSABLE) : null;
    const rect = el ? boxOf(el) : null;
    lastPress = el && rect ? { el, rect, at: Date.now() } : null;
  } catch { lastPress = null; }
}

// The kit only starts noting presses once an app with Trail on calls `armTrailSendOff` (or its first send-off), so an app
// with Trail off, or one that never sends work anywhere, has no listener and no measuring on its clicks. Guarded so a missing
// or stubbed DOM (tests, workers) is never touched.
let armedDoc: Document | null = null;
/** Start noting presses (cheap: one `closest` and one box per click on a control). Safe to call often; nothing to undo. */
export function armTrailSendOff(): void {
  if (typeof document === "undefined" || armedDoc === document || typeof document.addEventListener !== "function") return;
  try { document.addEventListener("click", notePress, true); armedDoc = document; } catch { /* no usable DOM: the app passes its own box */ }
}

/** Before any press was noted (the very first send-off), the control that has focus is the one just pressed, if any. */
function focusedPress(now: number): Press | null {
  try {
    const a = typeof document !== "undefined" ? document.activeElement : null;
    const el = a && typeof a.closest === "function" ? a.closest(PRESSABLE) : null;
    const rect = el ? boxOf(el) : null;
    return el && rect ? { el, rect, at: now } : null;
  } catch { return null; }
}

/** The press the kit saw last, when it is fresh; it is used up by the send-off that takes it. */
function takePress(now: number): Press | null {
  const p = lastPress;
  lastPress = null;
  return p && now - p.at >= 0 && now - p.at <= TRAIL_PRESS_FRESH_MS ? p : null;
}

const windowHidden = (): boolean => {
  try { return frameHidden() || (typeof document !== "undefined" && document.visibilityState === "hidden"); } catch { return false; }
};

/** Play the dip and the lift on `el` once: the mark is taken off when it ends, or after LEAVE_MS. Returns the way to take it off now. */
function dip(el: Element | null | undefined): () => void {
  if (!el || typeof el.setAttribute !== "function" || !el.isConnected) return () => {};
  el.setAttribute(TRAIL_LEAVING_ATTR, "");
  let done = false;
  const off = () => {
    if (done) return;
    done = true;
    clearTimeout(t);
    el.removeEventListener("animationend", onEnd);
    el.removeAttribute(TRAIL_LEAVING_ATTR);
  };
  const onEnd = (e: Event) => { if (e.target === el) off(); };
  el.addEventListener("animationend", onEnd);
  const t = setTimeout(off, LEAVE_MS);
  return off;
}

/**
 * The send-off (see the file comment), toward the app `to`. Call it at the press, before or as the hand-off goes, and never wait
 * for it. With no box to ring (no `target` or `rect`, and no fresh press), a hidden window, or a press already sent off: nothing.
 */
export function trailSendOff(to: TrailApp, o: TrailSendOffOptions = {}): TrailSendOff {
  if (typeof document === "undefined" || !document.body) return NONE;
  const now = Date.now();
  const press = armedDoc === document ? takePress(now) : focusedPress(now);
  armTrailSendOff();
  if (windowHidden()) return NONE;
  const el = o.target ?? (press?.el.isConnected ? press.el : null);
  const at = o.rect ?? (o.target ? boxOf(o.target) : null) ?? press?.rect ?? null;
  if (!at || !(at.w > 0 || at.h > 0)) return NONE;
  const still = motionLevel() !== "full";

  const overlay = document.createElement("div");
  overlay.className = "mini-trail-leave";
  overlay.dataset.to = to;
  if (still) overlay.setAttribute("data-still", "");
  overlay.setAttribute("aria-hidden", "true");
  const box = document.createElement("div");
  box.className = "mini-trail-leave-at";
  box.style.transform = `translate(${Math.round(at.x)}px, ${Math.round(at.y)}px)`;
  box.style.width = `${Math.round(at.w)}px`;
  box.style.height = `${Math.round(at.h)}px`;
  const ring = document.createElement("div");
  ring.className = "mini-trail-leave-ring";
  box.append(ring);
  overlay.append(box);
  document.body.append(overlay);

  let undip = () => {};
  if (!still) undip = dip(el);
  let done = false;
  const end = () => {
    if (done) return;
    done = true;
    clearTimeout(t);
    ring.removeEventListener("animationend", onEnd);
    offHidden();
    undip();
    overlay.remove();
  };
  const onEnd = (e: Event) => { if (e.target === ring) end(); };
  ring.addEventListener("animationend", onEnd);
  const t = setTimeout(end, LEAVE_MS);
  // Nobody is looking at a hidden window: the send-off ends there.
  const offHidden = onFrameHidden((hidden) => { if (hidden) end(); });
  return { played: true, cancel: end };
}
