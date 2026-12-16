// Flows VOI-01, VOI-04 and VOI-05 (SHELL-IDEAS-BUILT.md "Voice rim, barge-in, step narration and microphone help"): barge-in on a
// press, per-step narration from the run's card (Labs "Narrate each step"), and the exact steps when the microphone is denied or missing.
import { describe, expect, it } from "vitest";
import { VoiceController, type Platform } from "../src/controller";
import { speechProviders } from "../src/core/providers";
import { DEFAULTS, narratesSteps, readSettings } from "../src/core/settings";
import { currentStep, STEP_GAP_MS, STEP_LINE_MAX, STEP_MAX_LINES, StepNarration, stepLine } from "../src/core/narration";
import { explainMic, explainWebSpeech, micSteps, NO_DEEP_LINK, osOf } from "../src/core/errors";
import { snapshot } from "../src/session/provider";
import type { VoiceSettings } from "../src/core/types";
import type { Clip, Recording } from "../src/platform/recorder";
import type { Tts } from "../src/platform/tts";

const flush = async (n = 40) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
const card = (current: number, titles: string[], extra: Record<string, unknown> = {}) => ({ title: "Rerun CI", from: "plan", steps: titles.map((title, i) => ({ title, state: i < current ? "done" : i === current ? "now" : "next" })), current, done: current, total: titles.length, waiting: false, ...extra });

