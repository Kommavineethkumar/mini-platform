// How Build an app together moves (Labs `labsTogether`; BuildTogether.tsx, together.css, docs/design/creative-build-together.md
// "How it moves"). The pure rules first, so the tests can hold them: which moment a change of the session is, how long a stagger
// may run, and a kit spring sampled into keyframes. Then the few DOM helpers the band uses to play them.
//
// Everything here moves transform and opacity, on the kit's springs (spring.ts SPRINGS), and nothing runs unless the motion level
// is "full": with Mini's Reduced or Off, or the system's reduce setting, every helper does nothing and the band is simply drawn
// as it is. A moment is interruptible: a new one on the same element cancels the one before, from wherever it was.
import { motionLevel, SPRINGS, type SpringConfig, type SpringValue, springAtRest, stepSpring } from "@mini/kit";
import type { TogetherPhase } from "@mini/sdk";

/** Timing for the band's moments, beside the kit's tokens and springs. */
export const TG_MOTION = {
  /** The beat between two parts of the sketch arriving at once. */
  beatMs: 40,
  /** However many parts arrive at once, the last one starts no later than this. */
  staggerCapMs: 320,
  /** How far the new steerer's face lifts (px), as a nudge that the spring brings back. */
  liftPx: 3,
  /** How far a failed build's words nudge sideways (px). */
  nudgePx: 3,
  /** The longest a leaving picture stays, whatever the tokens say (it removes itself at its animation's end). */
  leaveMaxMs: 400,
} as const;

/** Which kit spring each moment rides. */
export const TG_SPRINGS = {
  /** The ring gliding from face to face, the light moving along the tickets, the ask travelling to the stage. */
  glide: SPRINGS.glide,
  /** Small things arriving: the new steerer's lift, a nudge. */
  pop: SPRINGS.pop,
  /** Surfaces landing without overshoot: the bench sheet, the bench's words. */
  settle: SPRINGS.settle,
} as const satisfies Record<string, SpringConfig>;

// ---------------------------------------------------------------- pure rules

/**
 * When the i-th of n things arriving together starts (ms): one beat apart, the beat shrunk so the last one starts no later than
 * the cap. A single thing starts at once.
 */
export function staggerDelay(i: number, n: number, beat: number = TG_MOTION.beatMs, cap: number = TG_MOTION.staggerCapMs): number {
  if (n <= 1 || i <= 0) return 0;
  const step = Math.min(beat, cap / (n - 1));
  return Math.round(Math.min(i, n - 1) * step);
}

/**
 * A spring's path from 0 to 1 starting still, or from 0 back to 0 thrown with speed `v0` (a nudge), sampled at `hz` until it
 * rests: the values in order (the first 0, the last exactly the target) and how long it took (ms). Capped at two seconds.
 */
export function springPath(cfg: SpringConfig, o: { to?: number; v0?: number; hz?: number } = {}): { values: number[]; ms: number } {
  const to = o.to ?? 1;
  const hz = o.hz ?? 60;
  const dt = 1 / hz;
  const span = Math.abs(to) || Math.abs(o.v0 ?? 0) / 10 || 1;
  // The rest tolerances are absolute; scale them to the move, so a nudge and a full move both end where the eye stops seeing it.
  const unit = { ...cfg, restDelta: (cfg.restDelta ?? 0.001) * span * 10, restSpeed: (cfg.restSpeed ?? 0.01) * span * 10 };
  let s: SpringValue = { x: 0, v: o.v0 ?? 0 };
  const values = [0];
  for (let t = 0; t < 2; t += dt) {
    s = stepSpring(s, to, cfg, dt);
    values.push(s.x);
    if (springAtRest(s, to, unit)) break;
  }
  values[values.length - 1] = to;
  return { values, ms: Math.round(((values.length - 1) / hz) * 1000) };
}

/** A place for one end of a moment: offsets in px, a scale and an opacity. Left out: 0, 0, 1 and 1. */
export interface Pose { x?: number; y?: number; scale?: number; opacity?: number }

const round = (n: number, d = 1000) => Math.round(n * d) / d;
const transformOf = (x: number, y: number, s: number) => (x === 0 && y === 0 && s === 1 ? "none" : `translate(${round(x, 100)}px, ${round(y, 100)}px) scale(${round(s)})`);

