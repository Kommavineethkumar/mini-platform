import { describe, expect, it } from "vitest";
import { agentLaunch, cleanTranscript, findNewRun, toAgentStatus } from "../src/core/handoff";
import { explainMic, explainTranscribe, explainWebSpeech } from "../src/core/errors";
import { isPttDown, isPttUp, isTyping, pttLabel } from "../src/core/keys";
import { rms, smooth, toMeter } from "../src/core/level";
import { initial, LEVEL_BARS, reduce } from "../src/core/machine";
import { chooseEngine, isSpeechModel, speechProviders } from "../src/core/providers";
import { effectiveLanguage, readSettings } from "../src/core/settings";
import { chunkSpeech, estimateSpeechMs, toSpeakable } from "../src/core/speechText";

const key = (o: Partial<KeyboardEvent>) => ({ code: "", key: "", altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...o });

describe("state machine", () => {
  const listening = () => reduce(initial(), { type: "start", engine: "server", mode: "hold" });

  it("walks the happy path", () => {
    let s = listening();
    expect(s.state).toBe("listening");
    s = reduce(s, { type: "toggle" });
    expect(s.mode).toBe("toggle");
    s = reduce(s, { type: "stop" });
    expect(s.state).toBe("transcribing");
    s = reduce(s, { type: "transcript", text: "open notes" });
    expect(s).toMatchObject({ state: "sending", transcript: "open notes" });
    s = reduce(s, { type: "sent" });
    expect(s.state).toBe("idle");
    s = reduce(s, { type: "speak", text: "Okay.", kind: "confirm" });
    expect(s).toMatchObject({ state: "speaking", speaking: { text: "Okay." } });
    s = reduce(s, { type: "spoken" });
    expect(s).toMatchObject({ state: "idle", speaking: null });
  });

  it("ignores events that do not fit the current state", () => {
    const idle = initial();
    for (const e of [{ type: "stop" }, { type: "transcript", text: "x" }, { type: "sent" }, { type: "spoken" }, { type: "toggle" }, { type: "level", value: 1 }, { type: "interim", text: "x" }] as const) {
      expect(reduce(idle, e)).toBe(idle);
    }
    const busy = reduce(listening(), { type: "stop" });
    expect(reduce(busy, { type: "start", engine: "server", mode: "hold" })).toBe(busy); // cannot start twice
    expect(reduce(busy, { type: "speak", text: "x", kind: "reply" })).toBe(busy); // never talks over a hand-off
    expect(reduce(listening(), { type: "speak", text: "x", kind: "reply" }).state).toBe("listening");
  });

  it("starting while speaking is a barge-in", () => {
    const speaking = reduce(initial(), { type: "speak", text: "Hello there", kind: "reply" });
    const s = reduce(speaking, { type: "start", engine: "server", mode: "hold" });
    expect(s).toMatchObject({ state: "listening", interrupted: true, speaking: null });
    expect(reduce(initial(), { type: "start", engine: "server", mode: "hold" }).interrupted).toBe(false);
  });

  it("levels scroll and stay within 0..1", () => {
    let s = listening();
    s = reduce(s, { type: "level", value: 0.5 });
    s = reduce(s, { type: "level", value: 7 });
    s = reduce(s, { type: "level", value: -3 });
    expect(s.levels).toHaveLength(LEVEL_BARS);
    expect(s.levels.slice(-3)).toEqual([0.5, 1, 0]);
  });

  it("errors, cancel and reset", () => {
    let s = reduce(listening(), { type: "fail", error: { kind: "no_speech", message: "x" } });
    expect(s).toMatchObject({ state: "error", error: { kind: "no_speech" } });
    expect(reduce(s, { type: "reset" }).state).toBe("idle");
    expect(reduce(listening(), { type: "cancel" }).state).toBe("idle");
    s = reduce(initial(), { type: "history-add", item: { id: 1, text: "a", at: 1, agent: "starting" } });
    s = reduce(s, { type: "history", id: 1, agent: "done" });
    expect(s.history[0]!.agent).toBe("done");
    for (let i = 2; i < 9; i++) s = reduce(s, { type: "history-add", item: { id: i, text: "a", at: i, agent: "starting" } });
    expect(s.history).toHaveLength(5);
  });
});

describe("level maths", () => {
  it("rms is 0 for silence and grows with amplitude", () => {
    expect(rms(new Uint8Array(64).fill(128))).toBe(0);
    expect(rms([])).toBe(0);
    const loud = Uint8Array.from({ length: 64 }, (_, i) => (i % 2 ? 255 : 1));
    expect(rms(loud)).toBeGreaterThan(0.95);
    expect(toMeter(0)).toBe(0);
    expect(toMeter(1)).toBe(1);
    expect(toMeter(0.1)).toBeGreaterThan(0.3);
  });
  it("smoothing rises faster than it falls", () => {
    expect(smooth(0, 1)).toBeGreaterThan(1 - smooth(1, 0));
  });
});

