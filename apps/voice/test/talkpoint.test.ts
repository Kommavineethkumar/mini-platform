// Talk and point (Labs, docs/superpowers/specs/2026-12-09-talk-and-point-design.md), Voice's half: the shell's marks for the sentence
// being spoken (`voice.marks`) go with the words, numbered in place where the browser's recognition gives timing and listed after them,
// with the regions' pictures attached, through the Agent panel hand-off (the headless ask takes no pictures). With no marks nothing changes.
import { describe, expect, it } from "vitest";
import { parseTalkMarks, type TalkMark } from "@mini/types/talkPoint";
import { VoiceController, type Platform } from "../src/controller";
import { agentLaunch, SAY, type AgentLaunch } from "../src/core/handoff";
import { speechProviders } from "../src/core/providers";
import { DEFAULTS } from "../src/core/settings";
import type { VoiceSettings } from "../src/core/types";
import type { Clip, Recording } from "../src/platform/recorder";
import type { RecognitionCtor } from "../src/platform/webspeech";

const flush = async (n = 24) => { for (let i = 0; i < n; i++) await Promise.resolve(); };

/** `engine: "browser"` recognises with interim words (timing to place marks by); `server` records and transcribes at the end. */
function rig(o: { engine: "browser" | "server"; transcript: string; headless?: boolean }) {
  let now = 10_000;
  const launches: AgentLaunch[] = [];
  const asked: string[] = [];
  const spoken: string[] = [];
  let interim: ((t: string) => void) | undefined;
  let finish: ((r: { text: string }) => void) | undefined;
  const settings: VoiceSettings = { ...DEFAULTS, provider: o.engine === "browser" ? "browser" : "", narrate: false };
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
    transcribe: async () => o.transcript,
    // The Agent starts a run for each message it takes, so Voice can say it went.
    listRuns: async () => launches.map((_, i) => ({ id: `r${i}`, status: "running", startedAt: i })),
    handOff: (l) => { launches.push(l); },
    notify: () => {},
    tts: { speak(text, _o, done) { spoken.push(text); void done; }, cancel() {}, voices: () => [], onVoices: () => () => {} },
    ...(o.headless ? {
      bots: async () => [], target: async () => "", getRun: async () => ({ status: "done", text: "ok" }),
      ask: async (prompt: string) => { asked.push(prompt); return { status: "done", text: "Done." }; },
    } : {}),
  };
  const ctl = new VoiceController(p);
  return {
    ctl, launches, asked, spoken,
    at: (ms: number) => { now = 10_000 + ms; },
    hear: (ms: number, text: string) => { now = 10_000 + ms; interim?.(text); },
    now: () => now,
  };
}

const mark = (n: number, at: number, over: Partial<TalkMark> = {}): TalkMark => ({ n, kind: "pin", at, ms: 0, box: { x: 10, y: 20, w: 0, h: 0 }, on: "Notes", ...over });
const PIC = { mediaType: "image/png", data: "AAAA" };

