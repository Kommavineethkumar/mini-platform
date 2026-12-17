// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { explainError, Live } from "../src/live";
import { fakeDeps, settle } from "./fixtures";
import { snapshot } from "./fixtures";

// The entry point's wiring needs a fake shell: listeners the test fires by hand, and the frame state they report.
const shell = vi.hoisted(() => {
  const listeners = new Map<string, Array<(v: unknown) => void>>();
  const state = { visible: true, lifecycle: "active" };
  const calls: string[] = [];
  return { listeners, state, calls, fire: (e: string, v?: unknown) => { for (const cb of listeners.get(e) ?? []) cb(v); } };
});
vi.mock("@mini/kit", () => ({}));
vi.mock("../src/styles.css", () => ({}));
vi.mock("../src/pointParts", () => ({ watchPointParts: () => {} }));
vi.mock("../src/ui/App", () => ({ App: () => null, modeFor: () => "diagnostics" }));
vi.mock("@mini/sdk", () => ({
  lifecycleState: () => shell.state.lifecycle,
  mini: {
    ready: () => Promise.resolve(),
    cap: async (_c: string, op: string) => { shell.calls.push(op); return op === "history" ? { intervalMs: 2000, capacity: 150, samples: [] } : snapshot(); },
    on: (e: string, cb: (v: unknown) => void) => { shell.listeners.set(e, [...(shell.listeners.get(e) ?? []), cb]); return () => {}; },
    get visible() { return shell.state.visible; },
    settings: { refresh: "2s" }, view: { id: "main", slot: "main", params: {} }, app: { version: "0" }, ui: {},
  },
}));

const snaps = (n = 5) => Array.from({ length: n }, (_, i) => snapshot({ t: 1_700_000_000_000 + i * 2000 }));
const rateLimited = (ms: number) => Object.assign(new Error("slow down"), { code: "conflict", detail: { reason: "rate_limited", retryAfterMs: ms } });

describe("the live feed", () => {
  it("asks for the host's history, then a snapshot, then schedules the next look at the chosen interval", async () => {
    const f = fakeDeps(snaps());
    const live = new Live(f.deps);
    await live.start();
    expect(f.calls.map((c) => c.op)).toEqual(["history", "snapshot"]);
    expect(live.snap).not.toBeNull();
    expect(live.hist).toHaveLength(1);
    expect(f.pending()).toHaveLength(1);
    expect(f.pending()[0]!.ms).toBe(2000);
    await f.fire(2000);
    expect(f.calls.map((c) => c.op)).toEqual(["history", "snapshot", "snapshot"]);
    expect(live.hist).toHaveLength(2);
    live.stop();
    expect(f.pending()).toHaveLength(0);
  });

  it("never asks faster than the host's own minimum", async () => {
    const f = fakeDeps(snaps(), { refreshMs: 200 });
    const live = new Live(f.deps);
    await live.start();
    expect(f.pending()[0]!.ms).toBe(1000);
    live.stop();
  });

  it("asks nothing on a timer while paused, and looks at once when resumed", async () => {
    const f = fakeDeps(snaps());
    const live = new Live(f.deps);
    await live.start();
    live.setPaused(true);
    expect(f.pending()).toHaveLength(0);
    await live.tick();
    expect(f.pending()).toHaveLength(0);
    const before = f.calls.length;
    live.setPaused(false);
    await settle();
    expect(f.calls.length).toBe(before + 1);
    expect(f.pending()).toHaveLength(1);
    live.stop();
  });

  it("asks nothing while hidden and looks at once on return", async () => {
    const f = fakeDeps(snaps());
    const live = new Live(f.deps);
    await live.start();
    live.setHidden(true);
    expect(f.pending()).toHaveLength(0);
    const before = f.calls.length;
    await settle();
    expect(f.calls.length).toBe(before);
    live.setHidden(false);
    await settle();
    expect(f.calls.length).toBe(before + 1);
    expect(f.pending()).toHaveLength(1);
    live.stop();
  });

  it("waits as long as the host says when rate limited, and does not show that as an error", async () => {
    const f = fakeDeps((n) => (n === 0 ? snapshot() : rateLimited(4000)));
    const live = new Live(f.deps);
    await live.start();
    await f.fire(2000);
    expect(live.error).toBeNull();
    expect(f.pending()[0]!.ms).toBe(4250);
    live.stop();
  });

  it("stops asking when the host refuses for want of a grant, instead of asking again every 30 seconds", async () => {
    const f = fakeDeps(() => Object.assign(new Error("no"), { code: "capability_not_granted" }));
    const live = new Live(f.deps);
    await live.start();
    expect(live.taken).toBe("refusal");
    expect(live.error).toBeNull();
    expect(f.pending()).toHaveLength(0);
    live.stop();
  });

  it("explains another failure in words and backs off, up to 30 seconds", async () => {
    const f = fakeDeps(() => Object.assign(new Error("Mini could not read it."), { code: "internal" }));
    const live = new Live(f.deps);
    await live.start();
    expect(live.error).toBe("Mini could not read it.");
    let last = 0;
    for (let i = 0; i < 8; i++) { last = f.pending()[0]?.ms ?? 0; await f.fire(); }
    expect(last).toBeLessThanOrEqual(30_000);
    expect(f.pending()[0]?.ms).toBe(30_000);
    live.stop();
  });

  it("notifies when disk measurement finishes during an in-flight snapshot", async () => {
    const f = fakeDeps(snaps());
    let resolve!: (value: ReturnType<typeof snapshot>) => void;
    const cap = f.deps.cap;
    f.deps.cap = async <T>(op: string, args?: unknown): Promise<T> => {
      if (op !== "snapshot") return cap<T>(op, args);
      return await new Promise<ReturnType<typeof snapshot>>((r) => { resolve = r; }) as T;
    };
    const live = new Live(f.deps);
    const start = live.start();
    await settle();
    const states: boolean[] = [];
    live.subscribe(() => states.push(live.busy));
    await live.refreshDisk();
    expect(states).toEqual([true, false]);
    resolve(snapshot());
    await start;
    live.stop();
  });

  it("asks the host to measure the disk again, then looks", async () => {
    const f = fakeDeps(snaps());
    const live = new Live(f.deps);
    await live.start();
    await live.refreshDisk();
    expect(f.calls.some((c) => c.op === "disk" && (c.args as { refresh?: boolean }).refresh === true)).toBe(true);
    expect(f.calls[f.calls.length - 1]!.op).toBe("snapshot");
    expect(live.busy).toBe(false);
    live.stop();
  });
});