/**
 * Keyframes that carry an element from one pose to another along a kit spring: the transform follows the spring (with its small
 * overshoot), the opacity follows it too but never past either end. With `linear` easing between them, they play the spring.
 */
export function springFrames(from: Pose, to: Pose, cfg: SpringConfig): { frames: Keyframe[]; ms: number } {
  const { values, ms } = springPath(cfg);
  const lerp = (a: number, b: number, p: number) => a + (b - a) * p;
  const f = { x: from.x ?? 0, y: from.y ?? 0, s: from.scale ?? 1, o: from.opacity ?? 1 };
  const t = { x: to.x ?? 0, y: to.y ?? 0, s: to.scale ?? 1, o: to.opacity ?? 1 };
  const fades = f.o !== t.o;
  const frames = values.map((p, i) => {
    const k: Keyframe = { offset: round(i / (values.length - 1), 10000), transform: transformOf(lerp(f.x, t.x, p), lerp(f.y, t.y, p), lerp(f.s, t.s, p)) };
    if (fades) k.opacity = round(lerp(f.o, t.o, Math.min(1, Math.max(0, p))));
    return k;
  });
  return { frames, ms };
}

/**
 * Keyframes for a nudge: the element is thrown `px` along one axis (with a little scale, for a lift) and the spring brings it back
 * to where it was. It starts and ends exactly in place, so nothing jumps.
 */
export function nudgeFrames(axis: "x" | "y", px: number, cfg: SpringConfig, grow = 0): { frames: Keyframe[]; ms: number } {
  // A throw whose first swing reaches about `px`: the speed that a spring of this stiffness turns round at that distance.
  const v0 = Math.sqrt(cfg.stiffness / (cfg.mass ?? 1)) * 1.35;
  const { values, ms } = springPath(cfg, { to: 0, v0 });
  const peak = Math.max(...values.map(Math.abs)) || 1;
  const frames = values.map((v, i) => {
    const p = v / peak;
    return { offset: round(i / (values.length - 1), 10000), transform: transformOf(axis === "x" ? p * px : 0, axis === "y" ? p * px : 0, 1 + Math.abs(p) * grow) };
  });
  return { frames, ms };
}

/** The doing line's words as the eye reads them: a publish that only changes spacing is not a change. */
export const doingWords = (s: string | undefined | null): string => (s ?? "").replace(/\s+/g, " ").trim();

/** The ring a change of phase earns, once, for the turn on the stage: built, stopped or failed. Null for anything else. */
export type RingMoment = "built" | "stopped" | "failed";
export function ringMoment(prev: { phase: TogetherPhase | "idle"; turn?: string } | null, next: { phase: TogetherPhase | "idle"; turn?: string }): RingMoment | null {
  if (!prev) return null; // what was already there when the band opened is simply drawn
  if (prev.phase === next.phase && prev.turn === next.turn) return null;
  return next.phase === "done" ? "built" : next.phase === "stopped" ? "stopped" : next.phase === "failed" ? "failed" : null;
}

/**
 * The tickets that were ticked just now, for their small check: those done now that were not done at the last look of the same
 * turn. A new turn, or a first look, ticks nothing with a moment.
 */
export function newlyDone(prev: { turn?: string; done: readonly number[] } | null, next: { turn?: string; done: readonly number[] }): number[] {
  if (!prev || prev.turn !== next.turn) return [];
  const was = new Set(prev.done);
  return next.done.filter((i) => !was.has(i));
}

/** Which tickets read as done: every one once the turn is built, else those before the step in progress. */
export const doneSteps = (count: number, step: number, phase: TogetherPhase | "idle"): number[] =>
  Array.from({ length: count }, (_, i) => i).filter((i) => phase === "done" || i < step);

// ---------------------------------------------------------------- playing them (DOM)

/** True when moments may play now: motion is full (not Mini's Reduced or Off, not the system's reduce setting), window seen. */
export function motionFull(): boolean {
  if (typeof document === "undefined") return false;
  return motionLevel() === "full" && document.visibilityState !== "hidden";
}