describe("settings", () => {
  it("fills defaults and rejects bad values", () => {
    expect(readSettings(undefined)).toMatchObject({ pttKey: "Alt+Space", speakReplies: true, rate: 1, provider: "" });
    expect(readSettings({ pttKey: "F13", rate: 99, language: "en_IN", speakReplies: "yes", voice: 5 })).toMatchObject({ pttKey: "Alt+Space", rate: 2, language: "en-IN", speakReplies: true, voice: "" });
    expect(readSettings({ rate: 0.1 }).rate).toBe(0.5);
    expect(readSettings({ language: "<script>" }).language).toBe("");
    expect(readSettings({ pttKey: "F9", provider: "browser", speakReplies: false })).toMatchObject({ pttKey: "F9", provider: "browser", speakReplies: false });
    expect(effectiveLanguage(readSettings({}), "de-DE")).toBe("de-DE");
    expect(effectiveLanguage(readSettings({ language: "fr-FR" }), "de-DE")).toBe("fr-FR");
  });
});

describe("push-to-talk keys", () => {
  it("matches the chosen shortcut only", () => {
    expect(isPttDown(key({ code: "Space", altKey: true }), "Alt+Space")).toBe(true);
    expect(isPttDown(key({ code: "Space" }), "Alt+Space")).toBe(false);
    expect(isPttDown(key({ code: "Space", ctrlKey: true }), "Ctrl+Space")).toBe(true);
    expect(isPttDown(key({ code: "Space" }), "Space")).toBe(true);
    expect(isPttDown(key({ code: "Space", metaKey: true }), "Space")).toBe(false);
    expect(isPttDown(key({ code: "F9" }), "F9")).toBe(true);
    expect(isPttDown(key({ code: "KeyA", altKey: true }), "Alt+Space")).toBe(false);
  });
  it("releasing the modifier first also ends the hold", () => {
    expect(isPttUp(key({ code: "Space" }), "Alt+Space")).toBe(true);
    expect(isPttUp(key({ code: "AltLeft", key: "Alt" }), "Alt+Space")).toBe(true);
    expect(isPttUp(key({ code: "ControlLeft", key: "Control" }), "Ctrl+Space")).toBe(true);
    expect(isPttUp(key({ code: "KeyA" }), "Alt+Space")).toBe(false);
    expect(isPttUp(key({ code: "F9" }), "F9")).toBe(true);
  });
  it("prints hints with Mac symbols", () => {
    expect(pttLabel("Alt+Space", true)).toEqual(["⌥", "Space"]);
    expect(pttLabel("Alt+Space", false)).toEqual(["Alt", "Space"]);
    expect(isTyping({ tagName: "SELECT" } as unknown as EventTarget)).toBe(true);
    expect(isTyping({ tagName: "BUTTON" } as unknown as EventTarget)).toBe(false);
  });
});

describe("providers", () => {
  const models = [
    { provider: "claude", kind: "anthropic", id: "c1" },
    { provider: "local", kind: "ollama", id: "llama3" },
    { provider: "lm", kind: "openai_compatible", id: "qwen" },
    { provider: "lm", kind: "openai_compatible", id: "qwen-2" },
    { provider: "oa", kind: "openai", id: "gpt-5" },
    { provider: "wh", kind: "openai_compatible", id: "Systran/faster-whisper-small" },
  ];
  it("lists providers that can transcribe", () => {
    const p = speechProviders(models);
    expect(p.map((x) => [x.id, x.auto, x.model])).toEqual([["lm", false, "qwen"], ["oa", true, "whisper-1"], ["wh", true, "Systran/faster-whisper-small"]]);
    expect(isSpeechModel("gpt-4o-transcribe") && !isSpeechModel("gpt-5")).toBe(true);
    expect(speechProviders([])).toEqual([]);
  });
  it("chooses the engine", () => {
    const p = speechProviders(models);
    expect(chooseEngine({ provider: "" }, p, true)).toMatchObject({ engine: "server", label: "oa · whisper-1" });
    expect(chooseEngine({ provider: "" }, p, true).provider).toBeUndefined();
    expect(chooseEngine({ provider: "wh" }, p, true)).toMatchObject({ engine: "server", provider: "wh" });
    expect(chooseEngine({ provider: "browser" }, p, true).engine).toBe("browser");
    expect(chooseEngine({ provider: "browser" }, p, false).engine).toBe("server"); // no Web Speech here
    expect(chooseEngine({ provider: "gone" }, p, false).engine).toBe("server"); // stale name: automatic
    // nothing configured: Web Speech if present, else the set-up state
    expect(chooseEngine({ provider: "" }, [], true).engine).toBe("browser");
    expect(chooseEngine({ provider: "" }, [], false).engine).toBe("none");
    // a chat-only compatible server is not picked automatically
    expect(chooseEngine({ provider: "" }, speechProviders([models[2]!]), false).engine).toBe("none");
  });
});

