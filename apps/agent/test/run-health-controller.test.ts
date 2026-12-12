// @vitest-environment happy-dom
// Run health in the view (stage 2): the Noticed read, the Issue list, the person's choices, Clear, and the backfill sweep.
import { afterEach, describe, expect, it, vi } from "vitest";
import { THRESHOLDS } from "../src/core/run-health";
import { FLOOR_KEY } from "../src/core/run-health-records";
import type { Issue } from "../src/core/run-health-issues";
import { ISSUES_KEY, RING_KEY, runStampKey, stampRun } from "../src/core/run-health-store";
import { AgentStore, MemoryKv } from "../src/core/store";
import type { Conversation, Run } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { HealthActions } from "../src/ui/controllerHealth";
import type { UiState } from "../src/ui/uiState";

const TOOL = "web.fetch.v1";
const run = (id: string, o: Partial<Run> = {}): Run =>
  ({ id, conversationId: "c1", startedAt: 1000, endedAt: 2000, status: "done", steps: [], segments: [{ type: "text", text: "Done." }], origin: "ui", ...o }) as unknown as Run;
// A text segment on purpose: a `done` run with no tool step and no text is an `empty_answer` (`run-health-rules.ts` :52).
// Each step has its own input: three equal calls would also be a `no_progress_loop` (`loopToolOf`), a second bad hit.
const errorStep = (n: number) => ({ id: `s${n}`, kind: "tool", action: TOOL, input: { n }, title: "x", status: "error" });
const part = (o: object) => o as unknown as Partial<Run>;
const threeErrors = part({ steps: [1, 2, 3].map(errorStep) });
const chat = { id: "c1", title: "Q", titleSet: true, createdAt: 1, updatedAt: 2, items: [], history: [] } as unknown as Conversation;
const issueRec = (o: Partial<Issue> = {}): Issue => ({
  fp: `chats|repeated_tool_error|${TOOL}`, subject: "chats", signal: "repeated_tool_error", key: TOOL, state: "open",
  openedAt: 1000, lastSeenAt: 2000, count: 2, runIds: ["r1", "r2"], cleanSince: 0, ...o,
});

function harness(kv: MemoryKv = new MemoryKv()) {
  const store = new AgentStore(kv);
  const sets: Array<Partial<UiState>> = [];
  const state: Partial<UiState> = {};
  const flags = { on: true, disposed: false, now: 10_000 };
  const h = new HealthActions({
    store, kv, now: () => flags.now,
    getState: () => state as UiState,
    set: (p) => { sets.push(p); Object.assign(state, p); },
    on: () => flags.on,
    isDisposed: () => flags.disposed,
  });
  return { h, kv, store, sets, state, flags };
}
type Harness = ReturnType<typeof harness>;
const saved = async (x: Harness, id: string, o: Partial<Run> = {}) => {
  await x.store.saveConversation(chat);
  const r = run(id, o);
  await x.store.saveRun(r);
  return r;
};
const stamped = async (x: Harness, id: string, o: Partial<Run> = {}) => {
  const r = await saved(x, id, o);
  await stampRun(x.store, x.kv, r, { now: () => 10_000 });
  return r;
};
const stampKeys = (x: Harness) => [...x.kv.data.keys()].filter((k) => k.startsWith("runstamp:"));
const stampReads = (spy: { mock: { calls: unknown[][] } }, id: string) => spy.mock.calls.filter(([k]) => k === runStampKey(id)).length;

afterEach(() => { vi.useRealTimers(); });

