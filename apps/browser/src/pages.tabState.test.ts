// Per-tab state: background tabs stay lazy (no engine page until needed), reopened tabs keep their scroll, and closing tabs empties every per-tab table.
import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, unknown>();
let evHandler: ((e: unknown) => void) | null = null;
let n = 0;
const wv = {
  create: vi.fn(async (_a: unknown): Promise<object> => ({ id: `cef_${++n}`, loading: false })),
  navigate: vi.fn(async () => ({})), setBounds: vi.fn(async (..._a: unknown[]) => ({})), show: vi.fn(async () => ({})), hide: vi.fn(async () => ({})),
  back: vi.fn(async () => ({})), forward: vi.fn(async () => ({})), reload: vi.fn(async () => ({})), stop: vi.fn(async () => ({})),
  syncCookies: vi.fn(async () => ({})), adopt: vi.fn(async (_id?: string): Promise<object> => ({ adopted: false })),
  setMuted: vi.fn(async (_id: string, muted: boolean) => ({ ok: true, muted })), setKeepAlive: vi.fn(async () => ({})),
  close: vi.fn(async () => ({})), zoom: vi.fn(async () => ({})), find: vi.fn(async () => ({ found: true })),
  eval: vi.fn(async (_id: string, _s: string): Promise<unknown> => ({})),
  capture: vi.fn(), list: vi.fn(async (): Promise<object> => ({ webviews: [] })),
  frameAck: vi.fn(async () => ({})), input: vi.fn(async () => ({})),
  onEvent: vi.fn((fn: (e: unknown) => void) => { evHandler = fn; return () => {}; }),
};

vi.mock("./webview", () => ({ wv }));
vi.mock("./mini", () => ({
  standalone: false,
  isDesktopShell: () => null,
  isVisible: () => true,
  iframeRect: async () => ({ x: 100, y: 50, w: 900, h: 700 }),
  refreshRect: vi.fn(async () => ({ x: 100, y: 50, w: 900, h: 700 })),
  fastSetBounds: (id: string) => id.startsWith("cef_"),
  hostRole: async () => "desktop",
  hostGet: async () => null,
  viewId: () => "main",
  viewInstance: () => "i1",
  viewParams: () => ({}),
  ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    app: { id: "dev.mini.browser" },
    on: () => () => {},
    kv: {
      get: async (k: string) => store.get(k),
      set: async (k: string, v: unknown) => { store.set(k, JSON.parse(JSON.stringify(v))); },
      delete: async (k: string) => { store.delete(k); },
      list: async () => [],
    },
    ui: { toast: vi.fn(), openView: vi.fn() },
    cap: vi.fn(async () => ({})),
  },
}));

const P = await import("./pages");
const S = await import("./state");
const R = await import("./engines/registry");
import type { EngineInfo } from "./engines/model";

const chr: EngineInfo = { id: "dev.mini.engine.chromium", family: "chromium", label: "Chromium", builtIn: false, installed: true, downloaded: true, available: true };
const sys: EngineInfo = { id: "system", family: "webkit", label: "System", builtIn: true, installed: true, downloaded: true, available: true };
type Action = Parameters<typeof S.dispatch>[0];
/** The page leases the view keeps under browser.owners, as the tests read them back. */
type Owners = Record<string, { at: number } & Record<string, unknown>>;
const open = (id: string, url: string) => S.dispatch({ type: "open", id, url, now: Date.now() } as Action);
const tab = (id: string) => S.tabs.value.tabs.find((t) => t.id === id)!;

let stop: (() => void)[] = [];
beforeEach(async () => {
  for (const s of stop) s();
  stop = [];
  await new Promise((r) => setTimeout(r, 120));
  store.clear(); n = 0; evHandler = null;
  for (const f of Object.values(wv)) f.mockClear();
  wv.create.mockImplementation(async () => ({ id: `cef_${++n}`, loading: false }));
  wv.list.mockImplementation(async () => ({ webviews: [] }));
  wv.adopt.mockImplementation(async () => ({ adopted: false }));
  for (const id of new Set([...Object.keys(P.pages.value), ...Object.keys(P.iframeSrc.value)])) await P.closePage(id);
  S.tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 };
  R.engines.value = [sys, chr]; R.currentEngine.value = chr.id; R.siteRules.value = {}; R.alwaysRules.value = {};
  P.mode.value = "unknown"; P.visible.value = true; P.cover.value = false;
  const el = document.createElement("div");
  el.getBoundingClientRect = () => ({ left: 10, top: 40, width: 800, height: 600, right: 810, bottom: 640 }) as DOMRect;
  P.setContainer(el);
  stop = P.startPageEffects();
});


