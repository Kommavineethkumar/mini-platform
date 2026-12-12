import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BridgeEnv } from "../src/bridge";
import { createMini } from "../src/mini";
import { INIT } from "./harness";

const MINUTE = 60_000;

/** A ready mini whose shell answers at once, and a document whose `hidden` the test sets. */
async function setup() {
  const listeners = new Set<(d: unknown, fromParent: boolean) => void>();
  const deliver = (m: Record<string, unknown>) => { for (const cb of [...listeners]) cb({ mini: 1, ...m }, true); };
  const bridge: BridgeEnv = {
    parent: { postMessage: (m) => { if ((m as { type?: string })?.type === "hello") queueMicrotask(() => deliver({ type: "init", ...INIT })); } },
    isTop: false,
    listen(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
  };
  const doc = Object.assign(new EventTarget(), { hidden: false });
  const mini = createMini({ bridge, fetch: async () => new Response("{}"), root: null, document: doc as unknown as Document });
  await mini.ready();
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"] });
  return {
    mini,
    doc,
    shell: (visible: boolean) => deliver({ type: "visibility", visible }),
    docHidden: (hidden: boolean) => { doc.hidden = hidden; doc.dispatchEvent(new Event("visibilitychange")); },
  };
}

describe("mini.visible / mini.onActive", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("is active only when the shell shows the frame and the document is not hidden", async () => {
    const { mini, shell, docHidden } = await setup();
    expect(mini.visible).toBe(true);
    shell(false);
    expect(mini.visible).toBe(false);
    shell(true); docHidden(true);
    expect(mini.visible).toBe(false);
    docHidden(false);
    expect(mini.visible).toBe(true);
  });

  it("fires once at once, then reports only changes, and stops listening when unsubscribed", async () => {
    const { mini, shell, docHidden, doc } = await setup();
    const seen: boolean[] = [];
    const remove = vi.spyOn(doc, "removeEventListener");
    const off = mini.onActive((a) => seen.push(a));
    expect(seen).toEqual([true]);
    shell(true); shell(false); shell(false); docHidden(true); shell(true); docHidden(false);
    expect(seen).toEqual([true, false, true]);
    off();
    expect(remove).toHaveBeenCalledWith("visibilitychange", expect.any(Function));
    shell(false); docHidden(true);
    expect(seen).toEqual([true, false, true]);
  });

  it("starts inactive when the shell has already parked the frame", async () => {
    const { mini, shell } = await setup();
    shell(false);
    const seen: boolean[] = [];
    mini.onActive((a) => seen.push(a));
    expect(seen).toEqual([false]);
  });
});

describe("mini.activeInterval", () => {
  let env: Awaited<ReturnType<typeof setup>>;
  let n = 0;
  const fn = () => { n++; };
  beforeEach(async () => { n = 0; env = await setup(); });
  afterEach(() => { vi.useRealTimers(); });

  it("runs zero callbacks over 10 minutes while parked (document.hidden stays false) and keeps no timer", () => {
    const stop = env.mini.activeInterval(fn, 1000);
    env.shell(false);
    vi.advanceTimersByTime(10 * MINUTE);
    expect(env.doc.hidden).toBe(false);
    expect(n).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    stop();
  });

  it("parks on document.hidden as well", () => {
    const stop = env.mini.activeInterval(fn, 1000);
    env.docHidden(true);
    vi.advanceTimersByTime(MINUTE);
    expect(n).toBe(0);
    stop();
  });

  it("keeps the same rate while visible", () => {
    const stop = env.mini.activeInterval(fn, 30_000);
    vi.advanceTimersByTime(10 * MINUTE);
    expect(n).toBe(20);
    stop();
  });

  it("runs once at once on resume when overdue, not when the last run is recent, then keeps the cadence", () => {
    const stop = env.mini.activeInterval(fn, 30_000);
    vi.advanceTimersByTime(30_000);
    expect(n).toBe(1);
    env.shell(false);
    vi.advanceTimersByTime(10_000);
    env.shell(true); // 10 s since the last run: not due
    expect(n).toBe(1);
    env.shell(false);
    vi.advanceTimersByTime(5 * MINUTE);
    env.shell(true); // overdue: one run at once
    expect(n).toBe(2);
    vi.advanceTimersByTime(30_000);
    expect(n).toBe(3);
    stop();
  });

  it("does not count the start as a run for overdue (a resume within ms of starting waits)", () => {
    const stop = env.mini.activeInterval(fn, 30_000);
    vi.advanceTimersByTime(10_000);
    env.shell(false); env.shell(true);
    expect(n).toBe(0);
    stop();
  });

  // The four shapes the apps use.
  it.each([
    { name: "immediate + always (capital, island, creative, portal health)", opts: { immediate: true, resume: "always" as const }, start: 1, resumed: 1 },
    { name: "always (schedule now line, portal useNow, voice)", opts: { resume: "always" as const }, start: 0, resumed: 1 },
    { name: "immediate + overdue (schedule overlays)", opts: { immediate: true }, start: 1, resumed: 1 },
    { name: "never (teamboard polls)", opts: { resume: "never" as const }, start: 0, resumed: 0 },
  ])("$name", ({ opts, start, resumed }) => {
    const stop = env.mini.activeInterval(fn, 30_000, opts);
    expect(n).toBe(start);
    env.shell(false);
    vi.advanceTimersByTime(5 * MINUTE);
    expect(n).toBe(start);
    env.shell(true);
    expect(n).toBe(start + resumed);
    vi.advanceTimersByTime(30_000);
    expect(n).toBe(start + resumed + 1);
    stop();
  });

  it("treats the first show of a frame started while parked as a resume", () => {
    env.shell(false);
    const stop = env.mini.activeInterval(fn, 30_000, { resume: "always" });
    expect(n).toBe(0);
    env.shell(true);
    expect(n).toBe(1);
    stop();
  });

  it("stop() clears the timer and every listener", () => {
    const remove = vi.spyOn(env.doc, "removeEventListener");
    const stop = env.mini.activeInterval(fn, 1000, { immediate: true });
    expect(vi.getTimerCount()).toBe(1);
    stop();
    expect(vi.getTimerCount()).toBe(0);
    expect(remove).toHaveBeenCalledWith("visibilitychange", expect.any(Function));
    env.shell(false); env.shell(true); env.docHidden(true); env.docHidden(false);
    vi.advanceTimersByTime(MINUTE);
    expect(n).toBe(1);
  });
});