describe("the notice read", () => {
  it("is a notice for a bad stamped run, pending without a stamp or with another status's, none for a clean run", async () => {
    const x = harness();
    const bad = await stamped(x, "r1", threeErrors);
    expect(await x.h.runNotice(bad)).toEqual({ state: "notice", notice: expect.objectContaining({ bad: [{ id: "repeated_tool_error", key: TOOL }] }) });
    expect(await x.h.runNotice(run("r2"))).toEqual({ state: "pending" });
    const clean = await stamped(x, "r3");
    expect(await x.h.runNotice(clean)).toEqual({ state: "none" });
    // A stamp whose status differs from the run's is not the run's stamp yet, and it is not remembered.
    const spy = vi.spyOn(x.kv, "get");
    const other = { ...clean, status: "error" } as Run;
    expect(await x.h.runNotice(other)).toEqual({ state: "pending" });
    expect(await x.h.runNotice(other)).toEqual({ state: "pending" });
    expect(stampReads(spy, "r3")).toBe(2);
  });

  it("allows a transient stamp read failure to be retried instead of reporting no notice", async () => {
    const x = harness();
    const bad = await stamped(x, "r1", threeErrors);
    const read = vi.spyOn(x.kv, "get").mockRejectedValueOnce(new Error("Temporarily unavailable"));
    expect(await x.h.runNotice(bad)).toEqual({ state: "pending" });
    expect(await x.h.runNotice(bad)).toEqual({ state: "notice", notice: expect.objectContaining({ runId: "r1" }) });
    expect(stampReads(read, "r1")).toBe(2);
  });

  it("is none for a run that is not finished or not top-level, and reads nothing for it", async () => {
    const x = harness();
    const bad = await stamped(x, "r1", threeErrors);
    const spy = vi.spyOn(x.kv, "get");
    for (const o of [{ status: "running" }, { status: "waiting" }, { status: "interrupted" }, { dryRun: true }, { parentRunId: "p" }, { ephemeral: true }]) {
      expect(await x.h.runNotice({ ...bad, ...o } as unknown as Run)).toEqual({ state: "none" });
    }
    expect(stampReads(spy, "r1")).toBe(0);
    spy.mockClear();
    x.flags.on = false;
    expect(await x.h.runNotice(bad)).toEqual({ state: "none" });
    expect(spy).not.toHaveBeenCalled();
  });

  it("gives a person's stop no marker, and a budget stop one that names the limit", async () => {
    const x = harness();
    const stop = await stamped(x, "r1", part({ status: "stopped", reason: "stopped" }));
    expect(await x.h.runNotice(stop)).toEqual({ state: "none" });
    const budget = await stamped(x, "r2", part({ status: "stopped", reason: "max_steps" }));
    const read = await x.h.runNotice(budget);
    expect(read.state).toBe("notice");
    expect(read.state === "notice" && read.notice.limit).toBe("max_steps");
  });

  it("reads a stamp once, and never freezes what the Issue book said", async () => {
    const x = harness();
    const r = await stamped(x, "r1", threeErrors);
    const spy = vi.spyOn(x.kv, "get");
    await x.h.runNotice(r);
    await x.h.runNotice(r);
    expect(stampReads(spy, "r1")).toBe(1);
    await x.h.changeIssue("chats|nothing|", { kind: "mute" });
    await x.h.runNotice(r);
    expect(stampReads(spy, "r1")).toBe(2);
    await saved(x, "r9");
    expect(await x.h.sweep()).toBe(1);
    const before = stampReads(spy, "r1");
    await x.h.runNotice(r);
    expect(stampReads(spy, "r1")).toBe(before + 1);

    // The stamp is cached, the notice is not: an Issue saved later shows up once the book cache is older than its limit.
    const y = harness();
    const r1 = await stamped(y, "r1", threeErrors);
    const first = await y.h.runNotice(r1);
    expect(first.state === "notice" && first.notice.issueFps).toEqual([]);
    await y.kv.set(ISSUES_KEY, { v: 1, issues: [issueRec({ runIds: ["r1"] })] });
    y.flags.now += THRESHOLDS.bookCacheMs + 1;
    const next = await y.h.runNotice(r1);
    expect(next.state === "notice" && next.notice.issueFps).toEqual([issueRec().fp]);
  });
});

class FlakyKv extends MemoryKv {
  broken = false;
  override async get<T>(key: string): Promise<T | undefined> {
    if (this.broken) throw new Error("locked");
    return super.get<T>(key);
  }
}

/** Reads ISSUES_KEY's value on its first `get`, then waits for `release()` before answering. */
class SlowFirstKv extends MemoryKv {
  release: () => void = () => {};
  reached: Promise<void>;
  private gate: Promise<void>;
  private reach: () => void = () => {};
  private slow = true;
  constructor() {
    super();
    this.gate = new Promise<void>((r) => { this.release = r; });
    this.reached = new Promise<void>((r) => { this.reach = r; });
  }
  override async get<T>(key: string): Promise<T | undefined> {
    const v = await super.get<T>(key);
    if (key === ISSUES_KEY && this.slow) {
      this.slow = false;
      this.reach();
      await this.gate;
    }
    return v;
  }
}

