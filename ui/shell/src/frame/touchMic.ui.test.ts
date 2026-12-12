// @vitest-environment happy-dom
// What it can touch, round seventy-three: a revoked microphone stops at once (portal.html#touch, "It takes effect now";
// LIB-04). The shell's microphone bridge checked the grant only when a recording started, so revoking Microphone on the map
// while an app listened left it listening. Now the person's own revoke (told through tellAccess, in this window or another)
// throws the recording away and tells the app why; nothing is delivered, a put-back starts nothing, and with the switch off
// nothing changes. The real bridge with a fake microphone.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMicBridge, MIC_TAKEN, type MicAccess, type MicBridge, type MicCapture, type MicFrame } from "../state/mic";
import { labTouch, resetLabsForTest } from "../state/labs";

const held = vi.hoisted(() => ({ bridge: null as null | { releaseApp(appId: string, how: "revoked"): boolean } }));
vi.mock("./micRuntime", () => ({
  micBridge: { releaseApp: (appId: string, how: "revoked") => held.bridge?.releaseApp(appId, how) ?? false },
}));

const { stopMicOnLost } = await import("./touchMic");
const { tellAccess } = await import("./touchTold");
const { onToldWord } = await import("./touchToldWindows");

const APP = "dev.mini.voice";
type Sent = { type: string; [k: string]: unknown };

function frame(appId = APP) {
  const sent: Sent[] = [];
  const f: MicFrame = { appId, post: (m) => { sent.push(m as Sent); } };
  return { f, sent, types: () => sent.map((m) => m.type), last: (t: string) => [...sent].reverse().find((m) => m.type === t) };
}

function setup(gate: (appId: string) => Promise<MicAccess> = async () => ({ ok: true })) {
  const caps: (MicCapture & { aborted: boolean; finished: boolean })[] = [];
  const bridge: MicBridge = createMicBridge({
    gate,
    open: async () => {
      const c = { mime: "audio/webm", aborted: false, finished: false, level: () => 0.2, finish: async () => { c.finished = true; return { audio: "QUJD", mime: "audio/webm" }; }, abort: () => { c.aborted = true; } };
      caps.push(c);
      return c;
    },
    devices: async () => [],
    visible: () => true,
  });
  held.bridge = bridge;
  return { bridge, caps };
}

const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const word = (lost: string[], back: string[] = []) => ({ kind: "access", id: "otherwin1", ask: "otherwin1-1", appId: APP, lost, back, ms: 50 });

beforeEach(() => { resetLabsForTest(); labTouch.value = true; });
afterEach(() => { held.bridge = null; resetLabsForTest(); });

describe("stopMicOnLost", () => {
  it("lets go only when the microphone is among what was lost, with the switch on", () => {
    const releaseApp = vi.fn(() => true);
    expect(stopMicOnLost(APP, ["net.fetch"], { releaseApp })).toBe(false);
    expect(stopMicOnLost(APP, [], { releaseApp })).toBe(false);
    expect(releaseApp).not.toHaveBeenCalled();
    expect(stopMicOnLost(APP, ["net.fetch", "device.microphone"], { releaseApp })).toBe(true);
    expect(releaseApp).toHaveBeenCalledWith(APP, "revoked");
    labTouch.value = false;
    releaseApp.mockClear();
    expect(stopMicOnLost(APP, ["device.microphone"], { releaseApp })).toBe(false);
    expect(releaseApp).not.toHaveBeenCalled();
  });
});

describe("a revoked microphone stops at once", () => {
  it("throws the recording away and tells the app why when the person revokes it", async () => {
    const { bridge, caps } = setup();
    const a = frame();
    await bridge.handle(a.f, { type: "mic.start", id: "m1" });
    expect(bridge.active.value).toMatchObject({ appId: APP });
    await tellAccess(APP, ["device.microphone"], [], 20);
    expect(caps[0]?.aborted).toBe(true);
    expect(caps[0]?.finished).toBe(false);
    expect(a.types()).not.toContain("mic.clip");
    expect(a.last("mic.error")).toEqual({ type: "mic.error", re: "m1", name: "NotAllowedError", message: MIC_TAKEN });
    expect(bridge.active.value).toBeNull();
    expect(bridge.holder()).toBeNull();
    // A late stop from the app delivers nothing.
    await bridge.handle(a.f, { type: "mic.stop", id: "m1" });
    expect(a.types()).not.toContain("mic.clip");
  });

  it("stops a microphone that was still opening, before it records anything", async () => {
    let open: (v: MicAccess) => void = () => {};
    const { bridge, caps } = setup(() => new Promise<MicAccess>((r) => { open = r; }));
    const a = frame();
    const started = bridge.handle(a.f, { type: "mic.start", id: "m2" });
    await flush();
    await tellAccess(APP, ["device.microphone"], [], 20);
    open({ ok: true });
    await started;
    expect(caps).toHaveLength(0); // the device is never opened
    expect(a.types()).not.toContain("mic.started");
    expect(a.last("mic.error")).toMatchObject({ re: "m2", name: "NotAllowedError", message: MIC_TAKEN });
    expect(bridge.holder()).toBeNull();
  });

  it("stops it when the revoke was made in another Mini window", async () => {
    const { bridge, caps } = setup();
    const a = frame();
    await bridge.handle(a.f, { type: "mic.start", id: "m3" });
    await onToldWord(word(["device.microphone"]));
    expect(caps[0]?.aborted).toBe(true);
    expect(a.last("mic.error")).toMatchObject({ re: "m3", message: MIC_TAKEN });
  });

  it("leaves the recording alone with the switch off, for another app, another area or a put-back", async () => {
    const { bridge, caps } = setup();
    const a = frame();
    await bridge.handle(a.f, { type: "mic.start", id: "m4" });
    await tellAccess("dev.mini.notes", ["device.microphone"], [], 20);
    await tellAccess(APP, ["net.fetch"], [], 20);
    await tellAccess(APP, [], ["device.microphone"], 20);
    await onToldWord(word([], ["device.microphone"]));
    labTouch.value = false;
    await tellAccess(APP, ["device.microphone"], [], 20);
    await onToldWord(word(["device.microphone"]));
    expect(caps[0]?.aborted).toBe(false);
    expect(a.types()).not.toContain("mic.error");
    expect(bridge.active.value).toMatchObject({ appId: APP });
    await bridge.handle(a.f, { type: "mic.stop", id: "m4" });
    expect(a.last("mic.clip")).toMatchObject({ re: "m4", audio: "QUJD" });
  });
});
