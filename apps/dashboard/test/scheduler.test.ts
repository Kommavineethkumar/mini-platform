import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Scheduler, type Clock } from "../src/core/scheduler";

/** A clock the test drives by hand. */
function fakeClock() {
  let now = 1_000_000;
  const timers = new Map<number, { at: number; fn: () => void }>();
  let id = 0;
  const clock: Clock = { now: () => now, setTimer: (fn, ms) => { timers.set(++id, { at: now + ms, fn }); return id; }, clearTimer: (h) => { timers.delete(h as number); } };
  return { clock, timers, advance: async (ms: number) => {
    const end = now + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]); now = Math.max(now, due[1].at); due[1].fn();
      await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    }
    now = end; await Promise.resolve(); await Promise.resolve();
  } };
}
const loader = () => { const fn = vi.fn(async () => {}); return fn; };
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

describe("Scheduler", () => {
  let c: ReturnType<typeof fakeClock>, s: Scheduler;
  beforeEach(() => { c = fakeClock(); s = new Scheduler({ clock: c.clock }); });
  afterEach(() => s.dispose());

  it("loads once on add, then every refreshSec", async () => {
    const a = loader(); s.add("a", 60, a);
    await flush(); expect(a).toHaveBeenCalledTimes(1);
    await c.advance(59_000); expect(a).toHaveBeenCalledTimes(1);
    await c.advance(2_000); expect(a).toHaveBeenCalledTimes(2);
    await c.advance(60_000); expect(a).toHaveBeenCalledTimes(3);
  });
  it("never refreshes faster than 30 s", async () => {
    const a = loader(); s.add("a", 5, a);
    await flush(); await c.advance(29_000); expect(a).toHaveBeenCalledTimes(1);
    await c.advance(2_000); expect(a).toHaveBeenCalledTimes(2);
  });
  it("refreshSec 0 loads once and arms no timer", async () => {
    const a = loader(); s.add("a", 0, a);
    await flush(); expect(a).toHaveBeenCalledTimes(1);
    expect(c.timers.size).toBe(0);
  });
  it("uses one timer for many widgets", async () => {
    for (const id of ["a", "b", "c"]) s.add(id, 60, loader());
    await flush();
    expect(c.timers.size).toBe(1);
  });
  it("pauses everything while hidden and catches up when shown", async () => {
    const a = loader(); s.add("a", 60, a);
    await flush(); s.pause();
    expect(c.timers.size).toBe(0);
    await c.advance(10 * 60_000); expect(a).toHaveBeenCalledTimes(1);
    s.resume(); await flush();
    expect(a).toHaveBeenCalledTimes(2);
    await c.advance(61_000); expect(a).toHaveBeenCalledTimes(3);
  });
  it("does not refresh on resume when nothing is stale", async () => {
    const a = loader(); s.add("a", 600, a);
    await flush(); s.pause(); await c.advance(5_000); s.resume(); await flush();
    expect(a).toHaveBeenCalledTimes(1);
  });
  it("asks again on coming back for what Mini keeps, however long its period", async () => {
    const task = loader(), web = loader(); s.add("task", 300, task, true); s.add("web", 300, web);
    await flush(); s.pause(); await c.advance(20_000); s.resume(); await flush();
    expect(task).toHaveBeenCalledTimes(2);
    // Mini may have been reading it at that moment and given the old answer, so once more a moment later.
    await c.advance(2_000); expect(task).toHaveBeenCalledTimes(3);
    await c.advance(60_000); expect(task).toHaveBeenCalledTimes(3);
    expect(web).toHaveBeenCalledTimes(1);
  });
  it("a widget added while paused waits for resume", async () => {
    s.pause(); const a = loader(); s.add("a", 60, a);
    await flush(); expect(a).not.toHaveBeenCalled();
    s.resume(); await flush(); expect(a).toHaveBeenCalledTimes(1);
  });
  it("refreshes on demand, and on focus only what is stale", async () => {
    const a = loader(), b = loader(); s.add("a", 300, a); s.add("b", 300, b);
    await flush();
    s.refresh("a"); await flush(); expect(a).toHaveBeenCalledTimes(2); expect(b).toHaveBeenCalledTimes(1);
    s.onFocus(); await flush(); expect(a).toHaveBeenCalledTimes(2);
    await c.advance(160_000); s.onFocus(); await flush();
    expect(a).toHaveBeenCalledTimes(3); expect(b).toHaveBeenCalledTimes(2);
    s.refreshAll(); await flush(); expect(b).toHaveBeenCalledTimes(3);
  });
  it("does not start a second load while one is running", async () => {
    let release!: () => void;
    const slow = vi.fn(() => new Promise<void>((r) => { release = r; }));
    s.add("a", 60, slow); await flush();
    s.refresh("a"); s.refresh("a"); await flush();
    expect(slow).toHaveBeenCalledTimes(1);
    release(); await flush();
  });
  it("limits how many load at once", async () => {
    const releases: (() => void)[] = [];
    const mk = () => vi.fn(() => new Promise<void>((r) => releases.push(r)));
    const fns = [mk(), mk(), mk(), mk(), mk()];
    fns.forEach((f, i) => s.add(`w${i}`, 60, f));
    await flush();
    expect(fns.filter((f) => f.mock.calls.length).length).toBe(3);
    releases.splice(0).forEach((r) => r()); await flush();
    expect(fns.filter((f) => f.mock.calls.length).length).toBe(5);
    releases.splice(0).forEach((r) => r());
  });
  it("backs off after errors instead of hammering", async () => {
    const bad = vi.fn(async () => { throw new Error("down"); }); s.add("a", 60, bad);
    await flush(); expect(bad).toHaveBeenCalledTimes(1);
    await c.advance(61_000); expect(bad).toHaveBeenCalledTimes(2);      // first retry after the normal interval
    await c.advance(118_000); expect(bad).toHaveBeenCalledTimes(2);     // then the wait doubles
    await c.advance(3_000); expect(bad).toHaveBeenCalledTimes(3);
    await c.advance(236_000); expect(bad).toHaveBeenCalledTimes(3);
  });
  it("a removed widget stops loading", async () => {
    const a = loader(); s.add("a", 60, a); await flush(); s.remove("a");
    await c.advance(10 * 60_000); expect(a).toHaveBeenCalledTimes(1);
    expect(s.has("a")).toBe(false);
  });
  it("re-adding a widget replaces its loader", async () => {
    const a = loader(), b = loader(); s.add("a", 60, a); await flush(); s.add("a", 60, b); await flush();
    expect(b).toHaveBeenCalledTimes(1); expect(s.size).toBe(1);
  });
});
