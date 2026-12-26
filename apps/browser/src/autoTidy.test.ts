// The daily automatic tidy: when it runs, when it must not, and how two open Browser views share the one run. Fake host, fake timers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, unknown>();
const ctx: { workspace: string | undefined } = { workspace: "w1" };
let instance = "i1";
const contextListeners = new Set<() => void>();
/** The store keeps one value per key and workspace, as the host does. */
const slot = (k: string, ws?: string) => `${ws ?? ""}|${k}`;
const kvGet = vi.fn(async (k: string, ws?: string) => store.get(slot(k, ws)));
const kvSet = vi.fn(async (k: string, v: unknown, ws?: string) => { store.set(slot(k, ws), JSON.parse(JSON.stringify(v))); });
vi.mock("./mini", () => ({
  standalone: false, isVisible: () => true, viewInstance: () => instance, viewId: () => "main", hostRole: async () => "server",
  mini: {
    get context() { return ctx; },
    on: (ev: string, fn: () => void) => { if (ev !== "context") return () => {}; contextListeners.add(fn); return () => { contextListeners.delete(fn); }; },
    kv: { get: kvGet, set: kvSet, delete: async (k: string, ws?: string) => { store.delete(slot(k, ws)); }, list: async () => [] },
  },
}));

const S = await import("./state");
const { startAutoTidy, TIDY_AUTO_FIRST_DELAY_MS, TIDY_AUTO_CHECK_MS } = await import("./autoTidy");
const { KV } = await import("./core/types");
const { localDay } = await import("./core/tidy");

type Outcome = "closed" | "none" | "failed" | "busy";
const runTidy = vi.fn<(o: { quiet: boolean }) => Promise<Outcome>>(async () => "closed");
const MIN = 60_000, HOUR = 3_600_000;
const configure = (autoTidy: boolean, tidyAfterDays = 7) => { S.settings.value = { ...S.settings.value, autoTidy, tidyAfterDays }; };
const W1 = slot(KV.autoTidy, "w1");
const claimed = () => (store.get(W1) as { day?: string; by?: string } | undefined);
/** Move the clock and let the timers and the promises they start settle. */
const pass = async (ms: number) => { await vi.advanceTimersByTimeAsync(ms); };
let stop: (() => void) | undefined;
const start = () => { stop = startAutoTidy({ runTidy }); return stop; };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 5, 10, 9, 0, 0));
  store.clear(); contextListeners.clear(); runTidy.mockClear(); runTidy.mockImplementation(async () => "closed"); kvGet.mockClear(); kvSet.mockClear();
  ctx.workspace = "w1"; instance = "i1";
  S.ready.value = true;
  configure(true);
});
afterEach(() => { stop?.(); stop = undefined; vi.useRealTimers(); });

describe("when it runs", () => {
  it("tidies quietly once, a little after Browser opens, and writes down today", async () => {
    start();
    await pass(TIDY_AUTO_FIRST_DELAY_MS - 1000);
    expect(runTidy).not.toHaveBeenCalled();
    await pass(2000);
    expect(runTidy).toHaveBeenCalledTimes(1);
    expect(runTidy).toHaveBeenCalledWith({ quiet: true });
    expect(claimed()?.day).toBe(localDay(Date.now()));
  });

  it("does not tidy twice on the same day, however often it checks", async () => {
    start();
    await pass(TIDY_AUTO_FIRST_DELAY_MS + 3 * TIDY_AUTO_CHECK_MS);
    expect(runTidy).toHaveBeenCalledTimes(1);
  });

  it("does not tidy at all when today was already done (an earlier open, or another Browser view)", async () => {
    store.set(W1, { day: localDay(Date.now()), by: "i2" });
    start();
    await pass(TIDY_AUTO_FIRST_DELAY_MS + TIDY_AUTO_CHECK_MS);
    expect(runTidy).not.toHaveBeenCalled();
  });

  it("tidies again once the local day has changed, with Browser left open past midnight", async () => {
    start();
    await pass(TIDY_AUTO_FIRST_DELAY_MS + 1000);
    expect(runTidy).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date(2026, 5, 11, 0, 5, 0));
    await pass(TIDY_AUTO_CHECK_MS);
    expect(runTidy).toHaveBeenCalledTimes(2);
    expect(claimed()?.day).toBe("2026-06-11");
  });

  it("does nothing while the switch is off, or the days row is 0", async () => {
    configure(false);
    start();
    await pass(TIDY_AUTO_FIRST_DELAY_MS + TIDY_AUTO_CHECK_MS);
    configure(true, 0);
    await pass(TIDY_AUTO_CHECK_MS);
    expect(runTidy).not.toHaveBeenCalled();
    expect(kvSet).not.toHaveBeenCalled();
  });

  it("does not tidy because the switch was just turned on: it waits for the next check", async () => {
    configure(false);
    start();
    await pass(TIDY_AUTO_FIRST_DELAY_MS + 1000);
    configure(true);
    await pass(1000);
    expect(runTidy).not.toHaveBeenCalled();
    await pass(TIDY_AUTO_CHECK_MS);
    expect(runTidy).toHaveBeenCalledTimes(1);
  });

  it("waits until Browser has its tabs back, so a tab's last use is never read too early", async () => {
    S.ready.value = false;
    start();
    await pass(TIDY_AUTO_FIRST_DELAY_MS + 1000);
    expect(runTidy).not.toHaveBeenCalled();
    S.ready.value = true;
    await pass(TIDY_AUTO_CHECK_MS);
    expect(runTidy).toHaveBeenCalledTimes(1);
  });

  it("does not tidy while the window is hidden, and does when it comes back", async () => {
    let state: DocumentVisibilityState = "hidden";
    const spy = vi.spyOn(document, "visibilityState", "get").mockImplementation(() => state);
    try {
      start();
      await pass(TIDY_AUTO_FIRST_DELAY_MS + 1000);
      expect(runTidy).not.toHaveBeenCalled();
      state = "visible";
      document.dispatchEvent(new Event("visibilitychange"));
      await pass(1000);
      expect(runTidy).toHaveBeenCalledTimes(1);
    } finally { spy.mockRestore(); }
  });

  it("stops for good when stopped", async () => {
    const off = start();
    off();
    await pass(TIDY_AUTO_FIRST_DELAY_MS + 2 * TIDY_AUTO_CHECK_MS);
    expect(runTidy).not.toHaveBeenCalled();
  });
});