describe("the Issue list", () => {
  it("loads as UiState.health, keeps the old rows while it reloads, and reads nothing when run health is off", async () => {
    const x = harness();
    await x.kv.set(ISSUES_KEY, { v: 1, issues: [issueRec()] });
    await x.h.loadIssues();
    expect(x.state.health).toEqual({
      loading: false, on: true, issues: [expect.objectContaining({ fp: issueRec().fp, group: "open", signal: "repeated_tool_error" })],
    });
    expect(x.sets[0]).toEqual({ health: { loading: true, on: true, issues: [] } });
    const n = x.sets.length;
    await x.h.loadIssues();
    expect(x.sets.length).toBeGreaterThan(n);
    expect(x.sets.slice(n).some((s) => s.health?.loading === true)).toBe(false);

    const off = harness();
    off.flags.on = false;
    const spy = vi.spyOn(off.kv, "get");
    await off.h.loadIssues();
    expect(off.state.health).toEqual({ loading: false, on: false, issues: [] });
    expect(spy).not.toHaveBeenCalled();
  });

  it("says nothing about issues when the store cannot be read, and never wipes rows already shown", async () => {
    const kv = new FlakyKv();
    const x = harness(kv);
    kv.broken = true;
    await x.h.loadIssues();
    expect(x.state.health).toEqual({ loading: false, on: true, issues: [], unread: true });

    kv.broken = false;
    await x.h.loadIssues();
    expect(x.state.health).toEqual({ loading: false, on: true, issues: [] });
    expect(x.state.health).not.toHaveProperty("unread");

    await kv.set(ISSUES_KEY, { v: 1, issues: [issueRec()] });
    await x.h.loadIssues();
    const shown = x.state.health;
    expect(shown?.issues).toHaveLength(1);
    kv.broken = true;
    const n = x.sets.length;
    await x.h.loadIssues();
    expect(x.sets.length).toBe(n);
    expect(x.state.health).toBe(shown);

    kv.broken = false;
    await x.h.loadIssues();
    expect(x.state.health).not.toHaveProperty("unread");
    expect(x.state.health?.issues).toHaveLength(1);
  });

  it("reads a newer version's book as unreadable", async () => {
    const x = harness();
    await x.kv.set(ISSUES_KEY, { v: 2, issues: [] });
    await x.h.loadIssues();
    expect(x.state.health).toEqual({ loading: false, on: true, issues: [], unread: true });
  });

  it("drops a stale read", async () => {
    const kv = new SlowFirstKv();
    const x = harness(kv);
    const a = issueRec();
    const b = issueRec({ fp: "chats|retry_storm|", signal: "retry_storm", key: "" });
    await kv.set(ISSUES_KEY, { v: 1, issues: [a] });
    const first = x.h.loadIssues();
    await kv.reached;
    await kv.set(ISSUES_KEY, { v: 1, issues: [b] });
    await x.h.loadIssues();
    expect(x.state.health?.issues[0]?.fp).toBe(b.fp);
    kv.release();
    await first;
    expect(x.state.health?.issues[0]?.fp).toBe(b.fp);
  });
});

describe("changeIssue", () => {
  it("applies the choice to the stored book and says what happened", async () => {
    const x = harness();
    await x.kv.set(ISSUES_KEY, { v: 1, issues: [issueRec()] });
    expect(await x.h.changeIssue(issueRec().fp, { kind: "mute" })).toBe("changed");
    expect(x.state.health?.issues[0]?.group).toBe("muted");
    expect(await x.h.changeIssue(issueRec().fp, { kind: "mute" })).toBe("unchanged");
    expect(await x.h.changeIssue("chats|unknown|", { kind: "mute" })).toBe("unchanged");

    const newer = harness();
    await newer.kv.set(ISSUES_KEY, { v: 2, issues: [] });
    expect(await newer.h.changeIssue(issueRec().fp, { kind: "mute" })).toBe("failed");
    expect(newer.kv.data.get(ISSUES_KEY)).toEqual({ v: 2, issues: [] });
  });

  it("makes the Noticed line follow the person's choice", async () => {
    for (const quiet of ["mute", "ignore"] as const) {
      const x = harness();
      const r = await stamped(x, "r1", threeErrors);
      await x.kv.set(ISSUES_KEY, { v: 1, issues: [issueRec()] });
      expect((await x.h.runNotice(r)).state).toBe("notice");
      expect(await x.h.changeIssue(issueRec().fp, { kind: quiet })).toBe("changed");
      expect(await x.h.runNotice(r)).toEqual({ state: "none" });
      expect(await x.h.changeIssue(issueRec().fp, { kind: "reopen" })).toBe("changed");
      expect((await x.h.runNotice(r)).state).toBe("notice");
    }
  });
});