const playing = new WeakMap<Element, Animation>();

/** Play keyframes on `el`, cancelling a moment already playing there. Null when motion is not full or nothing animates. */
export function play(el: Element | null, f: { frames: Keyframe[]; ms: number }, delay = 0): Animation | null {
  if (!el || !motionFull() || typeof (el as HTMLElement).animate !== "function" || f.ms <= 0) return null;
  playing.get(el)?.cancel();
  try {
    const a = (el as HTMLElement).animate(f.frames, { duration: f.ms, delay, easing: "linear", fill: delay > 0 ? "backwards" : "none" });
    playing.set(el, a);
    const tidy = () => { if (playing.get(el) === a) playing.delete(el); };
    a.addEventListener?.("finish", tidy);
    a.addEventListener?.("cancel", tidy);
    return a;
  } catch { return null; }
}

/** Carry `el` from a pose to where it is drawn, on a spring. */
export const springIn = (el: Element | null, from: Pose, cfg: SpringConfig = TG_SPRINGS.settle, delay = 0): Animation | null =>
  play(el, springFrames(from, {}, cfg), delay);

/** A copy of `el` that cannot answer for it: no ids, names, labels or live regions, nothing to press or tab to. */
function stillCopy(el: HTMLElement): HTMLElement {
  const ghost = el.cloneNode(true) as HTMLElement;
  ghost.setAttribute("aria-hidden", "true");
  ghost.setAttribute("inert", "");
  for (const n of [ghost, ...ghost.querySelectorAll<HTMLElement>("*")]) {
    for (const a of ["id", "name", "for", "aria-label", "aria-describedby", "aria-labelledby", "aria-live", "title", "data-testid"]) n.removeAttribute(a);
    if (n !== ghost) n.removeAttribute("role");
  }
  return ghost;
}

/**
 * Leave a still picture of a part of the band that is going (a sheet answered, the stage hidden, the steerer's line sent) in its
 * place: its slot closes while the picture backs away (together.css `.tg-leave`, `data-leave` says how), so the board below
 * eases up rather than jumps. Call while `el` is still in the document, as a layout-effect cleanup is. Nothing under reduced
 * motion. Returns the picture, or null.
 */
export function leaveInPlace(el: HTMLElement | null, how: "fade" | "back" | "fold" = "fade"): HTMLElement | null {
  if (!el?.isConnected || !el.parentElement || !motionFull()) return null;
  let h = 0;
  try { h = el.getBoundingClientRect().height; } catch { h = 0; }
  if (h === 0) return null;
  const ghost = stillCopy(el);
  ghost.classList.remove("tg-open");
  ghost.classList.add("tg-leave");
  ghost.removeAttribute("data-tg-move");
  ghost.dataset.leave = how;
  // A fold leaves its picture over its own place (the row beside it is already showing what came next); the others hold theirs.
  if (how === "fold") Object.assign(ghost.style, { left: `${el.offsetLeft}px`, top: `${el.offsetTop}px`, width: `${el.offsetWidth}px`, height: `${el.offsetHeight}px` });
  el.after(ghost);
  const done = () => ghost.remove();
  ghost.addEventListener("animationend", (e) => { if (e.target === ghost) done(); });
  setTimeout(done, TG_MOTION.leaveMaxMs);
  return ghost;
}

/**
 * The words the steerer sent travel from where they were (`from`, measured as they were sent) to where the ask now stands on the
 * stage (`el`): the ask starts drawn over the old words and glides into its place on a kit spring. It moves its real self (a FLIP
 * on transform), so while the line it left closes above it, its place moves with the layout and it still lands exactly there.
 * Null, and nothing played, when either end is off screen or motion is not full: the caller lets it arrive softly instead.
 */
export function flyFrom(el: HTMLElement, from: DOMRect): Animation | null {
  let to: DOMRect | null = null;
  try { to = el.getBoundingClientRect(); } catch { to = null; }
  const seen = (r: DOMRect | null): r is DOMRect =>
    !!r && r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth;
  if (!seen(from) || !seen(to)) return null;
  return play(el, springFrames({ x: from.left - to.left, y: from.top - to.top, opacity: 0.7 }, {}, TG_SPRINGS.glide));
}
