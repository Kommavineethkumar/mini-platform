// Playful sessions' sounds (Labs, play.ts): off unless someone turns on More › Play sounds, kept on this device.
//
// Every person has a note of their own, taken from their colour in a five-note scale, so a room of reactions is a small
// tune rather than a pile of beeps: my Agree and Ben's Agree sound like two people. Each reaction kind plays its note its
// own way (a soft pluck, two quick taps, a warm rising pair, three bouncing notes, a falling bend), a combo climbs one step
// a press, a chorus is everyone's notes at once, and a group moment is everyone's notes rising one after another. A wave
// is a small hello, a high five two bright taps, a note at a card one soft tick.
//
// Calm on purpose: quiet sine and triangle tones under a fifth of a second, at most one cue every 90 ms, nothing while
// the window is hidden. Synthesised, so there is no audio file to ship; silent, never an error, where there is no audio.
import type { LiveReactionLike } from "@mini/kit";

/** Where the choice is kept on this device. */
export const SOUND_STORE = "mini.creative.playSound";

/** The five-note scale (major pentatonic from C5) and its octave, one note for each of the eight peer colours. */
const SCALE = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51] as const;
/** My own note, when I have no colour of my own on my screen. */
const MINE = 659.25;
/** One step up the scale from a note, for combos. */
const STEP = 2 ** (2 / 12);

/** A person's note: the scale note for their colour (taken modulo 8), or mine. */
export function noteOf(hue: number | null): number {
  if (hue === null || !Number.isFinite(hue)) return MINE;
  return SCALE[((Math.trunc(hue) % 8) + 8) % 8] as number;
}

/** One tone of a cue: its pitch, when it starts after the cue does and how long it rings (seconds), how loud, its shape. */
export interface Tone { hz: number; at: number; len: number; peak: number; wave: "sine" | "triangle"; to?: number }

const PEAK = 0.05;

/** The tones for a reaction of `kind` by someone with `hue`, the `n`th time in a row (1 the first). */
export function reactionCue(kind: LiveReactionLike, hue: number | null, n = 1): Tone[] {
  const hz = noteOf(hue) * STEP ** Math.min(Math.max(n - 1, 0), 6);
  switch (kind) {
    case "agree": return [{ hz, at: 0, len: 0.14, peak: PEAK, wave: "sine" }];
    case "applause": return [{ hz, at: 0, len: 0.06, peak: PEAK, wave: "triangle" }, { hz, at: 0.08, len: 0.06, peak: PEAK, wave: "triangle" }];
    case "love": return [{ hz: hz / 2, at: 0, len: 0.18, peak: PEAK, wave: "sine" }, { hz: (hz / 2) * 1.5, at: 0.09, len: 0.22, peak: PEAK * 0.8, wave: "sine" }];
    case "laugh": return [0, 0.07, 0.14].map((at, i) => ({ hz: hz * (i === 1 ? STEP ** 2 : 1), at, len: 0.06, peak: PEAK * 0.8, wave: "triangle" as const }));
    case "unsure": return [{ hz, at: 0, len: 0.22, peak: PEAK * 0.8, wave: "sine", to: hz / STEP ** 2 }];
  }
}

/** Everyone's notes at once, softly: the room singing. At most five voices. */
export function chorusCue(hues: readonly (number | null)[]): Tone[] {
  const notes = [...new Set(hues.map(noteOf))].slice(0, 5);
  return notes.map((hz, i) => ({ hz, at: i * 0.015, len: 0.42, peak: PEAK * 0.7, wave: "sine" }));
}

/** Everyone's notes rising, one after another, for a group moment. At most six. */
export function momentCue(hues: readonly (number | null)[]): Tone[] {
  const notes = [...new Set(hues.map(noteOf))].sort((a, b) => a - b).slice(0, 6);
  const run = notes.length >= 2 ? notes : [SCALE[0], SCALE[2], SCALE[4]];
  return [...run.map((hz, i) => ({ hz, at: i * 0.07, len: 0.2, peak: PEAK * 0.8, wave: "sine" as const })),
    { hz: (run.at(-1) ?? SCALE[4]) * 2, at: run.length * 0.07, len: 0.3, peak: PEAK * 0.5, wave: "sine" as const }];
}