describe("clearData", () => {
  it("removes the ring, the Issues and every stamp, and empties the list", async () => {
    const x = harness();
    const a = await stamped(x, "r1", threeErrors);
    const b = await stamped(x, "r2", part({ ...threeErrors, startedAt: 3000, endedAt: 4000 }));
    await x.kv.set(ISSUES_KEY, { v: 1, issues: [issueRec()] });
    await x.h.loadIssues();
    expect(x.state.health?.issues).toHaveLength(1);
    expect((await x.h.runNotice(a)).state).toBe("notice");
    expect(await x.h.clearData()).toBe(true);
    expect(x.kv.data.has(RING_KEY)).toBe(false);
    expect(x.kv.data.has(ISSUES_KEY)).toBe(false);
    expect(stampKeys(x)).toEqual([]);
    expect(x.state.health?.issues).toEqual([]);
    expect(await x.h.runNotice(a)).toEqual({ state: "pending" });
    expect(await x.h.runNotice(b)).toEqual({ state: "pending" });
  });

  it("has no off-gate: Clear works while the switch is off", async () => {
    const x = harness();
    await stamped(x, "r1", threeErrors);
    await x.kv.set(ISSUES_KEY, { v: 1, issues: [issueRec()] });
    x.flags.on = false;
    expect(await x.h.clearData()).toBe(true);
    expect(x.kv.data.has(RING_KEY)).toBe(false);
    expect(x.kv.data.has(ISSUES_KEY)).toBe(false);
    expect(stampKeys(x)).toEqual([]);
  });
});

describe("sweep", () => {
  it("stamps what nobody stamped once, and is off with the setting or when disposed", async () => {
    const x = harness();
    await saved(x, "r1");
    expect(await x.h.sweep()).toBe(1);
    expect(await x.kv.get(runStampKey("r1"))).toBeDefined();
    expect(await x.h.sweep()).toBe(0);

    const off = harness();
    await saved(off, "r1");
    off.flags.on = false;
    expect(await off.h.sweep()).toBe(0);
    off.flags.on = true;
    off.flags.disposed = true;
    expect(await off.h.sweep()).toBe(0);
    expect(stampKeys(off)).toEqual([]);
  });

  it("shares one pass between sweeps started together", async () => {
    const x = harness();
    await saved(x, "r1");
    const spy = vi.spyOn(x.store, "listRuns");
    const [a, b] = await Promise.all([x.h.sweep(), x.h.sweep()]);
    expect(spy).toHaveBeenCalledTimes(1);
    expect([a, b]).toEqual([1, 1]);
  });

  it("reloads a loaded Issue list after it stamped something", async () => {
    const x = harness();
    await saved(x, "r1", threeErrors);
    await saved(x, "r2", part({ ...threeErrors, startedAt: 3000, endedAt: 4000 }));
    await x.h.loadIssues();
    expect(x.state.health?.issues).toEqual([]);
    expect(await x.h.sweep()).toBe(2);
    await vi.waitFor(() => expect(x.state.health?.issues).toHaveLength(1));
    expect(x.sets.at(-1)).toEqual({
      health: { loading: false, on: true, issues: [expect.objectContaining({ signal: "repeated_tool_error", group: "open" })] },
    });
  });

  it("stamps at most sweepBatch runs a pass", async () => {
    const x = harness();
    for (let i = 0; i < THRESHOLDS.sweepBatch + 3; i++) await saved(x, `r${i}`, { startedAt: 1000 + i, endedAt: 1500 + i });
    expect(await x.h.sweep()).toBe(THRESHOLDS.sweepBatch);
    expect(await x.h.sweep()).toBe(3);
  });
});

