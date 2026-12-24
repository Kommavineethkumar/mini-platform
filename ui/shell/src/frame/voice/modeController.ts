// The shell's side of the `island.mode` handshake, with every browser part injected so it can be tested in plain node.
//
//   app asks  island.mode {mode}                 (validated by state/island.ts `parseModeRequest`)
//   shell     moves the iframe's box, occludes native pages for the stage, answers  island.mode {phase:"start", durationMs, …}
//             runs the animation, then tells the app  island.mode {phase:"end"}
//
// One change at a time: a request that arrives mid-animation retargets from where the animation had got to (no snapping).
//
// Staged: the pill and the full page are never one jump apart. rest → stage rises into the bar first and then unfolds the stage
// from it; stage → rest folds back into the bar first and then leaves (the original island's choreography). Under Reduce Motion
// each change stays one short fade.
import { MIC_CHIP, planMode, type ModePlan, type TakeoverMode } from "../../state/island";
import type { Geometry } from "./geometry";

export type Box = "band" | "stage" | "none";
export interface PlayHandle { /** Stop now; returns the stage amount reached (0 = bar strip, 1 = whole stage). */ cancel(): number }
export interface ModeEnv {
  geometry(): Geometry;
  reduceMotion(): boolean;
  /** Put the iframe's box in place for `box`; for `stage` clip it to `amount` of the stage. */
  setBox(box: Box, amount: number): void;
  /** Run the change. `done` is called once when it has finished; cancelling it must not call `done`. */
  play(step: { plan: ModePlan; from: number; to: number }, done: () => void): PlayHandle;
  occlude(reason: string): () => void;
  post(msg: Record<string, unknown>): void;
  /** Resolves after `n` animation frames and, on the desktop, once the native pages have been swapped for snapshots (`whenOcclusionReady`). */
  frames(n: number): Promise<void>;
  /** Tell the app whether it can be seen (it stops animating when it cannot). */
  visible(on: boolean): void;
  /** The mode the app has been told it is in (or is moving to) changed; the top band is covered or uncovered. */
  mode?(mode: TakeoverMode): void;
}

export const OCCLUSION_REASON = "voice-stage";

export class ModeController {
  /** The mode the app has been told it is in, or is moving to. */
  target: TakeoverMode = "rest";
  /** The last mode that finished. */
  settled: TakeoverMode = "rest";
  private amount = 0;
  private handle: PlayHandle | null = null;
  private release: (() => void) | null = null;
  private token = 0;
  /** The second leg of a staged change (rest ⇄ stage through the bar), started when the first one lands. */
  private hop: TakeoverMode | null = null;

  constructor(private env: ModeEnv) {}

  get busy() { return this.handle !== null; }

  private message(mode: TakeoverMode, from: TakeoverMode, phase: "start" | "end" | "refused", durationMs: number, re?: string, reason?: string) {
    const g = this.env.geometry();
    return {
      type: "island.mode", ...(re ? { re } : {}), mode, from, phase, ...(reason ? { reason } : {}), durationMs,
      reduceMotion: this.env.reduceMotion(), bar: g.bar, stage: g.stage, safeLeft: g.safeLeft, ...(g.right ? { safeRight: g.right } : {}), chip: { ...MIC_CHIP, right: MIC_CHIP.right + g.right },
    };
  }

  /** The app asked for `to`. `re` is its request id (echoed in the first answer). */
  async request(to: TakeoverMode, re?: string): Promise<void> {
    const env = this.env;
    if (this.hop !== null && to === this.hop) {
      // Already on the way there (through the bar): answer like a change in flight.
      env.post(this.message(to, this.settled, "start", 0, re));
      return;
    }
    this.hop = null;
    // Folding back only means something when the stage is on screen (settled, or unfolding); one still waiting on the native
    // pages' snapshots has shown nothing and just leaves.
    const stageShown = this.target === "stage" && (this.settled === "stage" || this.handle !== null);
    const staged = !env.reduceMotion() && ((this.target === "rest" && to === "stage") || (stageShown && to === "rest"));
    if (staged) {
      this.hop = to;
      return this.go("bar", re);
    }
    return this.go(to, re);
  }

  private async go(to: TakeoverMode, re?: string): Promise<void> {
    const env = this.env;
    if (to === this.target) {
      env.post(this.message(to, this.settled, this.handle ? "start" : "end", 0, re));
      return;
    }
    const from = this.target;
    const my = ++this.token;
    let amount = this.amount;
    if (this.handle) { amount = this.handle.cancel(); this.handle = null; }
    const plan = planMode(from, to, env.reduceMotion());
    if (!plan) { env.post(this.message(to, from, "end", 0, re)); return; }

    this.target = to;
    env.mode?.(to);
    if (from === "rest") env.visible(true);
    // Native pages are hidden behind snapshots before the stage covers them; the desktop needs a few frames to do it.
    if (to === "stage" && !this.release) {
      this.release = env.occlude(OCCLUSION_REASON);
      await env.frames(2);
      if (my !== this.token) return;
    }
    env.setBox(plan.during, plan.kind === "fold" || plan.kind === "unfold" ? amount : plan.amount);
    env.post(this.message(to, from, "start", plan.durationMs, re));
    const target = plan.amount;
    this.handle = env.play({ plan, from: amount, to: target }, () => {
      if (my !== this.token) return;
      this.handle = null;
      this.amount = target;
      this.settled = to;
      env.setBox(plan.after, target);
      if (to !== "stage") { this.release?.(); this.release = null; }
      if (to === "rest") env.visible(false);
      env.post(this.message(to, from, "end", 0));
      const next = this.hop;
      if (next !== null) { this.hop = null; if (next !== to) void this.go(next); }
    });
    this.amount = amount;
  }

  /** A reloaded app asks where things stand (it sent `hello` again): tell it, without animating. */
  sync() {
    this.env.post(this.message(this.target, this.settled, this.handle ? "start" : "end", 0));
  }

  /** The window changed size (or the sidebar moved): re-place the box where it is. */
  relayout() {
    if (this.handle) return;
    const box = this.settled === "rest" ? "none" : this.settled === "stage" ? "stage" : "band";
    this.env.setBox(box, this.settled === "stage" ? 1 : 0);
  }

  /** The app went away (unmounted, stopped, disabled): put everything back. */
  reset() {
    this.token++;
    this.hop = null;
    this.handle?.cancel();
    this.handle = null;
    this.release?.();
    this.release = null;
    this.target = this.settled = "rest";
    this.amount = 0;
    this.env.mode?.("rest");
    this.env.setBox("none", 0);
    this.env.visible(false);
  }
}
