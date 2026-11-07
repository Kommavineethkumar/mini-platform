import { describe, expect, it } from "vitest";
import { VoiceController, TAP_MS, type Platform } from "../src/controller";
import type { AgentLaunch, RunInfo } from "../src/core/handoff";
import { speechProviders } from "../src/core/providers";
import { DEFAULTS } from "../src/core/settings";
import type { VoiceSettings } from "../src/core/types";
import type { Clip, Recording } from "../src/platform/recorder";
import type { Tts } from "../src/platform/tts";
import type { RecognitionCtor, WebSession } from "../src/platform/webspeech";

const flush = async (n = 8) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
const OPENAI = [{ provider: "oa", kind: "openai", id: "gpt-5" }];

/** A controller on fakes: a clock we move by hand, a recorder, a transcriber, a Tts that records what it was asked to say. */
function rig(over: { settings?: Partial<VoiceSettings>; models?: unknown[]; webSpeech?: boolean; clip?: Partial<Clip>; transcribe?: () => Promise<string>; runs?: () => Promise<RunInfo[]>; noRun?: boolean; tts?: boolean; startRecording?: () => Promise<Recording> } = {}) {
  let now = 1_000;
  const log = { handOffs: [] as AgentLaunch[], spoken: [] as string[], cancelledRecs: 0, transcribed: [] as { language?: string; provider?: string }[], ttsCancels: 0, webAborts: 0 };
  let runList: RunInfo[] = [];
  let ttsDone: (() => void) | undefined;
  let webResolve: ((r: { text: string; error?: never }) => void) | undefined;
  let interim: ((t: string) => void) | undefined;
  const settings: VoiceSettings = { ...DEFAULTS, ...over.settings };
  const tts: Tts = {
    speak(text, _o, done) { log.spoken.push(text); ttsDone = () => done("end"); },
    cancel() { log.ttsCancels++; },
    voices: () => [],
    onVoices: () => () => {},
  };
  const rec: Recording = { stop: async () => ({ mime: "audio/webm", audio: async () => "eA==", durationMs: 1500, peak: 0.2, ...over.clip }), cancel() { log.cancelledRecs++; } };
  const web: WebSession = { stop() {}, abort() { log.webAborts++; }, done: new Promise((r) => { webResolve = r as never; }) };
  const p: Platform = {
    settings: () => settings,
    now: () => now,
    sleep: async () => { now += 400; },
    navigatorLanguage: () => "en-US",
    speechProviders: async () => speechProviders((over.models ?? OPENAI) as never),
    webSpeech: over.webSpeech ? (class {} as unknown as RecognitionCtor) : null,
    canRecord: () => true,
    startRecording: over.startRecording ?? (async () => rec),
    startMeter: async () => ({ stop() {}, peak: () => 0 }),
    startWebSpeech: (_c, o) => { interim = o.onInterim; return web; },
    transcribe: async (_clip, o) => { log.transcribed.push(o); return over.transcribe ? over.transcribe() : "  Open the parity inventory.  "; },
    listRuns: over.runs ?? (async () => runList),
    handOff: (l) => { log.handOffs.push(l); if (!over.noRun) runList = [{ id: "run_1", status: "running", startedAt: now }, ...runList]; },
    tts: over.tts === false ? null : tts,
  };
  const ctl = new VoiceController(p);
  return {
    ctl, log, settings,
    advance: (ms: number) => { now += ms; },
    setRuns: (r: RunInfo[]) => { runList = r; },
    finishSpeaking: () => ttsDone?.(),
    web: { say: (t: string) => interim?.(t), end: (text: string) => webResolve?.({ text }) },
    states: () => { const seen: string[] = []; ctl.subscribe(() => { if (seen[seen.length - 1] !== ctl.state) seen.push(ctl.state); }); return seen; },
  };
}