const settle = () => new Promise((r) => setTimeout(r, 30));
const live = (id: string) => P.pages.value[id]?.wvId;
const openBg = (id: string, url: string, title?: string) => S.dispatch({ type: "open", id, url, ...(title ? { title } : {}), activate: false, now: Date.now() } as Action);

describe("background tabs are lazy", () => {
  it("opens a background tab (pop-up, middle-click) as a record with no engine page until it is first selected", async () => {
    await open("front", "https://front.example/");
    await vi.waitFor(() => expect(live("front")).toBeTruthy());
    const created = wv.create.mock.calls.length;
    for (const id of ["b1", "b2", "b3"]) await openBg(id, `https://${id}.example/`, id);
    await settle();
    expect(wv.create.mock.calls.length).toBe(created);
    for (const id of ["b1", "b2", "b3"]) { expect(live(id)).toBeUndefined(); expect(tab(id).title).toBe(id); }
    await S.dispatch({ type: "activate", id: "b2", now: Date.now() });
    await vi.waitFor(() => expect(live("b2")).toBeTruthy());
    expect(wv.create.mock.calls.length).toBe(created + 1);
    expect(live("b1")).toBeUndefined();
    expect(live("b3")).toBeUndefined();
  });

  it("restored non-active tabs create nothing at start", async () => {
    S.tabs.value = {
      tabs: ["r1", "r2", "r3"].map((id) => ({ id, url: `https://${id}.example/`, title: id, createdAt: 1, lastActive: 1 })) as unknown as typeof S.tabs.value.tabs,
      groups: [], activeId: "r1", rev: 1,
    };
    await vi.waitFor(() => expect(live("r1")).toBeTruthy());
    await settle();
    expect(wv.create).toHaveBeenCalledTimes(1);
    expect(live("r2")).toBeUndefined();
    expect(live("r3")).toBeUndefined();
  });

  it("makes the page on demand for an agent or automation that targets a lazy tab", async () => {
    await open("front", "https://front.example/");
    await vi.waitFor(() => expect(live("front")).toBeTruthy());
    await openBg("bg", "https://bg.example/");
    await settle();
    expect(live("bg")).toBeUndefined();
    await P.ensurePage(tab("bg"));
    expect(live("bg")).toBeTruthy();
  });
});

describe("a reopened tab keeps its scroll only for the same address", () => {
  it("restores after load when the lazy tab is first shown at the same address", async () => {
    await open("front", "https://front.example/");
    await vi.waitFor(() => expect(live("front")).toBeTruthy());
    await openBg("re", "https://re.example/a");
    P.restoreScrollOnLoad("re", { x: 0, y: 500 });
    await S.dispatch({ type: "activate", id: "re", now: Date.now() });
    await vi.waitFor(() => expect(live("re")).toBeTruthy());
    const id = live("re")!;
    evHandler!({ type: "webview.event", id, event: "loaded", url: "https://re.example/a" });
    await settle();
    expect(wv.eval.mock.calls.filter((c) => c[0] === id && c[1] === "window.scrollTo(0, 500)")).toHaveLength(1);
  });

  it("drops the queued scroll when the tab is closed before it has a page", async () => {
    await open("front", "https://front.example/");
    await vi.waitFor(() => expect(live("front")).toBeTruthy());
    await openBg("gone", "https://gone.example/");
    P.restoreScrollOnLoad("gone", { x: 0, y: 900 });
    expect(P.perTabStateForTests().scrollRestore).toBe(1);
    await S.dispatch({ type: "close", id: "gone" } as Action);
    await settle();
    expect(P.perTabStateForTests().scrollRestore).toBe(0);
  });
});

