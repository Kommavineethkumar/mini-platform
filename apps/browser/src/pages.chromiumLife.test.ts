// Chromium page life: the host's governor owns hibernation, a returning view re-attaches to its page, bounds are coalesced.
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
  eval: vi.fn(async (_id: string, _s: string): Promise<object> => ({})),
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
const open = (id: string, url: string) => S.dispatch({ type: "open", id, url, now: Date.now() } as Parameters<typeof S.dispatch>[0]);
function must<T>(v: T | null | undefined): T {
  if (v === null || v === undefined) throw new Error("expected a value");
  return v;
}
const tab = (id: string) => must(S.tabs.value.tabs.find((t) => t.id === id));
/** A stored page lease, as the tests read it back. */
type Lease = { a?: { wvId?: string } & Record<string, unknown> };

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

describe("hibernation is the host's", () => {
  it("keeps the page id, marks the tab sleeping, and showing it again does not create, close or navigate", async () => {
    await open("a", "https://a.example/");
    await open("b", "https://b.example/");
    await vi.waitFor(() => expect(P.pages.value.b?.wvId).toBeTruthy());
    let aId = P.pages.value.a?.wvId;
    if (!aId) {
      await vi.waitFor(() => { expect(P.pages.value.a?.wvId).toBeTruthy(); });
      aId = must(P.pages.value.a?.wvId);
    }
    await S.dispatch({ type: "activate", id: "b", now: Date.now() });
    must(evHandler)({ type: "webview.event", id: aId, event: "hibernated" });
    await vi.waitFor(() => expect(tab("a").sleeping).toBe(true));
    expect(P.pages.value.a?.wvId).toBe(aId);
    expect(wv.close).not.toHaveBeenCalled();
    const creates = wv.create.mock.calls.length;
    await S.dispatch({ type: "activate", id: "a", now: Date.now() });
    await vi.waitFor(() => expect(tab("a").sleeping).toBe(false));
    await new Promise((r) => setTimeout(r, 50));
    expect(wv.create.mock.calls.length).toBe(creates);
    expect(wv.navigate).not.toHaveBeenCalled();
    expect(wv.reload).not.toHaveBeenCalled();
    expect(P.pages.value.a?.wvId).toBe(aId);
  });

  it("never hibernates the shown tab", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBeTruthy());
    await P.markHibernated("a");
    expect(tab("a").sleeping).toBeFalsy();
  });

  it("treats a Chromium page as governed by the host (the app's own idle/budget pass leaves it alone)", () => {
    expect(P.hostGoverned({ wvId: "cef_1", engine: "cef", loading: false })).toBe(true);
    expect(P.hostGoverned({ wvId: "w1", engine: "system", loading: false })).toBe(false);
    expect(P.hostGoverned({ engine: "cef", loading: false })).toBe(false);
    expect(P.hostGoverned(undefined)).toBe(false);
  });
});

describe("occlusion", () => {
  const shown = async (id: string, url: string) => {
    await open(id, url);
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalled());
    return must(P.pages.value[id]?.wvId);
  };

  it("sends reason occluded when the view stops being visible, and a plain hide for a tab switch or a cover", async () => {
    const a = await shown("a", "https://a.example/");
    wv.hide.mockClear();
    P.visible.value = false; P.scheduleSync();
    await vi.waitFor(() => expect(wv.hide).toHaveBeenCalledWith(a, { reason: "occluded" }));
    // Back again, then covered: not an occlusion.
    P.visible.value = true; P.scheduleSync();
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalledTimes(2));
    wv.hide.mockClear();
    P.cover.value = true; P.scheduleSync();
    await vi.waitFor(() => expect(wv.hide).toHaveBeenCalledWith(a));
    expect(wv.hide).not.toHaveBeenCalledWith(a, expect.anything());
  });

  it("hides the page left behind by a tab switch without a reason", async () => {
    const a = await shown("a", "https://a.example/");
    await open("b", "https://b.example/");
    await S.dispatch({ type: "activate", id: "b", now: Date.now() });
    await vi.waitFor(() => expect(wv.hide).toHaveBeenCalledWith(a));
    expect(wv.hide).not.toHaveBeenCalledWith(a, expect.anything());
  });

  it("does not mark the active tab sleeping on hibernated, even while occluded", async () => {
    const a = await shown("a", "https://a.example/");
    P.visible.value = false;
    must(evHandler)({ type: "webview.event", id: a, event: "hibernated" });
    await P.markHibernated("a");
    await new Promise((r) => setTimeout(r, 30));
    expect(tab("a").sleeping).toBeFalsy();
    expect(P.pages.value.a?.wvId).toBe(a);
  });
});

