// Springs: one small physics core for motion that should feel thrown rather than timed (a camera that glides between
// apps, a sheet that settles). A spring has no duration: it moves a value toward a target with a stiffness and a
// damping, so a new target mid-flight bends the path instead of restarting it. Each value is stepped on its own, so a
// camera (x, y, scale) is three springs that share one config.
//
// Reduced motion (the kit's `reducedMotion()`: Settings › General › Motion, else the system) jumps straight to the
// target, so nothing glides for a person who asked for less motion. Pure stepping functions are exported for tests and
// for callers that drive their own clock.
import { reducedMotion } from "./motion";

export interface SpringConfig {
  /** Pull toward the target (per unit of distance). */
  stiffness: number;
  /** Drag against speed. Critical damping is 2·√(stiffness·mass); less overshoots a little. */
  damping: number;
  mass?: number;
  /** Close enough to the target to stop. */
  restDelta?: number;
  /** Slow enough to stop. */
  restSpeed?: number;
}

/** Named springs, so motion across Mini can share a feel. */
export const SPRINGS = {
  /** A camera move: quick, with a small overshoot you feel more than see (damping ratio ≈ 0.8). */
  glide: { stiffness: 240, damping: 25, restDelta: 0.0005, restSpeed: 0.005 },
  /** A settle with no overshoot. */
  settle: { stiffness: 300, damping: 2 * Math.sqrt(300), restDelta: 0.0005, restSpeed: 0.005 },
  /** Soft and slow, for large surfaces. */
  gentle: { stiffness: 120, damping: 20, restDelta: 0.0005, restSpeed: 0.005 },
  /** Something small arriving: quick, with one soft bounce (damping ratio ≈ 0.6), e.g. a person stepping in. */
  pop: { stiffness: 520, damping: 28, restDelta: 0.0005, restSpeed: 0.005 },
  /** Following a moving point (a teammate's pointer between network updates): fast, barely any overshoot. */
  follow: { stiffness: 420, damping: 38, restDelta: 0.0005, restSpeed: 0.005 },
} as const satisfies Record<string, SpringConfig>;

export interface SpringValue { x: number; v: number }

/** The longest step taken at once; a longer frame is cut into steps this long, so a slow frame never explodes. */
const MAX_STEP = 1 / 240;

/** Move `s` toward `target` over `dt` seconds (semi-implicit Euler in small steps). */
export function stepSpring(s: SpringValue, target: number, cfg: SpringConfig, dt: number): SpringValue {
  const m = cfg.mass ?? 1;
  let { x, v } = s;
  let left = Math.max(0, Math.min(dt, 0.064)); // a stalled tab comes back without a jump in time
  while (left > 0) {
    const h = Math.min(MAX_STEP, left);
    const a = (-cfg.stiffness * (x - target) - cfg.damping * v) / m;
    v += a * h;
    x += v * h;
    left -= h;
  }
  return { x, v };
}

/** True when `s` is close enough to `target`, and slow enough, to stop there. */
export function springAtRest(s: SpringValue, target: number, cfg: SpringConfig): boolean {
  return Math.abs(s.x - target) <= (cfg.restDelta ?? 0.001) && Math.abs(s.v) <= (cfg.restSpeed ?? 0.01);
}

/** How long (seconds) the spring takes to settle from `from` to `to` starting still; capped at `cap`. */
export function springSettleTime(cfg: SpringConfig, from = 0, to = 1, cap = 5): number {
  let s: SpringValue = { x: from, v: 0 };
  let t = 0;
  const dt = 1 / 120;
  // Rest tolerances are absolute, so measure on a unit move and scale the target.
  const span = Math.abs(to - from) || 1;
  const unit = { ...cfg, restDelta: (cfg.restDelta ?? 0.001) * span, restSpeed: (cfg.restSpeed ?? 0.01) * span };
  while (t < cap && !springAtRest(s, to, unit)) { s = stepSpring(s, to, cfg, dt); t += dt; }
  return t;
}

export interface SpringAnimatorOpts {
  /** Frame clock (tests pass their own). */
  raf?: (cb: (t: number) => void) => number;
  caf?: (id: number) => void;
  /** Jump instead of moving (default: the kit's reduced-motion check). */
  reduced?: () => boolean;
  /** How close each value must be to stop, in its own units (pixels and a scale differ); else the config's. */
  tolerance?: readonly number[];
}

export interface SpringAnimator {
  /** Where every value is now. */
  readonly values: readonly number[];
  /** Where every value is heading. */
  readonly targets: readonly number[];
  /** Head for new targets from wherever the values are, keeping their speed. `onRest` runs once they arrive. */
  to(targets: readonly number[], onRest?: () => void): void;
  /** Put the values somewhere at once, still. */
  jump(values: readonly number[]): void;
  /** Stop moving where they are; a pending `onRest` is dropped. */
  stop(): void;
  readonly moving: boolean;
}

/**
 * A set of values, each on its own spring with one config, drawn by `draw` once per frame while any of them moves.
 * Reduced motion jumps to each new target and calls `draw` once.
 */
export function springAnimator(initial: readonly number[], cfg: SpringConfig, draw: (values: readonly number[]) => void, opts: SpringAnimatorOpts = {}): SpringAnimator {
  const raf = opts.raf ?? ((cb) => requestAnimationFrame(cb));
  const caf = opts.caf ?? ((id) => cancelAnimationFrame(id));
  const reduced = opts.reduced ?? reducedMotion;
  let vals: SpringValue[] = initial.map((x) => ({ x, v: 0 }));
  let targets = [...initial];
  let frame: number | null = null;
  let last: number | null = null;
  let done: (() => void) | undefined;
  const current = () => vals.map((s) => s.x);
  // Per value: the config with that value's own rest tolerance (speed tolerance ten times it, per second).
  const cfgs = initial.map((_, i) => {
    const tol = opts.tolerance?.[i];
    return tol === undefined ? cfg : { ...cfg, restDelta: tol, restSpeed: tol * 10 };
  });

  const settle = () => {
    vals = targets.map((x) => ({ x, v: 0 }));
    draw(current());
    const cb = done;
    done = undefined;
    cb?.();
  };
  const tick = (t: number) => {
    frame = null;
    const dt = last === null ? 1 / 60 : (t - last) / 1000;
    last = t;
    vals = vals.map((s, i) => stepSpring(s, targets[i] ?? s.x, cfg, dt));
    if (vals.every((s, i) => springAtRest(s, targets[i] ?? s.x, cfgs[i] ?? cfg))) { last = null; settle(); return; }
    draw(current());
    frame = raf(tick);
  };
  return {
    get values() { return current(); },
    get targets() { return [...targets]; },
    get moving() { return frame !== null; },
    to(next, onRest) {
      targets = vals.map((s, i) => next[i] ?? s.x);
      done = onRest;
      if (reduced()) {
        if (frame !== null) { caf(frame); frame = null; }
        last = null;
        settle();
        return;
      }
      if (frame === null) { last = null; frame = raf(tick); }
    },
    jump(next) {
      if (frame !== null) { caf(frame); frame = null; }
      last = null;
      done = undefined;
      vals = vals.map((s, i) => ({ x: next[i] ?? s.x, v: 0 }));
      targets = current();
      draw(current());
    },
    stop() {
      if (frame !== null) { caf(frame); frame = null; }
      last = null;
      done = undefined;
      targets = current();
      vals = vals.map((s) => ({ x: s.x, v: 0 }));
    },
  };
}
