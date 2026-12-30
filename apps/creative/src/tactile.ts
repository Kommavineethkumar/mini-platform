// Cards you can pick up (Labs): Creative's cards behave like stickers on a board.
//
// Taken from the sticker board revamp of "Apps made together" (references/live-building-design/revamps/sticker-board),
// where pinboard cards sit a little crooked and straighten when you reach for them. Mini goes further than a hover:
//
// - At rest each card sits a hair off straight, by its own steady angle (from its id), so the board reads as hand-placed
//   and a card keeps its angle wherever it goes. Reaching for it (hover, focus, its menu) straightens it.
// - Pressed, it sinks into the board a little. Picked up, it comes off the board: it grows, its shadow drops away and
//   softens, and it hangs from where you hold it, so a card held by its corner tips the way a real one would. Carried,
//   it swings against the way you move and settles when you stop.
// - Let go over a lane, it flies to its new place on a spring, overshoots a touch, and presses down flat, its shadow
//   meeting it. Let go anywhere else, it springs home. Dropped on another card (Card stacks), it slides under it and the
//   pile takes the weight.
// - A new card is pressed on like a sticker: it lands from just above, a little big and tipped, and flattens into place.
//
// What moves is only a picture: the real card stays in the list (its place drawn dashed), the drop goes through the same
// move or stack as before, and the keyboard, the menu and screen readers are unchanged. Off under reduced motion, where
// cards are dragged as before. Off by default: Creative's own `labsTactile` setting, also in Settings › Labs.
import { createContext } from "preact";
import { useContext, useEffect, useLayoutEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { motionLevel, onMotion } from "@mini/kit";
import { hashOf } from "./lightUp";

/** The app setting that turns cards you can pick up on. */
export const TACTILE_SETTING = "labsTactile";

/** Whether Creative's settings turn it on: only an explicit `true` does. */
export const tactileLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>)[TACTILE_SETTING] === true;

/** Whether the session's cards are tactile now (the lab on and motion in full); read by each card. */
export const TactileOn = createContext(false);
export const useTactileOn = (): boolean => useContext(TactileOn);