describe("remount", () => {
  it("re-attaches to the page the engine still holds and does not create, navigate or reload", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBeTruthy());
    const id = must(P.pages.value.a?.wvId);
    const owners = [...store.entries()].find(([, v]) => v && typeof v === "object" && (v as Lease).a?.wvId === id);
    expect(owners).toBeTruthy();
    // The shell reloaded: this view's state is gone, the engine still has the page and the record names it.
    for (const t of stop) t(); stop = [];
    await P.closePage("a").catch(() => {});
    store.set(must(owners)[0], { a: { ...(must(owners)[1] as Lease).a, instance: "gone", at: Date.now() - 60_000 } });
    wv.list.mockImplementation(async () => ({ webviews: [{ id }] }));
    wv.adopt.mockImplementation(async () => ({ adopted: true, kind: "native", engine: "cef", loading: false }));
    wv.create.mockClear(); wv.navigate.mockClear(); wv.reload.mockClear();
    P.pages.value = {};
    stop = P.startPageEffects();
    await P.ensurePage(tab("a"));
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe(id));
    expect(wv.create).not.toHaveBeenCalled();
    expect(wv.navigate).not.toHaveBeenCalled();
    expect(wv.reload).not.toHaveBeenCalled();
  });

  it("binds its own built-in Chromium page again without asking to adopt it, which that engine refuses", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBeTruthy());
    const id = must(P.pages.value.a?.wvId);
    const owners = [...store.entries()].find(([, v]) => v && typeof v === "object" && (v as Lease).a?.wvId === id);
    expect(owners).toBeTruthy();
    // This view's document started again (same view id); the host still has its page.
    for (const t of stop) t(); stop = [];
    await P.closePage("a").catch(() => {});
    store.set(must(owners)[0], { a: { ...(must(owners)[1] as Lease).a, instance: "i1", at: Date.now() - 60_000 } });
    wv.list.mockImplementation(async () => ({ webviews: [{ id, nativeCef: true, engine: "cef", loading: false }] }));
    wv.adopt.mockImplementation(async () => { throw new Error("This page's engine does not support adopt yet."); });
    wv.create.mockClear(); wv.navigate.mockClear(); wv.reload.mockClear(); wv.adopt.mockClear();
    P.pages.value = {};
    stop = P.startPageEffects();
    await P.ensurePage(tab("a"));
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe(id));
    expect(wv.adopt).not.toHaveBeenCalled();
    expect(wv.create).not.toHaveBeenCalled();
    expect(wv.navigate).not.toHaveBeenCalled();
    expect(wv.reload).not.toHaveBeenCalled();
  });
});

