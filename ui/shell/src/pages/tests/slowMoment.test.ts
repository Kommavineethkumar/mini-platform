// Record a slow moment (Settings › Diagnostics, More options): the file's words and numbers, and the recorder that samples
// System Monitor every two seconds. Pure: no page, no host; the clock, the timer and the host are stood in for.
import { describe, expect, it, vi } from "vitest";
import {
  createRecorder, slowMomentFileName, slowMomentReport, snapshotOutcome, toSample,
  SLOW_MOMENT_EVERY_MS, SLOW_MOMENT_MAX_MS, SLOW_MOMENT_MS,
  type RecorderDeps, type SlowSample, type SnapshotOutcome,
} from "../settings/slowMoment";
import type { FrameOpen } from "../../state/frameTiming";

const sample = (t: number, o: Partial<SlowSample> = {}): SlowSample => ({ t, cpuPercent: 12.34, memoryBytes: 1_000_000, processes: 7, groups: [{ name: "Mini", cpuPercent: 5, memoryBytes: 500_000 }], liveFrames: 2, ...o });
const open = (o: Partial<FrameOpen> = {}): FrameOpen => ({ app: "dev.mini.notes", instance: "inst-1234", prewarmed: false, ok: true, loadMs: 80, readyMs: 120, shownToReadyMs: 30, askToShownMs: 40, askToReadyMs: 70, ...o });
const at = <T>(a: readonly T[], i: number): T => { const v = a[i]; if (v === undefined) throw new Error(`missing item ${i}`); return v; };
const first = <T>(a: readonly T[]): T => at(a, 0);
const MINI = { version: "1.4.2", platform: "macos", engine: "Chromium" };

describe("the file", () => {
  it("slowMomentReport keeps only numbers, app ids and plain words", () => {
    const text = slowMomentReport({ startedAt: Date.UTC(2026, 11, 16, 14, 30), seconds: 30, missedSamples: 1, mini: MINI, samples: [sample(0), sample(2)], frameOpens: [open()] });
    const f = JSON.parse(text);
    expect(f).toMatchObject({ kind: "mini-slow-moment", version: 1, startedAt: "2026-12-16T14:30:00.000Z", seconds: 30, intervalMs: SLOW_MOMENT_EVERY_MS, missedSamples: 1, mini: MINI, note: "This file describes Mini only." });
    expect(f.samples).toHaveLength(2);
    expect(f.samples[0]).toEqual({ t: 0, cpuPercent: 12.3, memoryBytes: 1_000_000, processes: 7, groups: [{ name: "Mini", cpuPercent: 5, memoryBytes: 500_000 }], liveFrames: 2 });
    expect(f.frameOpens[0]).toEqual({ app: "dev.mini.notes", prewarmed: false, askToShownMs: 40, askToReadyMs: 70, loadMs: 80, readyMs: 120, shownToReadyMs: 30 });
  });
  it("slowMomentReport scrubs paths, addresses and e-mails from every string", () => {
    const bad = ["/Users/vinny/secret", "C:\\Users\\vinny", "https://acme.example/portal", "vinny@example.com", "~/notes"];
    const text = slowMomentReport({
      startedAt: 0, seconds: 30, missedSamples: 0,
      mini: { version: at(bad, 0), platform: at(bad, 1), engine: at(bad, 2) },
      samples: [sample(0, { groups: bad.map((name) => ({ name, cpuPercent: 1, memoryBytes: 2 })) })],
      frameOpens: [open({ app: at(bad, 3) })],
    });
    for (const never of ["Users", "vinny", "acme", "example", "https", "~", "secret"]) expect(text, never).not.toContain(never);
    expect(text).toContain("(hidden)");
  });
  it("slowMomentReport drops instance ids and params from frame opens", () => {
    const text = slowMomentReport({ startedAt: 0, seconds: 4, missedSamples: 0, mini: MINI, samples: [sample(0), sample(2)], frameOpens: [{ ...open(), params: { file: "/Users/x/a.md" }, url: "https://x.example/a" } as FrameOpen] });
    expect(text).not.toContain("inst-1234");
    expect(text).not.toContain("instance");
    expect(text).not.toContain("params");
    expect(text).not.toContain("/Users");
    expect(text).not.toContain("https");
  });
  it("keeps numbers that are not numbers out of the file", () => {
    const f = JSON.parse(slowMomentReport({ startedAt: 0, seconds: 4, missedSamples: 0, mini: MINI, samples: [sample(0, { cpuPercent: Number.NaN })], frameOpens: [open({ loadMs: null })] }));
    expect(f.samples[0].cpuPercent).toBe(0);
    expect(f.frameOpens[0].loadMs).toBeNull();
  });
  it("slowMomentFileName is dated and safe on every platform", () => {
    const name = slowMomentFileName(new Date(2026, 11, 16, 14, 30, 59).getTime());
    expect(name).toBe("mini-slow-moment-2026-12-16-1430.json");
    expect(name).toMatch(/^[a-z0-9.-]+$/);
  });
  it("toSample keeps the five busiest groups and drops what is not a number", () => {
    const groups = Array.from({ length: 8 }, (_, i) => ({ name: `g${i}`, cpuPercent: i, memoryBytes: 10 * i, processes: 1 }));
    const s = toSample({ cpuPercent: 9, memoryBytes: 99, processes: 3, diskBytes: 5, groups }, 4.2, { heapBytes: 7, liveFrames: 3 });
    expect(s?.groups.map((g) => g.name)).toEqual(["g7", "g6", "g5", "g4", "g3"]);
    expect(s).toMatchObject({ t: 4.2, cpuPercent: 9, memoryBytes: 99, processes: 3, heapBytes: 7, liveFrames: 3 });
    expect(s).not.toHaveProperty("diskBytes");
    expect(toSample({ nothing: 1 }, 0, { liveFrames: 0 })).toBeNull();
    expect(toSample(null, 0, { liveFrames: 0 })).toBeNull();
  });
});

