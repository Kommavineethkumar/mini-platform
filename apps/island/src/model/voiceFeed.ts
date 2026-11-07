// The voice surface reads one thing: this feed. It holds Voice's latest published state and a ring of the newest input levels (the
// signal arrives 25 to 60 times a second; the scene reads the ring once per animation frame, so neither side waits for the other).
import { emptyVoiceSession, type VoiceSessionState } from "@mini/sdk/voice-session";

export const LEVELS = 96;

export class VoiceFeed {
  state: VoiceSessionState = emptyVoiceSession();
  /** The newest level, 0..1. */
  level = 0;
  /** The last LEVELS levels, newest last. */
  levels = new Float32Array(LEVELS);
  /** How many signal values arrived (for the update-rate check). */
  samples = 0;
  private subs = new Set<() => void>();

  subscribe(fn: () => void) { this.subs.add(fn); return () => { this.subs.delete(fn); }; }
  set(next: VoiceSessionState) {
    this.state = next;
    if (next.phase !== "listening") { this.level = 0; }
    for (const f of [...this.subs]) f();
  }
  /** Take one level sample. Not reactive on purpose: the scene polls. */
  push(v: number) {
    const x = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
    this.level = x;
    this.levels.copyWithin(0, 1);
    this.levels[LEVELS - 1] = x;
    this.samples++;
  }
  reset() { this.state = emptyVoiceSession(); this.level = 0; this.levels.fill(0); for (const f of [...this.subs]) f(); }
  get open() { return this.state.phase !== "off"; }
  inputs() { const s = this.state; return { face: s.face, speaking: s.speaking, level: s.phase === "listening" ? this.level : 0, levels: this.levels }; }
}