describe("tap to talk", () => {
  it("records, transcribes, hands to the Agent and confirms out loud", async () => {
    const r = rig();
    const states = r.states();
    r.ctl.press(); await flush();
    expect(r.ctl.state).toBe("listening");
    r.advance(100); r.ctl.release(); // quick press: keeps listening
    expect(r.ctl.snap.mode).toBe("toggle");
    r.ctl.press(); // second tap ends it
    await flush(30);
    expect(r.log.handOffs).toEqual([{ app: "dev.mini.agent", view: "panel", slot: "sidebar-panel", params: { prompt: "Open the parity inventory.", send: true, source: "voice" } }]);
    expect(r.ctl.snap.history[0]).toMatchObject({ text: "Open the parity inventory.", agent: "running" });
    expect(r.log.spoken).toEqual(["Okay, asking the agent."]);
    expect(states).toEqual(expect.arrayContaining(["listening", "transcribing", "sending", "idle", "speaking"]));
    expect(states.indexOf("transcribing")).toBeLessThan(states.indexOf("sending"));
    r.finishSpeaking();
    expect(r.ctl.state).toBe("idle");
  });

  it("keyboard Enter on the button toggles", async () => {
    const r = rig();
    r.ctl.toggleClick(); await flush();
    expect(r.ctl.snap).toMatchObject({ state: "listening", mode: "toggle" });
    r.ctl.toggleClick(); await flush(30);
    expect(r.log.handOffs).toHaveLength(1);
  });
});

describe("push to talk", () => {
  it("a long press sends on release", async () => {
    const r = rig();
    r.ctl.press(); await flush();
    r.advance(TAP_MS + 500); r.ctl.release();
    await flush(30);
    expect(r.log.handOffs).toHaveLength(1);
    expect(r.ctl.snap.history).toHaveLength(1);
  });

  it("releasing before the microphone is open still counts", async () => {
    const r = rig();
    r.ctl.press();
    r.advance(TAP_MS + 100);
    r.ctl.release(); // while still starting
    await flush(40);
    expect(r.log.handOffs).toHaveLength(1);
  });

  it("key repeat does not restart or stop", async () => {
    const r = rig();
    r.ctl.press(); await flush();
    r.ctl.press(); r.ctl.press(); // a held key repeating (hold mode ignores it)
    expect(r.ctl.snap.mode).toBe("hold");
    expect(r.ctl.state).toBe("listening");
  });
});

describe("provider choice and language", () => {
  it("passes the named provider and an explicit language, not the browser's", async () => {
    const r = rig({ models: [{ provider: "wh", kind: "openai_compatible", id: "whisper-1" }, ...OPENAI], settings: { provider: "wh", language: "de-DE" } });
    r.ctl.toggleClick(); await flush(); r.ctl.toggleClick(); await flush(30);
    expect(r.log.transcribed).toEqual([{ language: "de-DE", provider: "wh" }]);
    const auto = rig();
    auto.ctl.toggleClick(); await flush(); auto.ctl.toggleClick(); await flush(30);
    expect(auto.log.transcribed).toEqual([{ language: undefined, provider: undefined }]);
  });
});

