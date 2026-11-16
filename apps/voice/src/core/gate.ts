// A noise gate over the microphone's level stream, after the original Mini's `VoiceGate` (Sources/Mini/VoiceIO.swift).
//
// The Voice app never sees raw samples (the shell records and sends only an RMS level, 25 to 60 times a second), so the gate works on
// those levels, grouped into ~320 ms chunks like the original's 5 120-frame chunks. What it keeps from the original:
//   - the room is learned, not assumed: the first chunks only listen, and the floor follows the quietest recent chunks (the second
//     quietest of the last ~5 s), falling at once and rising slowly, held during a turn so a long sentence cannot lift it to the voice;
//   - a sound that is steady for ~2.6 s (a fan, a hum) is the room, and the floor takes it: a voice swings with syllables, a machine does not;
//   - starting a turn takes a clear rise over the room (×2.5); keeping one only ×1.3 of it (hysteresis), so quiet words mid-sentence
//     do not end it;
//   - while Mini speaks (and for a short tail after), the gate rises ×4 so its own voice through the speakers stays below it, while
//     a person talking over it still gets through.
// Pure: time comes in as an argument, so it runs under vitest with no clock.

export const CHUNK_MS = 320;
export const FACTOR = 2.5;
export const MINIMUM = 0.008;
export const CEILING = 0.05;
export const HEADROOM = 1.6;
export const PLAYBACK_MULTIPLIER = 4;
export const ECHO_CEILING = 0.1;
export const HOLD_FACTOR = 1.3;
export const DEAD_SIGNAL = 0.0003;
const CALIBRATION_CHUNKS = 2;
const FLOOR_WINDOW = 16;
const STEADY_WINDOW = 8;
const STEADY_VARIATION = 0.03;
const FLOOR_RISE_PER_CHUNK = 1.06;
const WAKE_LIMIT = 10;

export interface GateState {
  /** The room's level (raw RMS 0..1). */
  floor: number;
  /** The level a chunk must pass to be speech right now. */
  threshold: number;
  /** A turn is in progress (speech started and has not ended). */
  speaking: boolean;
  /** Still learning the room: nothing counts as speech yet. */
  calibrating: boolean;
}

export class NoiseGate {
  private floor = 0.01;
  private recent: number[] = [];
  private calibrating = CALIBRATION_CHUNKS;
  private waking = 0;
  private sumSq = 0;
  private count = 0;
  private chunkStart = -1;
  private has = false;
  private lastSpeech = 0;
  /** Speech started in the chunk that just closed. */
  onset = false;

  constructor(public enabled = true) {}

  get state(): GateState {
    return { floor: this.floor, threshold: this.threshold(false), speaking: this.has, calibrating: this.calibrating > 0 };
  }
  /** Time of the last chunk that was speech (0: none yet). */
  get lastSpeechAt() { return this.lastSpeech; }
  get speaking() { return this.has; }

  threshold(playing: boolean): number {
    const gate = Math.max(Math.min(Math.max(this.floor * FACTOR, MINIMUM), CEILING), this.floor * HEADROOM);
    return playing ? Math.min(gate * PLAYBACK_MULTIPLIER, Math.max(gate * 1.5, ECHO_CEILING)) : gate;
  }
  /** What keeps a turn going once it started. */
  get holdThreshold() { return Math.max(this.floor * HOLD_FACTOR, MINIMUM); }

  /** The last ~2.6 s barely changed level: a machine, not a voice. */
  get steady(): boolean {
    const w = this.recent.slice(-STEADY_WINDOW);
    if (w.length < STEADY_WINDOW) return false;
    const mean = w.reduce((a, b) => a + b, 0) / w.length;
    if (mean <= 0) return true;
    const variance = w.reduce((a, b) => a + (b - mean) * (b - mean), 0) / w.length;
    return Math.sqrt(variance) / mean < STEADY_VARIATION;
  }

  private learn(rms: number) {
    this.recent.push(rms);
    if (this.recent.length > FLOOR_WINDOW) this.recent.shift();
    const quiet = [...this.recent].sort((a, b) => a - b)[Math.min(1, this.recent.length - 1)]!;
    if (this.calibrating > 0) this.floor = quiet; // the first chunks: whatever the room is
    else if (this.steady) { const w = this.recent.slice(-STEADY_WINDOW); this.floor = w.reduce((a, b) => a + b, 0) / w.length; } // a steady sound is the room
    else if (quiet < this.floor) this.floor = quiet;
    else if (!this.has) this.floor = Math.min(quiet, this.floor * FLOOR_RISE_PER_CHUNK);
  }

  /**
   * One raw RMS reading at time `now` (ms). `playing`: Mini is speaking, or has only just stopped (its echo is still in the room).
   * Returns the state; `onset` is true for the reading that closes the chunk in which speech began.
   */
  feed(rms: number, now: number, playing = false): GateState {
    this.onset = false;
    if (!this.enabled) { return this.state; }
    if (this.chunkStart < 0) this.chunkStart = now;
    this.sumSq += rms * rms;
    this.count++;
    if (now - this.chunkStart < CHUNK_MS) return this.state;
    const chunk = Math.sqrt(this.sumSq / Math.max(1, this.count));
    this.sumSq = 0; this.count = 0; this.chunkStart = now;
    this.closeChunk(chunk, now, playing);
    return this.state;
  }

  private closeChunk(rms: number, now: number, playing: boolean) {
    const live = rms >= DEAD_SIGNAL;
    // Mini's own voice through the speakers is not the room, and neither is a mic that is not on yet.
    if (!playing && live) this.learn(rms);
    if (this.calibrating > 0) {
      this.waking++;
      if (live || this.waking >= WAKE_LIMIT) this.calibrating--;
      return;
    }
    if (rms > (this.has ? this.holdThreshold : this.threshold(playing))) {
      if (!this.has) { this.has = true; this.onset = true; }
      this.lastSpeech = now;
    } else if (this.has && now - this.lastSpeech >= 500) {
      this.has = false; // 0.5 s of silence ends a turn, as in the original
    }
  }

  /** A new recording: the room is the same, but no turn is open. Keeps the floor so a follow-up does not re-learn. */
  newTurn(now: number) { this.has = false; this.onset = false; this.lastSpeech = now; this.sumSq = 0; this.count = 0; this.chunkStart = -1; }

  /** Everything forgotten (the microphone was released). */
  discard() { Object.assign(this, new NoiseGate(this.enabled)); }
}
