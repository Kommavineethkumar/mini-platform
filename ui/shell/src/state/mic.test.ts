import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseAppMessage } from "./bridgeMsg";
import { clampMaxMs, createMicBridge, levelEveryMs, micAccess, parseMicMessage, type MicAccess, type MicCapture, type MicDeps, type MicFrame, type MicGrant, MIC_LONGEST_MS } from "./mic";

const app = (caps: string[] = ["device.microphone"], scope = { kind: "user" }) => ({ scope, manifest: { capabilities: caps.map((id) => ({ id })) } });
const grant = (over: Partial<MicGrant> = {}): MicGrant => ({ capability: "device.microphone", decision: "allow", scope: { kind: "user" }, createdAt: 1, ...over });

describe("micAccess (who may use the microphone)", () => {
  it("needs the capability declared in the manifest", () => {
    expect(micAccess(app([]), [grant()])).toMatchObject({ ok: false, reason: "not_declared" });
    expect(micAccess(app(["notify"]), [grant()])).toMatchObject({ ok: false, reason: "not_declared" });
  });
  it("needs an Allow grant, not just a declaration", () => {
    expect(micAccess(app(), [])).toMatchObject({ ok: false, reason: "not_granted" });
    expect(micAccess(app(), [grant({ decision: "deny" })])).toMatchObject({ ok: false, reason: "not_granted" });
    expect(micAccess(app(), [grant({ decision: "ask" })])).toMatchObject({ ok: false, reason: "not_granted" });
    expect(micAccess(app(), [grant()])).toEqual({ ok: true });
  });
  it("ignores grants for other capabilities and expired grants", () => {
    expect(micAccess(app(), [grant({ capability: "shell.views" })])).toMatchObject({ ok: false });
    expect(micAccess(app(), [grant({ expiresAt: 500 })], 1000)).toMatchObject({ ok: false });
    expect(micAccess(app(), [grant({ expiresAt: 5000 })], 1000)).toEqual({ ok: true });
  });
  it("lets a deny for this install's scope beat an older allow, like the host", () => {
    const grants = [grant({ createdAt: 1 }), grant({ decision: "deny", createdAt: 2 })];
    expect(micAccess(app(), grants)).toMatchObject({ ok: false, reason: "not_granted" });
    // An allow in another scope does not count when this install's own scope has a deny.
    expect(micAccess(app(["device.microphone"], { kind: "workspace" }), [grant({ scope: { kind: "user" } }), grant({ scope: { kind: "workspace" }, decision: "deny", createdAt: 0 })])).toMatchObject({ ok: false });
  });
});

describe("mic messages from apps", () => {
  const win = {};
  const parse = (data: unknown) => parseAppMessage({ data, source: win, origin: "null" }, win);
  it("are validated like the rest of the bridge", () => {
    expect(parse({ mini: 1, type: "mic.start", id: "m1", deviceId: "dev", maxMs: 5000 })).toEqual({ type: "mic.start", id: "m1", deviceId: "dev", maxMs: 5000 });
    expect(parse({ mini: 1, type: "mic.stop", id: "m1" })).toEqual({ type: "mic.stop", id: "m1" });
    expect(parse({ mini: 1, type: "mic.cancel", id: "m1" })).toEqual({ type: "mic.cancel", id: "m1" });
    expect(parse({ mini: 1, type: "mic.devices", id: "m2" })).toEqual({ type: "mic.devices", id: "m2" });
  });
  it("drop a missing or oversize id, junk fields and messages meant for the app", () => {
    expect(parse({ mini: 1, type: "mic.start" })).toBeNull();
    expect(parse({ mini: 1, type: "mic.start", id: "x".repeat(300) })).toBeNull();
    expect(parse({ mini: 1, type: "mic.start", id: 4 })).toBeNull();
    expect(parse({ mini: 1, type: "mic.start", id: "a", deviceId: 5, maxMs: "soon" })).toEqual({ type: "mic.start", id: "a", deviceId: undefined, maxMs: undefined });
    expect(parse({ mini: 1, type: "mic.clip", re: "a", audio: "AAAA" })).toBeNull();
    expect(parse({ mini: 1, type: "mic.level", value: 0.5 })).toBeNull();
    expect(parseMicMessage({ type: "mic.nope", id: "a" })).toBeNull();
  });
  it("clamp the recording length", () => {
    expect(clampMaxMs(undefined)).toBe(120_000);
    expect(clampMaxMs(9_999_999)).toBe(1_800_000);
    expect(clampMaxMs(5)).toBe(500);
    expect(clampMaxMs(8000)).toBe(8000);
  });
});

