// Who has the voice (session/provider.ts, yieldVoice.ts): a text being read stops for a talk, for voice.stop.v1 and for another view, and
// Mini's own words wait until it has.
import { describe, expect, it, vi } from "vitest";
import type { Choice } from "../src/core/providers";
import { face, initial, reduce, type Event } from "../src/core/session";
import type { Session } from "../src/core/types";
import { READING_LOST_MS, READING_YIELD_MS, SessionProvider, type ActivityApi } from "../src/session/provider";
import { waitsForReading } from "../src/session/yieldVoice";
import { fakeVoice } from "./fakeVoice";

const OWN = "dev.mini.voice";
function rig() {
  const subs = new Set<() => void>();
  const none = () => {};
  const ctl = {
    s: initial() as Session, choice: { engine: "server", label: "" } as Choice, speaking: false, levelSink: null, get face() { return face(ctl.s); },
    subscribe: (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; }, dispatch(e: Event) { ctl.s = reduce(ctl.s, e); for (const f of subs) f(); },
    start: async () => {}, press: async () => {}, release: none, orbClick: none, done: none, end: none, toggleMute: none, retry: none, stopSpeaking: none, say: async () => ({ spoken: true }),
  };
  const published: { reading: string }[] = [];
  const timers: { ms: number; fn: () => void; on: boolean }[] = [];
  let onCall!: (n: string, a: unknown, from: { appId: string }) => unknown;
  const act = { start: vi.fn(async () => ({})), update: vi.fn(async () => ({})), end: vi.fn(async () => ({})) } satisfies ActivityApi;
  const p = new SessionProvider({
    ctl, activities: act, settings: () => ({ wake: "listen" }) as never, now: () => 1, shortcut: () => ({ accelerator: "", supported: true, registered: false }),
    after: (ms, fn) => { const t = { ms, fn, on: true }; timers.push(t); return () => { t.on = false; }; },
    provide: (_l, o) => { onCall = o.onCall as never; return { publish: (d) => published.push(d as never), signal: none, close: none }; },
  });
  return { ctl, p, act, published, call: async (n: string, a: unknown, from = OWN) => onCall(n, a, { appId: from }), fire: (ms: number) => { for (const t of timers.filter((x) => x.on && x.ms === ms)) { t.on = false; t.fn(); } }, last: () => published.at(-1)?.reading };
}
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

it("writes down what is said for Voice's own view only", async () => {
  const r = rig(), asked: unknown[] = [];
  Object.assign(r.ctl, { dictate: (from: string) => { asked.push(from); return { n: 3 }; }, takeWritten: (n: unknown) => ({ text: n === 3 ? "Hello there" : "" }) });
  expect(await r.call("dictate", null)).toEqual({ n: 3 }); expect(await r.call("dictated", { n: 3 })).toEqual({ text: "Hello there" }); expect(await r.call("dictated", {})).toEqual({ text: "" });
  for (const name of ["dictate", "dictated"]) await expect(r.call(name, { n: 3 }, "dev.mini.island")).rejects.toThrow();
  expect(asked).toEqual(["view"]);
});