describe("what the host said", () => {
  const out = async (r: unknown) => snapshotOutcome(async () => r as never);
  const fail = async (e: unknown) => snapshotOutcome(async () => { throw e; });
  it("sorts every answer into one of five", async () => {
    expect(await out({ status: "ok", output: { cpuPercent: 1 }, invocation: "i" })).toEqual({ kind: "ok", output: { cpuPercent: 1 } });
    expect(await out({ status: "pending", request: "r", expiresAt: 1, invocation: "i" })).toEqual({ kind: "pending" });
    expect(await out({ status: "denied", error: { code: "capability_not_granted", message: "no" }, invocation: "i" })).toEqual({ kind: "denied" });
    expect(await out({ status: "denied", error: { code: "worker_error", message: "slow", detail: { reason: "rate_limited", retryAfterMs: 900 } }, invocation: "i" })).toEqual({ kind: "limited" });
    expect(await fail({ code: "capability_not_granted", status: 403, message: "no" })).toEqual({ kind: "denied" });
    expect(await fail({ code: "worker_error", status: 409, message: "wait", detail: { reason: "rate_limited", retryAfterMs: 900 } })).toEqual({ kind: "limited" });
    expect(await fail(new TypeError("Failed to fetch"))).toEqual({ kind: "failed" });
  });
});

/** A recorder on a clock that only moves when the test says: `step(ms)` fires the timer that was waiting. */
function harness(answer: (n: number) => SnapshotOutcome | Promise<SnapshotOutcome> = () => ({ kind: "ok", output: { cpuPercent: 3, memoryBytes: 100, processes: 2, groups: [] } }), opts: { saveFails?: boolean } = {}) {
  let clock = 1_000_000;
  let timer: { fn: () => void; at: number } | null = null;
  let calls = 0;
  const saved: { name: string; text: string }[] = [];
  const blocked = { on: !!opts.saveFails };
  const opens: FrameOpen[] = [open({ app: "before.the.run" })];
  const deps: RecorderDeps = {
    now: () => clock,
    setTimer: (fn, ms) => { const t = { fn, at: clock + ms }; timer = t; return () => { if (timer === t) timer = null; }; },
    snapshot: async () => answer(calls++),
    frameOpens: () => opens,
    env: () => ({ mini: MINI, heapBytes: 4096, liveFrames: 2 }),
    save: vi.fn((name: string, text: string) => { if (blocked.on) throw new Error("blocked"); saved.push({ name, text }); }),
  };
  const r = createRecorder(deps);
  /** Move the clock to the waiting timer (or by `jump` ms when given) and let the work it starts finish. */
  const step = async (jump?: number) => {
    const t = timer; if (!t) return false;
    timer = null; clock = jump === undefined ? Math.max(clock, t.at) : clock + jump;
    t.fn();
    await vi.waitFor(() => { /* let the awaited snapshot settle */ }, { timeout: 5 }).catch(() => undefined);
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    return true;
  };
  return { r, deps, saved, opens, step, calls: () => calls, waiting: () => timer !== null, at: () => clock, unblock: () => { blocked.on = false; }, advance: (ms: number) => { clock += ms; } };
}
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