/** A small hello from someone: their note, then up a fourth. */
export function waveCue(hue: number | null): Tone[] {
  const hz = noteOf(hue);
  return [{ hz, at: 0, len: 0.12, peak: PEAK * 0.8, wave: "sine" }, { hz: hz * 4 / 3, at: 0.1, len: 0.16, peak: PEAK * 0.8, wave: "sine" }];
}

/** Two bright taps, my note and theirs: a high five. */
export function fiveCue(hue: number | null): Tone[] {
  return [{ hz: MINE * 2, at: 0, len: 0.05, peak: PEAK, wave: "triangle" }, { hz: noteOf(hue) * 2, at: 0.035, len: 0.08, peak: PEAK, wave: "triangle" }];
}

/** One soft tick when someone says something at a card. */
export function sayCue(hue: number | null): Tone[] {
  return [{ hz: noteOf(hue) * 2, at: 0, len: 0.05, peak: PEAK * 0.5, wave: "sine" }];
}

// ---------------------------------------------------------------- on or off, on this device

const subs = new Set<() => void>();
let cached: boolean | null = null;

/** Whether sounds are on, on this device. Off when nothing was chosen or storage cannot be read. */
export function soundOn(): boolean {
  if (cached !== null) return cached;
  try { cached = globalThis.localStorage?.getItem(SOUND_STORE) === "on"; } catch { cached = false; }
  return cached;
}

/** Turn sounds on or off on this device. Turning them on plays one small hello, so you hear what you chose. */
export function setSoundOn(on: boolean): void {
  cached = on;
  try { if (on) globalThis.localStorage?.setItem(SOUND_STORE, "on"); else globalThis.localStorage?.removeItem(SOUND_STORE); } catch { /* kept for this visit only */ }
  for (const f of [...subs]) f();
  if (on) play(waveCue(null));
}

/** Follow the choice: call `f` when it changes. */
export function onSoundChange(f: () => void): () => void {
  subs.add(f);
  return () => { subs.delete(f); };
}

// ---------------------------------------------------------------- playing

let ctx: AudioContext | null = null;
let last = 0;
let idle: ReturnType<typeof setTimeout> | null = null;
/** How long the audio device stays open after the last cue before it is given back. */
const IDLE_MS = 5000;
/** The shortest gap between two cues, so a burst of reactions never becomes noise. */
const GAP_MS = 90;

/** Play a cue when sounds are on and the window shows. Silent where the page has no audio. */
export function cue(tones: readonly Tone[]): void {
  if (!soundOn()) return;
  play(tones);
}

function play(tones: readonly Tone[]): void {
  if (tones.length === 0) return;
  if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
  const now = Date.now();
  if (now - last < GAP_MS) return;
  last = now;
  const Ctx = typeof AudioContext === "undefined" ? undefined : AudioContext;
  if (!Ctx) return;
  try {
    ctx ??= new Ctx();
    if (ctx.state === "suspended") void ctx.resume().catch(() => {});
    const t0 = ctx.currentTime + 0.01;
    for (const t of tones) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = t.wave;
      osc.frequency.setValueAtTime(t.hz, t0 + t.at);
      if (t.to) osc.frequency.exponentialRampToValueAtTime(t.to, t0 + t.at + t.len);
      gain.gain.setValueAtTime(0, t0 + t.at);
      gain.gain.linearRampToValueAtTime(t.peak, t0 + t.at + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + t.at + t.len);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t0 + t.at);
      osc.stop(t0 + t.at + t.len + 0.02);
    }
    if (idle) clearTimeout(idle);
    idle = setTimeout(() => { idle = null; const c = ctx; ctx = null; void c?.close().catch(() => {}); }, IDLE_MS);
  } catch { /* no audio: the marks and words still say it */ }
}