describe("closing tabs leaves no per-tab state behind", () => {
  it("returns every per-tab table to empty after many tabs open, wake, sleep, hide and close", async () => {
    const ids = Array.from({ length: 40 }, (_, i) => `t${i}`);
    for (const id of ids) await S.dispatch({ type: "open", id, url: `https://${id}.example/`, activate: id === "t0", now: Date.now() } as Action);
    for (const id of ids.slice(0, 12)) {
      await S.dispatch({ type: "activate", id, now: Date.now() });
      await vi.waitFor(() => expect(live(id)).toBeTruthy());
    }
    for (const id of ["t0", "t1", "t2"]) evHandler!({ type: "webview.event", id: live(id)!, event: "hibernated" });
    await settle();
    for (const id of ["t4", "t5", "t6"]) await P.sleepTab(id);
    expect(P.perTabStateForTests().sleptAt).toBe(3);
    P.restoreScrollOnLoad("t30", { x: 0, y: 100 });
    for (const id of ids.slice(0, 12)) evHandler!({ type: "webview.event", id: live(id)!, event: "audible", audible: true });
    await settle();
    for (const id of ids) await S.dispatch({ type: "close", id } as Action);
    await vi.waitFor(() => expect(Object.keys(P.pages.value)).toEqual([]));
    await vi.waitFor(() => {
      const state = P.perTabStateForTests();
      expect(state).toEqual(Object.fromEntries(Object.keys(state).map((k) => [k, 0])));
    });
  });
});

describe("a window that comes back never re-makes a live tab", () => {
  // The shared setup closes the previous test's pages after clearing the mocks: forget those closes.
  beforeEach(() => { wv.close.mockClear(); });
  const quiet = () => {
    expect(wv.create).toHaveBeenCalledTimes(1);
    expect(wv.navigate).not.toHaveBeenCalled();
    expect(wv.reload).not.toHaveBeenCalled();
    expect(wv.close).not.toHaveBeenCalled();
  };
  const docState = (v: "hidden" | "visible") => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => v });
    document.dispatchEvent(new Event("visibilitychange"));
  };

  it("off stage and back (Stage Manager): the same page is shown again, nothing is created, navigated or reloaded", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(live("a")).toBeTruthy());
    const id = live("a")!;
    P.visible.value = false;
    await vi.waitFor(() => expect(wv.hide).toHaveBeenCalledWith(id, { reason: "occluded" }));
    P.visible.value = true;
    await vi.waitFor(() => expect(wv.show.mock.calls.filter((c: unknown[]) => c[0] === id).length).toBeGreaterThan(1));
    await settle();
    expect(live("a")).toBe(id);
    expect(tab("a").sleeping).toBeFalsy();
    quiet();
  });

  it("a hidden document that returns renews its page lease at once and leaves the page alone", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(live("a")).toBeTruthy());
    const id = live("a")!;
    await vi.waitFor(() => expect((store.get("browser.owners") as Owners | undefined)?.a?.at).toBeGreaterThan(0));
    docState("hidden");
    const stale = { ...(store.get("browser.owners") as Owners) };
    stale.a = { ...stale.a, at: 1 };
    store.set("browser.owners", stale);
    docState("visible");
    await vi.waitFor(() => expect((store.get("browser.owners") as Owners).a?.at).toBeGreaterThan(1));
    expect(live("a")).toBe(id);
    quiet();
  });

  it("a frame restored from the back/forward cache shows its page again without a reload", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(live("a")).toBeTruthy());
    const id = live("a")!;
    window.dispatchEvent(new Event("pagehide"));
    await vi.waitFor(() => expect(wv.hide).toHaveBeenCalledWith(id));
    const shows = wv.show.mock.calls.length;
    const ev = new Event("pageshow"); Object.defineProperty(ev, "persisted", { value: true });
    window.dispatchEvent(ev);
    await vi.waitFor(() => expect(wv.show.mock.calls.length).toBeGreaterThan(shows));
    quiet();
  });
});