describe("what a run leaves behind", () => {
  it("keeps today done when no tab was idle, so it does not look again all day", async () => {
    runTidy.mockImplementation(async () => "none");
    start();
    await pass(TIDY_AUTO_FIRST_DELAY_MS + 4 * TIDY_AUTO_CHECK_MS);
    expect(runTidy).toHaveBeenCalledTimes(1);
    expect(claimed()?.day).toBe(localDay(Date.now()));
  });

  it("gives today back when the tidy failed or was busy, so the next check tries again", async () => {
    store.set(W1, { day: "2026-06-09", by: "i1" });
    runTidy.mockImplementationOnce(async () => "failed");
    start();
    await pass(TIDY_AUTO_FIRST_DELAY_MS + 1000);
    expect(runTidy).toHaveBeenCalledTimes(1);
    expect(claimed()?.day).toBe("2026-06-09");
    await pass(TIDY_AUTO_CHECK_MS);
    expect(runTidy).toHaveBeenCalledTimes(2);
    expect(claimed()?.day).toBe(localDay(Date.now()));
  });

  it("gives today back when a tidy throws, and never lets the error escape", async () => {
    runTidy.mockImplementationOnce(async () => { throw new Error("boom"); });
    start();
    await pass(TIDY_AUTO_FIRST_DELAY_MS + 1000);
    expect(claimed()?.day ?? null).toBeNull();
    await pass(TIDY_AUTO_CHECK_MS);
    expect(runTidy).toHaveBeenCalledTimes(2);
  });

  it("does not tidy when the host cannot say what day was done", async () => {
    kvGet.mockRejectedValueOnce(new Error("offline"));
    start();
    await pass(TIDY_AUTO_FIRST_DELAY_MS + 1000);
    expect(runTidy).not.toHaveBeenCalled();
    await pass(TIDY_AUTO_CHECK_MS);
    expect(runTidy).toHaveBeenCalledTimes(1);
  });

  it("does not tidy when today could not be written down", async () => {
    kvSet.mockRejectedValueOnce(new Error("offline"));
    start();
    await pass(TIDY_AUTO_FIRST_DELAY_MS + 1000);
    expect(runTidy).not.toHaveBeenCalled();
  });
});

describe("two Browser views and workspaces", () => {
  it("lets only one of two views that claim the same day tidy", async () => {
    // The other view writes its claim while this one waits to check it was not beaten to it.
    kvSet.mockImplementationOnce(async (k: string, v: unknown, ws?: string) => {
      store.set(slot(k, ws), JSON.parse(JSON.stringify(v)));
      setTimeout(() => { store.set(W1, { day: localDay(Date.now()), by: "i2" }); }, 50);
    });
    start();
    await pass(TIDY_AUTO_FIRST_DELAY_MS + 2000);
    expect(runTidy).not.toHaveBeenCalled();
  });

  it("does not tidy when the workspace changed while it was claiming the day", async () => {
    kvSet.mockImplementationOnce(async (k: string, v: unknown, ws?: string) => {
      store.set(slot(k, ws), JSON.parse(JSON.stringify(v)));
      ctx.workspace = "w2";
    });
    start();
    await pass(TIDY_AUTO_FIRST_DELAY_MS + 2000);
    expect(runTidy).not.toHaveBeenCalled();
  });

  it("keeps one day per workspace, and waits for the new workspace's tabs after a switch", async () => {
    start();
    await pass(TIDY_AUTO_FIRST_DELAY_MS + 1000);
    expect(runTidy).toHaveBeenCalledTimes(1);
    expect(kvSet.mock.calls.every((c) => c[2] === "w1")).toBe(true);
    ctx.workspace = "w2";
    for (const fn of [...contextListeners]) fn();
    await pass(TIDY_AUTO_FIRST_DELAY_MS - 1000);
    expect(runTidy).toHaveBeenCalledTimes(1);
    await pass(2000);
    expect(runTidy).toHaveBeenCalledTimes(2);
    expect(kvSet.mock.calls.some((c) => c[2] === "w2")).toBe(true);
  });

  it("checks about every quarter hour, not constantly", () => {
    expect(TIDY_AUTO_CHECK_MS).toBe(15 * MIN);
    expect(TIDY_AUTO_FIRST_DELAY_MS).toBeLessThan(HOUR);
  });
});
