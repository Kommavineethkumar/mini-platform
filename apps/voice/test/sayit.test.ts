// Say it, see it (Labs, labs.sayit), Voice's half: while the shell's command bar takes the words (`voice.sayit {on:true}`), what Voice
// hears is published as `heard` and goes nowhere else: no Agent hand-off, no headless ask, nothing said aloud. Off again (or the session
// closed), words go to the Agent exactly as before. The recogniser is whatever Voice already uses; nothing new is asked of it.
import { describe, expect, it } from "vitest";
import { parseSayIt } from "@mini/types/sayIt";
import { VoiceController, type Platform } from "../src/controller";
import { speechProviders } from "../src/core/providers";
import { DEFAULTS } from "../src/core/settings";
import type { VoiceSettings } from "../src/core/types";
import type { AgentLaunch } from "../src/core/handoff";
import type { Clip, Recording } from "../src/platform/recorder";
import type { RecognitionCtor } from "../src/platform/webspeech";

const flush = async (n = 24) => { for (let i = 0; i < n; i++) await Promise.resolve(); };

function rig(o: { engine: "browser" | "server"; transcript: string; headless?: boolean }) {
  let now = 10_000;
  const launches: AgentLaunch[] = [];
  const asked: string[] = [];
  const spoken: string[] = [];
  let transcribed = 0;
  let interim: ((t: string) => void) | undefined;
  let finish: ((r: { text: string }) => void) | undefined;
  const settings: VoiceSettings = { ...DEFAULTS, provider: o.engine === "browser" ? "browser" : "", narrate: true, speakReplies: true };
  const rec: Recording = { stop: async () => ({ mime: "audio/webm", audio: async () => "eA==", durationMs: 1500, peak: 0.3 }) as Clip, cancel() {} };
  const p: Platform = {
    settings: () => settings, now: () => now, sleep: async () => { now += 400; },
    after: () => () => {},
    navigatorLanguage: () => "en-US",
    speechProviders: async () => (o.engine === "server" ? speechProviders([{ provider: "oa", kind: "openai", id: "gpt-5" }] as never) : []),
    webSpeech: (o.engine === "browser" ? (function Fake() {}) as unknown as RecognitionCtor : null),
    canRecord: () => true,
    startRecording: async () => rec,
    startMeter: async () => null,
    startWebSpeech: (_c, w) => {
      interim = w.onInterim;
      return { stop: () => finish?.({ text: o.transcript }), abort() {}, done: new Promise((r) => { finish = r; }) };
    },
    transcribe: async () => { transcribed++; return o.transcript; },
    listRuns: async () => launches.map((_, i) => ({ id: `r${i}`, status: "running", startedAt: i })),
    handOff: (l) => { launches.push(l); },
    notify: () => {},
    tts: { speak(text, _o, done) { spoken.push(text); done("end"); }, cancel() {}, voices: () => [], onVoices: () => () => {} },
    ...(o.headless ? {
      bots: async () => [], target: async () => "", getRun: async () => ({ status: "done", text: "ok" }),
      ask: async (prompt: string) => { asked.push(prompt); return { status: "done", text: "Done." }; },
    } : {}),
  };
  const ctl = new VoiceController(p);
  return { ctl, launches, asked, spoken, transcribed: () => transcribed, hear: (text: string) => interim?.(text) };
}

describe("parseSayIt", () => {
  it("takes {on: boolean} and nothing else", () => {
    expect(parseSayIt({ on: true })).toEqual({ on: true });
    expect(parseSayIt({ on: false })).toEqual({ on: false });
    expect(parseSayIt({ on: "yes" })).toBeNull();
    expect(parseSayIt({ on: true, recorded: true })).toEqual({ on: true, recorded: true });
    expect(parseSayIt({ on: true, recorded: "yes" })).toEqual({ on: true });
    expect(parseSayIt(null)).toBeNull();
    expect(parseSayIt([true])).toBeNull();
  });
});

describe("Say it, see it in Voice", () => {
  it("keeps the words for the bar: published as heard, live words on the way, nothing to the Agent and nothing said", async () => {
    const r = rig({ engine: "browser", transcript: "open notes beside browser", headless: true });
    r.ctl.setSayIt(true);
    await r.ctl.start("sayit");
    await flush();
    expect(r.ctl.s.phase).toBe("listening");
    r.hear("open notes");
    expect(r.ctl.s.interim).toBe("open notes");
    r.ctl.done();
    await flush();
    expect(r.ctl.s.phase).toBe("ready");
    expect(r.ctl.s.heard).toBe("open notes beside browser");
    expect(r.launches).toEqual([]);
    expect(r.asked).toEqual([]);
    expect(r.spoken).toEqual([]);
    expect(r.ctl.open).toBe(true);
  });

  it("uses the recogniser Voice already uses: the server engine transcribes once, as always", async () => {
    const r = rig({ engine: "server", transcript: "start a 25 minute focus block" });
    r.ctl.setSayIt(true);
    await r.ctl.start("sayit");
    await flush();
    await r.ctl.stop();
    await flush();
    expect(r.transcribed()).toBe(1);
    expect(r.ctl.s.heard).toBe("start a 25 minute focus block");
    expect(r.launches).toEqual([]);
  });

  it("gives the words back to the Agent when the bar lets go", async () => {
    const r = rig({ engine: "browser", transcript: "what is on my calendar" });
    r.ctl.setSayIt(true);
    r.ctl.setSayIt(false);
    await r.ctl.start("button");
    await flush();
    r.ctl.done();
    await flush(60);
    expect(r.launches).toHaveLength(1);
  });

  it("forgets the bar when the session ends, so the next session sends as before", async () => {
    const r = rig({ engine: "browser", transcript: "what is on my calendar" });
    r.ctl.setSayIt(true);
    r.ctl.end();
    expect(r.ctl.sayItOn).toBe(false);
    await r.ctl.start("button");
    await flush();
    r.ctl.done();
    await flush(60);
    expect(r.launches).toHaveLength(1);
  });
});

describe("a talk in the menu bar window, Voice's half", () => {
  it("listens at once, whatever Voice does when it opens, and once is enough", async () => {
    const r = rig({ engine: "server", transcript: "what is on today" });
    r.ctl.setSayIt(true, true);
    await r.ctl.listen("menubar");
    await flush();
    expect(r.ctl.s.phase).toBe("listening");
    await r.ctl.listen("menubar");
    expect(r.ctl.s.phase).toBe("listening");
    await r.ctl.stop();
    await flush();
    expect(r.ctl.s.heard).toBe("what is on today");
    expect(r.launches).toEqual([]);
  });
  it("never uses the browser's recogniser for a recording made in another window", async () => {
    const r = rig({ engine: "browser", transcript: "x" });
    r.ctl.setSayIt(true, true);
    await r.ctl.listen("menubar");
    await flush();
    expect(r.ctl.s.phase).toBe("error");
    expect(r.ctl.s.error?.kind).toBe("setup");
  });
  it("is over with the session", async () => {
    const r = rig({ engine: "browser", transcript: "hello there" });
    r.ctl.setSayIt(true, true);
    r.ctl.end();
    await r.ctl.start("button");
    await flush();
    expect(r.ctl.s.phase).toBe("listening");
  });
});
