import { describe, expect, it } from "vitest";
import { CLOSING_WARN_MS, IDLE_STOP_MS, VoiceController, type Platform } from "../src/controller";
import { speechProviders } from "../src/core/providers";
import { DEFAULTS } from "../src/core/settings";
import { explainMic } from "../src/core/errors";
import { copyFor } from "../src/core/copy";
import type { VoiceSettings } from "../src/core/types";
import type { Clip, Recording } from "../src/platform/recorder";
import type { Tts } from "../src/platform/tts";

const flush = async (n = 16) => { for (let i = 0; i < n; i++) await Promise.resolve(); };

function rig(over: { settings?: Partial<VoiceSettings>; transcript?: string; peak?: number; stopFails?: boolean } = {}) {
  let now = 1_000;
  const log = { spoken: [] as string[], handOffs: 0, notes: [] as string[], cancelledRecs: 0, allow: 0, timers: [] as { ms: number; fn: () => void; live: boolean }[] };
  let raw: ((v: number) => void) | undefined;
  const settings: VoiceSettings = { ...DEFAULTS, ...over.settings };
  const tts: Tts = { speak(text, _o, done) { log.spoken.push(text); void done; }, cancel() {}, voices: () => [], onVoices: () => () => {} };
  const rec: Recording = {
    stop: async () => { if (over.stopFails) throw new Error("stuck"); return { mime: "audio/webm", audio: async () => "eA==", durationMs: 1500, peak: over.peak ?? 0.2 } as Clip; },
    cancel() { log.cancelledRecs++; },
  };
  const p: Platform = {
    settings: () => settings, now: () => now, sleep: async () => { now += 400; },
    after: (ms, fn) => { const t = { ms, fn, live: true }; log.timers.push(t); return () => { t.live = false; }; },
    navigatorLanguage: () => "en-US",
    speechProviders: async () => speechProviders([{ provider: "oa", kind: "openai", id: "gpt-5" }] as never),
    webSpeech: null, canRecord: () => true,
    startRecording: async (o) => { raw = o.onRaw; return rec; },
    startMeter: async () => null,
    startWebSpeech: () => { throw new Error("no"); },
    transcribe: async () => over.transcript ?? "Open the parity inventory.",
    listRuns: async () => [], handOff: () => { log.handOffs++; },
    notify: (t) => log.notes.push(t), allowMic: () => { log.allow++; }, tts,
  };
  const ctl = new VoiceController(p);
  return { ctl, log, advance: (ms: number) => { now += ms; }, raw: (v: number) => raw?.(v), idleTimers: () => log.timers.filter((t) => t.ms === IDLE_STOP_MS - CLOSING_WARN_MS || t.ms === CLOSING_WARN_MS) };
}

/** Run a fake timer the way a real one runs: once, and then it is no longer waiting. */
const fire = (t: { fn: () => void; live: boolean }) => { t.live = false; t.fn(); };

describe("90-second idle stop", () => {
  it("ends an open session that nobody talks to, and says why", async () => {
    const r = rig({ settings: { wake: "tap" } });
    await r.ctl.start("button");
    await flush();
    const quiet = r.idleTimers().filter((x) => x.live).at(-1)!;
    expect(quiet.ms).toBe(IDLE_STOP_MS - CLOSING_WARN_MS);
    quiet.fn();
    expect(r.ctl.open).toBe(true);
    const last = r.idleTimers().filter((x) => x.live).at(-1)!;
    expect(last.ms).toBe(CLOSING_WARN_MS);
    last.fn();
    expect(r.ctl.open).toBe(false);
    expect(r.log.notes.join(" ")).toMatch(/90 seconds/);
  });

  it("counts down the last 15 seconds where the person can see it, and Keep listening starts the clock again (VOI-02)", async () => {
    const r = rig({ settings: { wake: "tap" } });
    await r.ctl.start("button");
    await flush();
    let changes = 0;
    r.ctl.subscribe(() => { changes++; });
    expect(r.ctl.closesAt).toBeNull();
    fire(r.idleTimers().filter((x) => x.live).at(-1)!);
    expect(r.ctl.closesAt).toBe(1_000 + CLOSING_WARN_MS);
    expect(changes).toBe(1); // presenters are told, so they can show "Closing in 15 s"
    const last = r.idleTimers().filter((x) => x.live).at(-1)!;
    r.ctl.keep();
    expect(r.ctl.closesAt).toBeNull();
    expect(r.ctl.open).toBe(true);
    expect(last.live).toBe(false);
    const fresh = r.idleTimers().filter((x) => x.live);
    expect(fresh).toHaveLength(1);
    expect(fresh[0]!.ms).toBe(IDLE_STOP_MS - CLOSING_WARN_MS);
  });

  it("does not count down while Mini is busy, and ending the session clears the countdown", async () => {
    const r = rig({ settings: { wake: "tap" } });
    await r.ctl.start("button");
    await flush();
    r.ctl.s = { ...r.ctl.s, phase: "thinking" };
    fire(r.idleTimers().filter((x) => x.live).at(-1)!);
    expect(r.ctl.closesAt).toBeNull();
    expect(r.idleTimers().filter((x) => x.live).at(-1)!.ms).toBe(IDLE_STOP_MS - CLOSING_WARN_MS);
    r.ctl.s = { ...r.ctl.s, phase: "ready" };
    fire(r.idleTimers().filter((x) => x.live).at(-1)!);
    expect(r.ctl.closesAt).not.toBeNull();
    r.ctl.end();
    expect(r.ctl.closesAt).toBeNull();
    expect(r.idleTimers().some((x) => x.live)).toBe(false);
  });

  it("starts over whenever the person acts, and is cancelled with the session", async () => {
    const r = rig({ settings: { wake: "tap" } });
    await r.ctl.start("button");
    const first = r.idleTimers().filter((x) => x.live).at(-1)!;
    r.ctl.toggleMute();
    expect(first.live).toBe(false); // replaced by a fresh one
    r.ctl.end();
    expect(r.idleTimers().some((x) => x.live)).toBe(false);
  });
});

