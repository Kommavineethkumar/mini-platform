// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { visibleInterval } from "./visibleInterval";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const never = () => new Promise<never>(() => {});
  const fns = new Map<PropertyKey, ReturnType<typeof vi.fn>>();
  const fn = (k: PropertyKey) => {
    let f = fns.get(k);
    if (!f) {
      f = vi.fn(never);
      fns.set(k, f);
    }
    return f;
  };
  return { ...m, api: new Proxy({}, { get: (_, k) => fn(k) }) };
});

let visibility: DocumentVisibilityState = "visible";
const setVisibility = (v: DocumentVisibilityState) => { visibility = v; document.dispatchEvent(new Event("visibilitychange")); };

beforeEach(() => {
  vi.useFakeTimers();
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("visibleInterval", () => {
  it("repeats like setInterval while the window is visible", () => {
    const fn = vi.fn();
    const stop = visibleInterval(fn, 1000);
    vi.advanceTimersByTime(999);
    expect(fn).toHaveBeenCalledTimes(0);
    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5000);
    expect(fn).toHaveBeenCalledTimes(6);
    stop();
    vi.advanceTimersByTime(5000);
    expect(fn).toHaveBeenCalledTimes(6);
  });

  it("does nothing while hidden, and catches up at once when shown after a whole period", () => {
    const fn = vi.fn();
    const stop = visibleInterval(fn, 1000);
    setVisibility("hidden");
    vi.advanceTimersByTime(10 * 60_000);
    expect(fn).toHaveBeenCalledTimes(0);
    setVisibility("visible");
    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    expect(fn).toHaveBeenCalledTimes(2);
    stop();
  });

  it("keeps the period when hidden for less than one: the next run is a period after the last, not after the return", () => {
    const fn = vi.fn();
    const stop = visibleInterval(fn, 1000);
    vi.advanceTimersByTime(1000); // ran at t=1000
    vi.advanceTimersByTime(300);
    setVisibility("hidden");
    vi.advanceTimersByTime(200);
    setVisibility("visible"); // t=1500
    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(499);
    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1); // t=2000
    expect(fn).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1000);
    expect(fn).toHaveBeenCalledTimes(3);
    stop();
  });

  it("starts paused in a hidden window, ignores repeated visibility events, and runs without a document", () => {
    visibility = "hidden";
    const fn = vi.fn();
    const stop = visibleInterval(fn, 1000);
    vi.advanceTimersByTime(5000);
    expect(fn).toHaveBeenCalledTimes(0);
    setVisibility("visible");
    setVisibility("visible");
    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    expect(fn).toHaveBeenCalledTimes(2);
    stop();
    const bare = vi.fn();
    const stopBare = visibleInterval(bare, 1000, undefined);
    vi.advanceTimersByTime(3000);
    expect(bare).toHaveBeenCalledTimes(3);
    stopBare();
  });
});

describe("the shell's background timers in a hidden window", () => {
  it("run no callback over ten hidden minutes, and catch up once shown", async () => {
    let fired = 0;
    const realSetInterval = globalThis.setInterval;
    vi.spyOn(globalThis, "setInterval").mockImplementation(((fn: () => void, ms?: number) => realSetInterval(() => { fired++; fn(); }, ms)) as typeof setInterval);
    const { wireInbox } = await import("./inbox");
    const { wireSidebar } = await import("./sidebar");
    const { wireProactive } = await import("./proactive");
    const { wireUpdates } = await import("./updates");
    // The first check is answered: while one is on its way, another is not sent.
    const { api } = await import("../api/client");
    const updates = vi.mocked(api.updates).mockImplementation(async () => ({}) as never);
    setVisibility("hidden");
    wireInbox();
    wireSidebar();
    wireProactive();
    wireUpdates();
    for (let i = 0; i < 10; i++) await Promise.resolve();
    fired = 0;
    vi.advanceTimersByTime(10 * 60_000);
    expect(fired).toBe(0); // was 121: the inbox prune (15 s), the sidebar's two clocks (30 s, 15 s), Do Not Disturb (30 s), updates (10 min)
    const asked = updates.mock.calls.length;
    setVisibility("visible");
    expect(updates.mock.calls.length).toBe(asked + 1); // overdue: the update check runs as the window is shown
    vi.advanceTimersByTime(30_000);
    expect(fired).toBe(6); // and each timer repeats on its own period: the 15 s ones twice, the 30 s ones once
  }, 30_000); // loading the four of them alone can take five seconds on a busy computer
});
