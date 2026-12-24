// The microphone recorded in another window of Mini: what each side is told, and that every way it can end lets go of it.
import { describe, expect, it, vi } from "vitest";
import { createMicElsewhere, MIC_CLIP_MS, MIC_OPEN_MS, type MicRequest } from "./micElsewhere";
import { createMicBridge, type MicFrame } from "./mic";

function rig() {
  const request = { value: null as MicRequest | null };
  const timers: { ms: number; fn: () => void; on: boolean }[] = [];
  let n = 0;
  const mic = createMicElsewhere({ request, newId: () => `m${++n}`, after: (ms, fn) => { const t = { ms, fn, on: true }; timers.push(t); return () => { t.on = false; }; } });
  return { mic, request, fire: (ms: number) => timers.filter((t) => t.on && t.ms === ms).forEach((t) => { t.on = false; t.fn(); }) };
}

describe("a microphone in another window", () => {
  it("is asked for, opened, heard and handed over", async () => {
    const r = rig(), opening = r.mic.open("usb");
    expect(r.request.value).toEqual({ id: "m1", deviceId: "usb" });
    r.mic.receive("m1", { op: "open", mime: "audio/webm" });
    const cap = await opening, heard = vi.fn();
    cap.onLevel?.(heard);
    r.mic.receive("m1", { op: "level", v: .2 });
    expect(heard).toHaveBeenCalledWith(.2);
    const clip = cap.finish();
    expect(r.request.value).toEqual({ id: "m1", deviceId: "usb", stop: true });
    r.mic.receive("m1", { op: "clip", mime: "audio/webm", audio: "AAAA" });
    expect(await clip).toEqual({ mime: "audio/webm", audio: "AAAA" });
    expect(r.request.value).toBeNull();
  });
  it("passes on why it could not open", async () => {
    const r = rig(), opening = r.mic.open("");
    r.mic.receive("m1", { op: "error", name: "NotAllowedError", message: "no" });
    await expect(opening).rejects.toMatchObject({ name: "NotAllowedError" });
    expect(r.request.value).toBeNull();
  });
  it("does not wait for ever, for the question or for the recording", async () => {
    const r = rig(), opening = r.mic.open("");
    r.fire(MIC_OPEN_MS);
    await expect(opening).rejects.toMatchObject({ name: "AbortError" });
    const again = r.mic.open("");
    r.mic.receive("m2", { op: "open", mime: "audio/webm" });
    const clip = (await again).finish();
    r.fire(MIC_CLIP_MS);
    await expect(clip).rejects.toMatchObject({ name: "AbortError" });
    expect(r.request.value).toBeNull();
  });
  it("hears nothing from a recording that is over, and a new one ends the one before", async () => {
    const r = rig(), first = r.mic.open("");
    const second = r.mic.open("");
    await expect(first).rejects.toBeTruthy();
    r.mic.receive("m1", { op: "open", mime: "audio/webm" });
    r.mic.receive("m2", { op: "open", mime: "audio/ogg" });
    expect((await second).mime).toBe("audio/ogg");
  });
});

describe("the bridge with a microphone in another window", () => {
  const frame = () => { const sent: { type: string; [k: string]: unknown }[] = []; return { sent, f: { appId: "dev.mini.voice", post: (m) => { sent.push(m); } } as MicFrame }; };
  const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
  it("goes on when the shell window hides, and delivers what the window recorded when that one closes", async () => {
    const r = rig(), { f, sent } = frame();
    const bridge = createMicBridge({ gate: async () => ({ ok: true }), open: (id) => r.mic.open(id), devices: async () => [], visible: () => true, elsewhere: () => true });
    bridge.handle(f, { type: "mic.start", id: "a" });
    await flush();
    r.mic.receive("m1", { op: "open", mime: "audio/webm" });
    await flush();
    expect(sent.map((m) => m.type)).toContain("mic.started");
    r.mic.receive("m1", { op: "level", v: .1 });
    expect(sent.at(-1)).toMatchObject({ type: "mic.level", value: .1 });
    bridge.windowHidden();
    expect(bridge.release(f, "clip")).toBe(false);
    await flush();
    expect(bridge.active.value).not.toBeNull();
    r.mic.receive("m1", { op: "clip", mime: "audio/webm", audio: "AAAA" });
    await flush();
    expect(sent.at(-1)).toMatchObject({ type: "mic.clip", audio: "AAAA" });
    expect(bridge.active.value).toBeNull();
  });
});
