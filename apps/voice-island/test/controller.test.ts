import type { IslandMode } from "@mini/sdk";
import { describe, expect, it } from "vitest";
import { CLOSE_AFTER_SILENT_MS, CLOSE_AFTER_SPOKEN_MS, IslandController, SILENCE_MS, TAP_MS, type Platform } from "../src/controller";
import type { AgentLaunch, RunInfo } from "../src/core/handoff";
import { speechProviders } from "../src/core/providers";
import { DEFAULTS } from "../src/core/settings";
import type { VoiceSettings } from "../src/core/types";
import type { Clip, Recording } from "../src/platform/recorder";
import type { Tts } from "../src/platform/tts";
import type { RecognitionCtor, WebSession } from "../src/platform/webspeech";

const flush = async (n = 12) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
const OPENAI = [{ provider: "oa", kind: "openai", id: "gpt-5" }];

interface Over { settings?: Partial<VoiceSettings>; models?: unknown[]; webSpeech?: boolean; clip?: Partial<Clip>; transcribe?: () => Promise<string>; noRun?: boolean; tts?: boolean; startRecording?: () => Promise<Recording>; refuse?: string }

/** A controller on fakes: a clock moved by hand, a recorder, a transcriber, a Tts that records what it was asked, and a shell view that logs the modes it was asked for. */
function rig(over: Over = {}) {
  let now = 1_000;
  const log = { handOffs: [] as AgentLaunch[], spoken: [] as string[], recs: 0, cancelledRecs: 0, notes: [] as string[], modes: [] as IslandMode[], timers: [] as { ms: number; fn: () => void; live: boolean }[], webAborts: 0 };
  let runList: RunInfo[] = [];
  let ttsDone: (() => void) | undefined;
  let webResolve: ((r: { text: string }) => void) | undefined;
  let interim: ((t: string) => void) | undefined;
  let onLevel: ((v: number) => void) | undefined;
  let target: IslandMode = "rest";
  const settings: VoiceSettings = { ...DEFAULTS, ...over.settings };
  const tts: Tts = { speak(text, _o, done) { log.spoken.push(text); ttsDone = () => done("end"); }, cancel() {}, voices: () => [], onVoices: () => () => {} };
  const rec: Recording = { stop: async () => ({ mime: "audio/webm", audio: async () => "eA==", durationMs: 1500, peak: 0.2, ...over.clip }), cancel() { log.cancelledRecs++; } };
  const web: WebSession = { stop() {}, abort() { log.webAborts++; }, done: new Promise((r) => { webResolve = r as never; }) };
  const p: Platform = {
    settings: () => settings,
    now: () => now,
    sleep: async () => { now += 400; },
    after: (ms, fn) => { const t = { ms, fn, live: true }; log.timers.push(t); return () => { t.live = false; }; },
    navigatorLanguage: () => "en-US",
    speechProviders: async () => speechProviders((over.models ?? OPENAI) as never),
    webSpeech: over.webSpeech ? (class {} as unknown as RecognitionCtor) : null,
    canRecord: () => true,
    startRecording: over.startRecording ?? (async (o) => { log.recs++; onLevel = o.onLevel; return rec; }),
    startMeter: async (_d, l) => { onLevel = l; return { stop() {}, peak: () => 0 }; },
    startWebSpeech: (_c, o) => { interim = o.onInterim; return web; },
    transcribe: async () => (over.transcribe ? over.transcribe() : "  Open the parity inventory.  "),
    listRuns: async () => runList,
    handOff: (l) => { log.handOffs.push(l); if (!over.noRun) runList = [{ id: "run_1", status: "running", startedAt: now }, ...runList]; },
    notify: (t) => log.notes.push(t),
    tts: over.tts === false ? null : tts,
  };
  const ctl = new IslandController(p, {
    request: async (m) => { if (over.refuse) throw new Error(over.refuse); if (m !== target) { log.modes.push(m); target = m; } return null; },
    target: () => target,
  });
  return {
    ctl, log, settings,
    advance: (ms: number) => { now += ms; },
    finishSpeaking: () => ttsDone?.(),
    level: (v: number) => onLevel?.(v),
    web: { say: (t: string) => interim?.(t), end: (text: string) => webResolve?.({ text }) },
    faces: () => { const seen: string[] = []; ctl.subscribe(() => { if (seen[seen.length - 1] !== ctl.face) seen.push(ctl.face); }); return seen; },
    fire: (i = log.timers.length - 1) => { const t = log.timers[i]; if (t?.live) { t.live = false; t.fn(); } },
  };
}

