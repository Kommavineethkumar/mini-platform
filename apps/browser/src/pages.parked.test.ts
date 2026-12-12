// Parked frame: the page effects' UI-only timers keep no wakeups while the shell does not show the Browser.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const wv = {
  create: vi.fn(async () => ({ id: "wv1" })), navigate: vi.fn(async () => ({})), setBounds: vi.fn(async () => ({})), show: vi.fn(async () => ({})),
  hide: vi.fn(async () => ({})), close: vi.fn(async () => ({})), eval: vi.fn(async () => ({})), capture: vi.fn(), list: vi.fn(async () => []),
  syncCookies: vi.fn(async () => ({})), adopt: vi.fn(async () => ({ adopted: false })), onEvent: vi.fn(() => () => {}),
};
// Ownership claims are written and read back, so the kv keeps what it is given.
const store = new Map<string, unknown>();
// A stand-in for the SDK's `activeInterval`: a timer only while `active`.
let active = true;
const watchers = new Set<(a: boolean) => void>();
const setActive = (a: boolean) => { active = a; for (const w of watchers) w(a); };
function activeInterval(fn: () => void, ms: number) {
  let t: ReturnType<typeof setInterval> | undefined;
  const w = (a: boolean) => { if (a && t === undefined) t = setInterval(fn, ms); else if (!a && t !== undefined) { clearInterval(t); t = undefined; } };
  watchers.add(w); w(active);
  return () => { watchers.delete(w); if (t !== undefined) clearInterval(t); };
}
vi.mock("./webview", () => ({ wv }));
vi.mock("./mini", () => ({
  standalone: false, isVisible: () => true,
  iframeRect: async () => ({ x: 0, y: 0, w: 900, h: 700 }), refreshRect: async () => ({ x: 0, y: 0, w: 900, h: 700 }),
  hostRole: async () => null, viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}),
  ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    on: () => () => {}, activeInterval,
    kv: { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, JSON.parse(JSON.stringify(v))); }, delete: async (k: string) => { store.delete(k); }, list: async () => [] },
    ui: { toast: vi.fn(), openView: vi.fn() }, cap: vi.fn(async () => ({})),
  },
}));

const P = await import("./pages");
const S = await import("./state");

/** Interval callbacks run over `ms` of fake time. */
function wakeups(ms: number): number {
  let n = 0;
  const real = globalThis.setInterval;
  const spy = vi.spyOn(globalThis, "setInterval").mockImplementation(((fn: () => void, t?: number) => real(() => { n++; fn(); }, t)) as typeof setInterval);
  const stops = P.startPageEffects();
  try { vi.advanceTimersByTime(ms); } finally { for (const stop of stops) stop(); spy.mockRestore(); }
  return n;
}

describe("page effects while parked", () => {
  beforeEach(() => { vi.useFakeTimers(); watchers.clear(); });
  afterEach(() => { vi.useRealTimers(); setActive(true); P.visible.value = true; });

  it("keeps only the background timers (ownership lease, audio, tab lifecycle) awake over 10 minutes parked", () => {
    setActive(false); P.visible.value = false;
    const parked = wakeups(600_000);
    setActive(true); P.visible.value = true;
    const shown = wakeups(600_000);
    console.log(`[measure] page-effect interval callbacks per 10 min: parked=${parked} shown=${shown}`);
    // Parked: ownership lease 171 + audio 120 + tab lifecycle 10. Loading and prompts are one-shot timers armed only when
    // something is loading or a prompt is due, so with neither there are none.
    expect(parked).toBe(301);
    // Shown adds the bounds backstop (30 s: 20) and the thumbnail refresh (10).
    expect(shown - parked).toBe(30);
  });

  it("wakes the UI timers again when the frame is shown", () => {
    setActive(false); P.visible.value = false;
    let n = 0;
    const real = globalThis.setInterval;
    const spy = vi.spyOn(globalThis, "setInterval").mockImplementation(((fn: () => void, t?: number) => real(() => { if (t === P.BOUNDS_BACKSTOP_MS) n++; fn(); }, t)) as typeof setInterval);
    const stops = P.startPageEffects();
    try {
      vi.advanceTimersByTime(120_000);
      expect(n).toBe(0);
      setActive(true); P.visible.value = true;
      vi.advanceTimersByTime(120_000);
      expect(n).toBe(4);
    } finally {
      for (const stop of stops) stop();
      spy.mockRestore();
    }
  });
});

describe("per-tab bookkeeping", () => {
  it("keeps no page generation for tabs that were closed", async () => {
    let n = 0;
    wv.create.mockImplementation(async () => ({ id: `wv${++n}` }));
    S.tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 };
    P.visible.value = true;
    const el = document.createElement("div");
    (el as unknown as { getBoundingClientRect: () => object }).getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 });
    P.setContainer(el);
    const stops = P.startPageEffects();
    for (let i = 0; i < 30; i++) {
      await S.dispatch({ type: "open", id: `t${i}`, url: `https://s${i}.example/`, now: Date.now() } as Parameters<typeof S.dispatch>[0]);
      await vi.waitFor(() => expect(P.pages.value[`t${i}`]?.wvId).toBeTruthy());
      await S.dispatch({ type: "close", id: `t${i}` } as Parameters<typeof S.dispatch>[0]);
      await vi.waitFor(() => expect(P.pages.value[`t${i}`]).toBeUndefined());
    }
    console.log(`[measure] page generations kept after 30 tabs opened and closed: ${P.epochTabsForTests()}`);
    expect(P.epochTabsForTests()).toBe(0);
    for (const stop of stops) stop();
  });
});