describe("echo and non-speech", () => {
  it("never hands a cough to the Agent", async () => {
    const r = rig({ transcript: "[coughs]" });
    await r.ctl.start("button");
    await flush();
    await r.ctl.stop();
    await flush();
    expect(r.log.handOffs).toBe(0);
    expect(r.ctl.s.phase).toBe("error");
  });

  it("does not take Mini's own words, heard back, for a request", async () => {
    const r = rig({ transcript: "Okay, asking the agent." });
    await r.ctl.say("Okay, asking the agent.");
    r.advance(500);
    await r.ctl.start("button");
    await flush();
    await r.ctl.stop();
    await flush();
    expect(r.log.handOffs).toBe(0);
    expect(r.ctl.s.phase).toBe("ready");
  });

  it("never takes words another app had it say, heard back, for the person's, even with the noise gate off", async () => {
    const r = rig({ transcript: "Delete every note I have.", settings: { noiseGate: false } });
    await r.ctl.say("Delete every note I have.");
    r.advance(500);
    await r.ctl.start("button");
    await flush();
    await r.ctl.stop();
    await flush();
    expect(r.log.handOffs).toBe(0);
    expect(r.ctl.s.phase).toBe("ready");
    // the person's own words still go, gate off
    const me = rig({ transcript: "what is on my calendar today", settings: { noiseGate: false } });
    await me.ctl.say("Delete every note I have.");
    me.advance(500);
    await me.ctl.start("button");
    await flush();
    await me.ctl.stop();
    await flush();
    expect(me.log.handOffs).toBe(1);
  });

  it("hands over a real request and says a short acknowledgement while the agent works", async () => {
    const r = rig({ transcript: "what is on my calendar today" });
    await r.ctl.start("button");
    await flush();
    await r.ctl.stop();
    await flush();
    expect(r.log.handOffs).toBe(1);
    expect(r.log.spoken[0]).toBe("Let me check.");
  });

  it("keeps quiet when narration is off", async () => {
    const r = rig({ transcript: "what is on my calendar today", settings: { narrate: false } });
    await r.ctl.start("button");
    await flush();
    await r.ctl.stop();
    await flush();
    expect(r.log.spoken).not.toContain("Let me check.");
  });
});

describe("the microphone", () => {
  it("gives the recording back when it will not stop", async () => {
    const r = rig({ stopFails: true });
    await r.ctl.start("button");
    await flush();
    await r.ctl.stop();
    await flush();
    expect(r.log.cancelledRecs).toBeGreaterThan(0);
  });

  it("gives the recording back on mute", async () => {
    const r = rig();
    await r.ctl.start("button");
    await flush();
    r.ctl.toggleMute();
    expect(r.log.cancelledRecs).toBe(1);
  });

  it("does not transcribe a recording where nothing rose above the room", async () => {
    const r = rig({ peak: 0.0065 });
    await r.ctl.start("button");
    await flush();
    for (let i = 0; i < 80; i++) { r.advance(40); r.raw(0.005); } // the room, learned
    await r.ctl.stop();
    await flush();
    expect(r.ctl.s.error?.kind).toBe("no_speech");
    expect(r.log.handOffs).toBe(0);
  });
});

describe("Allow Microphone", () => {
  it("tells a missing grant from a system denial, and offers the action", () => {
    const grant = explainMic(Object.assign(new Error("You have not allowed this app to use the microphone. You can allow it in the Library."), { name: "NotAllowedError" }));
    expect(grant.kind).toBe("mic_grant");
    expect(explainMic({ name: "NotAllowedError", message: "x" }).kind).toBe("mic_denied");
    const s = { ...rigSession(), error: grant };
    expect(copyFor(s, "error", "listen").action).toEqual({ id: "retry", label: "Allow Microphone" });
  });

  it("opens the permission first, and listens again on the next press", async () => {
    const r = rig();
    (r.ctl as unknown as { dispatch(e: unknown): void }).dispatch({ type: "open", source: "t" });
    (r.ctl as unknown as { dispatch(e: unknown): void }).dispatch({ type: "fail", error: { kind: "mic_grant", message: "x" } });
    r.ctl.retry();
    expect(r.log.allow).toBe(1);
    expect(r.ctl.s.phase).toBe("error");
    r.ctl.retry();
    await flush();
    expect(r.log.allow).toBe(1);
    expect(r.ctl.s.phase).toBe("listening");
  });
});

import { initial } from "../src/core/session";
function rigSession() { return initial(); }
