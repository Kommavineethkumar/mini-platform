// Sound for live moments (Labs): the switch and volume, the tuning, the calm governor and the shared cue().
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BUDGET, BUSY, Calm, CROWDED, configureSound, cue, figureTones, KEYS, MOMENTS, noteFor, onSoundState, playFigure, setAudioFactory,
  soundLab, soundState, stepOfVoice, tonesFor, volumeOf, VOLUME_LEVEL, VOLUME_STEPS, WINDOW_MS,
} from "../src/sound";
import { KINDS } from "../src/model";

/** A pretend audio context that counts what is made, enough for the engine to run. */
function fakeAudio(state: AudioContextState = "running") {
  const made = { contexts: 0, oscillators: 0, resumed: 0, closed: 0 };
  const param = () => ({ value: 0, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn(), setTargetAtTime: vi.fn() });
  const node = () => ({ connect: (n: unknown) => n, disconnect: vi.fn() });
  const factory = () => {
    made.contexts += 1;
    return {
      state, currentTime: 0, sampleRate: 48_000, destination: node(),
      createGain: () => ({ ...node(), gain: param() }),
      createStereoPanner: () => ({ ...node(), pan: param() }),
      createBiquadFilter: () => ({ ...node(), type: "", frequency: param(), Q: param() }),
      createDynamicsCompressor: () => ({ ...node(), threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() }),
      createOscillator: () => { made.oscillators += 1; return { ...node(), type: "", frequency: param(), start: vi.fn(), stop: vi.fn(), onended: null }; },
      createBuffer: (_c: number, len: number) => ({ getChannelData: () => new Float32Array(len) }),
      createBufferSource: () => ({ ...node(), buffer: null, start: vi.fn(), onended: null }),
      resume: async () => { made.resumed += 1; },
      close: async () => { made.closed += 1; },
    } as unknown as AudioContext;
  };
  return { made, factory };
}

describe("the switch and the volume", () => {
  it("is on only when the setting is exactly true", () => {
    expect(soundLab({ labsSound: true })).toBe(true);
    expect(soundLab({ labsSound: "true" })).toBe(false);
    expect(soundLab({})).toBe(false);
    expect(soundLab(undefined)).toBe(false);
  });
  it("reads the volume as one of three plain steps, Quiet when unset or unknown", () => {
    expect(volumeOf({ labsSoundVolume: "Loud" })).toBe("Loud");
    expect(volumeOf({ labsSoundVolume: "loud" })).toBe("Quiet");
    expect(volumeOf(undefined)).toBe("Quiet");
    for (const v of VOLUME_STEPS) expect(VOLUME_LEVEL[v]).toBeLessThan(1);
    expect(VOLUME_LEVEL.Quiet).toBeLessThan(VOLUME_LEVEL.Medium);
    expect(VOLUME_LEVEL.Medium).toBeLessThan(VOLUME_LEVEL.Loud);
  });
});

describe("the room plays in tune", () => {
  it("draws every note from the kind's five-note scale, climbing an octave every five steps", () => {
    for (const kind of KINDS) {
      const root = noteFor(kind, 0);
      expect(noteFor(kind, 5)).toBeCloseTo(root * 2, 6);
      expect(noteFor(kind, -5)).toBeCloseTo(root / 2, 6);
      for (let s = -7; s < 12; s++) {
        const semis = Math.round(12 * Math.log2(noteFor(kind, s) / root));
        expect(KEYS[kind].scale).toContain(((semis % 12) + 12) % 12);
      }
    }
  });
  it("gives each kind its own key", () => {
    const roots = new Set(KINDS.map((k) => noteFor(k, 0)));
    expect(roots.size).toBe(KINDS.length);
  });
  it("gives each presence colour a steady home step", () => {
    expect(stepOfVoice(3)).toBe(stepOfVoice(3));
    expect(new Set([0, 1, 2, 3, 4, 5, 6, 7].map(stepOfVoice)).size).toBeGreaterThan(5);
    expect(stepOfVoice(undefined)).toBe(0);
    expect(stepOfVoice(Number.NaN)).toBe(0);
  });
  it("has a short, soft figure for every moment, never above a fifth of full scale", () => {
    for (const kind of KINDS) for (const m of MOMENTS) {
      const tones = tonesFor(m, kind, { voice: 2, lane: 0.2, reaction: "laugh" });
      expect(tones.length).toBeGreaterThan(0);
      for (const t of tones) {
        expect(t.level).toBeLessThanOrEqual(0.2);
        expect(t.at + t.dur).toBeLessThan(2);
        expect(Number.isFinite(t.freq) && t.freq > 60 && t.freq < 5000).toBe(true);
      }
    }
  });
  it("hears a card from its lane's side and a person by their colour", () => {
    const left = tonesFor("land", "build", { lane: 0, voice: 1 });
    const right = tonesFor("land", "build", { lane: 1, voice: 1 });
    expect(left[0]?.pan).toBeLessThan(0);
    expect(right[0]?.pan).toBeGreaterThan(0);
    expect(tonesFor("join", "brainstorm", { voice: 1 })[0]?.freq).not.toBe(tonesFor("join", "brainstorm", { voice: 4 })[0]?.freq);
  });
  it("turns a burst into a richer chord, not more notes in a row", () => {
    const one = tonesFor("react", "review", { reaction: "agree" }, 1);
    const three = tonesFor("react", "review", { reaction: "agree" }, 3);
    expect(three.length).toBe(one.length * 3);
    expect(Math.max(...three.map((t) => t.at))).toBeLessThan(0.05);
  });
});

