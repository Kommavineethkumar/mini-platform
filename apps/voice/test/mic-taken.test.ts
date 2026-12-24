// What it can touch (Labs), round seventy-three: the person took Voice's microphone away on Mini's map. The shell stops the
// recording it holds for Voice and says so (`mic.error` with its words), and tells Voice `access.changed`. Voice throws away
// what it was hearing, never transcribes or sends it, and says why, with Allow Microphone, which only opens the Library. A put
// back clears that face without listening. A debrief that was recording is thrown away the same way.
import { describe, expect, it } from "vitest";
import { VoiceController, type Platform } from "../src/controller";
import { copyFor } from "../src/core/copy";
import { explainMic, isMicTaken, MIC_TAKEN } from "../src/core/errors";
import { speechProviders } from "../src/core/providers";
import { DEFAULTS } from "../src/core/settings";
import { DebriefSession, type DebriefPlatform } from "../src/session/debrief";
import type { Clip, Recording } from "../src/platform/recorder";
import type { Tts } from "../src/platform/tts";

/** The shell's own words when it stops a recording for a revoke (ui/shell state/mic.ts `MIC_TAKEN`). */
const SHELL_WORDS = "You took the microphone away from this app, so Mini stopped listening. Nothing it heard was kept.";
const flush = async (n = 16) => { for (let i = 0; i < n; i++) await Promise.resolve(); };

function rig(o: { stopRejects?: Error } = {}) {
  const log = { cancelled: 0, transcribed: 0, handOffs: 0, allow: 0 };
  const tts: Tts = { speak() {}, cancel() {}, voices: () => [], onVoices: () => () => {} };
  const rec: Recording = {
    stop: async () => { if (o.stopRejects) throw o.stopRejects; return { mime: "audio/webm", audio: async () => "eA==", durationMs: 1500, peak: 0.2 } as Clip; },
    cancel() { log.cancelled++; },
  };
  let opened: (() => void) | undefined;
  const p: Platform = {
    settings: () => DEFAULTS, now: () => 1_000, sleep: async () => {},
    after: () => () => {}, navigatorLanguage: () => "en-US",
    speechProviders: async () => speechProviders([{ provider: "oa", kind: "openai", id: "gpt-5" }] as never),
    webSpeech: null, canRecord: () => true,
    startRecording: async () => rec,
    startMeter: async () => null,
    startWebSpeech: () => { throw new Error("no"); },
    transcribe: async () => { log.transcribed++; return "Open the parity inventory."; },
    listRuns: async () => [], handOff: () => { log.handOffs++; },
    notify: () => {}, allowMic: () => { log.allow++; }, tts,
  };
  const slow = { ...p, startRecording: () => new Promise<Recording>((r) => { opened = () => { r(rec); }; }) };
  return { log, p, slow, open: () => opened?.() };
}

describe("Voice when its microphone is taken away", () => {
  it("reads the shell's words as the microphone taken away, fixed in the Library", () => {
    const e = Object.assign(new Error(SHELL_WORDS), { name: "NotAllowedError" });
    expect(isMicTaken(e)).toBe(true);
    expect(explainMic(e)).toBe(MIC_TAKEN);
    expect(MIC_TAKEN.kind).toBe("mic_grant");
    expect(copyFor({ ...stateOf(), error: MIC_TAKEN }, "error", "listen").action).toEqual({ id: "retry", label: "Allow microphone" });
    expect(isMicTaken(new Error("The microphone was stopped."))).toBe(false);
  });

  it("stops listening, throws the recording away and says why when told", async () => {
    const r = rig();
    const ctl = new VoiceController(r.p);
    await ctl.start("button");
    await flush();
    expect(ctl.s.phase).toBe("listening");
    ctl.micTaken();
    expect(ctl.s.phase).toBe("error");
    expect(ctl.s.error).toBe(MIC_TAKEN);
    expect(r.log.cancelled).toBeGreaterThan(0);
    await ctl.stop(); // a late Done sends nothing
    await flush();
    expect(r.log.transcribed).toBe(0);
    expect(r.log.handOffs).toBe(0);
    // Allow Microphone only opens the Library.
    ctl.retry();
    expect(r.log.allow).toBe(1);
    expect(ctl.s.phase).toBe("error");
  });

  it("says why when the shell's stop arrives first, instead of a transcription error", async () => {
    const r = rig({ stopRejects: Object.assign(new Error(SHELL_WORDS), { name: "NotAllowedError" }) });
    const ctl = new VoiceController(r.p);
    await ctl.start("button");
    await flush();
    await ctl.stop();
    await flush();
    expect(ctl.s.error).toBe(MIC_TAKEN);
    expect(r.log.transcribed).toBe(0);
    ctl.micTaken(); // the access word that follows changes nothing more
    expect(ctl.s.error).toBe(MIC_TAKEN);
  });

  it("lets go of a microphone that was still opening", async () => {
    const r = rig();
    const ctl = new VoiceController(r.slow);
    const started = ctl.start("button");
    await flush();
    ctl.micTaken();
    expect(ctl.s.error).toBe(MIC_TAKEN);
    r.open();
    await started;
    await flush();
    expect(ctl.s.phase).toBe("error");
    expect(r.log.cancelled).toBe(1);
  });

  it("leaves a closed session, and a reply being thought about, alone", async () => {
    const r = rig();
    const ctl = new VoiceController(r.p);
    ctl.micTaken();
    expect(ctl.s.phase).toBe("off");
    await ctl.start("button");
    await flush();
    ctl.s = { ...ctl.s, phase: "thinking" };
    ctl.micTaken();
    expect(ctl.s.phase).toBe("thinking");
  });

  it("goes back to ready on a put-back, without listening", async () => {
    const r = rig();
    const ctl = new VoiceController(r.p);
    await ctl.start("button");
    await flush();
    ctl.micTaken();
    ctl.micBack();
    expect(ctl.s.phase).toBe("ready");
    expect(ctl.s.error).toBeNull();
    // A put-back with any other face changes nothing.
    ctl.micBack();
    expect(ctl.s.phase).toBe("ready");
  });
});

