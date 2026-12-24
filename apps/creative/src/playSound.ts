// Playful sessions' sounds (Labs, play.ts), played through Creative's one sound layer (sound.ts): off until someone turns
// on Settings > Labs > Sound for live moments, or More › Play sounds in a session, which is the same switch.
//
// Every person has a note of their own, taken from their colour in a five-note scale, so a room of reactions is a small
// tune rather than a pile of beeps: my Agree and Ben's Agree sound like two people. Each reaction kind plays its note its
// own way (a soft pluck, two quick taps, a warm rising pair, three bouncing notes, a falling bend), a combo climbs one step
// a press, a chorus is everyone's notes at once, and a group moment is everyone's notes rising one after another. A wave
// is a small hello, a high five two bright taps, a note at a card one soft tick.
//
// Calm on purpose: quiet tones under half a second. The engine spaces them, folds a burst into a chord, turns down as the
// room fills and plays nothing while the window is hidden. Synthesised, so there is no audio file to ship; silent, never
// an error, where there is no audio.
import { mini } from "@mini/sdk";
import type { LiveReactionLike } from "@mini/kit";
import { onDevice } from "./kept";
import { configureSound, onSoundState, playFigure, soundState, SOUND_SETTING, type Moment } from "./sound";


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

// ---------------------------------------------------------------- one switch, one engine

/** Turned on before Creative had one sound switch, this device kept its choice here; read once, then given to the switch. */
export const SOUND_STORE = "mini.creative.playSound";

/** Whether sounds are on: Creative's one sound switch (Labs: Sound for live moments), as the engine follows it. */
export function soundOn(): boolean {
  return soundState().on;
}

/**
 * Turn sounds on or off. This is the same switch as Settings > Labs > Sound for live moments, so the session's More row
 * and Settings never disagree. Turning them on plays one small hello, so you hear what you chose.
 */
export function setSoundOn(on: boolean): void {
  configureSound({ on });
  try { void mini.updateSettings({ [SOUND_SETTING]: on }).catch(() => undefined); } catch { /* outside Mini: this visit only */ }
  if (on) playFigure("wave", waveCue(null), { preview: true });
}

/** Follow the choice: call `f` when it changes. */
export function onSoundChange(f: () => void): () => void {
  return onSoundState(f);
}

/**
 * A device that chose Play sounds before there was one switch carries that choice over once, the first time a session
 * opens with the switch still off.
 */
export function carryOverDeviceChoice(on: boolean): void {
  try {
    // Kept with this device's other choices (kept.ts), which is this app's own storage inside Mini.
    if (onDevice.getItem(SOUND_STORE) !== "on") return;
    onDevice.removeItem(SOUND_STORE);
    if (!on) void mini.updateSettings({ [SOUND_SETTING]: true }).catch(() => undefined);
  } catch { /* nothing to carry */ }
}

/**
 * Play a cue for a moment, through Creative's sound engine (sound.ts): its switch, volume, calm in a busy room and soft
 * limiter, in the session's own key and timbre. Silent where there is no audio.
 */
export function cue(tones: readonly Tone[], moment: Moment = "react"): void {
  playFigure(moment, tones);
}
