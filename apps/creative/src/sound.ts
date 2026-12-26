// Sound for live moments (Labs: Creative `labsSound`, off by default; docs/apps/creative.md "Sound for live moments").
//
// A small set of sounds for the moments of a live session: someone joins, a card lands, a reaction, votes shown, the
// session starts, a celebration. Nothing is downloaded or bundled: every sound is made on the spot with the browser's
// audio, from a handful of sine and triangle tones and a breath of noise, so the set is a few lines of maths, not files.
//
// What makes it Mini's own rather than a sound pack:
//   - The room plays in tune. Each kind of session has its own key and its own timbre (a brainstorm sparkles, a meeting
//     is soft felt, a build is wood, a review is glass), and every sound is drawn from that key's five-note scale, so
//     ten things happening at once still sound like one chord, never a clash.
//   - Everyone has a little motif. Who joins is heard as two notes picked from their presence colour, the same colour
//     their face and cursor have, so after a while you can tell by ear who came in. Their cards land on their note too.
//   - Sound sits where it happened: a card landing in the left lane is heard a little to the left.
//   - You hear the room, not yourself. What you do makes no sound; what other people and the room do does.
//   - A busy room gets calmer, not louder. A governor spaces each kind of sound, keeps a small budget for every few
//     seconds, folds a burst into one richer chord instead of a rattle, turns down as the room fills, and goes quiet for
//     card landings far apart in a very big room. A soft limiter sits at the end, so nothing ever peaks.
//
// The shared way for other streams to play a sound is `cue(moment, options)`. It does nothing while the switch is off,
// never builds an audio context until a sound is actually allowed, and calms bursts itself, so callers just call it at
// the moment and never throttle on their own. A part that has its own figure (Playful sessions' per-person notes) plays
// it with `playFigure(moment, tones)`, through the same switch, volume and calm: Creative has one sound layer.
import type { Kind } from "./model";

// ---------------------------------------------------------------- settings

/** Creative's own Labs switch, in its manifest (default off). */
export const SOUND_SETTING = "labsSound";
/** How loud, in Creative's settings: three plain steps, not a slider. */
export const VOLUME_SETTING = "labsSoundVolume";
export const VOLUME_STEPS = ["Quiet", "Medium", "Loud"] as const;
export type VolumeStep = (typeof VOLUME_STEPS)[number];
/** The master level of each step. Even Loud stays well under full scale: these are cues, not alerts. */
export const VOLUME_LEVEL: Record<VolumeStep, number> = { Quiet: 0.3, Medium: 0.55, Loud: 0.85 };
export const DEFAULT_VOLUME: VolumeStep = "Quiet";

/** The lab is on only when the setting is exactly `true`. */
export function soundLab(settings: unknown): boolean {
  return !!settings && typeof settings === "object" && (settings as Record<string, unknown>)[SOUND_SETTING] === true;
}
/** The volume step the settings name; Quiet when they name none or something else. */
export function volumeOf(settings: unknown): VolumeStep {
  const v = settings && typeof settings === "object" ? (settings as Record<string, unknown>)[VOLUME_SETTING] : undefined;
  return (VOLUME_STEPS as readonly unknown[]).includes(v) ? (v as VolumeStep) : DEFAULT_VOLUME;
}

// ---------------------------------------------------------------- moments

/**
 * The live moments that have a sound.
 *  - join: someone came into the session (their motif).
 *  - land: another person's card landed on the board.
 *  - react: a live reaction (pass `reaction`).
 *  - reveal: hidden things turned over together: votes shown, a writing round's cards, a private draft.
 *  - start: the session started.
 *  - celebrate: a moment the room earned: a session ending well, a goal reached.
 *  - hand: a hand went up (for whoever runs the session).
 *  - tick: one beat of a countdown's last seconds.
 *  - wave: someone waves or gives a high five (Playful sessions).
 *  - say: someone says something at a card (Playful sessions).
 */
export const MOMENTS = ["join", "land", "react", "reveal", "start", "celebrate", "hand", "tick", "wave", "say"] as const;
export type Moment = (typeof MOMENTS)[number];

export interface CueOptions {
  /** Where on the board it happened, 0 for the far left to 1 for the far right. Centre when absent. */
  lane?: number;
  /** Whose motif to play: a presence hue (0 to 7) or any whole number; a person's hue gives their own notes. */
  voice?: number;
  /** For `celebrate`: the voices of the people to weave into the chord (at most four are heard). */
  voices?: readonly number[];
  /** For `react`: the reaction's kind (agree, applause, love, laugh, unsure); others play like agree. */
  reaction?: string;
  /** This person did it. Nothing plays: you hear the room, not yourself. */
  mine?: boolean;
}

