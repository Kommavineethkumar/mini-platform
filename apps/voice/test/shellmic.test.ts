import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** A tiny stand-in for `window` and the shell on the other side of postMessage. */
function fakeShell(opts: { answer?: boolean } = {}) {
  const listeners: ((e: { data: unknown; source: unknown }) => void)[] = [];
  const sent: unknown[] = [];
  const parent = {
    postMessage(m: unknown) {
      sent.push(m);
      if (opts.answer === false) return;
      queueMicrotask(() => shell(m));
    },
  };
  const toApp = (data: unknown) => listeners.forEach((l) => l({ data, source: parent }));
  let shell: (m: unknown) => void = () => {};
  (globalThis as any).window = {
    parent, origin: "null",
    addEventListener: (_t: string, l: any) => listeners.push(l),
    setTimeout: (f: () => void, ms: number) => setTimeout(f, ms),
    clearTimeout: (t: any) => clearTimeout(t),
  };
  return { sent, toApp, onMessage: (f: (m: any) => void) => { shell = f; } };
}

describe("shell-mediated microphone", () => {
  beforeEach(() => { vi.resetModules(); vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); delete (globalThis as any).window; });

  it("records through the bridge: start, levels, stop, clip", async () => {
    const s = fakeShell();
    s.onMessage((m) => {
      if (m.type === "mic.start") { s.toApp({ mini: 1, type: "mic.pending", re: m.id }); s.toApp({ mini: 1, type: "mic.started", re: m.id, mime: "audio/webm;codecs=opus" }); }
      if (m.type === "mic.stop") s.toApp({ mini: 1, type: "mic.clip", re: m.id, mime: "audio/webm;codecs=opus", audio: "QUJD", durationMs: 1500, peak: 0.2 });
    });
    const { startShellRecording } = await import("../src/platform/shellmic");
    const levels: number[] = [];
    const rec = await startShellRecording({ deviceId: "mic-2", onLevel: (v) => levels.push(v), maxMs: 120000, onAutoStop: () => { throw new Error("not auto"); } });
    expect(s.sent[0]).toMatchObject({ mini: 1, type: "mic.start", deviceId: "mic-2", maxMs: 120000, levelHz: 60 });
    s.toApp({ mini: 1, type: "mic.level", value: 0.3 });
    s.toApp({ mini: 1, type: "mic.level", value: 0.05 });
    expect(levels).toHaveLength(2);
    expect(levels[0]).toBeGreaterThan(0.2);
    const clip = await rec.stop();
    expect(s.sent.at(-1)).toMatchObject({ type: "mic.stop" });
    expect(clip).toMatchObject({ mime: "audio/webm;codecs=opus", durationMs: 1500 });
    expect(clip.peak).toBeGreaterThanOrEqual(0.3); // the loudest level seen, not only the shell's own figure
    expect(await clip.audio()).toBe("QUJD");
  });

  it("one that is let go late leaves the meter of the next one alone", async () => {
    const s = fakeShell();
    s.onMessage((m) => { if (m.type === "mic.start") { s.toApp({ mini: 1, type: "mic.pending", re: m.id }); s.toApp({ mini: 1, type: "mic.started", re: m.id, mime: "audio/webm" }); } });
    const { startShellRecording } = await import("../src/platform/shellmic");
    const levels: number[] = [], o = { deviceId: "", maxMs: 1000, onAutoStop: () => {} };
    const first = await startShellRecording({ ...o, onLevel: () => {} });
    await startShellRecording({ ...o, onLevel: (v) => levels.push(v) });
    first.cancel();
    s.toApp({ mini: 1, type: "mic.level", value: 0.3 });
    expect(levels).toHaveLength(1);
  });

  it("the shell stopping by itself at maxMs ends the recording", async () => {
    const s = fakeShell();
    let startId = "";
    s.onMessage((m) => { if (m.type === "mic.start") { startId = m.id; s.toApp({ mini: 1, type: "mic.pending", re: m.id }); s.toApp({ mini: 1, type: "mic.started", re: m.id }); } });
    const { startShellRecording } = await import("../src/platform/shellmic");
    const auto = vi.fn();
    const rec = await startShellRecording({ deviceId: "", onLevel: () => {}, maxMs: 1000, onAutoStop: auto });
    s.toApp({ mini: 1, type: "mic.clip", re: startId, mime: "audio/webm", audio: "QQ==", durationMs: 1000, peak: 0.1 });
    expect(auto).toHaveBeenCalledOnce();
    expect(await (await rec.stop()).audio()).toBe("QQ==");
  });

  it("maps shell errors to the names the error messages use", async () => {
    const s = fakeShell();
    s.onMessage((m) => { if (m.type === "mic.start") { s.toApp({ mini: 1, type: "mic.pending", re: m.id }); s.toApp({ mini: 1, type: "mic.error", re: m.id, name: "NotAllowedError", message: "denied" }); } });
    const { startShellRecording } = await import("../src/platform/shellmic");
    await expect(startShellRecording({ deviceId: "", onLevel: () => {}, maxMs: 1000, onAutoStop: () => {} })).rejects.toMatchObject({ name: "NotAllowedError" });
  });

  it("a start that nobody answered in time is taken back, so allowing the microphone later opens nothing", async () => {
    const s = fakeShell();
    let id = "";
    s.onMessage((m) => { if (m.type === "mic.start") { id = m.id; s.toApp({ mini: 1, type: "mic.pending", re: m.id }); } });
    const { startShellParts, startShellRecording } = await import("../src/platform/shellmic");
    for (const open of [
      () => startShellParts({ deviceId: "", partMs: 15_000, maxMs: 60_000, onRaw: () => {}, onPart: () => {}, onEnd: () => {} }),
      () => startShellRecording({ deviceId: "", onLevel: () => {}, maxMs: 1000, onAutoStop: () => {} }),
    ]) {
      const wait = expect(open()).rejects.toThrow("did not answer in time");
      await vi.advanceTimersByTimeAsync(60_000);
      await wait;
      expect(s.sent.at(-1)).toMatchObject({ type: "mic.cancel", id });
    }
  });

  it("a long recording that is told to stop twice ends once", async () => {
    const s = fakeShell();
    let id = "";
    s.onMessage((m) => { if (m.type === "mic.start") { id = m.id; s.toApp({ mini: 1, type: "mic.pending", re: m.id }); s.toApp({ mini: 1, type: "mic.started", re: m.id }); } });
    const { startShellParts } = await import("../src/platform/shellmic");
    const onEnd = vi.fn(), rec = await startShellParts({ deviceId: "", partMs: 15_000, maxMs: 60_000, onRaw: () => {}, onPart: () => {}, onEnd });
    // Paused, and Finish pressed before the last part has come.
    rec.stop(); rec.stop();
    s.toApp({ mini: 1, type: "mic.clip", re: id, audio: "QQ==", durationMs: 900, peak: 0.1, reason: "stop" });
    rec.stop();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(onEnd.mock.calls).toEqual([["stop"]]);
    expect(s.sent.filter((m) => (m as { type: string }).type === "mic.stop")).toHaveLength(1);
  });

  it("a shell without the bridge never answers: reported as unsupported after a moment, not a hang", async () => {
    fakeShell({ answer: false });
    const { startShellRecording, listShellInputs } = await import("../src/platform/shellmic");
    const p = startShellRecording({ deviceId: "", onLevel: () => {}, maxMs: 1000, onAutoStop: () => {} });
    const assertion = expect(p).rejects.toMatchObject({ name: "unsupported" });
    await vi.advanceTimersByTimeAsync(1600);
    await assertion;
    const list = listShellInputs();
    await vi.advanceTimersByTimeAsync(1300);
    expect(await list).toEqual([]);
  });

  it("lists input devices", async () => {
    const s = fakeShell();
    s.onMessage((m) => { if (m.type === "mic.devices") { s.toApp({ mini: 1, type: "mic.pending", re: m.id }); s.toApp({ mini: 1, type: "mic.devices", re: m.id, devices: [{ id: "a", label: "Built-in" }, { id: "b", label: "" }, { nope: 1 }] }); } });
    const { listShellInputs } = await import("../src/platform/shellmic");
    expect(await listShellInputs()).toEqual([{ id: "a", label: "Built-in" }, { id: "b", label: "Microphone 2" }]);
  });

  it("ignores messages that are not from the shell or not for the microphone", async () => {
    const s = fakeShell();
    const levels: number[] = [];
    s.onMessage((m) => { if (m.type === "mic.start") { s.toApp({ mini: 1, type: "mic.pending", re: m.id }); s.toApp({ mini: 1, type: "mic.started", re: m.id }); } });
    const { startShellRecording } = await import("../src/platform/shellmic");
    await startShellRecording({ deviceId: "", onLevel: (v) => levels.push(v), maxMs: 1000, onAutoStop: () => {} });
    s.toApp({ mini: 1, type: "theme", theme: "dark" });
    s.toApp({ type: "mic.level", value: 1 }); // no `mini: 1`
    s.toApp(null);
    expect(levels).toEqual([]);
  });
});