describe("a host that never answers", () => {
  it("snapshotOutcome gives up after the wait and counts the sample as missed, and a late answer changes nothing", async () => {
    vi.useFakeTimers();
    try {
      let late: (v: unknown) => void = () => {};
      const p = snapshotOutcome(() => new Promise((r) => { late = r as never; }), 5000);
      await vi.advanceTimersByTimeAsync(4999);
      let settled = false;
      void p.then(() => { settled = true; });
      await vi.advanceTimersByTimeAsync(0);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await p).toEqual({ kind: "failed" });
      late({ status: "ok", output: {} });
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });
  it("an answer in time leaves no timer behind", async () => {
    vi.useFakeTimers();
    try {
      expect(await snapshotOutcome(async () => ({ status: "ok", output: 1 }), 5000)).toEqual({ kind: "ok", output: 1 });
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });
});

describe("the recorder", () => {
  it("recorder samples every 2 s and stops at 30 s", async () => {
    const h = harness();
    h.r.start(); await flush();
    expect(h.r.state().phase).toBe("recording");
    let n = 0;
    while (h.waiting() && n++ < 40) await h.step();
    expect(h.calls()).toBe(SLOW_MOMENT_MS / SLOW_MOMENT_EVERY_MS + 1);
    expect(h.r.state()).toMatchObject({ phase: "done", file: expect.stringMatching(/^mini-slow-moment-.*\.json$/) });
    expect(h.saved).toHaveLength(1);
    const f = JSON.parse(first(h.saved).text);
    expect(f.samples.map((s: SlowSample) => s.t).slice(0, 3)).toEqual([0, 2, 4]);
    expect(f.samples.at(-1).t).toBe(30);
    expect(f.seconds).toBe(30);
    expect(f.samples[0]).toMatchObject({ heapBytes: 4096, liveFrames: 2 });
  });
  it("keeps only the frame opens that happened during the run", async () => {
    const h = harness();
    h.r.start(); await flush();
    h.opens.push(open({ app: "during.the.run" }));
    let n = 0;
    while (h.waiting() && n++ < 40) await h.step();
    const f = JSON.parse(first(h.saved).text);
    expect(f.frameOpens.map((o: { app: string }) => o.app)).toEqual(["during.the.run"]);
  });
  it("recorder never runs past 60 s even if the timer drifts", async () => {
    const h = harness();
    h.r.start(); await flush();
    await h.step(); await h.step();
    await h.step(70_000); // the next timer fired ten seconds after the cap
    expect(h.r.state().phase).toBe("done");
    expect(h.calls()).toBe(3);
    const f = JSON.parse(first(h.saved).text);
    expect(f.seconds).toBeLessThanOrEqual(SLOW_MOMENT_MAX_MS / 1000);
    expect(Math.max(...f.samples.map((s: SlowSample) => s.t))).toBeLessThanOrEqual(SLOW_MOMENT_MAX_MS / 1000);
  });
  it("recorder skips a rate-limited tick and records missedSamples", async () => {
    const h = harness((n) => (n === 2 ? { kind: "limited" } : { kind: "ok", output: { cpuPercent: 1, memoryBytes: 1, processes: 1, groups: [] } }));
    h.r.start(); await flush();
    let n = 0;
    while (h.waiting() && n++ < 40) await h.step();
    const f = JSON.parse(first(h.saved).text);
    expect(f.missedSamples).toBe(1);
    expect(f.samples).toHaveLength(15);
  });
  it("counts a snapshot that failed as missed and goes on", async () => {
    const h = harness((n) => (n === 1 ? { kind: "failed" } : { kind: "ok", output: { cpuPercent: 1, memoryBytes: 1, processes: 1, groups: [] } }));
    h.r.start(); await flush();
    let n = 0;
    while (h.waiting() && n++ < 40) await h.step();
    expect(JSON.parse(first(h.saved).text).missedSamples).toBe(1);
  });
  it("recorder stops without a file when the action is denied", async () => {
    const h = harness((n) => (n === 0 ? { kind: "ok", output: { cpuPercent: 1, memoryBytes: 1, processes: 1, groups: [] } } : { kind: "denied" }));
    h.r.start(); await flush();
    await h.step();
    expect(h.r.state()).toMatchObject({ phase: "failed", reason: "denied" });
    expect(h.waiting()).toBe(false);
    expect(h.saved).toHaveLength(0);
  });
  it("recorder stops without a file when the action is pending", async () => {
    const h = harness(() => ({ kind: "pending" }));
    h.r.start(); await flush();
    expect(h.r.state()).toMatchObject({ phase: "failed", reason: "pending" });
    expect(h.waiting()).toBe(false);
    expect(h.saved).toHaveLength(0);
  });
  it("says so when the host never answered", async () => {
    const h = harness(() => ({ kind: "failed" }));
    h.r.start(); await flush();
    let n = 0;
    while (h.waiting() && n++ < 40) await h.step();
    expect(h.r.state()).toMatchObject({ phase: "failed", reason: "unreachable" });
    expect(h.saved).toHaveLength(0);
  });
  it("recorder refuses a save with fewer than two samples", async () => {
    const h = harness();
    h.r.start(); await flush();
    h.r.stop();
    expect(h.r.state()).toMatchObject({ phase: "failed", reason: "short" });
    expect(h.saved).toHaveLength(0);
    expect(h.waiting()).toBe(false);
  });
  it("a second start while recording is ignored", async () => {
    const h = harness();
    h.r.start(); await flush();
    h.r.start(); await flush();
    expect(h.calls()).toBe(1);
    expect(h.r.state().phase).toBe("recording");
  });
  it("stop and save keeps what was recorded", async () => {
    const h = harness();
    h.r.start(); await flush();
    await h.step(); await h.step();
    h.r.stop();
    h.r.stop(); // a second press does nothing
    expect(h.r.state().phase).toBe("done");
    expect(h.saved).toHaveLength(1);
    expect(JSON.parse(first(h.saved).text).samples).toHaveLength(3);
    expect(h.waiting()).toBe(false);
  });
  it("ignores an answer that arrives after Stop", async () => {
    let release: (o: SnapshotOutcome) => void = () => undefined;
    const slow = new Promise<SnapshotOutcome>((res) => { release = res; });
    const h = harness((n) => (n === 2 ? slow : { kind: "ok", output: { cpuPercent: 1, memoryBytes: 1, processes: 1, groups: [] } }));
    h.r.start(); await flush();
    await h.step(); await h.step();
    h.r.stop();
    release({ kind: "ok", output: { cpuPercent: 9, memoryBytes: 9, processes: 9, groups: [] } });
    await flush();
    expect(h.saved).toHaveLength(1);
    expect(JSON.parse(first(h.saved).text).samples).toHaveLength(2);
  });
  it("keeps the samples when the download is blocked, and saves on a second try", async () => {
    const h = harness(undefined, { saveFails: true });
    h.r.start(); await flush();
    await h.step();
    h.r.stop();
    expect(h.r.state()).toMatchObject({ phase: "failed", reason: "blocked" });
    h.unblock();
    h.r.retrySave();
    expect(h.r.state().phase).toBe("done");
    expect(h.saved).toHaveLength(1);
    expect(JSON.parse(first(h.saved).text).samples).toHaveLength(2);
  });
  it("can record again after a result, and tells its watchers", async () => {
    const h = harness();
    const seen: string[] = [];
    h.r.subscribe(() => seen.push(h.r.state().phase));
    h.r.start(); await flush(); await h.step();
    h.r.stop();
    expect(seen).toContain("recording");
    expect(seen.at(-1)).toBe("done");
    h.r.dismiss();
    expect(h.r.state().phase).toBe("idle");
    h.r.start(); await flush();
    expect(h.r.state().phase).toBe("recording");
  });
});