// ---------------------------------------------------------------- tuning

type Timbre = "spark" | "felt" | "wood" | "glass";
interface Key { root: number; scale: readonly number[]; timbre: Timbre }
const MAJOR_PENTA = [0, 2, 4, 7, 9] as const;
const MINOR_PENTA = [0, 3, 5, 7, 10] as const;
/** Each kind's key: a root note (MIDI number), its five-note scale and its timbre. */
export const KEYS: Record<Kind, Key> = {
  brainstorm: { root: 72, scale: MAJOR_PENTA, timbre: "spark" }, // C5, bright
  meeting: { root: 65, scale: MAJOR_PENTA, timbre: "felt" }, // F4, warm and low
  build: { root: 62, scale: MAJOR_PENTA, timbre: "wood" }, // D4, woody
  review: { root: 69, scale: MINOR_PENTA, timbre: "glass" }, // A4, glassy
};

/** The frequency of a scale step in a kind's key; steps past five climb into the next octave, negative ones fall. */
export function noteFor(kind: Kind, step: number): number {
  const { root, scale } = KEYS[kind];
  const n = scale.length;
  const s = Math.trunc(step);
  const octave = Math.floor(s / n);
  const degree = ((s % n) + n) % n;
  return 440 * 2 ** ((root + 12 * octave + (scale[degree] ?? 0) - 69) / 12);
}

/** A voice's home step in the scale: hues 0 to 7 map onto the five notes and the octave above. */
export function stepOfVoice(voice: number | undefined): number {
  if (voice === undefined || !Number.isFinite(voice)) return 0;
  const v = Math.abs(Math.trunc(voice));
  return v % 7;
}

type Figure = readonly (readonly [step: number, at: number])[];
const AGREE: Figure = [[0, 0]];
/** Each reaction's figure, as steps above the voice and their start times in seconds. */
export const REACTION_FIGURES: Record<string, Figure> = {
  agree: AGREE,
  applause: [[5, 0], [7, 0.045], [6, 0.09]],
  love: [[0, 0], [2, 0.09]],
  laugh: [[2, 0], [3, 0.07], [4, 0.14]],
  unsure: [[1, 0], [0, 0.12]],
};

// ---------------------------------------------------------------- the calm governor (pure)

export interface Admit { play: boolean; layers: number; gain: number }

/** The shortest gap between two sounds of one moment, by how full the room is. */
export const GAPS: Record<Moment, readonly [quiet: number, busy: number, crowded: number]> = {
  join: [700, 1500, 4000],
  land: [160, 600, 2500],
  react: [110, 350, 900],
  reveal: [2500, 2500, 2500],
  start: [4000, 4000, 4000],
  celebrate: [5000, 5000, 5000],
  hand: [1500, 3000, 5000],
  tick: [250, 250, 250],
  wave: [400, 1200, 3000],
  say: [250, 700, 2000],
};
/** A room is busy from this many people, crowded from the next. */
export const BUSY = 8;
export const CROWDED = 20;
/** At most this many sounds in any few seconds; the room's own big moments always pass. */
export const BUDGET = 6;
export const WINDOW_MS = 3000;
const ROOM_MOMENTS: ReadonlySet<Moment> = new Set(["reveal", "start", "celebrate"]);

/**
 * Decides whether a sound plays. Spaces each moment, keeps a budget per window, folds what it held back into the next
 * sound of the same moment as extra layers (a richer chord, never more notes in a row), and turns down as sounds crowd.
 */
export class Calm {
  private last = new Map<Moment, number>();
  private held = new Map<Moment, number>();
  private recent: number[] = [];

  admit(moment: Moment, now: number, people = 1): Admit {
    this.recent = this.recent.filter((t) => now - t < WINDOW_MS);
    const band = people >= CROWDED ? 2 : people >= BUSY ? 1 : 0;
    const gap = GAPS[moment][band];
    const last = this.last.get(moment);
    const room = ROOM_MOMENTS.has(moment);
    const spaced = last === undefined || now - last >= gap;
    const inBudget = room || this.recent.length < BUDGET;
    if (!spaced || !inBudget) {
      this.held.set(moment, (this.held.get(moment) ?? 0) + 1);
      return { play: false, layers: 0, gain: 0 };
    }
    const held = this.held.get(moment) ?? 0;
    this.held.set(moment, 0);
    this.last.set(moment, now);
    this.recent.push(now);
    // Turn down as the window fills and as the room grows, never below a third.
    const gain = Math.max(0.35, Math.min(1, 1 / Math.sqrt(1 + (this.recent.length - 1) / 2) / (band === 0 ? 1 : band === 1 ? 1.25 : 1.6)));
    return { play: true, layers: 1 + Math.min(2, held), gain };
  }
}