describe("a text read aloud", () => {
  it("is published by its id, has an entry in the island that does not say what it is, and goes when it is over", async () => {
    const r = rig();
    expect(await r.call("reading", { id: "r1", on: true, at: 1, of: 4 })).toEqual({ ok: true });
    expect(r.last()).toBe("r1");
    expect(r.act.start).toHaveBeenCalledWith(expect.objectContaining({ id: "voice.reading", kind: "media", title: "Reading aloud", progress: 0.25, actions: [{ id: "read-stop", label: "Stop" }] }));
    await r.call("reading", { id: "r1", on: true, at: 2, of: 4 });
    expect(r.act.update).toHaveBeenCalledWith("voice.reading", { progress: 0.5 });
    await r.call("reading", { id: "r1", on: false });
    expect(r.last()).toBe("");
    expect(r.act.end).toHaveBeenCalledWith("voice.reading", { dismissAfterMs: 0 });
  });
  it("gives way when a talk begins, and is refused while one is on", async () => {
    const r = rig();
    await r.call("reading", { id: "r1", on: true });
    r.ctl.dispatch({ type: "open", source: "t" });
    expect(r.last()).toBe("");
    expect(await r.call("reading", { id: "r2", on: true })).toEqual({ ok: false, reason: "busy" });
    expect(r.last()).toBe("");
    r.ctl.dispatch({ type: "close" });
    expect(await r.call("reading", { id: "r2", on: true })).toEqual({ ok: true });
  });
  it("gives way to another view of Voice, and the first one's goodbye does not end the second", async () => {
    const r = rig();
    await r.call("reading", { id: "r1", on: true });
    await r.call("reading", { id: "r2", on: true });
    await r.call("reading", { id: "r1", on: false });
    expect(r.last()).toBe("r2");
  });
  it("is stopped from outside once, and forgotten when its view went away", async () => {
    const r = rig();
    await r.call("reading", { id: "r1", on: true });
    expect(r.p.stopReading()).toBe(true);
    expect(r.p.stopReading()).toBe(false);
    await r.call("reading", { id: "r3", on: true });
    r.fire(READING_LOST_MS);
    expect(r.last()).toBe("");
    expect(r.p.voiceFree()).toBeNull();
  });
  it("is Voice's own business: another app is refused, and so is a wrong id", async () => {
    const r = rig();
    for (const n of ["reading", "words"]) await expect(r.call(n, { id: "r1", on: true }, "dev.mini.island")).rejects.toMatchObject({ code: "not_found" });
    for (const a of [null, {}, { id: 4, on: true }, { id: "<b>", on: true }, { id: "x".repeat(41), on: true }]) await expect(r.call("reading", a)).rejects.toMatchObject({ code: "invalid_input" });
    expect(r.last()).toBe("");
  });
});

describe("the whole of what was said", () => {
  it("is given to Voice's own view, while the published row is cut", async () => {
    const r = rig(), words = "word ".repeat(100).trim();
    r.ctl.dispatch({ type: "open", source: "t" });
    r.ctl.dispatch({ type: "listening", engine: "server", mode: "toggle" });
    r.ctl.dispatch({ type: "stopped" });
    r.ctl.dispatch({ type: "heard", text: words });
    const row = (r.published.at(-1) as unknown as { history: { id: string; text: string }[] }).history[0];
    expect(row?.text).toHaveLength(200);
    expect(await r.call("words", { id: row?.id })).toMatchObject({ text: words });
    expect(await r.call("words", { id: "h99" })).toEqual({ text: "", reply: "" });
  });
});

describe("Mini's own words", () => {
  it("do not wait when nothing is being read", () => {
    const v = fakeVoice(), r = rig();
    waitsForReading(v.tts, () => r.p.voiceFree())?.speak("Hello.", { voice: "", rate: 1 }, () => {});
    expect(v.now).toBe("Hello.");
  });
  it("wait until the reading says it is silent, or a moment at most", async () => {
    const v = fakeVoice(), r = rig(), tts = waitsForReading(v.tts, () => r.p.voiceFree());
    await r.call("reading", { id: "r1", on: true });
    tts?.speak("Hello.", { voice: "", rate: 1 }, () => {});
    expect(r.last()).toBe("");
    await flush();
    expect(v.said).toEqual([]);
    await r.call("reading", { id: "r1", on: false });
    await flush();
    expect(v.now).toBe("Hello.");

    await r.call("reading", { id: "r2", on: true });
    tts?.speak("Again.", { voice: "", rate: 1 }, () => {});
    r.fire(READING_YIELD_MS);
    await flush();
    expect(v.now).toBe("Again.");
  });
  it("are dropped when they are cancelled while they wait", async () => {
    const v = fakeVoice(), r = rig(), tts = waitsForReading(v.tts, () => r.p.voiceFree()), done: string[] = [];
    await r.call("reading", { id: "r1", on: true });
    tts?.speak("Hello.", { voice: "", rate: 1 }, (x) => done.push(x));
    tts?.cancel();
    await r.call("reading", { id: "r1", on: false });
    await flush();
    expect(done).toEqual(["cancel"]);
    expect(v.said).toEqual([]);
    expect(waitsForReading(null, () => null)).toBeNull();
  });
});