describe("a busy room gets calmer, not louder", () => {
  it("spaces each moment and folds what it held back into the next one", () => {
    const calm = new Calm();
    expect(calm.admit("land", 0).play).toBe(true);
    expect(calm.admit("land", 50).play).toBe(false);
    expect(calm.admit("land", 100).play).toBe(false);
    const next = calm.admit("land", 400);
    expect(next.play).toBe(true);
    expect(next.layers).toBe(3);
    expect(calm.admit("land", 800).layers).toBe(1);
  });
  it("keeps a budget for every few seconds, but always lets the room's big moments through", () => {
    const calm = new Calm();
    let played = 0;
    for (let i = 0; i < 40; i++) if (calm.admit(i % 2 ? "react" : "land", i * 200).play) played += 1;
    expect(played).toBeLessThanOrEqual(Math.ceil((40 * 200) / WINDOW_MS) * BUDGET);
    expect(calm.admit("reveal", 8_100).play).toBe(true);
  });
  it("spaces sounds further apart, and plays them softer, as the room fills", () => {
    const count = (people: number) => {
      const calm = new Calm();
      let n = 0;
      for (let t = 0; t < 10_000; t += 100) if (calm.admit("land", t, people).play) n += 1;
      return n;
    };
    expect(count(3)).toBeGreaterThan(count(BUSY));
    expect(count(BUSY)).toBeGreaterThan(count(CROWDED));
    expect(count(CROWDED)).toBeLessThanOrEqual(4);
    expect(new Calm().admit("join", 0, CROWDED).gain).toBeLessThan(new Calm().admit("join", 0, 2).gain);
  });
});

describe("cue", () => {
  let fake: ReturnType<typeof fakeAudio>;
  beforeEach(() => { fake = fakeAudio(); setAudioFactory(fake.factory); });
  afterEach(() => { configureSound({ on: false, people: 1 }); setAudioFactory(); });

  it("does nothing while the switch is off, and makes no audio at all", () => {
    configureSound({ on: false });
    for (const m of MOMENTS) expect(cue(m)).toBe(false);
    expect(fake.made.contexts).toBe(0);
  });
  it("plays when on, but never for what this person did", () => {
    configureSound({ on: true, volume: "Medium", kind: "review" });
    expect(cue("land", { mine: true })).toBe(false);
    expect(fake.made.contexts).toBe(0);
    expect(cue("join", { voice: 3 })).toBe(true);
    expect(fake.made.contexts).toBe(1);
    expect(fake.made.oscillators).toBeGreaterThan(0);
    expect(soundState()).toMatchObject({ on: true, volume: "Medium", kind: "review" });
  });
  it("lets audio go when the switch goes off", () => {
    configureSound({ on: true });
    cue("start");
    configureSound({ on: false });
    expect(fake.made.closed).toBe(1);
  });
  it("wakes sleeping audio and lets that one sound go rather than play it late", () => {
    fake = fakeAudio("suspended");
    setAudioFactory(fake.factory);
    configureSound({ on: true });
    expect(cue("start")).toBe(false);
    expect(fake.made.resumed).toBe(1);
    expect(fake.made.oscillators).toBe(0);
  });
});

describe("one sound layer for all of Creative", () => {
  let fake: ReturnType<typeof fakeAudio>;
  beforeEach(() => { fake = fakeAudio(); setAudioFactory(fake.factory); });
  afterEach(() => { configureSound({ on: false, people: 1, kind: "brainstorm" }); setAudioFactory(); });
  const hello = [{ hz: 523.25, at: 0, len: 0.12, peak: 0.04 }, { hz: 698.46, at: 0.1, len: 0.16, peak: 0.04 }];

  it("moves another part's figure into the session's key, keeping its bends", () => {
    const c5 = figureTones(hello, "brainstorm");
    expect(c5[0]?.freq).toBeCloseTo(523.25, 2);
    const d4 = figureTones(hello, "build");
    expect(d4[0]?.freq).toBeCloseTo(noteFor("build", 0), 1);
    expect(d4[0]?.timbre).toBe(KEYS.build.timbre);
    const bend = figureTones([{ hz: 600, at: 0, len: 0.2, peak: 0.04, to: 500 }], "brainstorm")[0];
    expect(bend?.freq).toBe(500);
    expect(bend?.glide).toBeCloseTo(1.2, 5);
    for (const t of c5) expect(t.level).toBeLessThanOrEqual(0.2);
  });
  it("plays a figure only with the switch on, and through the same calm as every other sound", () => {
    expect(playFigure("react", hello)).toBe(false);
    expect(fake.made.contexts).toBe(0);
    configureSound({ on: true });
    expect(playFigure("react", hello)).toBe(true);
    expect(playFigure("react", hello)).toBe(false);
    expect(playFigure("react", hello, { mine: true })).toBe(false);
  });
  it("lets the hello for turning sound on through, even while audio is still waking", () => {
    fake = fakeAudio("suspended");
    setAudioFactory(fake.factory);
    configureSound({ on: true });
    expect(playFigure("wave", hello)).toBe(false);
    expect(playFigure("wave", hello, { preview: true })).toBe(true);
    expect(fake.made.oscillators).toBeGreaterThan(0);
  });
  it("tells whoever follows the switch when it turns on or off, and only then", () => {
    const seen: boolean[] = [];
    const stop = onSoundState(() => seen.push(soundState().on));
    configureSound({ on: true });
    configureSound({ volume: "Loud" });
    configureSound({ on: false });
    stop();
    configureSound({ on: true });
    expect(seen).toEqual([true, false]);
  });
});
