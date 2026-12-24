// Calls (core/call.ts): ring while speech gets ready, one chat for the whole call, listening again after each answer, and hanging up.
import { describe, expect, it, vi } from "vitest";
import { VoiceController, type Platform } from "../src/controller";
import { CALL_SAY, MAIN_AGENT, MISSES_BEFORE_TAP, parseCall, pickUpLine, type CallWith } from "../src/core/call";
import { copyFor } from "../src/core/copy";
import { speechProviders } from "../src/core/providers";
import { DEFAULTS } from "../src/core/settings";
import type { VoiceSettings } from "../src/core/types";
import type { Clip, Recording } from "../src/platform/recorder";
import type { Tts } from "../src/platform/tts";
import { activityFor } from "../src/session/provider";

const scout: CallWith = { id: "b1", title: "Scout", kind: "bot" };
const flush = async (n = 60) => { for (let i = 0; i < n; i++) await Promise.resolve(); };

function rig(over: { settings?: Partial<VoiceSettings>; heard?: string[]; warm?: () => Promise<void>; ask?: Platform["ask"]; providers?: boolean; leave?: Platform["leave"] } = {}) {
  let now = 1_000;
  const settings: VoiceSettings = { ...DEFAULTS, ...over.settings };
  const heard = [...(over.heard ?? [])];
  const log = { spoken: [] as string[], asked: [] as { prompt: string; to: string; mustExist: boolean }[], cancelled: [] as string[], notes: [] as string[], recordings: 0 };
  let level: ((v: number) => void) | undefined;
  const timers: { ms: number; fn: () => void; live: boolean }[] = [];
  const tts: Tts = { speak(text, _o, done) { log.spoken.push(text); queueMicrotask(() => done("end")); }, cancel() {}, voices: () => [], onVoices: () => () => {} };
  const rec: Recording = { stop: async () => ({ mime: "audio/webm", audio: async () => "eA==", durationMs: 1500, peak: 0.2 }) as Clip, cancel() {} };
  const p: Platform = {
    settings: () => settings, now: () => now, sleep: async () => { now += 400; },
    after: (ms, fn) => { const t = { ms, fn, live: true }; timers.push(t); return () => { t.live = false; }; },
    navigatorLanguage: () => "en-US",
    speechProviders: async () => (over.providers === false ? [] : speechProviders([{ provider: "oa", kind: "openai", id: "gpt-5" }] as never)),
    webSpeech: null, canRecord: () => true,
    startRecording: async (o) => { log.recordings++; level = o.onLevel; return rec; }, startMeter: async () => null, startWebSpeech: () => { throw new Error("no"); },
    transcribe: async () => heard.shift() ?? "",
    listRuns: async () => [{ id: "r1", status: "running", conversationId: "b1" }].slice(log.asked.length ? 0 : 1),
    bots: async () => [{ id: "b1", title: "Scout" }, { id: "b2", title: "Writer" }], target: async () => "b2",
    ask: async (prompt, to, mustExist) => { log.asked.push({ prompt, to, mustExist }); return over.ask ? over.ask(prompt, to, mustExist) : { status: "done", text: `Answer ${log.asked.length}.` }; },
    getRun: async () => ({ status: "running" }),
    cancelRun: async (id) => { log.cancelled.push(id); },
    handOff: () => {}, notify: (t) => { log.notes.push(t); }, tts,
    ...(over.warm ? { warm: over.warm } : {}), ...(over.leave ? { leave: over.leave } : {}),
  };
  const ctl = new VoiceController(p);
  /** Talk for a moment and stop: two seconds of quiet send it, as on a real call. */
  const talk = async () => {
    level?.(0.5); now += 2_100; level?.(0);
    await flush(200);
  };
  return { ctl, log, settings, talk, timers, advance: (ms: number) => { now += ms; } };
}