// ---------------------------------------------------------------- the engine

interface Env { on: boolean; volume: VolumeStep; kind: Kind; people: number }
const env: Env = { on: false, volume: DEFAULT_VOLUME, kind: "brainstorm", people: 1 };
const watchers = new Set<() => void>();
let calm = new Calm();
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let voices = 0;
/** The most tones sounding at once. */
export const MAX_VOICES = 14;

type AudioFactory = () => AudioContext | null;
const defaultFactory: AudioFactory = () => {
  const C = (globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext
    ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  try { return C ? new C({ latencyHint: "interactive" }) : null; } catch { return null; }
};
let factory: AudioFactory = defaultFactory;

/** For tests: how an audio context is made, or the browser's own when absent. Drops the current one. */
export function setAudioFactory(next?: AudioFactory): void {
  factory = next ?? defaultFactory;
  void ctx?.close?.().catch?.(() => undefined);
  ctx = null; master = null; voices = 0; calm = new Calm();
}

/** Sets what the engine follows: the switch, the volume, the session's kind and how many people are in it. */
export function configureSound(next: Partial<Env>): void {
  const was = env.on;
  Object.assign(env, next);
  if (env.on !== was) for (const f of [...watchers]) f();
  if (master && ctx) master.gain.setTargetAtTime(env.on ? VOLUME_LEVEL[env.volume] : 0, ctx.currentTime, 0.05);
  // Off lets the audio go entirely, so nothing keeps running while the switch is off.
  if (!env.on && ctx) { void ctx.close?.().catch?.(() => undefined); ctx = null; master = null; voices = 0; }
}

/** Whether a sound may play at all right now. */
function audible(): boolean {
  if (!env.on) return false;
  if (typeof document !== "undefined" && document.hidden) return false;
  return true;
}

function audio(): AudioContext | null {
  if (ctx) return ctx;
  const c = factory();
  if (!c) return null;
  const out = c.createGain();
  out.gain.value = VOLUME_LEVEL[env.volume];
  // A gentle limiter: a busy moment is evened out, never clipped.
  const limit = c.createDynamicsCompressor();
  limit.threshold.value = -18; limit.knee.value = 12; limit.ratio.value = 6; limit.attack.value = 0.004; limit.release.value = 0.25;
  out.connect(limit).connect(c.destination);
  ctx = c; master = out;
  return c;
}

/**
 * Wakes the audio after a press when the switch is on. Browsers keep audio asleep until someone presses something;
 * the session calls this on the first press so the first cue after it is heard.
 */
export function wakeSound(): void {
  if (!env.on) return;
  const c = audio();
  if (c && c.state === "suspended") void c.resume?.().catch?.(() => undefined);
}

interface Tone { freq: number; at: number; dur: number; level: number; pan: number; glide?: number; timbre: Timbre; attack?: number }

/** One tone with its envelope, in the kind's timbre. Partials are a few sines and a triangle; wood adds a tap of noise. */
function play(c: AudioContext, t: Tone): void {
  if (!master || voices >= MAX_VOICES) return;
  const start = c.currentTime + 0.01 + t.at;
  const end = start + t.dur;
  const amp = c.createGain();
  const attack = t.attack ?? (t.timbre === "felt" ? 0.03 : 0.006);
  amp.gain.setValueAtTime(0.0001, start);
  amp.gain.exponentialRampToValueAtTime(Math.max(0.0002, t.level), start + attack);
  amp.gain.exponentialRampToValueAtTime(0.0001, end);
  const pan = typeof c.createStereoPanner === "function" ? c.createStereoPanner() : null;
  if (pan) { pan.pan.value = Math.max(-0.7, Math.min(0.7, t.pan)); amp.connect(pan).connect(master); } else amp.connect(master);
  // Felt is darkened; the others ring as they are.
  let into: AudioNode = amp;
  if (t.timbre === "felt") {
    const lp = c.createBiquadFilter();
    lp.type = "lowpass"; lp.frequency.value = 1800; lp.Q.value = 0.4;
    lp.connect(amp); into = lp;
  }
  const partials: readonly (readonly [ratio: number, level: number, type: OscillatorType])[] =
    t.timbre === "glass" ? [[1, 1, "sine"], [2.756, 0.22, "sine"], [5.404, 0.06, "sine"]]
      : t.timbre === "spark" ? [[1, 1, "triangle"], [2, 0.18, "sine"], [3, 0.05, "sine"]]
        : t.timbre === "wood" ? [[1, 1, "triangle"], [3.01, 0.08, "sine"]]
          : [[1, 1, "sine"], [2, 0.12, "sine"]];
  voices += 1;
  let left = partials.length;
  const done = () => { left -= 1; if (left === 0) { voices = Math.max(0, voices - 1); amp.disconnect(); pan?.disconnect(); } };
  for (const [ratio, level, type] of partials) {
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(t.freq * ratio * (t.glide ?? 1), start);
    if (t.glide) o.frequency.exponentialRampToValueAtTime(t.freq * ratio, start + Math.min(0.12, t.dur / 2));
    g.gain.value = level;
    o.connect(g).connect(into);
    o.onended = () => { o.disconnect(); g.disconnect(); done(); };
    o.start(start);
    o.stop(end + 0.02);
  }
  // Wood: a short tap of filtered noise on the attack, like a card set down on a table.
  if (t.timbre === "wood" && typeof c.createBuffer === "function") {
    const len = Math.max(1, Math.floor(c.sampleRate * 0.03));
    const buf = c.createBuffer(1, len, c.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2;
    const n = c.createBufferSource();
    const bp = c.createBiquadFilter();
    const ng = c.createGain();
    bp.type = "bandpass"; bp.frequency.value = Math.min(4000, t.freq * 4); bp.Q.value = 1.2;
    ng.gain.value = t.level * 0.6;
    n.buffer = buf;
    n.connect(bp).connect(ng).connect(amp);
    n.onended = () => { n.disconnect(); bp.disconnect(); ng.disconnect(); };
    n.start(start);
  }
}

/** The tones a moment is made of, in the current key. Pure, so tests can read them. */
export function tonesFor(moment: Moment, kind: Kind, opts: CueOptions = {}, layers = 1): Tone[] {
  const { timbre } = KEYS[kind];
  const pan = opts.lane === undefined || !Number.isFinite(opts.lane) ? 0 : (Math.max(0, Math.min(1, opts.lane)) - 0.5) * 1.2;
  const home = stepOfVoice(opts.voice);
  const tone = (step: number, at: number, dur: number, level: number, extra: Partial<Tone> = {}): Tone =>
    ({ freq: noteFor(kind, step), at, dur, level, pan, timbre, ...extra });
  // Extra layers stack the same figure a third and a fifth above, quieter: a burst becomes a chord.
  const stack = (base: Tone[]): Tone[] => {
    const out = [...base];
    for (let l = 1; l < layers; l++) for (const b of base) out.push({ ...b, freq: b.freq * (l === 1 ? 1.26 : 1.5), level: b.level * 0.55, at: b.at + 0.015 * l });
    return out;
  };
  switch (moment) {
    case "join":
      // Their motif: their note, then a step above it, rising like a hello.
      return stack([tone(home, 0, 0.32, 0.16), tone(home + 2, 0.09, 0.42, 0.13)]);
    case "land":
      // One short note on the writer's own step, a little lower, panned to its lane.
      return stack([tone(home - 3, 0, timbre === "felt" ? 0.28 : 0.2, 0.1)]);
    case "react": {
      const figure = REACTION_FIGURES[opts.reaction ?? "agree"] ?? AGREE;
      return stack(figure.map(([s, at]) => tone(home + s + 2, at, 0.16, 0.075, opts.reaction === "unsure" ? { glide: 1.03 } : {})));
    }
    case "reveal":
      // A climb through the scale, quick and light, ending on a held note an octave up.
      return [0, 1, 2, 3, 4].map((s, i) => tone(s + 2, i * 0.055, i === 4 ? 0.7 : 0.22, i === 4 ? 0.12 : 0.08, { pan: (i - 2) * 0.2 }));
    case "start":
      // The room opens: root and fifth low, then the third and the octave.
      return [tone(-5, 0, 1.1, 0.12, { attack: 0.06 }), tone(-2, 0, 1.1, 0.08, { attack: 0.06 }), tone(2, 0.14, 0.7, 0.09), tone(5, 0.26, 0.9, 0.08)];
    case "celebrate": {
      // A bloom of the room's own motifs: each person's note, a little apart, over a low root.
      const people = (opts.voices && opts.voices.length > 0 ? opts.voices : [opts.voice ?? 0, 2, 4]).slice(0, 4);
      return [tone(-5, 0, 1.6, 0.1, { attack: 0.12 }),
        ...people.map((v, i) => tone(stepOfVoice(v) + 3, 0.08 + i * 0.09, 1.2, 0.08, { attack: 0.02, pan: (i - (people.length - 1) / 2) * 0.35 }))];
    }
    case "hand":
      return [tone(7, 0, 0.5, 0.09)];
    case "tick":
      return [tone(5, 0, 0.06, 0.05)];
    case "wave":
      // A small hello: their note, then up a step.
      return [tone(home + 1, 0, 0.14, 0.1), tone(home + 3, 0.1, 0.2, 0.09)];
    case "say":
      return [tone(home + 5, 0, 0.06, 0.05)];
  }
}

/**
 * Plays a live moment, if the switch is on and the room is calm enough. The shared way for every Creative stream to make
 * a sound: call it when the moment happens; it does nothing when off, and spaces and merges bursts itself.
 * Returns whether it played (for tests).
 */
export function cue(moment: Moment, opts: CueOptions = {}): boolean {
  if (opts.mine || !audible()) return false;
  const verdict = calm.admit(moment, Date.now(), env.people);
  if (!verdict.play) return false;
  const c = audio();
  if (!c) return false;
  // Audio still asleep (nobody has pressed anything yet): try to wake it, and let this one go rather than play it late.
  if (c.state === "suspended") { void c.resume?.().catch?.(() => undefined); return false; }
  for (const t of tonesFor(moment, env.kind, opts, verdict.layers)) play(c, { ...t, level: t.level * verdict.gain });
  return true;
}

/** Follow the switch: `f` runs when sound turns on or off. Returns the way to stop following. */
export function onSoundState(f: () => void): () => void {
  watchers.add(f);
  return () => { watchers.delete(f); };
}

/**
 * A ready-made figure from another part of Creative (Playful sessions' notes, playSound.ts), in its own pitches: `hz`
 * Hertz from `at` for `len` seconds, at most `peak` loud, with an optional bend to `to`.
 */
export interface FigureTone { hz: number; at: number; len: number; peak: number; to?: number }
/** Playful sessions wrote its notes for a quiet room straight to the speakers; this lifts them to the engine's levels. */
const FIGURE_LEVEL = 3.2;
/** Its notes are written around C5; this many semitones from there is the session's own key. */
const FIGURE_HOME = 72;

/** A figure's tones as the engine plays them: moved into the session's key, in its timbre. Pure, for tests. */
export function figureTones(tones: readonly FigureTone[], kind: Kind, lane?: number): Tone[] {
  const { root, timbre } = KEYS[kind];
  const shift = 2 ** ((root - FIGURE_HOME) / 12);
  const pan = lane === undefined || !Number.isFinite(lane) ? 0 : (Math.max(0, Math.min(1, lane)) - 0.5) * 1.2;
  return tones.map((t) => ({
    freq: (t.to ?? t.hz) * shift, at: t.at, dur: t.len, level: t.peak * FIGURE_LEVEL, pan, timbre,
    ...(t.to ? { glide: t.hz / t.to } : {}),
  }));
}

/**
 * Plays a ready-made figure for a moment through the same switch, volume, calm and limiter as `cue`. `preview` is the
 * hello when someone turns sound on: it skips the calm and is heard even while the audio is still waking.
 */
export function playFigure(moment: Moment, tones: readonly FigureTone[], opts: { lane?: number; mine?: boolean; preview?: boolean } = {}): boolean {
  if (tones.length === 0 || (opts.mine && !opts.preview) || !audible()) return false;
  const verdict = opts.preview ? { play: true, layers: 1, gain: 1 } : calm.admit(moment, Date.now(), env.people);
  if (!verdict.play) return false;
  const c = audio();
  if (!c) return false;
  if (c.state === "suspended") { void c.resume?.().catch?.(() => undefined); if (!opts.preview) return false; }
  for (const t of figureTones(tones, env.kind, opts.lane)) play(c, { ...t, level: t.level * verdict.gain });
  return true;
}

/** What the engine is following now (for tests and the session's own row). */
export function soundState(): Readonly<Env> { return { ...env }; }