// ---------------------------------------------------------------- the controller, with a fake microphone

type Sent = { type: string; [k: string]: unknown };
function frame(appId: string) {
  const sent: Sent[] = [];
  const f: MicFrame = { appId, post: (m) => void sent.push(m as Sent) };
  return { f, sent, types: () => sent.map((m) => m.type), last: (t: string) => [...sent].reverse().find((m) => m.type === t) };
}
function fakeMic() {
  const caps: (MicCapture & { aborted: boolean; finished: boolean })[] = [];
  const open = vi.fn(async (_id: string): Promise<MicCapture> => {
    const c = {
      mime: "audio/webm;codecs=opus", aborted: false, finished: false,
      level: () => 0.25,
      finish: async () => { c.finished = true; return { audio: "QUJD", mime: "audio/webm;codecs=opus" }; },
      abort: () => { c.aborted = true; },
    };
    caps.push(c);
    return c;
  });
  return { caps, open };
}
function setup(over: Partial<MicDeps> = {}, access: Record<string, MicAccess> = {}) {
  const mic = fakeMic();
  const gate = vi.fn(async (appId: string): Promise<MicAccess> => access[appId] ?? { ok: true });
  const bridge = createMicBridge({ gate, open: mic.open, devices: async () => [{ id: "d1", label: "Built-in" }], visible: () => true, ...over });
  return { bridge, mic, gate };
}
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