/** The lab, followed live, and only while motion is in full: under reduced motion cards are dragged as before. */
export function useTactile(owner: { current: HTMLElement | null }): boolean {
  const [lab, setLab] = useState(() => { try { return tactileLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => {
    try {
      return mini.on("settings", (s) => {
        const enabled = tactileLab(s);
        if (!enabled) dropFor(owner);
        setLab(enabled);
      });
    } catch { return undefined; }
  }, [owner]);
  const [full, setFull] = useState(() => motionLevel() === "full");
  useEffect(() => {
    const check = () => {
      const enabled = motionLevel() === "full";
      if (!enabled) dropFor(owner);
      setFull(enabled);
    };
    const off = onMotion(check);
    let mq: MediaQueryList | undefined;
    try { mq = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : undefined; } catch { mq = undefined; }
    mq?.addEventListener?.("change", check);
    return () => { off(); mq?.removeEventListener?.("change", check); };
  }, [owner]);
  const enabled = lab && full;
  useLayoutEffect(() => { if (!enabled) dropFor(owner); }, [enabled, owner]);
  return enabled;
}

function dropFor(owner: { current: HTMLElement | null }): void {
  if (owner.current && held?.root === owner.current) drop();
}

// ── Springs ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A spring: stiffness and damping, for a mass of 1. */
export interface Spring { k: number; c: number }

/** Carrying and flying: quick, with one small overshoot. */
export const FLY: Spring = { k: 360, c: 30 };
/** Swinging in the hand: looser, so the card sways and settles. */
export const SWING: Spring = { k: 240, c: 17 };
/** Lifting off and pressing down: a press that overshoots, so the card flattens with a little bounce. */
export const PRESS: Spring = { k: 520, c: 22 };
/** The shadow catching up with the card. */
export const SHADE: Spring = { k: 300, c: 26 };

/** One step of a spring from `x` (speed `v`) towards `to`, `dt` seconds long (semi-implicit Euler, steady at 60 fps). */
export function stepSpring(x: number, v: number, to: number, dt: number, s: Spring): [number, number] {
  // Long frames (a hidden tab, a slow machine) are walked in small steps, so a spring never blows up.
  let left = Math.min(Math.max(dt, 0), 0.1);
  while (left > 0) {
    const h = Math.min(left, 1 / 120);
    v += (s.k * (to - x) - s.c * v) * h;
    x += v * h;
    left -= h;
  }
  return [x, v];
}

/**
 * How far a spring has gone from 0 to 1 at `frames + 1` even moments over `seconds` (the last is always exactly 1):
 * the shape of a CSS animation that moves like the spring.
 */
export function springCurve(s: Spring, seconds: number, frames: number): number[] {
  const out: number[] = [0];
  let x = 0, v = 0;
  const dt = seconds / frames;
  for (let i = 1; i <= frames; i++) {
    [x, v] = stepSpring(x, v, 1, dt, s);
    out.push(i === frames ? 1 : x);
  }
  return out;
}

/** Whether a spring has come to rest at `to`. */
export const still = (x: number, v: number, to: number, near = 0.01): boolean => Math.abs(x - to) < near && Math.abs(v) < near * 10;

// ── Angles ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The most a card leans at rest, either way, in degrees. Small: enough to look placed by hand, not enough to blur. */
export const REST_MAX = 0.7;

/** A card's own steady lean at rest, from its id, so it keeps it on every device and wherever it moves (never straight). */
export function restTilt(id: string): number {
  const h = hashOf(id);
  const size = 0.25 + ((h & 0xff) / 0xff) * (REST_MAX - 0.25);
  return Math.round((h & 0x100 ? size : -size) * 100) / 100;
}

/** The most a held card tips from where it is held, and the most it swings while carried, in degrees. */
export const HANG_MAX = 3;
export const SWING_MAX = 7;

/**
 * How a held card tips under its own weight, from where it is held (`fx`, `fy`: 0 to 1 across and down the card). Held
 * left of its middle, its weight is to the right, so it turns clockwise; held near the bottom it barely tips.
 */
export function hangTilt(fx: number, fy: number): number {
  const across = Math.min(Math.max(fx, 0), 1), down = Math.min(Math.max(fy, 0), 1);
  return Math.round((0.5 - across) * 2 * HANG_MAX * (1 - 0.6 * down) * 100) / 100;
}

/** How a carried card swings at speed `vx` (pixels a second, right is positive): its bottom trails behind. */
export function swingTilt(vx: number): number {
  const t = vx * 0.009;
  return Math.max(-SWING_MAX, Math.min(SWING_MAX, t));
}

// ── The card in the hand ─────────────────────────────────────────────────────────────────────────────────────────────

/** How long, at most, a card waits in the hand for its new place to show (the move is stored first), in ms. */
export const LAND_WAIT_MS = 700;
/** The longest a flight may take before the picture simply goes and the card shows, in ms. */
export const FLY_MAX_MS = 1400;

/** Where a card was let go: on a lane (by id), on another card (to stack under it), or nowhere (it goes home). */
export type Landing = { lane: string } | { onto: string } | null;

/** A see-through picture, so the browser draws nothing of its own under the pointer (from react-dnd's getEmptyImage). */
let blank: HTMLImageElement | null = null;
function blankImage(): HTMLImageElement | null {
  if (blank || typeof Image === "undefined") return blank;
  blank = new Image();
  blank.src = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
  return blank;
}
// Loaded ahead, so the first drag already has it.
blankImage();

interface Held {
  id: string;
  root: HTMLElement;
  layer: HTMLElement;
  ghost: HTMLElement;
  shade: HTMLElement;
  /** Where in the card it is held, in pixels from its top left. */
  ox: number; oy: number;
  w: number; h: number;
  /** The pointer now, and the card's place (its top left), turn, size and lift, each with a speed. */
  px: number; py: number;
  x: number; vx: number; y: number; vy: number;
  r: number; vr: number; s: number; vs: number; lift: number; vl: number;
  /** The pointer's speed across, smoothed. */
  speed: number;
  hang: number;
  last: number;
  raf: number;
  phase: "held" | "waiting" | "flying" | "fading";
  landing: Landing;
  since: number;
  target: HTMLElement | null;
  rest: number;
  /** Stack drops: the picture slides under the card it was dropped on and fades there. */
  under: boolean;
  fade: number;
  off: () => void;
}

let held: Held | null = null;
/** Set by the lane or the card a drop lands on, just before the drag ends. */
let landing: Landing = null;

const HIDE = "data-tactile-away";

/** The real card (or cards: a picture of it leaving) with this id, never the picture in the hand. */
const realCards = (root: HTMLElement, id: string): HTMLElement[] =>
  [...root.querySelectorAll<HTMLElement>(`[data-card="${cssEscape(id)}"]`)].filter((n) => !n.classList.contains("tactile-ghost"));

function cssEscape(s: string): string {
  try { return CSS.escape(s); } catch { return s.replace(/["\\]/g, "\\$&"); }
}

/** Tells the drag that the card was let go on a lane or on another card; called from the drop, before the drag ends. */
export function landOn(where: Landing): void { landing = where; }

/** Whether a card is in the hand now. */
export const holding = (): boolean => held !== null;

/**
 * Picks the card up (from its dragstart): the browser's own picture is replaced by a see-through one, and a picture of
 * the card is drawn over the page instead, held where it was pressed. Returns false when it could not (no room to draw).
 */
export function pickUp(card: HTMLElement, id: string, e: DragEvent): boolean {
  drop();
  const root = card.closest<HTMLElement>(".creative-app");
  if (!root || typeof requestAnimationFrame !== "function") return false;
  const r = card.getBoundingClientRect();
  if (!(r.width > 0 && r.height > 0)) return false;
  const img = blankImage();
  if (img && e.dataTransfer?.setDragImage) e.dataTransfer.setDragImage(img, 0, 0);

  const layer = document.createElement("div");
  layer.className = "tactile-layer";
  layer.setAttribute("aria-hidden", "true");
  const shade = document.createElement("div");
  shade.className = "tactile-shade";
  const ghost = card.cloneNode(true) as HTMLElement;
  ghost.removeAttribute("id");
  ghost.removeAttribute("tabindex");
  ghost.removeAttribute("draggable");
  ghost.removeAttribute("title");
  for (const n of ghost.querySelectorAll("[id]")) n.removeAttribute("id");
  ghost.classList.remove("dragging", "lifting", "menu-open", "arrived", "landed", "back", "stack-over", "on");
  ghost.classList.add("tactile-ghost");
  ghost.dataset.in = "";
  ghost.setAttribute("inert", "");
  const radius = getComputedStyle(card).borderRadius;
  for (const n of [ghost, shade]) {
    n.style.width = `${r.width}px`;
    n.style.height = `${r.height}px`;
  }
  shade.style.borderRadius = radius;
  layer.append(shade, ghost);
  root.append(layer);

  const ox = Math.min(Math.max(e.clientX - r.left, 0), r.width), oy = Math.min(Math.max(e.clientY - r.top, 0), r.height);
  ghost.style.transformOrigin = shade.style.transformOrigin = `${ox}px ${oy}px`;
  const rest = Number.parseFloat(card.style.getPropertyValue("--rest")) || 0;
  const now = performance.now();
  const h: Held = {
    id, root, layer, ghost, shade, ox, oy, w: r.width, h: r.height,
    px: e.clientX, py: e.clientY, x: r.left, vx: 0, y: r.top, vy: 0,
    r: rest, vr: 0, s: 1, vs: 0, lift: 0, vl: 0, speed: 0,
    hang: hangTilt(ox / r.width, oy / r.height), last: now, raf: 0,
    phase: "held", landing: null, since: now, target: null, rest: 0, under: false, fade: 1, off: () => {},
  };
  // The pointer, from the page (the drag event on the card says nothing in some browsers).
  const onOver = (ev: DragEvent) => { if (ev.clientX || ev.clientY) { h.px = ev.clientX; h.py = ev.clientY; } };
  document.addEventListener("dragover", onOver, true);
  document.addEventListener("drag", onOver, true);
  h.off = () => { document.removeEventListener("dragover", onOver, true); document.removeEventListener("drag", onOver, true); };
  held = h;
  landing = null;
  paint(h);
  h.raf = requestAnimationFrame(frame);
  return true;
}

/**
 * Lets go of the card (from its dragend): it flies to where it landed, or home, and the real card shows again once the
 * picture is there. Where it landed comes from the drop (`landOn`); with none it goes home.
 */
export function letGo(): void {
  const h = held;
  if (!h) return;
  h.off();
  h.landing = landing;
  landing = null;
  h.phase = "waiting";
  h.since = performance.now();
  // The card, wherever it shows, waits hidden until the picture reaches it.
  for (const n of realCards(h.root, h.id)) n.setAttribute(HIDE, "");
}

/** Takes the picture away at once and shows the real card (a new drag, the session closing). */
export function drop(): void {
  const h = held;
  if (!h) return;
  held = null;
  cancelAnimationFrame(h.raf);
  h.off();
  h.layer.remove();
  for (const n of realCards(h.root, h.id)) n.removeAttribute(HIDE);
}

function find(h: Held): { el: HTMLElement; under: boolean } | null {
  const l = h.landing;
  if (l && "onto" in l) {
    const top = realCards(h.root, l.onto)[0];
    return top ? { el: top, under: true } : null;
  }
  const cards = realCards(h.root, h.id).filter((n) => !n.classList.contains("card-gone") && n.isConnected);
  if (l && "lane" in l) {
    // The move is stored first: until the card shows in its new lane, it is still in the old one.
    const there = cards.find((n) => n.closest<HTMLElement>("[data-lane]")?.dataset.lane === l.lane);
    return there ? { el: there, under: false } : null;
  }
  const home = cards[0];
  return home ? { el: home, under: false } : null;
}

function frame(t: number): void {
  const h = held;
  if (!h) return;
  const dt = Math.min((t - h.last) / 1000, 0.05);
  h.last = t;

  if (h.phase === "held") {
    // Attached to the pointer: the card's place is exact, and only its turn, size and shadow move on springs.
    const nx = h.px - h.ox, ny = h.py - h.oy;
    const moved = dt > 0 ? (nx - h.x) / dt : 0;
    h.speed += (moved - h.speed) * 0.25;
    h.x = nx; h.y = ny;
    [h.r, h.vr] = stepSpring(h.r, h.vr, h.hang + swingTilt(h.speed), dt, SWING);
    [h.s, h.vs] = stepSpring(h.s, h.vs, 1.045, dt, PRESS);
    [h.lift, h.vl] = stepSpring(h.lift, h.vl, 1, dt, SHADE);
  } else if (h.phase === "waiting") {
    // Let go, the card sinks a little while its new place is found.
    const found = find(h);
    if (found && found.el.getClientRects().length === 0) {
      // Landed somewhere out of sight (a lane not shown on a narrow screen): the picture fades where it is.
      h.phase = "fading"; h.since = t;
    } else if (found) {
      h.phase = "flying";
      h.target = found.el;
      h.under = found.under;
      h.rest = Number.parseFloat(found.el.style.getPropertyValue("--rest")) || 0;
      // Its entrance is this flight: the card does not play it again when it shows.
      if (!found.under) found.el.dataset.in = "";
      h.since = t;
    } else if (t - h.since > LAND_WAIT_MS) {
      if (h.landing) { h.landing = null; h.since = t; } // Not there: the move did not happen, so it goes home.
      else { h.phase = "fading"; h.since = t; }
    }
    h.speed *= 0.8;
    [h.r, h.vr] = stepSpring(h.r, h.vr, h.hang, dt, SWING);
    [h.lift, h.vl] = stepSpring(h.lift, h.vl, 0.6, dt, SHADE);
  }

  if (h.phase === "flying") {
    const el = h.target;
    if (!el?.isConnected || t - h.since > FLY_MAX_MS) { finish(h); return; }
    const r = el.getBoundingClientRect();
    // Measured each frame: the place may still be moving (the lane making room, a scroll), and the spring follows it.
    const tx = h.under ? r.left + (r.width - h.w) / 2 : r.left, ty = h.under ? r.top + Math.min(r.height, h.h) * 0.25 : r.top;
    [h.x, h.vx] = stepSpring(h.x, h.vx, tx, dt, FLY);
    [h.y, h.vy] = stepSpring(h.y, h.vy, ty, dt, FLY);
    [h.r, h.vr] = stepSpring(h.r, h.vr, h.rest, dt, SWING);
    [h.s, h.vs] = stepSpring(h.s, h.vs, h.under ? 0.94 : 1, dt, PRESS);
    [h.lift, h.vl] = stepSpring(h.lift, h.vl, 0, dt, SHADE);
    const near = Math.hypot(tx - h.x, ty - h.y);
    if (h.under && near < Math.max(12, h.h * 0.3)) h.fade = Math.max(0, h.fade - dt * 7);
    const done = h.under ? h.fade <= 0 : near < 0.5 && Math.hypot(h.vx, h.vy) < 8 && still(h.s, h.vs, 1, 0.004) && Math.abs(h.r - h.rest) < 0.06 && h.lift < 0.02;
    if (done) { finish(h); return; }
  } else if (h.phase === "fading") {
    h.fade = Math.max(0, h.fade - dt * 6);
    if (h.fade <= 0) { finish(h); return; }
  }
  paint(h);
  h.raf = requestAnimationFrame(frame);
}

function paint(h: Held): void {
  const turn = `rotate(${h.r.toFixed(2)}deg)`;
  h.ghost.style.transform = `translate(${h.x.toFixed(1)}px, ${h.y.toFixed(1)}px) ${turn} scale(${h.s.toFixed(4)})`;
  h.ghost.style.opacity = h.fade < 1 ? h.fade.toFixed(3) : "";
  // The shadow falls straight down as the card rises, and grows soft and faint; it meets the card when it lands.
  const lift = Math.max(0, Math.min(1.2, h.lift));
  h.shade.style.setProperty("--lift", lift.toFixed(3));
  h.shade.style.transform = `translate(${h.x.toFixed(1)}px, ${h.y.toFixed(1)}px) translateY(calc(var(--sp-3) * var(--lift))) ${turn} scale(${(h.s * (1 - 0.03 * lift)).toFixed(4)})`;
  h.shade.style.opacity = (Math.min(1, lift * 1.4) * h.fade).toFixed(3);
}

function finish(h: Held): void {
  held = null;
  cancelAnimationFrame(h.raf);
  h.layer.remove();
  for (const n of realCards(h.root, h.id)) n.removeAttribute(HIDE);
  // The pile takes the weight of a card slid under it.
  const el = h.target;
  if (el?.isConnected) settle(el, h.under ? PILE_TAKE : PRESSED);
}

/** How a pile takes a card slid under it: it sinks a little and comes back up, once (individual `translate` and
 *  `scale`, so neither the card's own transform nor a re-render touches it). */
export const PILE_TAKE: Keyframe[] = [
  { translate: "0 0", scale: "1" },
  { translate: "0 3px", scale: "1.012 0.985", offset: 0.3 },
  { translate: "0 -1px", scale: "0.998 1.004", offset: 0.65 },
  { translate: "0 0", scale: "1" },
];

/** How a card that was carried is pressed onto the board where it lands: a small give, then flat. */
export const PRESSED: Keyframe[] = [
  { scale: "1" },
  { scale: "1.008 0.988", offset: 0.35 },
  { scale: "0.998 1.003", offset: 0.7 },
  { scale: "1" },
];

/** Plays a settle on a card once, with the page's own animation (a card that cannot animate simply stays still). */
export function settle(el: HTMLElement, keys: Keyframe[] = PILE_TAKE): void {
  if (typeof el.animate !== "function") return;
  try { el.animate(keys, { duration: 360, easing: "cubic-bezier(.3,1.2,.5,1)" }); } catch { /* an engine without these properties stays still */ }
}
