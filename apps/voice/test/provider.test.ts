import { describe, expect, it, vi } from "vitest";
import type { Choice } from "../src/core/providers";
import { initial, reduce, face as faceOf, type Event } from "../src/core/session";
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
    expect(activityFor("off", 0)).toBeNull();
    expect(JSON.stringify(activityFor("listening", 0))).not.toMatch(/interim|heard/);
    expect(activityFor("error", 0)!.priority).toBe("urgent");
    expect(activityFor("muted", 0)!.compactText).toBe("Muted");
  });
});

describe("SessionProvider", () => {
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
