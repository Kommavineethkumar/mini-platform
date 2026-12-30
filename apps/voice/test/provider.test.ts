import { describe, expect, it, vi } from "vitest";
import type { Choice } from "../src/core/providers";
import { initial, reduce, face as faceOf, type Event } from "../src/core/session";
import { SETUP } from "../src/core/errors";
import type { Session } from "../src/core/types";
import { activityFor, SessionProvider, snapshot, type ActivityApi, type SessionSource } from "../src/session/provider";

function fakeCtl() {
  const subs = new Set<() => void>();
  const calls: string[] = [];
  const ctl = {
    s: initial() as Session, choice: { engine: "server", label: "gpt-5" } as Choice, speaking: false, levelSink: null as ((v: number) => void) | null,
    get face() { return faceOf(ctl.s); },
    subscribe: (f: () => void) => { subs.add(f); return () => subs.delete(f); },
    dispatch(e: Event) { ctl.s = reduce(ctl.s, e); subs.forEach((f) => f()); },
    start: async (s: string) => { calls.push(`start:${s}`); }, press: async (s: string) => { calls.push(`press:${s}`); }, release: () => { calls.push("release"); },
    orbClick: () => { calls.push("orb"); }, done: () => { calls.push("done"); }, end: () => { calls.push("end"); }, toggleMute: () => { calls.push("mute"); },
    retry: () => { calls.push("retry"); }, stopSpeaking: () => { calls.push("stopSpeaking"); },
    say: async (t: string) => { calls.push(`say:${t}`); return { spoken: true }; },
  };
  return { ctl: ctl as typeof ctl & SessionSource, calls };
}
function rig(withActivities = true) {
  const f = fakeCtl();
  const published: any[] = [], signals: number[][] = [];
  let onCall: ((n: string, a: unknown, from: { appId: string }) => unknown) | undefined;
  const act = { start: vi.fn(async () => ({})), update: vi.fn(async () => ({})), end: vi.fn(async () => ({})) } satisfies ActivityApi;
  const closed = vi.fn();
  const p = new SessionProvider({
    ctl: f.ctl, activities: withActivities ? act : null, settings: () => ({ wake: "listen" }) as never, now: () => 5000,
    shortcut: () => ({ accelerator: "Mod+Shift+Space", supported: true, registered: false }),
    provide: (_l, o) => { onCall = o.onCall; return { publish: (d) => published.push(d), signal: (v) => signals.push(v), close: closed }; },
  });
  return { ...f, p, published, signals, act, call: (n: string, a?: unknown) => onCall!(n, a ?? null, { appId: "dev.mini.island" }), closed };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("snapshot", () => {
  it("carries the words for the face and never more than the link allows", () => {
    const f = fakeCtl();
    f.ctl.dispatch({ type: "open", source: "t" });
    f.ctl.dispatch({ type: "listening", engine: "browser", mode: "hold" });
    f.ctl.dispatch({ type: "interim", text: "x".repeat(2000) });
    const s = snapshot(f.ctl, [], { wake: "listen" }, { accelerator: "", supported: true, registered: false });
    expect(s).toMatchObject({ phase: "listening", face: "listening", mode: "hold", status: "Listening", muteLabel: "Mute" });
    expect(s.interim.length).toBe(400);
    expect(JSON.stringify(s).length).toBeLessThan(8192);
  });
});

describe("the voice activity", () => {
  it("is absent at rest, never carries the words, and is more urgent for an error", () => {
    expect(activityFor("off")).toBeNull();
    expect(JSON.stringify(activityFor("listening"))).not.toMatch(/interim|heard/);
    expect(activityFor("error")!.priority).toBe("urgent");
    expect(activityFor("muted")!.compactText).toBe("Muted");
  });
});

describe("SessionProvider", () => {
  it("says what is wrong in the island, and shows neither Recording nor a clock while nothing is recorded", async () => {
    const r = rig();
    r.ctl.dispatch({ type: "open", source: "t" }); await tick();
    r.ctl.dispatch({ type: "fail", error: SETUP }); await tick();
    const [shown] = r.act.start.mock.calls.at(-1) as unknown as [Record<string, unknown>];
    expect(shown).toMatchObject({ id: "voice.session", kind: "generic", title: "Voice needs a speech model", priority: "urgent", actions: [{ id: "end", label: "Close" }] });
    expect(String(shown.subtitle).replace(/\u00a0/g, " ")).toContain("Add one in Settings › Agent › Models.");
    expect(String(shown.subtitle).length).toBeLessThanOrEqual(120);
    expect(shown).not.toHaveProperty("startedAt");
    // it listens again: a recording once more, from now
    r.ctl.dispatch({ type: "listening", engine: "server", mode: "toggle" }); await tick();
    expect(r.act.start).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "recording", title: "Listening", startedAt: 5000 }));
    const long = activityFor("error", null, false, { kind: "transcribe", message: "The service said no. ".repeat(20) })!;
    expect(long.title).toBe("Your words were not turned into text");
    expect(long.subtitle!.length).toBeLessThanOrEqual(120);
  });
  it("starts a call when asked to, and refuses one it cannot place", async () => {
    const r = rig();
    const called = vi.fn(async () => {});
    Object.assign(r.ctl, { call: called });
    await r.call("start", { source: "agent", call: { id: "b1", title: "Scout", kind: "bot" } });
    expect(called).toHaveBeenCalledWith({ id: "b1", title: "Scout", kind: "bot" }, "agent");
    await expect(Promise.resolve().then(() => r.call("start", { call: { id: "b1", kind: "door" } }))).rejects.toMatchObject({ code: "invalid_input" });
    expect(called).toHaveBeenCalledTimes(1);
    await r.call("start", { source: "island" });
    expect(r.calls).toEqual(["start:island"]);
  });
  it("gives each turn of a call a row of its own, and names the call in the state", () => {
    const r = rig();
    const turn = (text: string, reply: string) => {
      r.ctl.dispatch({ type: "listening", engine: "server", mode: "toggle" });
      r.ctl.dispatch({ type: "heard", text });
      r.ctl.dispatch({ type: "answer", text: reply, kind: "reply" });
    };
    r.ctl.dispatch({ type: "open", source: "t", call: { id: "b1", title: "Scout", kind: "bot" } });
    r.ctl.dispatch({ type: "picked", at: 4000 });
    turn("What changed?", "Two notes.");
    turn("Which ones?", "Plan and Budget.");
    const last = r.published.at(-1);
    expect(last.call).toEqual({ title: "Scout", kind: "bot", since: 4000 });
    expect(last.history.map((h: { text: string; reply: string }) => [h.text, h.reply])).toEqual([["Which ones?", "Plan and Budget."], ["What changed?", "Two notes."]]);
    expect(new Set(last.history.map((h: { id: string }) => h.id)).size).toBe(2);
  });
  it("publishes the state when the session changes, and not when nothing changed", async () => {
    const r = rig();
    const n0 = r.published.length;
    r.ctl.dispatch({ type: "open", source: "t" });
    expect(r.published.length).toBe(n0 + 1);
    expect(r.published.at(-1)).toMatchObject({ phase: "starting", n: 1 });
    r.ctl.dispatch({ type: "open", source: "t" }); // already open: the reducer keeps the same state
    expect(r.published.length).toBe(n0 + 1);
  });
  it("forwards each input level as a signal, clamped", () => {
    const r = rig();
    r.ctl.levelSink!(0.4); r.ctl.levelSink!(7); r.ctl.levelSink!(-2);
    expect(r.signals).toEqual([[0.4], [1], [0]]);
  });
  it("keeps a history of what was asked (newest first, five at most) with the Agent's progress", () => {
    const r = rig();
    for (let i = 1; i <= 7; i++) {
      r.ctl.dispatch({ type: "close" });
      r.ctl.dispatch({ type: "open", source: "t" });
      r.ctl.dispatch({ type: "listening", engine: "server", mode: "toggle" });
      r.ctl.dispatch({ type: "heard", text: `ask ${i}` });
    }
    r.ctl.dispatch({ type: "agent", status: "running" });
    const h = r.published.at(-1).history;
    expect(h.map((x: any) => x.text)).toEqual(["ask 7", "ask 6", "ask 5", "ask 4", "ask 3"]);
    expect(h[0].agent).toBe("running");
  });
  it("keeps Mini's latest answer to each request for Replay, not a later turn's (VOI-06)", () => {
    const r = rig();
    r.ctl.dispatch({ type: "open", source: "t" });
    r.ctl.dispatch({ type: "listening", engine: "server", mode: "toggle" });
    r.ctl.dispatch({ type: "heard", text: "what's on today?" });
    expect(r.published.at(-1).history[0].reply).toBe("");
    r.ctl.dispatch({ type: "answer", text: "Sent to the Agent.", kind: "confirm" });
    r.ctl.dispatch({ type: "answer", text: "Design crit at 3:00.", kind: "reply" });
    expect(r.published.at(-1).history[0]).toMatchObject({ text: "what's on today?", reply: "Design crit at 3:00." });
    r.ctl.dispatch({ type: "listening", engine: "server", mode: "toggle" });
    r.ctl.dispatch({ type: "heard", text: "and tomorrow?" });
    r.ctl.dispatch({ type: "answer", text: "Nothing yet.", kind: "reply" });
    // The later turn is a row of its own, so what was said in a follow-up is not lost from Recent.
    expect(r.published.at(-1).history.map((h: { text: string; reply: string }) => [h.text, h.reply])).toEqual([["and tomorrow?", "Nothing yet."], ["what's on today?", "Design crit at 3:00."]]);
  });
  it("publishes when the session closes for silence, and Keep listening reaches the controller (VOI-02)", async () => {
    const r = rig();
    const keep = vi.fn();
    Object.assign(r.ctl, { keep, closesAt: null });
    r.ctl.dispatch({ type: "open", source: "t" });
    expect(r.published.at(-1).closesAt).toBeNull();
    r.ctl.closesAt = 90_000;
    r.ctl.dispatch({ type: "ready" });
    expect(r.published.at(-1).closesAt).toBe(90_000);
    expect(await r.call("keep")).toEqual({ ok: true });
    expect(keep).toHaveBeenCalledTimes(1);
  });
  it("answers the known calls and refuses others", async () => {
    const r = rig();
    for (const n of ["start", "press", "release", "orb", "done", "mute", "retry", "end", "stopSpeaking"]) expect(await r.call(n)).toEqual({ ok: true });
    expect(r.calls).toEqual(["start:island", "press:island", "release", "orb", "done", "mute", "retry", "end", "stopSpeaking"]);
    expect(await r.call("say", { text: "hello" })).toEqual({ spoken: true });
    await expect(Promise.resolve().then(() => r.call("rm"))).rejects.toThrow(/Unknown call/);
  });
  it("starts, updates and ends one activity for the session", async () => {
    const r = rig();
    r.ctl.dispatch({ type: "open", source: "t" }); await tick();
    expect(r.act.start).toHaveBeenCalledWith(expect.objectContaining({ id: "voice.session", kind: "recording", title: "Voice is starting", actions: [{ id: "end", label: "End" }] }));
    r.ctl.dispatch({ type: "listening", engine: "server", mode: "hold" }); await tick();
    expect(r.act.update).toHaveBeenCalledWith("voice.session", expect.objectContaining({ title: "Listening" }));
    r.ctl.dispatch({ type: "interim", text: "words" }); await tick();
    expect(r.act.update).toHaveBeenCalledTimes(1); // wording of the activity did not change
    r.ctl.dispatch({ type: "close" }); await tick();
    expect(r.act.end).toHaveBeenCalledWith("voice.session", { dismissAfterMs: 0 });
  });
  it("works without the activities API (an older host)", async () => {
    const r = rig(false);
    r.ctl.dispatch({ type: "open", source: "t" }); await tick();
    expect(r.published.at(-1)).toMatchObject({ phase: "starting" });
  });
  it("dispose lets go of the link", () => {
    const r = rig();
    r.p.dispose();
    expect(r.closed).toHaveBeenCalled();
    expect(r.ctl.levelSink).toBeNull();
  });
});
