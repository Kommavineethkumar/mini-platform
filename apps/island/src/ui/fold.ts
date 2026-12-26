// The island's own choreography while the shell moves its box between the bar and the stage.
//
// `e` is the fold: 0 = the stage, 1 = the bar. The shell animates the iframe's clip-path on its curve; the app moves its layers on the
// same curve for the same time (the shell's `island.mode` "start" message carries `durationMs`), so the orb, the night and the words
// travel with the edge instead of beside it. The shapes are the original island's: the orb leaves sideways late and upwards early
// (x follows e², y follows 1-(1-e)²), the night holds until the last third, the bar's light and words arrive in the last half.
import { criticallyDamped, span } from "@mini/sdk";

export interface Layers {
  e: number;
  night: number;
  aurora: number;
  barUi: number;
  stageUi: number;
  /** 0 = at the stage position, 1 = at the bar position, per axis. */
  orbX: number;
  orbY: number;
  /** Size interpolation 0 = stage size, 1 = bar size (log). */
  orbK: number;
  orbA: number;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

export function layersAt(eIn: number, reduced: boolean): Layers {
  const e = clamp01(eIn);
  if (reduced) {
    // Reduce Motion: nothing travels. Layers cross-fade; the orb dips out and comes back where it is going.
    const to = e >= 0.5 ? 1 : 0;
    return { e, night: 1 - span(e, 0.3, 0.7), aurora: span(e, 0.3, 0.7), barUi: span(e, 0.5, 1), stageUi: 1 - span(e, 0, 0.5), orbX: to, orbY: to, orbK: to, orbA: Math.abs(e * 2 - 1) ** 0.8 };
  }
  return {
    e,
    night: 1 - span(e, 0.7, 1),
    aurora: span(e, 0.45, 1),
    barUi: span(e, 0.6, 1),
    stageUi: 1 - span(e, 0, 0.4),
    orbX: e * e,
    orbY: 1 - (1 - e) * (1 - e),
    orbK: e,
    orbA: 1,
  };
}

export interface Place {
  /** Centre and diameter of the orb at the stage and in the bar (CSS px, in the iframe). */
  stage: { x: number; y: number; d: number };
  bar: { x: number; y: number; d: number };
}

export const BAR_H = 48;
export const BAR_ORB = 26;

export function place(vw: number, vh: number, safeLeft: number): Place {
  const d = Math.max(110, Math.min(260, Math.min(vw * 0.42, vh * 0.34)));
  return {
    stage: { x: vw / 2, y: Math.max(BAR_H + d / 2 + 24, vh * 0.4), d },
    bar: { x: safeLeft + 6 + BAR_ORB / 2 + 6, y: BAR_H / 2, d: BAR_ORB },
  };
}

/** Where the orb is for these layers. */
/** Where the bar's wave goes: from after the words to before the chip, never behind either. No room for a wave: none. */
export function waveSpan(wordsRight: number, chipLeft: number): { left: number; width: number } {
  const left = Math.round(wordsRight + WAVE_GAP), width = Math.floor(chipLeft - WAVE_GAP - left);
  return { left, width: width >= WAVE_MIN ? width : 0 };
}
const WAVE_GAP = 16;
/** Narrower than this it is a few dots, not a wave. */
const WAVE_MIN = 48;

export function orbAt(p: Place, l: Layers) {
  const x = p.stage.x + (p.bar.x - p.stage.x) * l.orbX;
  const y = p.stage.y + (p.bar.y - p.stage.y) * l.orbY;
  const d = p.stage.d * Math.pow(p.bar.d / p.stage.d, l.orbK);
  return { x, y, d };
}

/** The time half: where `e` is at a moment, with retargeting from wherever it is when a new change arrives. */
export class Fold {
  e: number;
  reduced = false;
  private from: number;
  private to: number;
  private t0 = 0;
  private dur = 0;

  constructor(e = 1) { this.e = this.from = this.to = e; }

  get target() { return this.to; }
  get moving() { return this.dur > 0 && this.e !== this.to; }

  /** The shell began a change: head for `target` (0 stage, 1 bar) over `durationMs`, from wherever we are now. */
  start(target: number, durationMs: number, reduced: boolean, now: number) {
    this.from = this.e;
    this.to = target;
    this.t0 = now;
    this.dur = Math.max(0, durationMs);
    this.reduced = reduced;
    if (this.dur === 0) this.e = target;
  }

  /** The shell says it is there. */
  settle(target: number) {
    this.from = this.to = this.e = target;
    this.dur = 0;
  }

  tick(now: number): number {
    if (this.dur > 0 && this.e !== this.to) {
      const u = (now - this.t0) / this.dur;
      if (u >= 1) this.e = this.to;
      else this.e = this.from + (this.to - this.from) * (this.reduced ? Math.max(0, u) : criticallyDamped(Math.max(0, u)));
    }
    return this.e;
  }
}