describe("microphone bridge", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("records for an allowed app: pending, started, levels, then a clip on stop", async () => {
    const { bridge, mic } = setup();
    const a = frame("dev.mini.voice");
    await bridge.handle(a.f, { type: "mic.start", id: "m1" });
    expect(a.types().slice(0, 2)).toEqual(["mic.pending", "mic.started"]);
    expect(a.last("mic.started")).toMatchObject({ re: "m1", mime: "audio/webm;codecs=opus" });
    expect(bridge.active.value).toMatchObject({ appId: "dev.mini.voice" });
    vi.advanceTimersByTime(200);
    expect(a.sent.filter((m) => m.type === "mic.level").length).toBe(5);
    expect(a.last("mic.level")).toMatchObject({ value: 0.25 });
    await bridge.handle(a.f, { type: "mic.stop", id: "m1" });
    expect(a.last("mic.clip")).toMatchObject({ re: "m1", audio: "QUJD", mime: "audio/webm;codecs=opus", peak: 0.25, reason: "stop" });
    expect(mic.caps[0].finished).toBe(true);
    expect(bridge.active.value).toBeNull();
    expect(bridge.holder()).toBeNull();
    const n = a.sent.length;
    vi.advanceTimersByTime(500);
    expect(a.sent.length).toBe(n); // no more levels after the clip
  });

  it("hands a long recording over in parts, each at a quiet moment, and the rest with the clip", async () => {
    let level = 0.25, n = 0;
    const cuts: string[] = [];
    const { bridge } = setup({ open: async () => ({ mime: "audio/webm", level: () => level, finish: async () => ({ audio: "END", mime: "audio/webm" }), cut: async () => { cuts.push("c"); return { audio: `P${n++}`, mime: "audio/webm" }; }, abort: () => {} }) });
    const a = frame("dev.mini.voice"), parts = () => a.sent.filter((m) => m.type === "mic.part");
    await bridge.handle(a.f, { type: "mic.start", id: "m1", partMs: 10_000, maxMs: 9_999_999 });
    expect(a.last("mic.started")).toMatchObject({ partMs: 10_000 });
    await vi.advanceTimersByTimeAsync(12_000);
    expect(parts()).toEqual([]); // somebody is talking
    level = 0.01;
    await vi.advanceTimersByTimeAsync(100);
    expect(parts()).toMatchObject([{ re: "m1", n: 0, audio: "P0", peak: 0.25 }]);
    level = 0.25;
    // Nobody pauses for breath: it is cut all the same.
    await vi.advanceTimersByTimeAsync(16_100);
    expect(parts()).toHaveLength(2);
    // Longer than one clip may be.
    await vi.advanceTimersByTimeAsync(200_000);
    expect(bridge.active.value).not.toBeNull();
    const before = parts().length;
    await bridge.handle(a.f, { type: "mic.stop", id: "m1" });
    expect(a.last("mic.clip")).toMatchObject({ re: "m1", audio: "END", reason: "stop" });
    expect(a.last("mic.clip")?.durationMs).toBeLessThan(16_100);
    expect(cuts).toHaveLength(before);
  });

  it("records in one piece where the microphone cannot be cut, and says so", async () => {
    const { bridge } = setup();
    const a = frame("dev.mini.voice");
    await bridge.handle(a.f, { type: "mic.start", id: "m1", partMs: 10_000, maxMs: 9_999_999 });
    expect(a.last("mic.started")).not.toHaveProperty("partMs");
    await vi.advanceTimersByTimeAsync(MIC_LONGEST_MS + 100);
    expect(a.last("mic.clip")).toMatchObject({ reason: "max" });
    expect(a.types()).not.toContain("mic.part");
  });

  it("refuses an app without the grant, and never opens the microphone for it", async () => {
    const { bridge, mic } = setup({}, { "dev.evil": { ok: false, reason: "not_granted", message: "You have not allowed this app to use the microphone." } });
    const e = frame("dev.evil");
    await bridge.handle(e.f, { type: "mic.start", id: "m1" });
    expect(e.types()).toEqual(["mic.pending", "mic.error"]);
    expect(e.last("mic.error")).toMatchObject({ re: "m1", name: "NotAllowedError" });
    expect(mic.open).not.toHaveBeenCalled();
    expect(bridge.active.value).toBeNull();
    // The device list is gated too: labels of the person's hardware are not for any app.
    await bridge.handle(e.f, { type: "mic.devices", id: "m2" });
    expect(e.last("mic.error")).toMatchObject({ re: "m2", name: "NotAllowedError" });
    expect(e.sent.some((m) => m.type === "mic.devices")).toBe(false);
  });

  it("asks the grant check on every start, so a revoked grant stops the next recording", async () => {
    const access: Record<string, MicAccess> = {};
    const { bridge, gate } = setup({}, access);
    const a = frame("dev.mini.voice");
    await bridge.handle(a.f, { type: "mic.start", id: "m1" });
    await bridge.handle(a.f, { type: "mic.cancel", id: "m1" });
    access["dev.mini.voice"] = { ok: false, reason: "not_granted", message: "revoked" };
    await bridge.handle(a.f, { type: "mic.start", id: "m2" });
    expect(a.last("mic.error")).toMatchObject({ re: "m2", name: "NotAllowedError", message: "revoked" });
    expect(gate).toHaveBeenCalledTimes(2);
  });

  it("serves the device list to an allowed app", async () => {
    const { bridge } = setup();
    const a = frame("dev.mini.voice");
    await bridge.handle(a.f, { type: "mic.devices", id: "d" });
    expect(a.types()).toEqual(["mic.pending", "mic.devices"]);
    expect(a.last("mic.devices")).toMatchObject({ re: "d", devices: [{ id: "d1", label: "Built-in" }] });
  });

  it("sends audio only to the frame that asked", async () => {
    const { bridge } = setup();
    const a = frame("dev.mini.voice"), b = frame("dev.mini.voice"), c = frame("dev.other");
    await bridge.handle(a.f, { type: "mic.start", id: "m1" });
    // Another frame (even of the same app) cannot start, stop or cancel A's recording.
    await bridge.handle(b.f, { type: "mic.start", id: "m1" });
    expect(b.last("mic.error")).toMatchObject({ re: "m1", name: "NotReadableError" });
    await bridge.handle(b.f, { type: "mic.stop", id: "m1" });
    await bridge.handle(c.f, { type: "mic.stop", id: "m1" });
    await bridge.handle(b.f, { type: "mic.cancel", id: "m1" });
    expect(bridge.holder()).toBe(a.f);
    vi.advanceTimersByTime(200);
    await bridge.handle(a.f, { type: "mic.stop", id: "m1" });
    expect(a.sent.some((m) => m.type === "mic.clip")).toBe(true);
    for (const other of [b, c]) {
      expect(other.sent.some((m) => ["mic.clip", "mic.level", "mic.started"].includes(m.type))).toBe(false);
    }
  });

  it("ignores a stop with the wrong id", async () => {
    const { bridge } = setup();
    const a = frame("dev.mini.voice");
    await bridge.handle(a.f, { type: "mic.start", id: "m1" });
    await bridge.handle(a.f, { type: "mic.stop", id: "other" });
    expect(bridge.holder()).toBe(a.f);
    expect(a.sent.some((m) => m.type === "mic.clip")).toBe(false);
  });

  it("stops by itself at maxMs and delivers the clip", async () => {
    const { bridge } = setup();
    const a = frame("dev.mini.voice");
    await bridge.handle(a.f, { type: "mic.start", id: "m1", maxMs: 3000 });
    await vi.advanceTimersByTimeAsync(2900);
    expect(a.sent.some((m) => m.type === "mic.clip")).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(a.last("mic.clip")).toMatchObject({ re: "m1", reason: "max" });
    expect(bridge.active.value).toBeNull();
  });

  it("stops after two minutes unless asked, and caps what is asked at thirty", async () => {
    const { bridge } = setup();
    const a = frame("dev.mini.voice");
    await bridge.handle(a.f, { type: "mic.start", id: "m1" });
    await vi.advanceTimersByTimeAsync(121_000);
    expect(a.last("mic.clip")).toMatchObject({ re: "m1", reason: "max" });
    expect([clampMaxMs(undefined), clampMaxMs(10 * 60_000), clampMaxMs(5 * 3_600_000), clampMaxMs(1)]).toEqual([120_000, 600_000, 1_800_000, 500]);
  });

  it("lets go of the microphone when the frame unmounts (and tells nobody)", async () => {
    const { bridge, mic } = setup();
    const a = frame("dev.mini.voice");
    await bridge.handle(a.f, { type: "mic.start", id: "m1" });
    const n = a.sent.length;
    bridge.release(a.f, "drop");
    expect(mic.caps[0].aborted).toBe(true);
    expect(bridge.active.value).toBeNull();
    expect(bridge.holder()).toBeNull();
    vi.advanceTimersByTime(1000);
    expect(a.sent.length).toBe(n);
  });

  it("delivers the clip so far when the frame hides, to that frame only", async () => {
    const { bridge, mic } = setup();
    const a = frame("dev.mini.voice"), b = frame("dev.other");
    await bridge.handle(a.f, { type: "mic.start", id: "m1" });
    bridge.release(b.f, "clip"); // some other frame hiding changes nothing
    expect(bridge.holder()).toBe(a.f);
    bridge.release(a.f, "clip");
    await flush();
    expect(a.last("mic.clip")).toMatchObject({ re: "m1", reason: "hidden" });
    expect(mic.caps[0].finished).toBe(true);
    expect(b.sent).toEqual([]);
    expect(bridge.active.value).toBeNull();
  });

  it("stops and tells the app when the app is stopped", async () => {
    const { bridge, mic } = setup();
    const a = frame("dev.mini.voice");
    await bridge.handle(a.f, { type: "mic.start", id: "m1" });
    bridge.releaseApp("dev.other");
    expect(bridge.holder()).toBe(a.f);
    bridge.releaseApp("dev.mini.voice");
    expect(mic.caps[0].aborted).toBe(true);
    expect(a.last("mic.error")).toMatchObject({ re: "m1", name: "AbortError" });
    expect(bridge.active.value).toBeNull();
  });

  it("gives the microphone straight back when the frame goes away during the permission prompt", async () => {
    let allow!: (c: MicCapture) => void;
    const cap = { mime: "audio/webm", level: () => 0, finish: async () => ({ audio: "", mime: "audio/webm" }), abort: vi.fn() };
    const { bridge } = setup({ open: () => new Promise<MicCapture>((ok) => { allow = ok; }) });
    const a = frame("dev.mini.voice");
    const started = bridge.handle(a.f, { type: "mic.start", id: "m1" });
    await flush();
    bridge.release(a.f, "drop");
    allow(cap);
    await started;
    expect(cap.abort).toHaveBeenCalled();
    expect(a.sent.some((m) => m.type === "mic.started")).toBe(false);
    expect(bridge.active.value).toBeNull();
    expect(bridge.holder()).toBeNull();
  });

  it("refuses a second start while the first is still waiting for the browser prompt", async () => {
    let allow!: (c: MicCapture) => void;
    const { bridge } = setup({ open: () => new Promise<MicCapture>((ok) => { allow = ok; }) });
    const a = frame("dev.mini.voice"), b = frame("dev.other");
    const first = bridge.handle(a.f, { type: "mic.start", id: "m1" });
    await flush();
    await bridge.handle(b.f, { type: "mic.start", id: "m9" });
    expect(b.last("mic.error")).toMatchObject({ name: "NotReadableError" });
    allow({ mime: "audio/webm", level: () => 0, finish: async () => ({ audio: "", mime: "" }), abort() {} });
    await first;
    expect(a.sent.some((m) => m.type === "mic.started")).toBe(true);
  });

  it("does not start in a background window", async () => {
    const { bridge, mic } = setup({ visible: () => false });
    const a = frame("dev.mini.voice");
    await bridge.handle(a.f, { type: "mic.start", id: "m1" });
    expect(a.last("mic.error")).toMatchObject({ name: "NotAllowedError" });
    expect(mic.open).not.toHaveBeenCalled();
  });

  it("passes a browser refusal on with its DOMException name", async () => {
    const { bridge } = setup({ open: async () => { throw Object.assign(new Error("Permission denied"), { name: "NotAllowedError" }); } });
    const a = frame("dev.mini.voice");
    await bridge.handle(a.f, { type: "mic.start", id: "m1" });
    expect(a.last("mic.error")).toMatchObject({ re: "m1", name: "NotAllowedError", message: "Permission denied" });
    expect(bridge.holder()).toBeNull();
    // and the microphone is free for the next try
    await bridge.handle(a.f, { type: "mic.start", id: "m2" });
    expect(a.last("mic.error")).toMatchObject({ re: "m2" });
  });

  it("the person can stop it from the indicator and the app still gets its clip", async () => {
    const { bridge } = setup();
    const a = frame("dev.mini.voice");
    await bridge.handle(a.f, { type: "mic.start", id: "m1" });
    bridge.stopByUser();
    await flush();
    expect(a.last("mic.clip")).toMatchObject({ re: "m1", reason: "user" });
    expect(bridge.active.value).toBeNull();
  });
});

describe("level meter rate", () => {
  it("is 25 updates a second unless the app asks for more, and never outside 10..60", () => {
    expect(levelEveryMs()).toBe(40);
    expect(levelEveryMs(60)).toBe(17);
    expect(levelEveryMs(30)).toBe(33);
    expect(levelEveryMs(500)).toBe(17);
    expect(levelEveryMs(1)).toBe(100);
    expect(parseMicMessage({ type: "mic.start", id: "a", levelHz: 60 })).toMatchObject({ levelHz: 60 });
    expect(parseMicMessage({ type: "mic.start", id: "a", levelHz: "fast" })).toMatchObject({ levelHz: undefined });
  });
});