describe("fallbacks and failures", () => {
  it("with no voice model and no Web Speech, shows the set-up state", async () => {
    const r = rig({ models: [] });
    await r.ctl.refreshChoice();
    expect(r.ctl.choice.engine).toBe("none");
    r.ctl.press(); await flush();
    expect(r.ctl.snap).toMatchObject({ state: "error", error: { kind: "setup" } });
    expect(r.ctl.snap.error!.message).toContain("Settings › Models");
  });

  it("with no voice model but Web Speech, listens with it and shows live words", async () => {
    const r = rig({ models: [], webSpeech: true });
    r.ctl.toggleClick(); await flush();
    expect(r.ctl.snap).toMatchObject({ state: "listening", engine: "browser" });
    r.web.say("open the parity");
    expect(r.ctl.snap.interim).toBe("open the parity");
    r.ctl.toggleClick(); await flush();
    expect(r.ctl.state).toBe("transcribing");
    r.web.end("open the parity inventory"); await flush(30);
    expect(r.log.handOffs[0]!.params.prompt).toBe("open the parity inventory");
    expect(r.log.transcribed).toEqual([]); // no model call
  });

  it("Web Speech ending by itself (the person went quiet) still sends", async () => {
    const r = rig({ models: [], webSpeech: true });
    r.ctl.toggleClick(); await flush();
    r.web.end("hello there"); await flush(30);
    expect(r.log.handOffs[0]!.params.prompt).toBe("hello there");
  });

  it("a model that disappeared between checking and sending becomes the set-up state", async () => {
    const r = rig({ transcribe: async () => { throw Object.assign(new Error("none"), { code: "not_found" }); } });
    r.ctl.toggleClick(); await flush(); r.ctl.toggleClick(); await flush(30);
    expect(r.ctl.snap.error!.kind).toBe("setup");
    expect(r.log.handOffs).toHaveLength(0);
  });

  it("provider errors are shown in plain words", async () => {
    const r = rig({ transcribe: async () => { throw Object.assign(new Error("Incorrect API key provided"), { code: "upstream_error" }); } });
    r.ctl.toggleClick(); await flush(); r.ctl.toggleClick(); await flush(30);
    expect(r.ctl.snap.error).toMatchObject({ kind: "transcribe" });
    expect(r.ctl.snap.error!.message).toContain("Incorrect API key provided");
  });

  it("does not call the provider for a silent or too-short recording", async () => {
    const silent = rig({ clip: { peak: 0.0001 } });
    silent.ctl.toggleClick(); await flush(); silent.ctl.toggleClick(); await flush(30);
    expect(silent.ctl.snap.error!.kind).toBe("no_speech");
    expect(silent.log.transcribed).toHaveLength(0);
    const short = rig({ clip: { durationMs: 120 } });
    short.ctl.toggleClick(); await flush(); short.ctl.toggleClick(); await flush(30);
    expect(short.ctl.snap.error!.kind).toBe("too_short");
  });

  it("an empty transcript is 'nothing heard', not a message to the Agent", async () => {
    const r = rig({ transcribe: async () => "  " });
    r.ctl.toggleClick(); await flush(); r.ctl.toggleClick(); await flush(30);
    expect(r.ctl.snap.error!.kind).toBe("no_speech");
    expect(r.log.handOffs).toHaveLength(0);
  });

  it("explains a blocked microphone and recovers with Try again", async () => {
    let fail = true;
    const r = rig({ startRecording: async () => { if (fail) throw Object.assign(new Error("denied"), { name: "NotAllowedError" }); return { stop: async () => ({ mime: "audio/webm", audio: async () => "eA==", durationMs: 1500, peak: 0.2 }), cancel() {} }; } });
    r.ctl.press(); await flush();
    expect(r.ctl.snap.error!.kind).toBe("mic_denied");
    fail = false;
    r.ctl.retry(); await flush();
    expect(r.ctl.state).toBe("listening");
  });

  it("a failed hand-off says so", async () => {
    const r = rig();
    (r.ctl as unknown as { p: Platform }).p.handOff = () => { throw new Error("The Agent app is not installed."); };
    r.ctl.toggleClick(); await flush(); r.ctl.toggleClick(); await flush(30);
    expect(r.ctl.snap.error).toMatchObject({ kind: "send" });
    expect(r.ctl.snap.error!.message).toContain("not installed");
  });
});