describe("Talk and point in Voice", () => {
  it("sends the words with the marks in place, a Marks list and the pictures, through the panel even when the headless ask is there", async () => {
    const r = rig({ engine: "browser", transcript: "make this bigger and put that under it", headless: true });
    await r.ctl.start("button");
    await flush();
    expect(r.ctl.s.phase).toBe("listening");
    r.hear(300, "make");
    r.hear(700, "make this");
    r.ctl.setMarks(parseTalkMarks({ since: 10_050, marks: [mark(1, 10_900)] }));
    r.hear(1800, "make this bigger and put that");
    r.ctl.setMarks(parseTalkMarks({ since: 10_050, marks: [mark(1, 10_900), mark(2, 11_900, { kind: "region", on: "Browser, example.com", box: { x: 0, y: 0, w: 50, h: 50 }, picture: PIC })] }));
    r.hear(2600, "make this bigger and put that under it");
    r.ctl.done();
    await flush();
    expect(r.asked).toEqual([]);
    expect(r.launches).toHaveLength(1);
    const l = r.launches[0];
    expect(l.params.send).toBe(true);
    expect(l.params.source).toBe("voice");
    expect(l.params.prompt).toBe([
      "make this [1] bigger and put that [2] under it",
      "",
      "Marks:",
      "[1] pin on Notes, 0.9 s into the sentence",
      '[2] area on Browser, example.com, 1.9 s into the sentence, picture attached as "Mark 2"',
    ].join("\n"));
    expect(l.params.attachments).toEqual([{ kind: "image", title: "Mark 2", mediaType: "image/png", data: "AAAA" }]);
    expect(r.spoken.at(-1)).toBe(SAY.marked);
  });

  it("with a recording transcribed at the end there is no timing: the marks are listed after the words", async () => {
    const r = rig({ engine: "server", transcript: "move this over there" });
    await r.ctl.start("button");
    await flush();
    r.ctl.setMarks(parseTalkMarks({ since: 10_000, marks: [mark(1, 11_200), mark(2, 12_000, { kind: "region", on: "Terminal", box: { x: 0, y: 0, w: 50, h: 50 }, note: "Terminal can't share a picture of that area" })] }));
    r.at(2500);
    await r.ctl.stop();
    await flush();
    expect(r.launches[0]?.params.prompt).toBe("move this over there\n\nMarks:\n[1] pin on Notes, 1.2 s into the sentence\n[2] area on Terminal, 2.0 s into the sentence, no picture: Terminal can't share a picture of that area");
    expect(r.launches[0]?.params).not.toHaveProperty("attachments");
  });

  it("with no marks behaves exactly as before: the headless ask when it is there, else the plain panel hand-off", async () => {
    const a = rig({ engine: "server", transcript: "what is on my calendar", headless: true });
    await a.ctl.start("button");
    await flush();
    await a.ctl.stop();
    await flush();
    expect(a.asked).toEqual(["what is on my calendar"]);
    expect(a.launches).toEqual([]);

    const b = rig({ engine: "server", transcript: "what is on my calendar" });
    await b.ctl.start("button");
    await flush();
    b.ctl.setMarks(parseTalkMarks({ since: 10_000, marks: [mark(1, 10_500)] }));
    b.ctl.setMarks(parseTalkMarks({ since: 10_000, marks: [] })); // undone back to none
    await b.ctl.stop();
    await flush();
    expect(b.launches).toEqual([agentLaunch("what is on my calendar")]);
    expect(b.launches[0]?.params).not.toHaveProperty("attachments");
    expect(b.spoken.at(-1)).toBe(SAY.sent);
  });

  it("ignores marks from before this sentence, marks sent while not listening, and a malformed message", async () => {
    const r = rig({ engine: "server", transcript: "open it", headless: true });
    r.ctl.setMarks(parseTalkMarks({ since: 0, marks: [mark(1, 10_100)] })); // no session yet
    await r.ctl.start("button");
    await flush();
    r.ctl.setMarks(parseTalkMarks({ since: 0, marks: [mark(1, 9_000)] })); // made before listening started
    await r.ctl.stop();
    await flush();
    expect(r.asked).toEqual(["open it"]);
    expect(parseTalkMarks({ since: 0, marks: [{ ...mark(1, 10_100), kind: "circle" }] })).toBeNull();
  });

  it("the next sentence starts with no marks", async () => {
    const r = rig({ engine: "server", transcript: "this one" });
    await r.ctl.start("button");
    await flush();
    r.ctl.setMarks(parseTalkMarks({ since: 10_000, marks: [mark(1, 10_200)] }));
    await r.ctl.stop();
    await flush();
    expect(r.launches[0]?.params.prompt).toMatch(/Marks:/);
    r.ctl.orbClick();
    await flush();
    expect(r.ctl.s.phase).toBe("listening");
    await r.ctl.stop();
    await flush();
    expect(r.launches[1]?.params.prompt).toBe("this one");
  });

  it("a cancelled session sends nothing, and a session opened after it starts with no marks", async () => {
    const r = rig({ engine: "server", transcript: "this one" });
    await r.ctl.start("button");
    await flush();
    r.ctl.setMarks(parseTalkMarks({ since: 10_000, marks: [mark(1, 10_200)] }));
    r.ctl.end();
    await flush();
    expect(r.launches).toEqual([]);
    r.ctl.setMarks(parseTalkMarks({ since: 10_000, marks: [mark(2, 10_300)] })); // closed: ignored
    r.ctl.orbClick();
    await flush();
    await r.ctl.stop();
    await flush();
    expect(r.launches.map((l) => l.params.prompt)).toEqual(["this one"]);
  });

  it("sends marked words to the Agent pane the shell named, keeping the side panel as the fallback", async () => {
    const r = rig({ engine: "server", transcript: "what is this", headless: true });
    await r.ctl.start("button");
    await flush();
    r.ctl.setMarks(parseTalkMarks({ since: 10_000, to: { instance: "ag1", view: "panel" }, marks: [mark(1, 10_400, { picture: PIC, spot: { x: 0.5, y: 0.5 } })] }));
    await r.ctl.stop();
    await flush();
    const l = r.launches[0];
    expect(l).toMatchObject({ app: "dev.mini.agent", view: "panel", slot: "sidebar-panel", instance: "ag1" });
    expect(l?.params.prompt).toBe('what is this\n\nMarks:\n[1] pin on Notes, 0.4 s into the sentence, picture attached as "Mark 1" with the pin 50% across and 50% down');
    expect(l?.params.attachments).toEqual([{ kind: "image", title: "Mark 1", mediaType: "image/png", data: "AAAA" }]);
  });

  it("a named pane is used only with marks: undone to none, the words go as before, and the next sentence starts without it", async () => {
    const r = rig({ engine: "server", transcript: "open it" });
    await r.ctl.start("button");
    await flush();
    r.ctl.setMarks(parseTalkMarks({ since: 10_000, to: { instance: "ag1", view: "panel" }, marks: [mark(1, 10_400)] }));
    r.ctl.setMarks(parseTalkMarks({ since: 10_000, to: { instance: "ag1", view: "panel" }, marks: [] }));
    await r.ctl.stop();
    await flush();
    expect(r.launches[0]).toEqual(agentLaunch("open it"));
    expect(r.launches[0]).not.toHaveProperty("instance");
    expect(agentLaunch("x", [], { instance: "ag2", view: "panel" }).instance).toBe("ag2");
  });
});
