// Parked frame: the page effects' UI-only timers keep no wakeups while the shell does not show the Browser.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { audibleScript } from "./core/scripts";
import { LASSO_SCRIPT } from "./lasso";
import { BUDGET_SETTLE_MS, FORM_CHECK_MS, FORM_DIRTY_SCRIPT } from "./tabManager";

const wv = {
  create: vi.fn(async () => ({ id: "wv1" })), navigate: vi.fn(async () => ({})), setBounds: vi.fn(async () => ({})), show: vi.fn(async () => ({})),
  hide: vi.fn(async () => ({})), close: vi.fn(async () => ({})), eval: vi.fn(async (_id: string, script: string) => script === audibleScript ? false : {}), capture: vi.fn(), list: vi.fn(async () => ({ webviews: [] as { id: string }[] })),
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

  it("keeps only the background timers (ownership lease and tab lifecycle) awake over 10 minutes parked", () => {
    setActive(false); P.visible.value = false;
    const parked = wakeups(600_000);
    setActive(true); P.visible.value = true;
    const shown = wakeups(600_000);
    console.log(`[measure] page-effect interval callbacks per 10 min: parked=${parked} shown=${shown}`);
    // Parked: ownership lease 171 + tab lifecycle 10. No page needs an audio poll. Loading and prompts are one-shot timers armed only when
    // something is loading or a prompt is due, so with neither there are none.
    expect(parked).toBe(181);
    // Shown adds the bounds backstop (30 s: 20) and the thumbnail refresh (10).
    expect(shown - parked).toBe(30);
  });

  it("skips form timers for opaque preview frames while keeping them open", async () => {
    setActive(false); P.visible.value = false;
    vi.stubGlobal("origin", "null");
    const previous = S.tabs.value, settings = S.settings.value, frames = P.iframeSrc.value;
    const tabs = Array.from({ length: 30 }, (_, i) => ({
      id: String(i), title: "Preview", url: "https://example.org/", agent: false, private: false, pinned: false, lastActive: Date.now(),
    }));
    S.tabs.value = { tabs, activeId: "0", groups: [], rev: 1 };
    S.settings.value = { ...settings, maxLiveTabs: 8 };
    P.iframeSrc.value = Object.fromEntries(tabs.map(t => [t.id, t.url]));
    const timers = vi.spyOn(globalThis, "setTimeout");
    const stops = P.startPageEffects();
    try {
      await vi.advanceTimersByTimeAsync(BUDGET_SETTLE_MS + 100);
      expect(timers.mock.calls.filter(([, ms]) => ms === FORM_CHECK_MS)).toHaveLength(0);
      expect(Object.keys(P.iframeSrc.value)).toHaveLength(tabs.length);
    } finally {
      for (const stop of stops) stop();
      timers.mockRestore(); vi.unstubAllGlobals();
      P.iframeSrc.value = frames; S.settings.value = settings; S.tabs.value = previous;
    }
  });

  it.each([true, false])("adjusts to a second pane only when the host confirms it (registry available: %s)", async (available) => {
    setActive(false); P.visible.value = false;
    const previous = S.tabs.value, settings = S.settings.value, owners = P.owners.value;
    const tabs = ["old", "active", "peer"].map((id, i) => ({
      id, title: id, url: `https://${id}.example/`, agent: false, private: false, pinned: false, lastActive: Date.now() + i,
    }));
    S.tabs.value = { tabs, activeId: "active", groups: [], rev: 1 };
    store.set("browser.tabs", S.tabs.value);
    S.settings.value = { ...settings, maxLiveTabs: 2 };
    P.pages.value = { old: { wvId: "old", loading: false }, active: { wvId: "active", loading: false } };
    const original = wv.eval.getMockImplementation();
    wv.eval.mockClear().mockResolvedValue(false);
    wv.list.mockClear();
    wv.close.mockClear();
    const stops = P.startPageEffects();
    try {
      await vi.advanceTimersByTimeAsync(BUDGET_SETTLE_MS);
      expect(wv.list).not.toHaveBeenCalled();
      if (available) wv.list.mockResolvedValueOnce({ webviews: tabs.map(({ id }) => ({ id })) });
      else wv.list.mockRejectedValueOnce(new Error("unsupported"));
      P.owners.value = { ...P.owners.value, peer: { wvId: "peer", instance: "other", at: Date.now() } };
      await vi.advanceTimersByTimeAsync(BUDGET_SETTLE_MS + 250);
      expect(wv.list).toHaveBeenCalledTimes(1);
      expect(wv.close).toHaveBeenCalledTimes(available ? 1 : 0);
      if (available) expect(wv.close).toHaveBeenCalledWith("old");
      expect(P.pages.value.active?.wvId).toBe("active");
      expect(wv.eval.mock.calls.some(([id]) => id === "peer")).toBe(false);
    } finally {
      for (const stop of stops) stop();
      if (original) wv.eval.mockImplementation(original);
      P.pages.value = {}; P.owners.value = owners;
      S.settings.value = settings; S.tabs.value = previous; store.clear();
    }
  });

  it.each(["probe", "scroll"])("keeps parked media when it starts playing during the %s check", async (stage) => {
    setActive(false); P.visible.value = false;
    const previous = S.tabs.value, settings = S.settings.value, audio = P.audible.value;
    const tab = { id: "media", title: "Test", url: "https://example.com/", agent: false, private: false, pinned: false, lastActive: Date.now() };
    S.tabs.value = { tabs: [tab, { ...tab, id: "active" }], activeId: "active", groups: [], rev: 1 };
    S.settings.value = { ...settings, maxLiveTabs: 1 };
    P.pages.value = { media: { wvId: "media-view", loading: false }, active: { wvId: "active-view", loading: false } };
    const original = wv.eval.getMockImplementation();
    wv.eval.mockClear().mockImplementation(async (id, script) => {
      if (script === audibleScript) return id === "media-view" && stage === "probe";
      if (script === FORM_DIRTY_SCRIPT) return false;
      if (script.includes("window.scrollY") && stage === "scroll") P.audible.value = new Set(["media"]);
      return {};
    });
    const stops = P.startPageEffects();
    try {
      await vi.advanceTimersByTimeAsync(BUDGET_SETTLE_MS + 500);
      expect(P.audible.value.has("media")).toBe(true);
      expect(P.pages.value.media?.wvId).toBe("media-view");
      expect(S.tabs.value.tabs[0]?.sleeping).toBeFalsy();
      expect(wv.eval).not.toHaveBeenCalledWith("active-view", FORM_DIRTY_SCRIPT);
    } finally {
      for (const stop of stops) stop();
      if (original) wv.eval.mockImplementation(original);
      P.pages.value = {}; P.audible.value = audio;
      S.settings.value = settings; S.tabs.value = previous;
    }
  });

  it("stops selection and audio reads in a hidden document and resumes without publishing unchanged audio", async () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const tab = { id: "probe", title: "Test", url: "https://example.com/", agent: false, private: false, pinned: false, lastActive: Date.now() };
    const previous = S.tabs.value;
    S.tabs.value = { tabs: [tab], activeId: tab.id, groups: [], rev: 1 };
    P.pages.value = { probe: { wvId: "probe-view", loading: false } };
    const oldAudio = P.audible.value;
    wv.eval.mockClear();
    const calls = (script: string) => wv.eval.mock.calls.filter(([, code]) => code === script).length;
    const stops = P.startPageEffects();
    try {
      expect(calls(LASSO_SCRIPT)).toBe(1);
      visibility.mockReturnValue("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
      wv.eval.mockClear();
      await vi.advanceTimersByTimeAsync(2 * P.AUDIO_POLL_MS);
      expect(calls(LASSO_SCRIPT)).toBe(0);
      expect(calls(audibleScript)).toBe(0);
      visibility.mockReturnValue("visible");
      document.dispatchEvent(new Event("visibilitychange"));
      expect(calls(LASSO_SCRIPT)).toBe(1);
      await vi.advanceTimersByTimeAsync(P.AUDIO_POLL_MS);
      expect(calls(audibleScript)).toBe(1);
      expect(P.audible.value).toBe(oldAudio);
      P.visible.value = false;
      wv.eval.mockClear();
      await vi.advanceTimersByTimeAsync(P.AUDIO_POLL_MS);
      expect(calls(audibleScript)).toBe(0);
      S.tabs.value = { ...S.tabs.value, tabs: [{ ...tab, agent: true }] };
      await vi.advanceTimersByTimeAsync(P.AUDIO_POLL_MS);
      expect(calls(audibleScript)).toBe(1);
      expect(calls(LASSO_SCRIPT)).toBe(0);
    } finally {
      for (const stop of stops) stop();
      visibility.mockRestore();
      P.pages.value = {};
      S.tabs.value = previous;
    }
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