it("keeps a disk measurement failure visible instead of clearing it with a snapshot", async () => {
  const f = fakeDeps(snaps());
  const cap = f.deps.cap;
  f.deps.cap = async <T>(op: string, args?: unknown): Promise<T> => {
    if (op === "disk") throw new Error("Disk scan failed");
    return cap<T>(op, args);
  };
  const live = new Live(f.deps);
  await live.start();
  await live.refreshDisk();
  expect(live.error).toBe("Disk scan failed");
  expect(live.busy).toBe(false);
  expect(f.calls.map((c) => c.op)).toEqual(["history", "snapshot"]);
  live.stop();
});

describe("explainError", () => {
  it("has plain words for each way the grant can fail", () => {
    expect(explainError({ code: "capability_not_granted" })).toMatch(/Allow it in Library/);
    expect(explainError({ code: "capability_not_declared" })).toMatch(/latest version/);
    expect(explainError({ code: "unsupported_role" })).toMatch(/cannot report/);
    expect(explainError({ message: "boom" })).toBe("boom");
    expect(explainError(undefined)).toMatch(/will try again/);
  });
});

describe("the entry point's visibility", () => {
  it("stays quiet in a parked pane when the document says visible, and resumes only when the shell says so", async () => {
    document.body.innerHTML = '<div id="app"></div>';
    await import("../src/main");
    await settle();
    const snapshots = () => shell.calls.filter((c) => c === "snapshot").length;
    expect(snapshots()).toBe(1);
    shell.state.visible = false;
    shell.fire("visibility", false);
    // Minimise and restore: the document flips to visible but the shell parked the pane and sends nothing.
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(snapshots()).toBe(1);
    shell.state.visible = true;
    shell.state.lifecycle = "hidden";
    shell.fire("lifecycle", { state: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(snapshots()).toBe(1);
    shell.state.lifecycle = "active";
    shell.fire("lifecycle", { state: "active" });
    await settle();
    expect(snapshots()).toBe(2);
  });
});