describe("a debrief when the microphone is taken away", () => {
  const platform = (rec: Promise<Recording>): DebriefPlatform => ({
    now: () => 1, newId: () => "x", after: () => () => {}, canRecord: () => true,
    startRecording: () => rec, projects: async () => [], members: async () => [], createItem: async () => ({ id: "t" }),
  });
  const recording = (log: { cancelled: number }): Recording => ({ stop: async () => ({ mime: "audio/webm", audio: async () => "", durationMs: 10, peak: 0 }) as Clip, cancel() { log.cancelled++; } });

  it("throws the recording away and says why", async () => {
    const log = { cancelled: 0 };
    const s = new DebriefSession(platform(Promise.resolve(recording(log))));
    await s.start();
    expect(s.state.phase).toBe("capturing");
    s.micTaken();
    expect(s.state.phase).toBe("failed");
    // Round ninety-four: the debrief's own words, not the talk session's (test/access-taken.test.ts).
    expect(s.state.error?.kind).toBe("taken");
    expect(s.state.taken).toEqual({ stopped: true });
    expect(s.state.recordingSince).toBeNull();
    expect(log.cancelled).toBe(1);
    await s.stop(); // nothing left to stop
    expect(s.state.phase).toBe("failed");
  });

  it("lets go of a microphone still opening, and does nothing when not recording", async () => {
    const log = { cancelled: 0 };
    let give: (r: Recording) => void = () => {};
    const s = new DebriefSession(platform(new Promise<Recording>((r) => { give = r; })));
    s.micTaken();
    expect(s.state.phase).toBe("idle");
    s.micBack(); // round ninety-four: not recording, so only the banner was set; put it back before recording
    const started = s.start();
    s.micTaken();
    expect(s.state.phase).toBe("failed");
    give(recording(log));
    await started;
    expect(log.cancelled).toBe(1);
    expect(s.state.phase).toBe("failed");
  });
});

import { initial } from "../src/core/session";
function stateOf() { return initial(); }

describe("the session view hears access changes", () => {
  it("passes a lost microphone to the controller, and a put-back after it", async () => {
    const { bootSession } = await import("../src/session/boot");
    const r = rig();
    const heard: Record<string, (v: unknown) => void> = {};
    const fakeMini = {
      kv: { get: async () => undefined },
      on: (ev: string, cb: (v: unknown) => void) => { heard[ev] = cb; return () => {}; },
      handle: () => {},
      link: { provide: () => ({ signal() {}, publish() {}, update() {}, state() {}, close() {} }) },
      activities: { start: async () => ({}), update: async () => ({}), end: async () => ({}), onAction: () => () => {} },
    };
    const host = { platform: r.p, refreshAgent: async () => {} };
    const { ctl } = bootSession(fakeMini as never, host as never, { current: DEFAULTS });
    await ctl.start("button");
    await flush();
    expect(ctl.s.phase).toBe("listening");
    heard.access?.({ lost: ["net.fetch"], back: [] });
    expect(ctl.s.phase).toBe("listening");
    heard.access?.({ lost: ["device.microphone"], back: [] });
    expect(ctl.s.error).toBe(MIC_TAKEN);
    heard.access?.({ lost: [], back: ["device.microphone"] });
    expect(ctl.s.phase).toBe("ready");
  });
});