describe("a call rings while speech gets ready", () => {
  it("waits for the models to be read, says it is there, then listens", async () => {
    let ready!: () => void;
    const r = rig({ warm: () => new Promise((done) => { ready = done; }) });
    void r.ctl.call(scout, "home");
    await flush();
    expect(r.ctl.s).toMatchObject({ phase: "starting", call: { title: "Scout", since: 0 } });
    expect(copyFor(r.ctl.s, r.ctl.face, "listen").status).toBe("Calling Scout");
    expect(r.log.recordings).toBe(0);
    ready();
    await flush();
    expect(r.log.spoken).toEqual([pickUpLine(scout)]);
    expect(r.ctl.s.phase).toBe("listening");
    expect(r.ctl.s.call?.since).toBeGreaterThan(0);
  });

  it("answers without the models when they take too long, and when reading them fails", async () => {
    const slow = rig({ warm: () => new Promise(() => {}) });
    void slow.ctl.call(scout, "home");
    await flush();
    slow.timers.find((t) => t.ms === 4000)?.fn();
    await flush();
    expect(slow.ctl.s.phase).toBe("listening");
    const broken = rig({ warm: async () => { throw new Error("no such op"); } });
    await broken.ctl.call(scout, "home");
    await flush();
    expect(broken.ctl.s.phase).toBe("listening");
  });

  it("does not open the microphone when the person hangs up while it rings", async () => {
    let ready!: () => void;
    const r = rig({ warm: () => new Promise((done) => { ready = done; }) });
    void r.ctl.call(scout, "home");
    await flush();
    r.ctl.end();
    ready();
    await flush();
    expect(r.ctl.s).toMatchObject({ phase: "off", call: null });
    expect(r.log.recordings).toBe(0);
    expect(r.log.spoken).toEqual([]);
  });

  it("listens at once when replies are not spoken, and asks for a speech model when there is none", async () => {
    const quiet = rig({ settings: { speakReplies: false } });
    await quiet.ctl.call(scout, "home");
    await flush();
    expect(quiet.log.spoken).toEqual([]);
    expect(quiet.ctl.s.phase).toBe("listening");
    const none = rig({ providers: false });
    await none.ctl.call(scout, "home");
    await flush();
    expect(none.ctl.s).toMatchObject({ phase: "error", error: { kind: "setup" } });
  });

  it("reads speech ahead for an ordinary press too, without waiting for it", async () => {
    const warm = vi.fn(() => new Promise<void>(() => {}));
    const r = rig({ warm });
    await r.ctl.start("button");
    await flush();
    expect(warm).toHaveBeenCalledTimes(1);
    expect(r.ctl.s.phase).toBe("listening");
  });
});

describe("on a call", () => {
  it("sends every turn to who was called, not to the pinned bot, and listens again whatever After Mini answers says", async () => {
    const r = rig({ settings: { afterReply: "close", autoSend: false }, heard: ["What changed today?", "And yesterday?"] });
    await r.ctl.call(scout, "home");
    await flush();
    await r.talk();
    expect(r.ctl.s.phase).toBe("listening");
    await r.talk();
    expect(r.log.asked).toEqual([{ prompt: "What changed today?", to: "b1", mustExist: true }, { prompt: "And yesterday?", to: "b1", mustExist: true }]);
    expect(r.log.spoken).toContain("Answer 2.");
  });

  it("keeps one new chat for a whole call with the main Agent, and another for the next call", async () => {
    const r = rig({ heard: ["Plan my week", "Move the gym to Friday", "Something else"] });
    await r.ctl.call(MAIN_AGENT, "home");
    await flush();
    await r.talk();
    await r.talk();
    const [first, second] = r.log.asked;
    expect(first?.to).toMatch(/^conv_/);
    expect(second?.to).toBe(first?.to);
    r.ctl.end();
    await r.ctl.call(MAIN_AGENT, "home");
    await flush();
    await r.talk();
    expect(r.log.asked[2]?.to).not.toBe(first?.to);
  });

  it("listens again after a cough, and after a few in a row waits for a tap, still on the call", async () => {
    const r = rig({ heard: Array.from({ length: MISSES_BEFORE_TAP }, () => "[coughs]") });
    await r.ctl.call(scout, "home");
    await flush();
    for (let i = 1; i < MISSES_BEFORE_TAP; i++) { await r.talk(); expect(r.ctl.s.phase).toBe("listening"); }
    await r.talk();
    expect(r.ctl.s).toMatchObject({ phase: "ready", call: { title: "Scout" } });
    expect(r.log.asked).toEqual([]);
    r.ctl.orbClick();
    await flush();
    expect(r.ctl.s.phase).toBe("listening");
  });

  it("says so and carries on when the chat is still busy or the ask fails", async () => {
    let n = 0;
    const r = rig({ heard: ["One more thing", "Hello again"], ask: async () => { throw Object.assign(new Error("no"), n++ ? {} : { reason: "chat_busy" }); } });
    await r.ctl.call(scout, "home");
    await flush();
    await r.talk();
    await r.talk();
    expect(r.log.spoken).toEqual(expect.arrayContaining([CALL_SAY.busy, CALL_SAY.failed]));
    expect(r.ctl.s.phase).toBe("listening");
  });

  it("leaves the work going when the person hangs up, and stops it when they talk over it", async () => {
    const never = () => new Promise<never>(() => {});
    const r = rig({ heard: ["Tidy my notes"], ask: never });
    await r.ctl.call(scout, "home");
    await flush();
    await r.talk();
    expect(r.ctl.s.phase).toBe("thinking");
    r.ctl.end();
    await flush();
    expect(r.log.cancelled).toEqual([]);
    expect(r.log.notes.join(" ")).toContain("Scout is still working");
    const over = rig({ heard: ["Tidy my notes"], ask: never });
    await over.ctl.call(scout, "home");
    await flush();
    await over.talk();
    over.ctl.orbClick();
    await flush();
    expect(over.log.cancelled).toEqual(["r1"]);
    expect(over.ctl.s.call?.title).toBe("Scout");
  });

  it("stays up while muted", async () => {
    const r = rig({ heard: ["Hello"] });
    await r.ctl.call(scout, "home");
    await flush();
    r.ctl.toggleMute();
    expect(r.ctl.face).toBe("muted");
    expect(r.ctl.s.call?.title).toBe("Scout");
    r.ctl.toggleMute();
    await flush();
    expect(r.ctl.s.phase).toBe("listening");
  });

  it("ignores a second call to the same bot, and hangs up to call another", async () => {
    const r = rig();
    await r.ctl.call(scout, "home");
    await flush();
    const n = r.ctl.s.n;
    await r.ctl.call(scout, "home");
    expect(r.ctl.s.n).toBe(n);
    await r.ctl.call({ id: "b2", title: "Writer", kind: "bot" }, "home");
    expect(r.ctl.s).toMatchObject({ n: n + 1, call: { title: "Writer" } });
  });
});