function rig(over: { settings?: Partial<VoiceSettings>; runs?: (call: number) => { status: string; text?: string; card?: unknown }; finishSpeech?: boolean } = {}) {
  let now = 1_000;
  const settings: VoiceSettings = { ...DEFAULTS, ...over.settings };
  const log = { spoken: [] as string[], cancels: 0, getRunOpts: [] as ({ card?: boolean } | undefined)[], sink: [] as string[] };
  const tts: Tts = {
    speak(text, _o, done) { log.spoken.push(text); if (over.finishSpeech) queueMicrotask(() => done("end")); },
    cancel() { log.cancels++; }, voices: () => [], onVoices: () => () => {},
  };
  const rec: Recording = { stop: async () => ({ mime: "audio/webm", audio: async () => "eA==", durationMs: 1500, peak: 0.2 }) as Clip, cancel() {} };
  let listed = 0;
  let runCalls = 0;
  const p: Platform = {
    settings: () => settings, now: () => now, sleep: async () => { now += 400; },
    // The run's poll waits (0.4 to 1.5 s) pass at once and move the clock; the idle stop and the deadline never fire here.
    after: (ms, fn) => {
      if (ms > 1500) return () => {};
      const t = setTimeout(() => { now += ms; fn(); }, 0);
      return () => clearTimeout(t);
    },
    navigatorLanguage: () => "en-US",
    speechProviders: async () => speechProviders([{ provider: "oa", kind: "openai", id: "gpt-5" }] as never),
    webSpeech: null, canRecord: () => true,
    startRecording: async () => rec, startMeter: async () => null, startWebSpeech: () => { throw new Error("no"); },
    transcribe: async () => "Rerun the failing shard on CI",
    listRuns: async () => (listed++ === 0 ? [] : [{ id: "r1", status: "running", conversationId: "b1" }]),
    bots: async () => [{ id: "b1", title: "Helper" }], target: async () => "b1",
    ask: () => new Promise(() => {}),
    getRun: async (_id, o) => { log.getRunOpts.push(o); return over.runs ? over.runs(++runCalls) : { status: "done", text: "Done." }; },
    handOff: () => {}, notify: () => {}, tts,
  };
  const ctl = new VoiceController(p);
  ctl.narrationSink = (l) => log.sink.push(l);
  return { ctl, log, settings, platform: p };
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
/** Say something and wait (on real, zero-length timers) until Mini has answered or gives up. */
const talk = async (r: ReturnType<typeof rig>) => {
  await r.ctl.start("button");
  await flush();
  void r.ctl.stop();
  for (let i = 0; i < 100 && r.ctl.s.phase !== "answering" && r.ctl.s.phase !== "off" && r.ctl.s.phase !== "error"; i++) { await flush(); await tick(); }
  await flush();
};

describe("barge-in (VOI-04)", () => {
  it("a press of the Talk shortcut silences Mini at once, before the microphone is asked for", async () => {
    const r = rig();
    await r.ctl.say("Tests are green on three of five shards.");
    expect(r.ctl.speaking).toBe(true);
    const before = r.log.cancels;
    const pressed = r.ctl.press("shortcut"); // not awaited: the speech must already be stopped
    expect(r.ctl.speaking).toBe(false);
    expect(r.log.cancels).toBeGreaterThan(before);
    await pressed;
    await flush();
    expect(r.ctl.s.phase).toBe("listening"); // what the person says is the next turn
  });

  it("pressing the orb while Mini talks does the same", async () => {
    const r = rig();
    await r.ctl.say("Opening CI now.");
    r.ctl.orbClick();
    expect(r.ctl.speaking).toBe(false);
    await flush();
    expect(r.ctl.s.phase).toBe("listening");
  });

  it("a press stops the narration while the Agent works, and the wait for its answer", async () => {
    const r = rig({ runs: () => ({ status: "running" }) });
    await r.ctl.start("button"); await flush();
    void r.ctl.stop();
    for (let i = 0; i < 5; i++) { await flush(); await tick(); }
    expect(r.log.spoken).toContain("On it.");
    expect(r.ctl.speaking).toBe(true);
    void r.ctl.press("shortcut");
    expect(r.ctl.speaking).toBe(false);
    await flush();
    expect(r.ctl.s.phase).not.toBe("thinking");
  });
});

describe("per-step narration (VOI-04, Labs: Narrate each step)", () => {
  const steps = ["Open CI", "Select shard 4", "Press Rerun"];
  const runs = (n: number) => (n <= 2 ? { status: "running", card: card(0, steps) } : n <= 8 ? { status: "running", card: card(1, steps) } : { status: "done", text: "Shard 4 is running again." });

  it("is one line by default, as before: the run's card is never asked for", async () => {
    const r = rig({ runs, finishSpeech: true });
    expect(narratesSteps(DEFAULTS)).toBe(false);
    await talk(r);
    expect(r.log.getRunOpts.every((o) => o === undefined)).toBe(true);
    expect(r.log.spoken).toEqual(["On it.", "Shard 4 is running again."]);
  });

  it("choosing Each step does nothing while the lab is off", async () => {
    const r = rig({ runs, finishSpeech: true, settings: { narration: "steps" } });
    await talk(r);
    expect(r.log.getRunOpts.every((o) => o === undefined)).toBe(true);
    expect(r.log.spoken).toEqual(["On it.", "Shard 4 is running again."]);
  });

  it("with the lab on and Each step chosen, says each new step once, spaced out, then the answer", async () => {
    const r = rig({ runs, finishSpeech: true, settings: { narration: "steps", labsNarrateSteps: true } });
    await talk(r);
    expect(r.log.getRunOpts.some((o) => o?.card === true)).toBe(true);
    expect(r.log.spoken).toEqual(["On it.", "Open CI.", "Select shard 4.", "Shard 4 is running again."]);
    expect(r.log.sink).toEqual(["On it.", "Open CI.", "Select shard 4."]);
  });

  it.each([
    { labsNarrateSteps: false },
    { narration: "line" as const },
    { narrate: false },
  ])("does not speak a pending step after settings change to %o", async (change) => {
    const r = rig({ runs, finishSpeech: true, settings: { narration: "steps", labsNarrateSteps: true } });
    let requested!: () => void, release!: () => void;
    const started = new Promise<void>((resolve) => { requested = resolve; });
    const pending = new Promise<void>((resolve) => { release = resolve; });
    const read = r.platform.getRun;
    if (!read) throw new Error("Expected getRun in the Voice test rig");
    r.platform.getRun = async (id, opts) => {
      const reply = await read(id, opts);
      if (opts?.card) { requested(); await pending; }
      return reply;
    };

    const done = talk(r);
    await started;
    expect(r.log.getRunOpts).toEqual([{ card: true }]);
    Object.assign(r.settings, change);
    release();
    await done;

    expect(r.log.getRunOpts.slice(1).every((o) => o === undefined)).toBe(true);
    expect(r.log.sink).toEqual(["On it."]);
    expect(r.log.spoken).toEqual(["On it.", "Shard 4 is running again."]);
  });

  it("says nothing for a run that may not share, and nothing with Say what it is doing off", async () => {
    const quiet = rig({ runs: (n) => (n < 4 ? { status: "running", card: card(0, ["", ""], { private: true }) } : { status: "done", text: "Done." }), finishSpeech: true, settings: { narration: "steps", labsNarrateSteps: true } });
    await talk(quiet);
    expect(quiet.log.spoken).toEqual(["On it.", "Done."]);
    const off = rig({ runs, finishSpeech: true, settings: { narration: "steps", labsNarrateSteps: true, narrate: false } });
    await talk(off);
    expect(off.log.getRunOpts.every((o) => o === undefined)).toBe(true);
    expect(off.log.spoken).toEqual(["Shard 4 is running again."]);
  });

  it("the setting reads as one line unless it says steps", () => {
    expect(readSettings({}).narration).toBe("line");
    expect(readSettings({ narration: "steps", labsNarrateSteps: true }).narration).toBe("steps");
    expect(readSettings({ narration: "all", labsNarrateSteps: "yes" })).toMatchObject({ narration: "line", labsNarrateSteps: false });
  });
});

describe("step lines", () => {
  it("are one plain short sentence", () => {
    expect(stepLine("Open CI")).toBe("Open CI.");
    expect(stepLine("Done!")).toBe("Done!");
    expect(stepLine("Open‮ the\n\tpage")).toBe("Open the page.");
    expect(stepLine("   ")).toBe("");
    expect(stepLine(42)).toBe("");
    const long = stepLine("Read every open pull request in the release milestone and list the ones without a reviewer");
    expect(long.length).toBeLessThanOrEqual(STEP_LINE_MAX + 1);
    expect(long.endsWith("…")).toBe(true);
  });

  it("come only from a current step of a card that may share", () => {
    expect(currentStep(card(1, ["A", "B"]))).toEqual({ key: "1:B", title: "B" });
    expect(currentStep(card(-1, ["A"]))).toBeNull();
    expect(currentStep(card(0, ["A"], { private: true }))).toBeNull();
    expect(currentStep({ steps: "no", current: 0 })).toBeNull();
    expect(currentStep(null)).toBeNull();
  });

  it("are rate-limited: never while Mini talks, never twice, at least STEP_GAP_MS apart, at most STEP_MAX_LINES a run", () => {
    const n = new StepNarration();
    expect(n.next(card(0, ["A", "B"]), 0, true)).toBeNull(); // busy: tried again later
    expect(n.next(card(0, ["A", "B"]), 0, false)).toBe("A.");
    expect(n.next(card(0, ["A", "B"]), 10_000, false)).toBeNull(); // already said
    expect(n.next(card(1, ["A", "B"]), 1_000, false)).toBeNull(); // too soon
    expect(n.next(card(1, ["A", "B"]), STEP_GAP_MS, false)).toBe("B.");
    const many = new StepNarration();
    const titles = Array.from({ length: 12 }, (_, i) => `Step ${i}`);
    const said = titles.map((_, i) => many.next(card(i, titles), i * STEP_GAP_MS, false)).filter(Boolean);
    expect(said).toHaveLength(STEP_MAX_LINES);
  });
});

describe("microphone help (VOI-05)", () => {
  it("knows the system from what the browser reports", () => {
    expect(osOf("MacIntel")).toBe("mac");
    expect(osOf("macOS")).toBe("mac");
    expect(osOf("Win32")).toBe("windows");
    expect(osOf("Linux x86_64")).toBe("linux");
    expect(osOf("", "Mozilla/5.0 (X11; Linux x86_64)")).toBe("linux");
    expect(osOf("")).toBe("other");
  });

  it("a denied microphone says where to allow it, that Mini can't open it, and the exact steps", () => {
    const mac = explainMic({ name: "NotAllowedError" }, "mac");
    expect(mac.kind).toBe("mic_denied");
    expect(mac.message).toContain("System Settings › Privacy & Security › Microphone");
    expect(mac.message).toContain(NO_DEEP_LINK);
    expect(mac.steps).toEqual(micSteps("denied", "mac"));
    expect(mac.steps?.join(" ")).toMatch(/Turn on Mini/);
    const win = explainMic({ name: "NotAllowedError" }, "windows");
    expect(win.message).toContain("Settings › Privacy & security › Microphone");
    expect(win.steps?.join(" ")).toMatch(/desktop apps/);
    expect(explainMic({ name: "SecurityError" }, "linux").steps?.join(" ")).toMatch(/GNOME/);
    expect(explainWebSpeech("not-allowed").kind).toBe("mic_denied");
  });

  it("a missing microphone lists where to check, and a busy one or a missing grant gives none", () => {
    const missing = explainMic({ name: "NotFoundError" }, "mac");
    expect(missing.kind).toBe("mic_missing");
    expect(missing.steps?.join(" ")).toContain("System Settings › Sound › Input");
    expect(explainMic({ name: "NotFoundError" }, "windows").steps?.join(" ")).toContain("Settings › System › Sound › Input");
    expect(explainMic({ name: "NotReadableError" }, "mac").steps).toBeUndefined();
    expect(explainMic(new Error("You have not allowed this app to use the microphone."), "mac").kind).toBe("mic_grant");
  });

  it("the steps are published with the error, bounded", () => {
    const r = rig();
    r.ctl.s = { ...r.ctl.s, phase: "error", error: explainMic({ name: "NotAllowedError" }, "mac") };
    const st = snapshot({ s: r.ctl.s, face: r.ctl.face, choice: r.ctl.choice, speaking: false, closesAt: null }, [], { wake: "listen" }, { accelerator: "", supported: true, registered: false });
    expect(st.error?.steps).toEqual(micSteps("denied", "mac"));
    r.ctl.s = { ...r.ctl.s, error: { kind: "send", message: "x" } };
    const plain = snapshot({ s: r.ctl.s, face: r.ctl.face, choice: r.ctl.choice, speaking: false, closesAt: null }, [], { wake: "listen" }, { accelerator: "", supported: true, registered: false });
    expect(plain.error).toEqual({ kind: "send", message: "x" });
  });
});
