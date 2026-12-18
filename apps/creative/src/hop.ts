/**
 * Hop in: a session opens out of the thing that was pressed to open it.
 *
 * A row on Home, a ticket from the Schedule or the "starting now" bar calls hopFrom() with the element that was pressed,
 * just before it opens the session. The session, when it appears, calls takeHop() once: if a press is waiting (and is
 * fresh), the session's screen grows out of that element's box, and a soft ring spreads from where it was, so the eye
 * follows the row into the room. Under reduced motion, or with motion off, nothing is kept and the session simply
 * appears. Nothing here is shared with anyone: it is how this one screen moves.
 */
import { motionLevel } from "@mini/kit";

/** The box that was pressed, in the window's coordinates, and when. */
export interface HopFrom { top: number; left: number; width: number; height: number; at: number }

/** A press older than this is not the one that opened the session (a slow load lands without a hop). */
export const HOP_FRESH_MS = 1500;

let waiting: HopFrom | null = null;

/** Remembers the box of the element that was pressed to open a session. Does nothing under reduced motion. */
export function hopFrom(el: Element | null | undefined, now: number = Date.now()): void {
  waiting = null;
  if (!el || motionLevel() !== "full") return;
  let r: DOMRect | undefined;
  try { r = el.getBoundingClientRect?.(); } catch { r = undefined; }
  if (!r || !(r.width > 0) || !(r.height > 0)) return;
  waiting = { top: r.top, left: r.left, width: r.width, height: r.height, at: now };
}

/** The press that opened this session, once: a second call, or a stale press, gives null. */
export function takeHop(now: number = Date.now()): HopFrom | null {
  const h = waiting;
  waiting = null;
  if (!h || now < h.at || now - h.at > HOP_FRESH_MS) return null;
  return h;
}

/** Insets, in px, that clip a box down to the pressed one, never below 0; null when the two do not overlap. */
export interface Insets { t: number; r: number; b: number; l: number }
export function hopInsets(from: Pick<HopFrom, "top" | "left" | "width" | "height">, box: { top: number; left: number; width: number; height: number }): Insets | null {
  const right = from.left + from.width, bottom = from.top + from.height;
  const boxRight = box.left + box.width, boxBottom = box.top + box.height;
  if (right <= box.left || from.left >= boxRight || bottom <= box.top || from.top >= boxBottom) return null;
  const c = (n: number) => Math.max(0, Math.round(n));
  return { t: c(from.top - box.top), r: c(boxRight - right), b: c(boxBottom - bottom), l: c(from.left - box.left) };
}

/** A clip-path that shows only the pressed box, with the given corner radius. */
export function insetClip(i: Insets, radius: string): string {
  return `inset(${i.t}px ${i.r}px ${i.b}px ${i.l}px round ${radius})`;
}

/** A duration token, in ms (e.g. "240ms" or ".24s"), or the fallback when it can't be read. */
export function tokenMs(raw: string | null | undefined, fallback: number): number {
  const s = (raw ?? "").trim();
  const n = Number.parseFloat(s);
  if (!Number.isFinite(n)) return fallback;
  return s.endsWith("ms") ? n : s.endsWith("s") ? n * 1000 : n;
}

/** How long the hop takes: a little longer than a slow settle, so the room is seen to open. */
export const HOP_SLOW_TIMES = 1.6;

/** Plays the hop on the session's screen. Returns whether it played. */
export function playHop(screen: HTMLElement | null, from: HopFrom | null): boolean {
  if (!screen || !from || typeof screen.animate !== "function" || motionLevel() !== "full") return false;
  let box: DOMRect;
  try { box = screen.getBoundingClientRect(); } catch { return false; }
  const i = hopInsets(from, box);
  if (!i) return false;
  const root = typeof getComputedStyle === "function" ? getComputedStyle(document.documentElement) : null;
  const slow = tokenMs(root?.getPropertyValue("--dur-slow"), 240);
  const ease = root?.getPropertyValue("--ease").trim() || "cubic-bezier(.2,.8,.2,1)";
  const radius = root?.getPropertyValue("--r-lg").trim() || "10px";
  const duration = Math.round(slow * HOP_SLOW_TIMES);
  try {
    screen.animate(
      [
        { clipPath: insetClip(i, radius), opacity: 0.55 },
        { clipPath: insetClip({ t: 0, r: 0, b: 0, l: 0 }, "0px"), opacity: 1 },
      ],
      { duration, easing: ease },
    );
  } catch { return false; }
  ripple(from, slow);
  return true;
}

/** A soft ring that spreads from the pressed box and fades, drawn above everything and gone when it ends. */
function ripple(from: HopFrom, slow: number) {
  const doc = typeof document === "undefined" ? null : document;
  if (!doc?.body) return;
  const ring = doc.createElement("span");
  ring.className = "creative-hop-ring";
  ring.setAttribute("aria-hidden", "true");
  const side = Math.max(from.width, from.height);
  ring.style.setProperty("--hop-x", `${Math.round(from.left + from.width / 2)}px`);
  ring.style.setProperty("--hop-y", `${Math.round(from.top + from.height / 2)}px`);
  ring.style.setProperty("--hop-s", `${Math.round(side)}px`);
  doc.body.appendChild(ring);
  const gone = () => ring.remove();
  try {
    const a = ring.animate(
      [{ transform: "translate(-50%, -50%) scale(.6)", opacity: 0.5 }, { transform: "translate(-50%, -50%) scale(2.4)", opacity: 0 }],
      { duration: Math.round(slow * 2), easing: "ease-out" },
    );
    a.onfinish = gone;
    a.oncancel = gone;
  } catch { gone(); }
}