describe("cancel and barge-in", () => {
  it("cancel while listening discards the recording", async () => {
    const r = rig();
    r.ctl.toggleClick(); await flush();
    expect(r.ctl.cancel()).toBe(true);
    expect(r.ctl.state).toBe("idle");
    expect(r.log.cancelledRecs).toBe(1);
    expect(r.ctl.cancel()).toBe(false);
  });

  it("cancel while transcribing ignores the late answer", async () => {
    let finish!: (t: string) => void;
    const r = rig({ transcribe: () => new Promise<string>((res) => { finish = res; }) });
    r.ctl.toggleClick(); await flush(); r.ctl.toggleClick(); await flush(10);
    expect(r.ctl.state).toBe("transcribing");
    r.ctl.cancel();
    finish("too late"); await flush(30);
    expect(r.ctl.state).toBe("idle");
    expect(r.log.handOffs).toHaveLength(0);
  });

  it("talking while Voice speaks stops the speech and says so", async () => {
    const r = rig();
    expect(r.ctl.say("Here is a long answer.", "reply")).toEqual({ spoken: true });
    expect(r.ctl.state).toBe("speaking");
    r.ctl.press(); await flush();
    expect(r.ctl.snap).toMatchObject({ state: "listening", interrupted: true });
    expect(r.log.ttsCancels).toBeGreaterThan(0);
  });
});

describe("speaking", () => {
  it("respects the setting, the busy state and missing speech support", async () => {
    expect(rig({ settings: { speakReplies: false } }).ctl.say("hi", "reply")).toEqual({ spoken: false, reason: "replies_off" });
    expect(rig({ tts: false }).ctl.say("hi", "reply")).toEqual({ spoken: false, reason: "unsupported" });
    const r = rig();
    expect(r.ctl.say("   ", "reply").reason).toBe("empty");
    r.ctl.toggleClick(); await flush();
    expect(r.ctl.say("hi", "reply")).toEqual({ spoken: false, reason: "busy" });
    const off = rig({ settings: { speakReplies: false } });
    off.ctl.toggleClick(); await flush(); off.ctl.toggleClick(); await flush(30);
    expect(off.log.spoken).toEqual([]); // hand-off still happens, silently
    expect(off.log.handOffs).toHaveLength(1);
  });

  it("strips markdown before speaking and Stop speaking ends it", () => {
    const r = rig();
    r.ctl.say("**Saved.** See [Notes](https://x.test).", "reply");
    expect(r.log.spoken).toEqual(["Saved. See Notes."]);
    r.ctl.stopSpeaking();
    expect(r.ctl.state).toBe("idle");
    r.finishSpeaking(); // a late callback from the cancelled utterance changes nothing
    expect(r.ctl.state).toBe("idle");
  });
});

describe("following the Agent's run", () => {
  it("confirms out loud when the run finishes", async () => {
    const r = rig();
    r.ctl.toggleClick(); await flush(); r.ctl.toggleClick(); await flush(30);
    r.finishSpeaking(); // "Okay, asking the agent." is over
    expect(r.ctl.snap.history[0]!.agent).toBe("running");
    r.setRuns([{ id: "run_1", status: "waiting", startedAt: 1 }]); await flush(30);
    expect(r.log.spoken.at(-1)).toBe("The agent needs your approval.");
    r.finishSpeaking();
    r.setRuns([{ id: "run_1", status: "done", startedAt: 1 }]); await flush(60);
    expect(r.ctl.snap.history[0]!.agent).toBe("done");
    expect(r.log.spoken.at(-1)).toBe("The agent is done. Have a look at the panel.");
  });

  it("says so when the Agent did not start a run (instead of claiming it was sent)", async () => {
    const r = rig({ noRun: true });
    r.ctl.toggleClick(); await flush(); r.ctl.toggleClick(); await flush(80);
    expect(r.log.handOffs).toHaveLength(1);
    expect(r.ctl.snap.history[0]!.agent).toBe("unconfirmed");
    expect(r.log.spoken).toEqual(["I sent it, but the agent has not started yet."]);
  });

  it("works without the Agent's runs (nothing to follow, still hands off)", async () => {
    const r = rig({ runs: async () => { throw new Error("not available"); } });
    r.ctl.toggleClick(); await flush(); r.ctl.toggleClick(); await flush(30);
    expect(r.log.handOffs).toHaveLength(1);
    expect(r.ctl.snap.history[0]!.agent).toBe("unknown");
    expect(r.ctl.state === "speaking" || r.ctl.state === "idle").toBe(true);
  });
});
