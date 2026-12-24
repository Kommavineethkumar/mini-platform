// Whether Talk and Call show (ui/voiceCalls.ts): only with a Voice that can make calls, one link for the frame, closed with the last button.
import { describe, expect, it } from "vitest";
import { emptyVoiceSession } from "@mini/sdk/voice-session";
import { Calls, callsOf } from "../src/ui/voiceCalls";

function voice(features: string[] | null = ["calls"]) {
  const on: Record<string, ((v: unknown) => void)[]> = { status: [], state: [] };
  const log = { opened: 0, closed: 0, calls: [] as unknown[][] };
  const status = features ? { link: "voice.session", state: "up", peer: { appId: "dev.mini.voice", version: "1.0.0", features } } : { link: "voice.session", state: "down", reason: "no_provider" };
  const mini = { link: { consume: () => {
    log.opened++;
    return { status, on: (e: string, fn: (v: unknown) => void) => { on[e]!.push(fn); return () => { on[e] = on[e]!.filter((x) => x !== fn); }; }, call: async (...a: unknown[]) => { log.calls.push(a); }, close: () => { log.closed++; } };
  } } };
  return { mini: mini as never, log, say: (e: "status" | "state", v: unknown) => { for (const f of on[e]!) f(v); } };
}
const inCall = (title: string, since = 5) => ({ ...emptyVoiceSession(), n: 1, phase: "listening", face: "listening", call: { title, kind: "bot", since } });

describe("calls from a chat", () => {
  it("is ready only when Voice is there and can make calls", () => {
    for (const [features, ready] of [[["calls"], true], [["level-signal"], false], [null, false]] as const) {
      const c = new Calls(voice(features as string[] | null).mini);
      c.watch(() => {});
      expect(c.state.ready).toBe(ready);
    }
    const none = new Calls({} as never);
    none.watch(() => {});
    expect(none.state).toEqual({ ready: false, on: null });
  });

  it("follows the call that is on, and tells the buttons only when it changes", () => {
    const v = voice();
    const c = new Calls(v.mini);
    let told = 0;
    c.watch(() => { told++; });
    told = 0;
    v.say("state", inCall("Scout", 0));
    v.say("state", { ...inCall("Scout", 0), interim: "hello" });
    expect(told).toBe(1);
    v.say("state", inCall("Scout"));
    expect(c.state.on).toMatchObject({ title: "Scout", since: 5 });
    v.say("state", emptyVoiceSession());
    expect(c.state.on).toBeNull();
    expect(told).toBe(3);
    v.say("state", inCall("Scout"));
    v.say("status", { link: "voice.session", state: "down", reason: "crashed" });
    expect(c.state).toEqual({ ready: false, on: null });
  });

  it("opens one link for all buttons and closes it with the last", async () => {
    const v = voice();
    const c = callsOf(v.mini);
    expect(callsOf(v.mini)).toBe(c);
    const [a, b] = [c.watch(() => {}), c.watch(() => {})];
    await c.call("start", { call: {} });
    expect(v.log).toMatchObject({ opened: 1, closed: 0, calls: [["start", { call: {} }]] });
    a(); b();
    expect(v.log.closed).toBe(1);
    await expect(c.call("end")).rejects.toThrow("Voice is not running.");
  });
});