describe("the sweep timer", () => {
  const fake = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

  it("runs once after the delay and again every sweepEveryMs", async () => {
    fake();
    const x = harness();
    await saved(x, "r1");
    x.h.start();
    await vi.advanceTimersByTimeAsync(THRESHOLDS.sweepDelayMs - 1);
    expect(stampKeys(x)).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(stampKeys(x)).toEqual([runStampKey("r1")]);
    await saved(x, "r2", { startedAt: 3000, endedAt: 4000 });
    await vi.advanceTimersByTimeAsync(THRESHOLDS.sweepEveryMs - 1);
    expect(stampKeys(x)).toEqual([runStampKey("r1")]);
    await vi.advanceTimersByTimeAsync(1);
    expect(stampKeys(x).sort()).toEqual([runStampKey("r1"), runStampKey("r2")]);
  });

  it("schedules one pass when started twice", async () => {
    fake();
    const x = harness();
    await saved(x, "r1");
    const spy = vi.spyOn(x.store, "listRuns");
    x.h.start();
    x.h.start();
    await vi.advanceTimersByTimeAsync(THRESHOLDS.sweepDelayMs);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("stops for good: no pass after stop(), and start() after stop() does nothing", async () => {
    fake();
    const x = harness();
    await saved(x, "r1");
    x.h.start();
    await vi.advanceTimersByTimeAsync(THRESHOLDS.sweepDelayMs);
    x.h.stop();
    await saved(x, "r2", { startedAt: 3000, endedAt: 4000 });
    await vi.advanceTimersByTimeAsync(THRESHOLDS.sweepEveryMs);
    expect(stampKeys(x)).toEqual([runStampKey("r1")]);
    x.h.start();
    await vi.advanceTimersByTimeAsync(THRESHOLDS.sweepDelayMs + THRESHOLDS.sweepEveryMs);
    expect(stampKeys(x)).toEqual([runStampKey("r1")]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("arms nothing while run health is off, and goes quiet when it is turned off between passes", async () => {
    fake();
    const x = harness();
    await saved(x, "r1");
    x.flags.on = false;
    x.h.start();
    expect(vi.getTimerCount()).toBe(0);
    x.flags.on = true;
    x.h.start();
    expect(vi.getTimerCount()).toBe(1);
    x.flags.on = false;
    await vi.advanceTimersByTimeAsync(THRESHOLDS.sweepDelayMs);
    expect(stampKeys(x)).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
    x.flags.on = true;
    x.flags.now += 1000;
    await saved(x, "r2", { startedAt: x.flags.now, endedAt: x.flags.now + 100 }); // r1 is from the off period: never stamped
    x.h.start();
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(THRESHOLDS.sweepDelayMs);
    expect(stampKeys(x)).toEqual([runStampKey("r2")]);
  });

  it("does not reschedule once disposed", async () => {
    fake();
    const x = harness();
    x.h.start();
    expect(vi.getTimerCount()).toBe(1);
    x.flags.disposed = true;
    await vi.advanceTimersByTimeAsync(THRESHOLDS.sweepDelayMs);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("comes back sooner when a pass stamped a full batch with more left", async () => {
    fake();
    const x = harness();
    for (let i = 0; i < THRESHOLDS.sweepBatch + 3; i++) await saved(x, `r${i}`, { startedAt: 1000 + i, endedAt: 1500 + i });
    x.h.start();
    await vi.advanceTimersByTimeAsync(THRESHOLDS.sweepDelayMs);
    expect(stampKeys(x)).toHaveLength(THRESHOLDS.sweepBatch);
    await vi.advanceTimersByTimeAsync(THRESHOLDS.sweepMoreMs - 1);
    expect(stampKeys(x)).toHaveLength(THRESHOLDS.sweepBatch);
    await vi.advanceTimersByTimeAsync(1);
    expect(stampKeys(x)).toHaveLength(THRESHOLDS.sweepBatch + 3);
  });
});

describe("the real controller is wired", () => {
  const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

  function stub() {
    const data = new Map<string, unknown>();
    const listeners = new Map<string, Set<(v: unknown) => void>>();
    const toasts: string[] = [];
    const errors: string[] = [];
    const opened: unknown[] = [];
    const mini = {
      context: { workspace: "test" }, settings: {},
      on(ev: string, cb: (v: unknown) => void) {
        const set = listeners.get(ev) ?? new Set<(v: unknown) => void>();
        listeners.set(ev, set);
        set.add(cb);
        return () => set.delete(cb);
      },
      kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
      model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
      // A host with atomic storage: the compare-and-swap the floor's write goes through.
      cap: async (_cap: string, op?: string, a?: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
        if (op !== "compareExchange" || !a) return { actions: [] };
        const same = a.expected.present ? JSON.stringify(data.get(a.key)) === JSON.stringify(a.expected.value) : !data.has(a.key);
        if (same) { if (a.replacement.present) data.set(a.key, structuredClone(a.replacement.value)); else data.delete(a.key); }
        return { swapped: same };
      },
      capStream: async function* () {},
      actions: { list: async () => [] },
      activity: { list: async () => [] },
      ui: { setTitle() {}, island() {}, toast: (t: string) => void toasts.push(t), toastError: (t: string) => void errors.push(t) },
      notify: { toast: async (o: unknown) => void opened.push(o) },
      invoke: async () => ({ status: "ok", output: {} }),
    };
    return { mini, toasts, errors, opened, emit: (ev: string, v: unknown) => { for (const cb of listeners.get(ev) ?? []) cb(v); } };
  }

  const controllers: Controller[] = [];
  afterEach(() => { for (const c of controllers.splice(0)) c.dispose(); });

  it("forwards the five calls to its health slice, starts it on load and stops it on dispose", async () => {
    const s = stub();
    const c = new Controller(s.mini as never, init);
    controllers.push(c);
    const health = (c as unknown as { health: HealthActions }).health;
    const start = vi.spyOn(health, "start");
    const stop = vi.spyOn(health, "stop");
    await c.load();
    expect(start).toHaveBeenCalledTimes(1);

    expect(c.healthOn()).toBe(true);
    Object.assign(s.mini, { settings: { runHealth: false } });
    expect(c.healthOn()).toBe(false);
    Object.assign(s.mini, { settings: {} });
    expect(c.healthOn()).toBe(true);

    expect(await c.runNotice(run("r1", { status: "running" }))).toEqual({ state: "none" });
    expect(await c.runNotice(run("r2"))).toEqual({ state: "pending" });
    await c.loadIssues();
    expect(c.state.health).toEqual({ loading: false, on: true, issues: [] });
    expect(await c.clearHealthData()).toBe(true);

    await c.dispose();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("re-arms the view sweep and syncs the host entry when the switch is flipped, and not on load", async () => {
    const s = stub();
    const calls: unknown[] = [];
    Object.assign(s.mini, { settings: { runHealth: false }, invoke: async (_id: string, input: unknown) => { calls.push(input); return { status: "ok", output: { schedules: [] } }; } });
    const c = new Controller(s.mini as never, init);
    controllers.push(c);
    const health = (c as unknown as { health: HealthActions }).health;
    const start = vi.spyOn(health, "start");
    await c.load();
    const loadStarts = start.mock.calls.length;
    expect(calls.filter((x) => (x as { op?: string }).op === "schedules")).toHaveLength(0);

    Object.assign(s.mini, { settings: { runHealth: true } });
    s.emit("settings", { runHealth: true });
    expect(start).toHaveBeenCalledTimes(loadStarts + 1);
    expect(calls.filter((x) => (x as { op?: string }).op === "schedules")).toHaveLength(1);

    s.emit("settings", { runHealth: true });
    expect(calls.filter((x) => (x as { op?: string }).op === "schedules")).toHaveLength(1);

    Object.assign(s.mini, { settings: { runHealth: false } });
    s.emit("settings", { runHealth: false });
    expect(start).toHaveBeenCalledTimes(loadStarts + 1);
    expect(calls.filter((x) => (x as { op?: string }).op === "schedules")).toHaveLength(2);
  });
});

// Stage 3, task 2: the sweep backs off from a run it cannot stamp, and a Clear is never undone by a pass or a read in flight.
describe("the sweep and Clear (stage 3)", () => {
  /** A promise the test settles by hand. */
  const gate = <T>() => {
    let release!: (v: T) => void;
    const promise = new Promise<T>((r) => { release = r; });
    return { promise, release };
  };
  const seen = (spy: { mock: { calls: unknown[][] } }, n = 1) => vi.waitFor(() => expect(spy.mock.calls.length).toBeGreaterThanOrEqual(n));

  it("backs off from runs it cannot stamp: no second pass after sweepMoreMs, one after sweepEveryMs, no new attempt", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const x = harness();
    for (let i = 1; i <= 3; i++) await saved(x, `r${i}`, { startedAt: 1000 + i, endedAt: 1500 + i });
    vi.spyOn(x.store, "getConversation").mockRejectedValue(new Error("bad"));
    const read = vi.spyOn(x.store, "getRun");
    const listed = vi.spyOn(x.store, "listRuns");
    x.h.start();
    await vi.advanceTimersByTimeAsync(THRESHOLDS.sweepDelayMs);
    expect(listed).toHaveBeenCalledTimes(1);
    const attempts = read.mock.calls.length;
    expect(attempts).toBe(3);
    await vi.advanceTimersByTimeAsync(THRESHOLDS.sweepMoreMs);
    expect(listed).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(THRESHOLDS.sweepEveryMs - THRESHOLDS.sweepMoreMs);
    expect(listed).toHaveBeenCalledTimes(2);
    expect(read.mock.calls.length).toBe(attempts);
    x.h.stop();
  });

  it("Clear waits for a pass already running, and what that pass stamped does not survive it", async () => {
    const x = harness();
    await stamped(x, "r0", threeErrors);
    expect(stampKeys(x)).toEqual([runStampKey("r0")]);
    expect(x.kv.data.has(RING_KEY)).toBe(true);
    await saved(x, "r1", { startedAt: 3000, endedAt: 4000 });
    const real = x.store.getRun.bind(x.store);
    const held = gate<void>();
    const read = vi.spyOn(x.store, "getRun").mockImplementation(async (id) => { if (id === "r1") await held.promise; return real(id); });
    const pass = x.h.sweep();
    await seen(read);
    const cleared = x.h.clearData();
    await new Promise((r) => setTimeout(r, 20));
    expect(x.kv.data.has(FLOOR_KEY)).toBe(false);
    held.release();
    await pass;
    expect(await cleared).toBe(true);
    expect(stampKeys(x)).toEqual([]);
    expect(x.kv.data.has(RING_KEY)).toBe(false);
    expect(x.kv.data.has(ISSUES_KEY)).toBe(false);
    expect(x.kv.data.has(FLOOR_KEY)).toBe(true);
  });

  it("a pass requested during Clear does nothing", async () => {
    const x = harness();
    await saved(x, "r1");
    const real = x.store.listRuns.bind(x.store);
    const held = gate<void>();
    const listed = vi.spyOn(x.store, "listRuns").mockImplementation(async () => { await held.promise; return real(); });
    const cleared = x.h.clearData();
    await seen(listed);
    expect(await x.h.sweep()).toBe(0);
    expect(listed).toHaveBeenCalledTimes(1);
    expect(stampKeys(x)).toEqual([]);
    held.release();
    await cleared;
  });

  it("two overlapping Clears: the first finishing does not re-open the sweep", async () => {
    const x = harness();
    await saved(x, "r1");
    const real = x.store.listRuns.bind(x.store);
    const holds = [gate<void>(), gate<void>()];
    let n = 0;
    const listed = vi.spyOn(x.store, "listRuns").mockImplementation(async () => { const g = holds[n++]; await g?.promise; return real(); });
    const first = x.h.clearData();
    const second = x.h.clearData();
    await seen(listed, 2);
    holds[0]?.release();
    await first;
    expect(await x.h.sweep()).toBe(0);
    expect(listed).toHaveBeenCalledTimes(2);
    expect(stampKeys(x)).toEqual([]);
    holds[1]?.release();
    await second;
    vi.mocked(x.store.listRuns).mockImplementation(real);
    await saved(x, "r2", { startedAt: 12_000, endedAt: 13_000 });
    expect(await x.h.sweep()).toBe(1);
  });

  it("a stamp read that began before a Clear is not cached after it", async () => {
    const x = harness();
    const r = await stamped(x, "r1", threeErrors);
    const real = x.kv.get.bind(x.kv);
    const held = gate<void>();
    let first = true;
    const reads = vi.spyOn(x.kv, "get").mockImplementation((async (k: string) => {
      if (k === runStampKey("r1") && first) { first = false; const v = await real(k); await held.promise; return v; }
      return real(k);
    }) as never);
    const early = x.h.runNotice(r);
    await seen(reads);
    expect(await x.h.clearData()).toBe(true);
    held.release();
    await early;
    const before = stampReads(reads, "r1");
    expect(await x.h.runNotice(r)).toEqual({ state: "pending" });
    expect(stampReads(reads, "r1")).toBe(before + 1);
  });

  it("an Issue-book read that began before a Clear is not cached after it", async () => {
    const x = harness();
    const r = await stamped(x, "r1", threeErrors);
    // A muted Issue for the run's own hit silences its notice, for as long as that book is the one believed.
    await x.kv.set(ISSUES_KEY, { v: 1, issues: [issueRec({ state: "muted", runIds: ["r1"] })] });
    const real = x.kv.get.bind(x.kv);
    const held = gate<void>();
    let first = true;
    const reads = vi.spyOn(x.kv, "get").mockImplementation((async (k: string) => {
      if (k === ISSUES_KEY && first) { first = false; const v = await real(k); await held.promise; return v; }
      return real(k);
    }) as never);
    const early = x.h.runNotice(r);
    await vi.waitFor(() => expect(first).toBe(false));
    expect(await x.h.clearData()).toBe(true);
    await stampRun(x.store, x.kv, r, { now: () => 10_000 });
    held.release();
    expect((await early).state).toBe("none");
    expect((await x.h.runNotice(r)).state).toBe("notice");
    expect(reads).toHaveBeenCalled();
  });
});

describe("off means not recorded (stage 3, task 4)", () => {
  const writesTo = (x: Harness, key: string) => {
    const sets = vi.spyOn(x.kv, "set").mockName("set");
    const swaps = vi.spyOn(x.kv, "compareExchange").mockName("compareExchange");
    return () => [...sets.mock.calls, ...swaps.mock.calls].filter(([k]) => k === key).length;
  };

  it("a sweep that sees the switch off raises the floor, once per clock reading, and writes no stamp, ring or Issue record", async () => {
    const x = harness();
    await saved(x, "r1");
    x.flags.on = false;
    const floorWrites = writesTo(x, FLOOR_KEY);
    expect(await x.h.sweep()).toBe(0);
    await vi.waitFor(() => expect(x.kv.data.get(FLOOR_KEY)).toBe(x.flags.now));
    expect(stampKeys(x)).toEqual([]);
    expect(x.kv.data.has(RING_KEY) || x.kv.data.has(ISSUES_KEY)).toBe(false);
    await x.h.sweep();
    await x.h.sweep();
    expect(floorWrites()).toBe(1);
  });

  it("a sweep with the switch on never writes the floor", async () => {
    const x = harness();
    await saved(x, "r1");
    const floorWrites = writesTo(x, FLOOR_KEY);
    expect(await x.h.sweep()).toBe(1);
    expect(floorWrites()).toBe(0);
    expect(x.kv.data.has(FLOOR_KEY)).toBe(false);
  });

  it("a sweep during a Clear or after dispose does not raise the floor", async () => {
    const x = harness();
    x.flags.on = false;
    x.flags.disposed = true;
    await x.h.sweep();
    expect(x.kv.data.has(FLOOR_KEY)).toBe(false);
  });

  it("the timer's tick that finds the switch off raises the floor and arms no further timer", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const x = harness();
    x.h.start();
    x.flags.on = false;
    await vi.advanceTimersByTimeAsync(THRESHOLDS.sweepDelayMs);
    expect(x.kv.data.get(FLOOR_KEY)).toBe(x.flags.now);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a run saved while off is not stamped after the switch is turned on; a later run is", async () => {
    const x = harness();
    x.flags.on = false;
    await saved(x, "r1", { startedAt: 5000, endedAt: 5100 });
    x.flags.now = 8000;
    await x.h.sweep();
    await vi.waitFor(() => expect(x.kv.data.get(FLOOR_KEY)).toBe(8000));
    x.flags.on = true;
    x.flags.now = 9000;
    await saved(x, "r2", { startedAt: 8500, endedAt: 8600 });
    expect(await x.h.sweep()).toBe(1);
    expect(stampKeys(x)).toEqual([runStampKey("r2")]);
  });
});