describe("hand-off", () => {
  it("builds the Agent launch the Agent reads", () => {
    expect(agentLaunch("open notes")).toEqual({ app: "dev.mini.agent", view: "panel", slot: "sidebar-panel", params: { prompt: "open notes", send: true, source: "voice" } });
  });
  it("cleans transcripts", () => {
    expect(cleanTranscript("  “Open   the\nnotes”  ")).toBe("Open the notes");
    expect(cleanTranscript("   ")).toBe("");
    expect(cleanTranscript("a".repeat(9000))).toHaveLength(4000);
  });
  it("finds the run the Agent started", () => {
    const before = new Set(["r1"]);
    expect(findNewRun(before, [{ id: "r1", status: "done", startedAt: 5 }])).toBeUndefined();
    expect(findNewRun(before, [{ id: "r2", status: "running", startedAt: 9 }, { id: "r1", status: "done", startedAt: 5 }, { id: "r3", status: "done", startedAt: 7 }])?.id).toBe("r2");
    expect(toAgentStatus("waiting")).toBe("waiting");
    expect(toAgentStatus("???")).toBe("unknown");
  });
});

describe("speech text", () => {
  it("strips markdown", () => {
    expect(toSpeakable("**Done.** See [the docs](https://x.test/a) and `code`.\n\n- one\n- two")).toBe("Done. See the docs and code. one. two");
    expect(toSpeakable("```js\nlet x = 1\n```\nAll set")).toBe("(code omitted). All set");
    expect(toSpeakable("visit https://example.com/very/long now")).toBe("visit link now");
    expect(toSpeakable("   ")).toBe("");
  });
  it("shortens long text at a sentence end", () => {
    const text = Array.from({ length: 80 }, (_, i) => `Sentence number ${i}.`).join(" ");
    const out = toSpeakable(text, 200);
    expect(out.length).toBeLessThanOrEqual(201);
    expect(out.endsWith("…")).toBe(true);
    expect(out).toContain("Sentence number 0.");
  });
  it("chunks without losing words", () => {
    const text = Array.from({ length: 30 }, (_, i) => `This is sentence ${i}, with a comma.`).join(" ");
    const parts = chunkSpeech(text, 100);
    expect(parts.length).toBeGreaterThan(5);
    expect(parts.every((p) => p.length <= 100)).toBe(true);
    expect(parts.join(" ").replace(/\s+/g, " ")).toBe(text);
    expect(chunkSpeech("short")).toEqual(["short"]);
    expect(chunkSpeech("x".repeat(250), 100).join("")).toBe("x".repeat(250));
    expect(estimateSpeechMs("hello", 1)).toBeGreaterThan(2500);
  });
});

describe("plain-words errors", () => {
  it("explains transcription failures", () => {
    expect(explainTranscribe({ code: "not_found" }).kind).toBe("setup");
    expect(explainTranscribe({ code: "not_found" }).message).toContain("Settings › Models");
    expect(explainTranscribe({ code: "upstream_error", message: "Incorrect API key" }).message).toContain("Incorrect API key");
    expect(explainTranscribe({ code: "capability_not_granted" }).message).toContain("permission");
    expect(explainTranscribe({ code: "invalid_input", message: "the audio is larger than 25 MB" }).message).toContain("25 MB");
    expect(explainTranscribe({ code: "timeout" }).message).toContain("too long");
  });
  it("explains microphone and Web Speech failures", () => {
    expect(explainMic({ name: "NotAllowedError" }).kind).toBe("mic_denied");
    expect(explainMic({ name: "NotAllowedError" }).message).toContain("Microphone");
    expect(explainMic({ name: "NotFoundError" }).kind).toBe("mic_missing");
    expect(explainMic({ name: "NotReadableError" }).message).toContain("busy");
    expect(explainMic({ name: "unsupported" }).kind).toBe("mic_denied");
    expect(explainWebSpeech("no-speech").kind).toBe("no_speech");
    expect(explainWebSpeech("not-allowed").kind).toBe("mic_denied");
    expect(explainWebSpeech("network").message).toContain("Settings › Models");
  });
});