describe("a page that did not open, when this view starts again", () => {
  it("is still told in Mini's words, not left on the engine's own error page", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBeTruthy());
    const id = must(P.pages.value.a?.wvId);
    must(evHandler)({ id, event: "loadError", url: "https://a.example/", error: "Name or service not known" });
    const lease = () => [...store.entries()].find(([, v]) => v && typeof v === "object" && (v as Lease).a?.wvId === id);
    await vi.waitFor(() => expect((must(lease())[1] as Lease).a).toMatchObject({ failed: "Name or service not known" }));
    const [key, kept] = must(lease());
    for (const t of stop) t(); stop = [];
    await P.closePage("a").catch(() => {});
    store.set(key, { a: { ...(kept as Lease).a, instance: "i1", at: Date.now() - 60_000 } });
    wv.list.mockImplementation(async () => ({ webviews: [{ id, nativeCef: true, engine: "cef", loading: false }] }));
    P.pages.value = {};
    stop = P.startPageEffects();
    await P.ensurePage(tab("a"));
    await vi.waitFor(() => expect(P.pages.value.a).toMatchObject({ wvId: id, failed: "Name or service not known" }));
  });
});

describe("a page hidden behind a cover when its window goes off screen", () => {
  it("is told to the host as occluded, once, so the governor keeps it awake", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalled());
    const id = must(P.pages.value.a?.wvId);
    P.cover.value = true;
    await vi.waitFor(() => expect(wv.hide).toHaveBeenCalledWith(id));
    wv.hide.mockClear();
    P.visible.value = false;
    await vi.waitFor(() => expect(wv.hide).toHaveBeenCalledWith(id, { reason: "occluded" }));
    P.scheduleSync();
    await new Promise((r) => setTimeout(r, 50));
    expect(wv.hide).toHaveBeenCalledTimes(1);
    expect(wv.create).toHaveBeenCalledTimes(1);
  });
});

describe("a lease left by a view that is gone", () => {
  const leave = async (wvId: string) => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBeTruthy());
    const owners = must([...store.entries()].find(([, v]) => v && typeof v === "object" && (v as Lease).a?.wvId));
    for (const t of stop) t(); stop = [];
    await P.closePage("a").catch(() => {});
    // Mini was closed and opened again at once: the lease of the view it had is still fresh, under another view id.
    store.set(owners[0], { a: { instance: "before", at: Date.now(), wvId, engine: "cef", adapter: "native" } });
    wv.create.mockClear();
    P.pages.value = {};
    stop = P.startPageEffects();
  };

  it("does not hold the tab when its page no longer exists: the page opens at once", async () => {
    await leave("cef_gone");
    await P.ensurePage(tab("a"));
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBeTruthy());
    expect(P.pages.value.a?.elsewhere).toBeFalsy();
    expect(wv.create).toHaveBeenCalledTimes(1);
  });

  it("closes a built-in Chromium page left by a view that is gone before making its own", async () => {
    await leave("cef_left");
    // The old lease ran out; the host still has the page, which cannot be moved to this view.
    const key = must([...store.keys()].find((k) => (store.get(k) as Lease | undefined)?.a?.wvId === "cef_left"));
    store.set(key, { a: { ...(store.get(key) as Lease).a, at: Date.now() - 60_000 } });
    wv.list.mockImplementation(async () => ({ webviews: [{ id: "cef_left", nativeCef: true }] }));
    wv.adopt.mockImplementation(async () => { throw new Error("This page's engine does not support adopt yet."); });
    wv.close.mockClear();
    await P.ensurePage(tab("a"));
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBeTruthy());
    expect(wv.close).toHaveBeenCalledWith("cef_left");
    expect(P.pages.value.a?.wvId).not.toBe("cef_left");
  });

  it("still holds the tab while the host has its page: another view really shows it", async () => {
    await leave("cef_live");
    wv.list.mockImplementation(async () => ({ webviews: [{ id: "cef_live", nativeCef: true }] }));
    await P.ensurePage(tab("a"));
    expect(P.pages.value.a?.elsewhere).toBe(true);
    expect(wv.create).not.toHaveBeenCalled();
  });
});

describe("bounds", () => {
  it("coalesces many resize notifications into one frame", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBeTruthy());
    const raf = vi.spyOn(globalThis, "requestAnimationFrame");
    for (let i = 0; i < 20; i++) P.scheduleBounds();
    expect(raf).toHaveBeenCalledTimes(1);
    raf.mockRestore();
  });
});