describe("leaving a message", () => {
  const box = () => { const kept: [string, string][] = []; return { kept, leave: async (to: CallWith, text: string) => { kept.push([to.id, text]); } }; };

  it("listens through pauses until Send, keeps the words for the bot and asks nobody", async () => {
    const b = box();
    const r = rig({ heard: ["Look at the build when you can"], leave: b.leave, settings: { afterReply: "listen" } });
    await r.ctl.leaveMessage(scout, "home");
    await flush();
    expect(copyFor(r.ctl.s, r.ctl.face, "listen").status).toBe("Message for Scout");
    // A long name ends in an ellipsis, not in the middle of a word with nothing to show for it.
    expect(copyFor({ ...r.ctl.s, leaving: { ...scout, title: "Weekly planning and travel coordinator" } }, "listening", "listen").status).toMatch(/^Message for Weekly .*…$/);
    await r.talk();
    expect(r.ctl.s.phase).toBe("listening");
    r.ctl.done();
    await flush(200);
    expect(b.kept).toEqual([["b1", "Look at the build when you can"]]);
    expect(r.log.asked).toEqual([]);
    expect(r.log.spoken).toEqual(["Message left for Scout."]);
    // Over, even with "keep listening" on: the next words would not be meant for the message.
    expect(r.ctl.s).toMatchObject({ phase: "answering", leaving: null });
    expect(r.log.recordings).toBe(1);
  });

  it("does not end the next call: a message kept before says nothing about it", async () => {
    const r = rig({ heard: ["Move the review."], leave: async () => {} });
    void r.ctl.leaveMessage(scout, "home");
    await flush();
    await r.ctl.stop();
    await flush(200);
    r.ctl.end();
    await r.ctl.call(scout, "home");
    await flush(200);
    expect(r.log.spoken.at(-1)).toBe(pickUpLine(scout));
    expect(r.ctl.s).toMatchObject({ phase: "listening", call: { title: "Scout" } });
  });

  it("says when the message could not be kept", async () => {
    const r = rig({ heard: ["Hello"], leave: async () => { throw new Error("The disk is full."); } });
    await r.ctl.leaveMessage(scout, "home");
    await flush();
    r.ctl.done();
    await flush(200);
    expect(r.ctl.s).toMatchObject({ phase: "error", error: { message: "Could not keep that message: The disk is full." } });
  });

  it("keeps what is said to a busy bot as a message, on a call and off one", async () => {
    const taken = async () => { throw Object.assign(new Error("no"), { reason: "chat_busy" }); };
    const b = box();
    const r = rig({ heard: ["One more thing"], ask: taken, leave: b.leave });
    await r.ctl.call(scout, "home");
    await flush();
    await r.talk();
    expect(b.kept).toEqual([["b1", "One more thing"]]);
    expect(r.log.spoken).toContain(CALL_SAY.kept("Scout"));
    expect(r.ctl.s).toMatchObject({ phase: "listening", call: { title: "Scout" } });

    const c = box();
    const one = rig({ heard: ["Tidy the list"], ask: taken, leave: c.leave });
    await one.ctl.start("button");
    await flush();
    await one.talk();
    expect(c.kept).toEqual([["b2", "Tidy the list"]]);
    expect(one.ctl.s.phase).toBe("answering");
  });
});

describe("who may be called", () => {
  it("reads a bot, a chat or the main Agent, and refuses anything else", () => {
    expect(parseCall({})).toEqual(MAIN_AGENT);
    expect(parseCall({ id: "b1", title: " Scout\n", kind: "bot" })).toEqual(scout);
    expect(parseCall({ id: "c1", kind: "chat" })).toEqual({ id: "c1", title: "this chat", kind: "chat" });
    expect(parseCall({ id: "c1", kind: "phone" })).toBeNull();
    expect(parseCall("b1")).toBeNull();
  });

  it("is named by the activity, never with what was said", () => {
    expect(activityFor("starting", 0, { title: "Scout", since: 0 })?.title).toBe("Calling Scout");
    expect(activityFor("listening", 0, { title: "Scout", since: 5 })).toMatchObject({ title: "On a call with Scout", subtitle: "The microphone is on" });
    expect(activityFor("error", 0, { title: "Scout", since: 5 })?.title).toBe("Voice needs attention");
  });
});