describe("a session", () => {
  it("button: opens the bar, listens, hands to the Agent, says so, and folds away", async () => {
    const r = rig();
    const faces = r.faces();
    await r.ctl.start("button"); await flush();
    expect(r.log.modes).toEqual(["bar"]);
    expect(r.ctl.face).toBe("listening");
    r.ctl.done(); await flush(40);
    expect(r.log.handOffs).toEqual([{ app: "dev.mini.agent", view: "panel", slot: "sidebar-panel", params: { prompt: "Open the parity inventory.", send: true, source: "voice" } }]);
    expect(r.ctl.s).toMatchObject({ phase: "answering", heard: "Open the parity inventory.", agent: "running", replyKind: "confirm" });
    expect(r.log.spoken).toEqual(["Okay, asking the agent."]);
    expect(faces).toEqual(expect.arrayContaining(["listening", "thinking", "answering"]));
    r.finishSpeaking();
    const t = r.log.timers.at(-1)!;
    expect(t.ms).toBe(CLOSE_AFTER_SPOKEN_MS);
    r.fire();
    expect(r.ctl.face).toBe("off");
    expect(r.log.modes).toEqual(["bar", "rest"]);
  });

  it("without speech the words stay a little longer", async () => {
    const r = rig({ tts: false });
    await r.ctl.start("button"); await flush();
    r.ctl.done(); await flush(40);
    expect(r.ctl.face).toBe("answering");
    expect(r.log.timers.at(-1)!.ms).toBe(CLOSE_AFTER_SILENT_MS);
  });

  it("wake = tap: opens and waits, the orb starts the listening", async () => {
    const r = rig({ settings: { wake: "tap" } });
    await r.ctl.start("button"); await flush();
    expect(r.ctl.face).toBe("ready");
    expect(r.log.recs).toBe(0);
    r.ctl.orbClick(); await flush();
    expect(r.ctl.face).toBe("listening");
  });

  it("starting again while it is open acts like the orb (second press sends)", async () => {
    const r = rig();
    await r.ctl.start("button"); await flush();
    await r.ctl.start("button"); await flush(40);
    expect(r.log.handOffs).toHaveLength(1);
  });

  it("cannot open: nothing is recorded and the person is told", async () => {
    const r = rig({ refuse: "no room" });
    await r.ctl.start("button"); await flush();
    expect(r.ctl.face).toBe("off");
    expect(r.log.recs).toBe(0);
    expect(r.log.notes[0]).toContain("no room");
  });
});

describe("the shortcut", () => {
  it("a long press talks and sends on release", async () => {
    const r = rig();
    await r.ctl.press("shortcut"); await flush();
    expect(r.ctl.s).toMatchObject({ phase: "listening", mode: "hold" });
    r.advance(TAP_MS + 400); r.ctl.release(); await flush(40);
    expect(r.log.handOffs).toHaveLength(1);
  });

  it("a quick press keeps the microphone on; the next press sends", async () => {
    const r = rig();
    await r.ctl.press("shortcut"); await flush();
    r.advance(120); r.ctl.release();
    expect(r.ctl.s.mode).toBe("toggle");
    await r.ctl.press("shortcut"); await flush(40);
    expect(r.log.handOffs).toHaveLength(1);
  });

  it("letting go while the microphone is still starting is not lost", async () => {
    let open!: (r: Recording) => void;
    const r = rig({ startRecording: () => new Promise<Recording>((res) => { open = res; }) });
    const p = r.ctl.press("shortcut");
    await flush();
    r.advance(TAP_MS + 300); r.ctl.release();
    open({ stop: async () => ({ mime: "audio/webm", audio: async () => "eA==", durationMs: 1500, peak: 0.2 }), cancel() {} });
    await p; await flush(40);
    expect(r.log.handOffs).toHaveLength(1);
  });
});

describe("silence and the level", () => {
  it("sends after the person stops talking (toggle mode)", async () => {
    const r = rig();
    await r.ctl.start("button"); await flush();
    r.level(0.5); r.advance(500); r.level(0.4); // speech
    r.advance(SILENCE_MS - 100); r.level(0.02);
    expect(r.ctl.face).toBe("listening");
    r.advance(200); r.level(0.02); await flush(40);
    expect(r.log.handOffs).toHaveLength(1);
  });

  it("does not send on silence when the person never spoke, or when auto-send is off", async () => {
    const a = rig();
    await a.ctl.start("button"); await flush();
    a.advance(SILENCE_MS * 3); a.level(0);
    expect(a.ctl.face).toBe("listening");
    const b = rig({ settings: { autoSend: false } });
    await b.ctl.start("button"); await flush();
    b.level(0.6); b.advance(SILENCE_MS * 2); b.level(0);
    expect(b.ctl.face).toBe("listening");
  });
});

describe("mute", () => {
  it("throws the recording away and keeps the island open", async () => {
    const r = rig();
    await r.ctl.start("button"); await flush();
    r.ctl.toggleMute();
    expect(r.ctl.face).toBe("muted");
    expect(r.log.cancelledRecs).toBe(1);
    expect(r.log.handOffs).toHaveLength(0);
    r.ctl.toggleMute(); await flush();
    expect(r.ctl.face).toBe("listening");
  });

  it("pressing the shortcut while muted asks to be heard", async () => {
    const r = rig();
    await r.ctl.start("button"); await flush();
    r.ctl.toggleMute();
    await r.ctl.press("shortcut"); await flush();
    expect(r.ctl.s.muted).toBe(false);
    expect(r.ctl.face).toBe("listening");
  });
});

describe("errors", () => {
  it("nothing heard: an error face with a way back; Try again listens again", async () => {
    const r = rig({ clip: { peak: 0.001 } });
    await r.ctl.start("button"); await flush();
    r.ctl.done(); await flush(40);
    expect(r.ctl.face).toBe("error");
    expect(r.ctl.s.error?.kind).toBe("no_speech");
    r.ctl.retry(); await flush();
    expect(r.ctl.face).toBe("listening");
  });

  it("no voice model and no browser recognition: says what to set up", async () => {
    const r = rig({ models: [] });
    await r.ctl.start("button"); await flush();
    expect(r.ctl.face).toBe("error");
    expect(r.ctl.s.error?.kind).toBe("setup");
  });

  it("a microphone that is blocked is explained", async () => {
    const r = rig({ startRecording: async () => { throw Object.assign(new Error("x"), { name: "NotAllowedError" }); } });
    await r.ctl.start("button"); await flush();
    expect(r.ctl.s.error?.kind).toBe("mic_denied");
  });

  it("the Agent not starting a run is said, not hidden", async () => {
    const r = rig({ noRun: true });
    await r.ctl.start("button"); await flush();
    r.ctl.done(); await flush(80);
    expect(r.ctl.s.agent).toBe("unconfirmed");
    expect(r.log.spoken[0]).toContain("has not started");
  });
});

describe("browser recognition", () => {
  it("shows live words, then hands them over", async () => {
    const r = rig({ models: [], webSpeech: true });
    await r.ctl.start("button"); await flush();
    expect(r.ctl.s.engine).toBe("browser");
    r.web.say("open the");
    expect(r.ctl.s.interim).toBe("open the");
    r.ctl.done(); r.web.end("open the notes"); await flush(40);
    expect(r.log.handOffs[0]!.params.prompt).toBe("open the notes");
  });
});

describe("Esc, Done and the stage", () => {
  it("Done while idle ends; end() stops everything and folds to rest", async () => {
    const r = rig({ settings: { wake: "tap" } });
    await r.ctl.start("button"); await flush();
    r.ctl.done();
    expect(r.ctl.face).toBe("off");
    expect(r.log.modes.at(-1)).toBe("rest");
  });

  it("opens the stage and folds back", async () => {
    const r = rig();
    await r.ctl.start("button"); await flush();
    r.ctl.openStage(); await flush();
    r.ctl.closeStage(); await flush();
    expect(r.log.modes).toEqual(["bar", "stage", "bar"]);
  });

  it("a session stays open while the person keeps doing things", async () => {
    const r = rig();
    await r.ctl.start("button"); await flush();
    r.ctl.done(); await flush(40);
    r.finishSpeaking();
    r.ctl.orbClick(); // talking again before the fold-away timer fires
    r.fire();
    await flush();
    expect(r.ctl.face).not.toBe("off");
  });
});

describe("say (voiceisland.say.v1)", () => {
  it("opens the island, speaks, and folds away", async () => {
    const r = rig();
    const out = await r.ctl.say("Your build finished.");
    expect(out).toEqual({ spoken: true });
    expect(r.log.modes).toEqual(["bar"]);
    expect(r.log.spoken).toEqual(["Your build finished."]);
    r.finishSpeaking(); r.fire();
    expect(r.ctl.face).toBe("off");
  });
  it("does not talk over a recording, and ignores empty text", async () => {
    const r = rig();
    await r.ctl.start("button"); await flush();
    expect(await r.ctl.say("hello")).toEqual({ spoken: false, reason: "busy" });
    r.ctl.end();
    expect(await r.ctl.say("   ")).toEqual({ spoken: false, reason: "empty" });
  });
  it("respects Speak replies", async () => {
    const r = rig({ settings: { speakReplies: false } });
    expect(await r.ctl.say("hi there")).toEqual({ spoken: false, reason: "replies_off" });
    expect(r.ctl.face).toBe("answering");
  });
});
