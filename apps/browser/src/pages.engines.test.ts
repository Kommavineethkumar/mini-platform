// Pages with several engines: which adapter a tab gets, off-screen placement, reopening on a switch, site rules.
import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, unknown>();
const busHandlers = new Map<string, (e: unknown) => void>();
let evHandler: ((e: unknown) => void) | null = null;
let n = 0;
const wv = {
  create: vi.fn(async (_a: any): Promise<unknown> => ({ id: `wv${++n}` })),
  navigate: vi.fn(async () => ({})), setBounds: vi.fn(async (..._a: unknown[]) => ({})), show: vi.fn(async () => ({})), hide: vi.fn(async () => ({})),
  back: vi.fn(async () => ({})), forward: vi.fn(async () => ({})), reload: vi.fn(async () => ({})), stop: vi.fn(async () => ({})),
  syncCookies: vi.fn(async () => ({})), adopt: vi.fn(async (): Promise<unknown> => ({ adopted: false })),
  setMuted: vi.fn(async (_id: string, muted: boolean) => ({ ok: true, muted })),
  close: vi.fn(async () => ({})), zoom: vi.fn(async () => ({})), find: vi.fn(async () => ({ found: true })),
  eval: vi.fn(async (_id: string, _s: string): Promise<unknown> => ({})),
  capture: vi.fn(), list: vi.fn(),
  frameAck: vi.fn(async () => ({})), input: vi.fn(async () => ({})),
  onEvent: vi.fn((fn: any) => { evHandler = fn; return () => {}; }),
};

let desktopShell: boolean | null = null;
vi.mock("./webview", () => ({ wv }));
vi.mock("./mini", async () => ({
  standalone: false,
  isDesktopShell: () => desktopShell,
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
    on: (ev: string, fn: (e: unknown) => void) => { busHandlers.set(ev, fn); return () => { busHandlers.delete(ev); }; },
    kv: {
      get: async (k: string) => store.get(k),
      set: async (k: string, v: unknown) => { store.set(k, JSON.parse(JSON.stringify(v))); },
      delete: async (k: string) => { store.delete(k); },
      list: async () => [],
    },
    ui: { ...(await import("./test-support/said")).sayingUi, openView: vi.fn() },
    cap: vi.fn(async () => ({})),
  },
}));

const P = await import("./pages");
const S = await import("./state");
const R = await import("./engines/registry");
const O = await import("./engines/offscreen");
const L = await import("./live");
import type { EngineInfo } from "./engines/model";
import { said } from "./test-support/said";

const sys: EngineInfo = { id: "system", family: "webkit", label: "System", builtIn: true, installed: true, downloaded: true, available: true };
const chr: EngineInfo = { id: "dev.mini.engine.chromium", family: "chromium", label: "Chromium", builtIn: false, installed: true, downloaded: true, available: true };

const flush = () => new Promise((r) => setTimeout(r, 0));
const open = (id: string, url: string, extra: Record<string, unknown> = {}) => S.dispatch({ type: "open", id, url, now: Date.now(), ...extra } as never);
const tab = (id: string) => S.tabs.value.tabs.find((t) => t.id === id)!;
const created = () => wv.create.mock.calls.map((c) => c[0]);

let stop: (() => void)[] = [];
beforeEach(async () => {
  stop.forEach((s) => s()); stop = [];
  await new Promise((r) => setTimeout(r, 120)); // let page creations of the last test finish (ownership wait) before resetting
  store.clear(); n = 0; evHandler = null; desktopShell = null;
  Object.values(wv).forEach((f) => (f as any).mockClear?.());
  wv.create.mockImplementation(async () => ({ id: `wv${++n}`, loading: false }));
  wv.eval.mockImplementation(async () => ({}));
  for (const id of new Set([...Object.keys(P.pages.value), ...Object.keys(P.iframeSrc.value)])) await P.closePage(id);
  S.tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 };
  S.history.value = [];
  S.settings.value = { ...S.settings.value, askBeforeEngineSwitch: true };
  R.engines.value = []; R.currentEngine.value = undefined; R.siteRules.value = {}; R.alwaysRules.value = {};
  P.mode.value = "unknown"; P.visible.value = true; P.cover.value = false;
  const el = document.createElement("div");
  (el as any).getBoundingClientRect = () => ({ left: 10, top: 40, width: 800, height: 600, right: 810, bottom: 640 });
  P.setContainer(el);
  stop = P.startPageEffects();
});

const useEngines = (current: string, rules: Record<string, string> = {}) => {
  R.engines.value = [sys, chr];
  R.currentEngine.value = current;
  R.siteRules.value = rules;
};

describe("adapter selection", () => {
  it("asks for no particular engine when the host listed none (older host): a native view, as before", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalled());
    expect(created()[0].engine).toBeUndefined();
    expect(P.pages.value.a).toMatchObject({ adapter: "native" });
    expect(O.surfaceCount()).toBe(0);
  });

  it("commits the pane offset to the host before each CEF reveal even with cached bounds", async () => {
    R.engines.value = [sys, { ...chr, id: "cef", kind: "native" }];
    R.currentEngine.value = "cef";
    const { refreshRect } = await import("./mini");
    vi.mocked(refreshRect).mockResolvedValueOnce({ x: 310, y: 50, w: 900, h: 700 });
    wv.create.mockImplementationOnce(async () => ({ id: "cef_a", loading: false }));
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("cef_a"));
    expect(created()[0]).not.toHaveProperty("visible");
    expect(wv.setBounds).toHaveBeenCalledWith("cef_a", { x: 320, y: 90, w: 800, h: 600 });
    P.visible.value = false;
    await vi.waitFor(() => expect(wv.hide).toHaveBeenCalledWith("cef_a", { reason: "occluded" }));
    wv.setBounds.mockClear();
    wv.show.mockClear();
    P.visible.value = true;
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("cef_a"));
    expect(wv.setBounds).toHaveBeenCalledWith("cef_a", { x: 110, y: 90, w: 800, h: 600 });
    expect(wv.setBounds.mock.invocationCallOrder[0]).toBeLessThan(wv.show.mock.invocationCallOrder[0]);
    expect(created()).toHaveLength(1);
  });

  it("Built-in: a native view placed at the window rect, engine named", async () => {
    useEngines("system");
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalled());
    expect(created()[0]).toMatchObject({ engine: "system", visible: true, bounds: { x: 110, y: 90, w: 800, h: 600 } });
    expect(P.pages.value.a).toMatchObject({ adapter: "native", engine: "system" });
  });

  it.each(["unmounted", "too small"] as const)("keeps first create hidden with a %s pane and shows at real bounds later", async shape => {
    useEngines("system");
    const box = document.createElement("div");
    const rect = vi.spyOn(box, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 40, 1, 1));
    wv.hide.mockClear();
    P.setContainer(shape === "unmounted" ? null : box);
    await open("a", "https://first-create.fixture.invalid/");
    await vi.waitFor(() => {
      expect(created()).toHaveLength(1);
      expect(wv.hide).toHaveBeenCalledWith("wv1");
    });
    expect(created()[0]).toMatchObject({ bounds: { x: 0, y: 0, w: 1000, h: 700 } });
    expect(created()[0]).not.toHaveProperty("visible");
    expect(wv.show).not.toHaveBeenCalled();

    rect.mockReturnValue(new DOMRect(10, 40, 800, 600));
    P.setContainer(box);
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("wv1"));
    expect(wv.setBounds).toHaveBeenCalledWith("wv1", { x: 110, y: 90, w: 800, h: 600 });
    expect(wv.setBounds.mock.invocationCallOrder[0]).toBeLessThan(wv.show.mock.invocationCallOrder[0]);
    expect(created()).toHaveLength(1);
  });

  it("Chromium: an off-screen page sized to the box (no window offset), with the display scale", async () => {
    useEngines(chr.id);
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("wv1"));
    expect(created()[0]).toMatchObject({ engine: chr.id, bounds: { x: 0, y: 0, w: 800, h: 600 }, scale: 1 });
    expect(created()[0]).not.toHaveProperty("visible");
    expect(P.pages.value.a).toMatchObject({ adapter: "offscreen", engine: chr.id, wvId: "wv1" });
    expect(O.surfaceOf("wv1")).toBeDefined();
  });

  it("shows an existing off-screen tab while the previous canvas is still hiding", async () => {
    useEngines(chr.id);
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("wv1"));
    await open("b", "https://b.example/");
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("wv2"));
    wv.show.mockClear();
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    wv.hide.mockImplementationOnce(async () => { await pending; return {}; });
    try {
      await S.dispatch({ type: "activate", id: "a", now: Date.now() });
      await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("wv1"));
      expect(wv.hide).toHaveBeenCalledWith("wv2");
    } finally { finish(); }
  });

  it("resizes an off-screen page with its scale, and a native page without one", async () => {
    vi.stubGlobal("devicePixelRatio", 2);
    useEngines(chr.id);
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("wv1"));
    expect(created()[0]).toMatchObject({ scale: 2 });
    wv.setBounds.mockClear();
    const el = document.createElement("div");
    (el as any).getBoundingClientRect = () => ({ left: 10, top: 40, width: 640, height: 480, right: 650, bottom: 520 });
    P.setContainer(el);
    await vi.waitFor(() => expect(wv.setBounds).toHaveBeenCalledWith("wv1", { x: 0, y: 0, w: 640, h: 480 }, 2));
    vi.unstubAllGlobals();
  });

  it("in a host without native views (mini serve) Chromium still streams its pages: navigating does not fall back to a frame", async () => {
    useEngines(chr.id);
    P.mode.value = "iframe";
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("wv1"));
    await P.navigate("a", "https://a.example/two");
    expect(wv.navigate).toHaveBeenCalledWith("wv1", "https://a.example/two");
    expect(P.iframeSrc.value.a).toBeUndefined();
    expect(created()).toHaveLength(1);
    // Built-in in the same host is a frame
    useEngines("system");
    await open("b", "https://b.example/");
    await P.navigate("b", "https://b.example/two");
    expect(P.iframeSrc.value.b).toBe("https://b.example/two");
  });

  it("navigating a frame tab drops the previous page's title, which a cross-origin frame can never replace", async () => {
    P.mode.value = "iframe";
    useEngines("system");
    await open("a", "https://a.example/");
    await S.dispatch({ type: "update", id: "a", patch: { title: "A page" } });
    await P.navigate("a", "https://b.example/");
    expect(tab("a").title).toBe("");
    P.onFrameLoad("a");
    await vi.waitFor(() => expect(tab("a").title).toBe("b.example"));
  });

  describe("a frame tab's own back/forward list", () => {
    const at = (id: string) => S.tabs.value.tabs.find((t) => t.id === id) ?? { url: "(missing)" };
    const tour = async () => {
      P.mode.value = "iframe";
      useEngines("system");
      await open("a", "https://a.example/");
      for (const u of ["https://b.example/", "https://c.example/"]) await P.navigate("a", u);
    };

    it("goes back and forward through the pages the tab showed, with its address and frame following", async () => {
      await tour();
      expect(P.pages.value.a).toMatchObject({ canBack: true, canForward: false });
      await P.control("a", "back"); await P.control("a", "back");
      expect(at("a").url).toBe("https://a.example/");
      expect(P.iframeSrc.value.a).toBe("https://a.example/");
      expect(P.pages.value.a).toMatchObject({ canBack: false, canForward: true });
      await P.control("a", "forward");
      expect([at("a").url, P.iframeSrc.value.a]).toEqual(["https://b.example/", "https://b.example/"]);
      expect(P.pages.value.a).toMatchObject({ canBack: true, canForward: true });
    });

    it("does not count going back or forward as a new visit in history", async () => {
      await tour();
      await S.flushHistory();
      const before = S.history.value.length;
      await P.control("a", "back"); await P.control("a", "forward");
      await S.flushHistory();
      expect(S.history.value).toHaveLength(before);
    });

    it("drops the pages ahead when it goes somewhere new from an earlier one", async () => {
      await tour();
      await P.control("a", "back"); await P.control("a", "back");
      await P.navigate("a", "https://d.example/");
      expect(P.pages.value.a).toMatchObject({ canBack: true, canForward: false });
      await P.control("a", "back");
      expect(at("a").url).toBe("https://a.example/");
      await P.control("a", "forward");
      expect(P.iframeSrc.value.a).toBe("https://d.example/");
    });

    it("keeps its place on reload, and does nothing at the ends", async () => {
      await tour();
      await P.control("a", "back");
      await P.control("a", "reload");
      expect(P.pages.value.a).toMatchObject({ canBack: true, canForward: true });
      expect(at("a").url).toBe("https://b.example/");
      await P.control("a", "forward");
      await P.control("a", "forward");
      expect(at("a").url).toBe("https://c.example/");
    });

    it("has nothing to go back to from the new-tab page until a second web page is shown", async () => {
      P.mode.value = "iframe";
      useEngines("system");
      await open("a", "mini://newtab");
      await P.navigate("a", "https://a.example/");
      expect(P.pages.value.a).toMatchObject({ canBack: false, canForward: false });
    });
  });

  it("mixes engines: one tab chosen for Chromium while Mini browses with Built-in", async () => {
    useEngines("system");
    await open("a", "https://a.example/", { activate: false });
    await open("b", "https://b.example/");
    await P.ensurePage(tab("a")); await P.ensurePage(tab("b"));
    await P.reopenTab("b", { engine: chr.id });
    expect(P.pages.value.a.adapter).toBe("native");
    expect(P.pages.value.b.adapter).toBe("offscreen");
  });

  it("believes the host when it says how it made the page", async () => {
    useEngines("system");
    wv.create.mockImplementationOnce(async () => ({ id: "wvX", engine: chr.id, kind: "offscreen" }));
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wvX"));
    expect(P.pages.value.a).toMatchObject({ adapter: "offscreen", engine: chr.id });
  });

  it("acknowledges frames of a page it shows, so the host keeps sending", async () => {
    useEngines(chr.id);
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(O.surfaceOf("wv1")).toBeDefined());
    busHandlers.get("webview.frame")!({ id: "wv1", seq: 1, mime: "image/jpeg", data: "AAAA", width: 1600, height: 1200, scale: 2, appId: "dev.mini.browser" });
    await vi.waitFor(() => expect(wv.frameAck).toHaveBeenCalledWith("wv1", 1, undefined));
  });

  it("shows the cursor the host reports and drops the surface with the page", async () => {
    useEngines(chr.id);
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(O.surfaceOf("wv1")).toBeDefined());
    evHandler!({ type: "webview.event", id: "wv1", event: "cursor", cursor: "hand" });
    expect(O.surfaceOf("wv1")!.cursor).toBe("pointer");
    await P.closePage("a");
    expect(O.surfaceOf("wv1")).toBeUndefined();
    expect(wv.close).toHaveBeenCalledWith("wv1");
  });

  it("drops a page's waiting dialog when the engine went away, so no card is left that nobody can answer", async () => {
    useEngines(chr.id);
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(O.surfaceOf("wv1")).toBeDefined());
    const emit = evHandler;
    if (!emit) throw new Error("the page never subscribed to webview events");
    emit({ type: "webview.event", id: "wv1", event: "dialog", requestId: "rq_1", kind: "beforeunload", message: "" });
    await vi.waitFor(() => expect(L.promptsOf("a")).toHaveLength(1));
    emit({ type: "webview.event", id: "wv1", event: "loadError", crashed: true, reason: "helper_restarted", promptsDropped: 1, error: "The browser engine restarted to recover. Reloading restores this page." });
    expect(L.promptsOf("a")).toHaveLength(0);
    // Told as a crash (the card says "This page crashed" with Reload), not as a page that could not open.
    expect(P.pages.value.a?.failed).toBe("crashed");
    expect(P.pages.value.a?.loading).toBe(false);
  });
});

describe("a page in Chromium that did not open", () => {
  const link = "https://gone.example/page", why = `Could not open ${link}: net::ERR_NAME_NOT_RESOLVED`;
  const shown = async () => {
    useEngines(chr.id);
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(O.surfaceOf("wv1")).toBeDefined());
    const send = evHandler;
    if (!send) throw new Error("the page never subscribed to webview events");
    return (e: object) => send({ type: "webview.event", id: "wv1", ...e });
  };
  /** What the host sends for a followed link whose site is not there. */
  const linkFails = (emit: (e: object) => void) => {
    emit({ event: "loading", url: "https://a.example/" });
    emit({ event: "loadError", url: link, error: why });
    emit({ event: "navigated", url: link, opened: false });
    emit({ event: "loaded", url: link });
  };

  it("says so for a followed link, at the link's address, and the engine's own error page does not take the note away", async () => {
    const emit = await shown();
    linkFails(emit);
    expect(P.pages.value.a).toMatchObject({ failed: why, loading: false });
    await vi.waitFor(() => expect(S.tabs.value.tabs.find((t) => t.id === "a")?.url).toBe(link));
    expect(P.pages.value.a?.failed).toBe(why);
  });

  it("takes the note away when the page opens after all", async () => {
    const emit = await shown();
    linkFails(emit);
    emit({ event: "loading", url: link });
    expect(P.pages.value.a?.failed).toBe(why);
    emit({ event: "navigated", url: link, opened: true });
    emit({ event: "loaded", url: link });
    expect(P.pages.value.a).toMatchObject({ failed: undefined, loading: false });
  });

  it("keeps the note where the engine does not say whether the page opened", async () => {
    const emit = await shown();
    linkFails(emit);
    emit({ event: "navigated", url: link });
    expect(P.pages.value.a?.failed).toBe(why);
  });
});

describe("a question a page asks as its address changes", () => {
  const maps = "https://maps.example/";
  const showing = async (engine: string) => {
    L.prompts.value = [];
    useEngines(engine);
    await open("a", maps);
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    return (e: object) => evHandler?.({ type: "webview.event", id: "wv1", ...e });
  };
  const location = { event: "permission", requestId: "p1", permission: "geolocation", origin: "https://maps.example" };
  const asked = () => L.prompts.value.map((p) => p.requestId);
  const later = () => new Promise((r) => setTimeout(r, 5));

  it.each([sys.id, chr.id])("stays while the page moves its own address on (%s)", async (engine) => {
    const emit = await showing(engine);
    emit(location);
    emit({ event: "navigated", url: `${maps}@48.8,2.3,12z` });
    expect(asked()).toEqual(["p1"]);
    expect(tab("a").url).toBe(`${maps}@48.8,2.3,12z`);
  });

  it.each([sys.id, chr.id])("goes when the page is left for another of the same site, and when it is loaded again (%s)", async (engine) => {
    const emit = await showing(engine);
    // The built-in engine says "loading" when the new document is there, Chromium when it is asked for.
    const goTo = (url: string) => {
      const loading = { event: "loading", url };
      const there = url === tab("a").url && engine === sys.id ? [loading] : [{ event: "navigated", url }];
      for (const e of engine === sys.id ? [...new Set([...there, loading])] : [loading, ...there]) emit(e);
      emit({ event: "loaded", url });
    };
    for (const url of [`${maps}help`, `${maps}help`]) {
      emit(location);
      await later();
      goTo(url);
      expect(asked()).toEqual([]);
    }
  });

  it("goes with a page that crashed", async () => {
    const emit = await showing(chr.id);
    emit({ event: "dialog", requestId: "d1", kind: "alert", message: "Hello" });
    emit({ event: "closed", reason: "crashed" });
    expect(P.pages.value.a?.failed).toBe("crashed");
    expect(asked()).toEqual([]);
  });

  it("stays when Chromium tells of an alert before the address of the page that shows it", async () => {
    const emit = await showing(chr.id);
    emit({ event: "loading", url: maps });
    emit({ event: "dialog", requestId: "d1", kind: "alert", message: "Welcome" });
    emit({ event: "navigated", url: `${maps}welcome` });
    expect(asked()).toEqual(["d1"]);
  });
});

describe("an engine that cannot start", () => {
  const macRefusal = Object.assign(new Error("macOS stopped the engine as it started. Download the engine again; if it keeps happening, use Built-in."), { code: "upstream_error", detail: { reason: "engine_start", cause: "blocked_by_os" } });

  it("shows why in the page area (never an empty page), and Try again starts it once the cause is gone", async () => {
    useEngines(chr.id);
    wv.create.mockRejectedValueOnce(macRefusal);
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.failed).toBeTruthy());
    expect(P.pages.value.a).toMatchObject({ failed: macRefusal.message, failedEngine: chr.id, loading: false, starting: undefined });
    expect(P.pages.value.a.wvId).toBeUndefined();
    expect(O.surfaceCount()).toBe(0);
    await P.retryPage("a");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    expect(P.pages.value.a).toMatchObject({ adapter: "offscreen", failed: undefined, failedEngine: undefined, starting: undefined });
  });

  it("says the engine is starting while the host starts it", async () => {
    useEngines(chr.id);
    let release!: () => void;
    wv.create.mockImplementationOnce(() => new Promise((r) => { release = () => r({ id: "wv1" }); }));
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.starting).toBe("Chromium"));
    expect(P.pages.value.a.wvId).toBeUndefined();
    release();
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    expect(P.pages.value.a.starting).toBeUndefined();
  });

  it("\"Open in Built-in\" opens this tab in the built-in engine and leaves the others alone", async () => {
    useEngines(chr.id);
    wv.create.mockRejectedValueOnce(macRefusal);
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.failedEngine).toBe(chr.id));
    wv.create.mockClear();
    await P.useBuiltIn("a");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBeTruthy());
    expect(created()[0]).toMatchObject({ engine: "system" });
    expect(tab("a").engine).toBe("system");
    expect(P.pages.value.a).toMatchObject({ adapter: "native", failed: undefined, failedEngine: undefined });
    expect(R.currentEngine.value).toBe(chr.id);
  });

  it("a refusal to show web pages keeps its own wording, and a failure in Built-in does not offer Built-in", async () => {
    useEngines(chr.id);
    wv.create.mockRejectedValueOnce(Object.assign(new Error("nope"), { code: "capability_not_granted" }));
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.failed).toMatch(/allowed the Browser to show web pages/));
    expect(P.pages.value.a.failedEngine).toBeUndefined();
    useEngines("system");
    wv.create.mockRejectedValueOnce(new Error("The page took too long to answer."));
    await open("b", "https://b.example/");
    await vi.waitFor(() => expect(P.pages.value.b?.failed).toBe("The page took too long to answer."));
    expect(P.pages.value.b.failedEngine).toBeUndefined();
  });
});

describe("switching engines reopens the tabs", () => {
  async function threeTabs() {
    useEngines("system");
    await open("a", "https://a.example/", { activate: false });
    await open("b", "https://b.example/", { activate: false });
    await open("c", "https://c.example/");
    await S.dispatch({ type: "createGroup", id: "g1", name: "Work", tabId: "b" });
    await Promise.all(S.tabs.value.tabs.map((t) => P.ensurePage(t)));
    await vi.waitFor(() => expect(Object.keys(P.pages.value)).toHaveLength(3));
    S.history.value = [{ url: "https://a.example/", title: "A", visitedAt: 1, by: "you" }];
  }

  it("closes every page and opens it again in the new engine at the same address, the shown tab first", async () => {
    await threeTabs();
    const before = S.tabs.value.tabs.map((t) => ({ id: t.id, url: t.url, group: t.group }));
    const oldIds = Object.values(P.pages.value).map((p) => p.wvId);
    wv.create.mockClear();
    useEngines(chr.id);
    const count = await P.reopenAll(chr.id);
    expect(count).toBe(3);
    for (const id of oldIds) expect(wv.close).toHaveBeenCalledWith(id);
    expect(created().map((c) => [c.url, c.engine])).toEqual([["https://c.example/", chr.id], ["https://a.example/", chr.id], ["https://b.example/", chr.id]]);
    expect(Object.values(P.pages.value).map((p) => p.adapter)).toEqual(["offscreen", "offscreen", "offscreen"]);
    // the tabs themselves did not change: order, groups, addresses, history
    expect(S.tabs.value.tabs.map((t) => ({ id: t.id, url: t.url, group: t.group }))).toEqual(before);
    expect(S.tabs.value.activeId).toBe("c");
    expect(S.history.value).toHaveLength(1);
  });

  it("goes back to Built-in the same way", async () => {
    useEngines(chr.id);
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.adapter).toBe("offscreen"));
    useEngines("system");
    await P.reopenAll("system");
    expect(P.pages.value.a).toMatchObject({ adapter: "native", engine: "system" });
    expect(O.surfaceCount()).toBe(0);
  });

  it("puts the scroll position back after the new page loads", async () => {
    useEngines("system");
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    wv.eval.mockImplementation(async (_id: string, s: string) => (s.includes("scrollX") ? [0, 340] : {}));
    useEngines(chr.id);
    wv.create.mockResolvedValueOnce({ id: "scroll-destination", loading: true });
    await P.reopenAll(chr.id);
    const fresh = P.pages.value.a.wvId!;
    expect(wv.eval.mock.calls.some((c) => String(c[1]).includes("scrollTo"))).toBe(false);
    evHandler!({ type: "webview.event", id: fresh, event: "loaded" });
    await vi.waitFor(() => expect(wv.eval).toHaveBeenCalledWith(fresh, "window.scrollTo(0, 340)"));
  });

  it("ends the per-tab choices: everything follows the engine the person just picked", async () => {
    useEngines("system");
    await open("a", "https://a.example/");
    await P.ensurePage(tab("a"));
    await P.reopenTab("a", { engine: chr.id });
    expect(P.pages.value.a.adapter).toBe("offscreen");
    await P.reopenAll("system");
    expect(tab("a").engine ?? null).toBeNull();
    expect(P.pages.value.a).toMatchObject({ adapter: "native", engine: "system" });
  });

  it("does not open pages for tabs that had none (sleeping or never shown)", async () => {
    useEngines("system");
    await open("a", "https://a.example/", { activate: false });
    await open("b", "https://b.example/");
    await P.ensurePage(tab("b"));
    wv.create.mockClear();
    useEngines(chr.id);
    expect(await P.reopenAll(chr.id)).toBe(1);
    expect(created().map((c) => c.url)).toEqual(["https://b.example/"]);
  });
});

describe("Reopen in …", () => {
  it("opens one tab in another engine and remembers the choice for that tab", async () => {
    useEngines("system");
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBeDefined());
    await P.reopenTab("a", { engine: chr.id });
    expect(tab("a").engine).toBe(chr.id);
    expect(P.pages.value.a).toMatchObject({ adapter: "offscreen", engine: chr.id });
    await P.reopenTab("a", { engine: "system" });
    expect(P.pages.value.a).toMatchObject({ adapter: "native", engine: "system" });
  });
  it("reports the engine a tab is in", async () => {
    useEngines("system");
    await open("a", "https://a.example/");
    expect(P.engineOfTab("a")).toBe("system");
    await P.reopenTab("a", { engine: chr.id });
    expect(P.engineOfTab("a")).toBe(chr.id);
  });
});

describe("always open this site in …", () => {
  it("asks first, then opens there when the person agrees", async () => {
    useEngines("system", { "meet.example": chr.id });
    await open("a", "https://meet.example/room");
    await vi.waitFor(() => expect(P.pages.value.a?.askEngine).toEqual({ engine: chr.id, host: "meet.example" }));
    expect(wv.create).not.toHaveBeenCalled();
    await P.acceptEngine("a");
    expect(created()[0]).toMatchObject({ engine: chr.id, url: "https://meet.example/room" });
    expect(P.pages.value.a).toMatchObject({ adapter: "offscreen" });
    expect(P.pages.value.a.askEngine).toBeUndefined();
  });

  it("stays in the usual engine when the person says Stay here, and does not ask again for that site in that tab", async () => {
    useEngines("system", { "meet.example": chr.id });
    await open("a", "https://meet.example/room");
    await vi.waitFor(() => expect(P.pages.value.a?.askEngine).toBeDefined());
    await P.declineEngine("a");
    expect(created()[0]).toMatchObject({ engine: "system" });
    expect(P.pages.value.a.askEngine).toBeUndefined();
  });

  it("Always open this site in …: opens there now, saves the rule and the answer, and does not ask again in another tab (ENG-06)", async () => {
    useEngines("system", { "meet.example": chr.id });
    R.alwaysRules.value = {};
    await open("a", "https://meet.example/room");
    await vi.waitFor(() => expect(P.pages.value.a?.askEngine).toBeDefined());
    await P.alwaysEngine("a");
    expect(created()[0]).toMatchObject({ engine: chr.id, url: "https://meet.example/room" });
    expect(P.pages.value.a?.askEngine).toBeUndefined();
    expect(store.get("browser.siteEngines")).toEqual({ "meet.example": chr.id });
    expect(store.get("browser.siteEnginesAlways")).toEqual({ "meet.example": chr.id });
    const live = await import("./live");
    expect(said(live).some((t) => t.text.includes("meet.example now always opens in Chromium, without asking"))).toBe(true);
    await open("b", "https://app.meet.example/other");
    await vi.waitFor(() => expect(created().some((c) => c.url === "https://app.meet.example/other")).toBe(true));
    expect(P.pages.value.b?.askEngine).toBeUndefined();
    expect(created().find((c) => c.url === "https://app.meet.example/other")).toMatchObject({ engine: chr.id });
    // Removing the rule's answer (rule changed elsewhere) brings the question back.
    R.alwaysRules.value = {};
    await open("c", "https://meet.example/again");
    await vi.waitFor(() => expect(P.pages.value.c?.askEngine).toEqual({ engine: chr.id, host: "meet.example" }));
  });

  it("Always answers the same question waiting in another tab (ENG-06)", async () => {
    useEngines("system", { "meet.example": chr.id });
    await open("a", "https://meet.example/one");
    await open("b", "https://meet.example/two");
    await P.ensurePage(tab("a")); await P.ensurePage(tab("b"));
    await vi.waitFor(() => { expect(P.pages.value.a?.askEngine).toBeDefined(); expect(P.pages.value.b?.askEngine).toBeDefined(); });
    await P.alwaysEngine("b");
    expect(P.pages.value.a?.askEngine).toBeUndefined();
    expect(P.pages.value.b?.askEngine).toBeUndefined();
    expect(created().map((c) => c.url).sort()).toEqual(["https://meet.example/one", "https://meet.example/two"]);
    expect(created().every((c) => c.engine === chr.id)).toBe(true);
  });

  it("Always in a private tab keeps nothing: it opens there once (ENG-06)", async () => {
    useEngines("system", { "meet.example": chr.id });
    R.alwaysRules.value = {};
    await open("a", "https://meet.example/room", { private: true });
    await vi.waitFor(() => expect(P.pages.value.a?.askEngine).toBeDefined());
    await P.alwaysEngine("a");
    expect(created()[0]).toMatchObject({ engine: chr.id });
    expect(store.has("browser.siteEnginesAlways")).toBe(false);
    expect(R.alwaysRules.value).toEqual({});
  });

  it("opens straight away when the person turned the question off", async () => {
    useEngines("system", { "meet.example": chr.id });
    S.settings.value = { ...S.settings.value, askBeforeEngineSwitch: false };
    await open("a", "https://meet.example/room");
    await vi.waitFor(() => expect(wv.create).toHaveBeenCalled());
    expect(created()[0]).toMatchObject({ engine: chr.id });
  });

  it("moves a live tab when it navigates to a site with a rule", async () => {
    useEngines("system", { "meet.example": chr.id });
    S.settings.value = { ...S.settings.value, askBeforeEngineSwitch: false };
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.adapter).toBe("native"));
    await P.navigate("a", "https://meet.example/x");
    expect(wv.close).toHaveBeenCalledWith("wv1");
    expect(P.pages.value.a).toMatchObject({ adapter: "offscreen", engine: chr.id });
    expect(created()[1]).toMatchObject({ url: "https://meet.example/x", engine: chr.id });
  });

  it("a tab the person put in Built-in stays there on a rule site", async () => {
    useEngines("system", { "meet.example": chr.id });
    await open("a", "https://meet.example/x", { activate: false });
    await S.dispatch({ type: "update", id: "a", patch: { engine: "system" } });
    await P.ensurePage(tab("a"));
    expect(P.pages.value.a).toMatchObject({ adapter: "native", engine: "system" });
  });
});

describe("transactional engine switching", () => {
  it("copies cookies and creates the destination before closing the live source", async () => {
    useEngines("system"); await open("a", "https://a.example/"); await P.ensurePage(tab("a"));
    const old = P.pages.value.a.wvId;
    wv.close.mockClear(); wv.create.mockClear(); wv.syncCookies.mockClear();
    let finish!: (made: unknown) => void;
    wv.create.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const switched = P.reopenTab("a", { engine: chr.id });
    await vi.waitFor(() => expect(wv.create).toHaveBeenCalled());
    expect(wv.syncCookies).toHaveBeenCalledWith("system", chr.id, "personal");
    expect(wv.syncCookies.mock.invocationCallOrder[0]).toBeLessThan(wv.create.mock.invocationCallOrder[0]);
    expect(wv.close).not.toHaveBeenCalled();
    expect(P.pages.value.a.wvId).toBe(old);
    finish({ id: "destination", kind: "offscreen", loading: false }); await switched;
    expect(wv.close).toHaveBeenCalledWith(old);
    expect(P.pages.value.a.wvId).toBe("destination");
  });
  it("keeps the source and manual engine choice intact when creation fails", async () => {
    useEngines("system"); await open("a", "https://a.example/"); await P.ensurePage(tab("a"));
    const old = P.pages.value.a.wvId;
    wv.close.mockClear(); wv.create.mockRejectedValueOnce(new Error("Engine unavailable"));
    await P.reopenTab("a", { engine: chr.id });
    expect(wv.close).not.toHaveBeenCalled();
    expect(P.pages.value.a).toMatchObject({ wvId: old, engine: "system", failed: undefined, starting: undefined });
    expect(tab("a").engine).not.toBe(chr.id);
    await P.navigate("a", "https://a.example/still-usable");
    expect(wv.navigate).toHaveBeenCalledWith(old, "https://a.example/still-usable");
    const live = await import("./live");
    expect(said(live).some((t) => t.action?.label === "Retry")).toBe(true);
  });
  it("never copies cookies out of a private store", async () => {
    useEngines("system"); await open("a", "https://a.example/", { private: true }); await P.ensurePage(tab("a"));
    wv.syncCookies.mockClear();
    await P.reopenTab("a", { engine: chr.id });
    expect(wv.syncCookies).not.toHaveBeenCalled();
  });
  it("uses the agent cookie store on an agent tab", async () => {
    useEngines("system"); await open("a", "https://a.example/", { agent: true }); await P.ensurePage(tab("a"));
    await P.reopenTab("a", { engine: chr.id });
    expect(wv.syncCookies).toHaveBeenCalledWith("system", chr.id, "agent");
  });
  it("accepts a site without pinning unrelated domains in the tab", async () => {
    useEngines("system", { "meet.example": chr.id });
    await open("a", "https://meet.example/"); await P.ensurePage(tab("a"));
    await P.acceptEngine("a");
    expect(tab("a").engine ?? null).toBeNull();
    expect(P.pages.value.a?.engine).toBe(chr.id);
    await P.navigate("a", "https://ordinary.example/");
    expect(P.pages.value.a?.engine).toBe("system");
  });
  it("returns to the default after a followed link leaves a ruled host", async () => {
    useEngines("system", { "meet.example": chr.id });
    S.settings.value = { ...S.settings.value, askBeforeEngineSwitch: false };
    await open("a", "https://meet.example/"); await P.ensurePage(tab("a"));
    evHandler!({ type: "webview.event", id: P.pages.value.a.wvId, event: "navigated", url: "https://ordinary.example/", loading: false });
    await vi.waitFor(() => expect(P.pages.value.a?.engine).toBe("system"));
  });
  it("a declined rule still navigates the source to the requested address", async () => {
    useEngines("system", { "meet.example": chr.id });
    await open("a", "https://a.example/"); await P.ensurePage(tab("a"));
    await P.navigate("a", "https://meet.example/"); await P.declineEngine("a");
    expect(wv.navigate).toHaveBeenCalledWith(P.pages.value.a.wvId, "https://meet.example/");
    expect(P.pages.value.a?.engine).toBe("system");
  });
});


it.each(["response", "queued event"])("preserves the source when destination initial navigation fails via %s", async (kind) => {
  useEngines("system"); await open("a", "https://a.example/"); await P.ensurePage(tab("a"));
  await S.dispatch({ type: "update", id: "a", patch: { engine: "system" } });
  const old = P.pages.value.a.wvId;
  wv.close.mockClear();
  wv.create.mockImplementationOnce(async () => {
    if (kind === "queued event") queueMicrotask(() => evHandler!({ id: "cr_new", event: "loadError", error: "Could not open https://a.example/" }));
    return { id: "cr_new", ...(kind === "response" ? { loading: false, navigationError: "Could not open https://a.example/" } : {}) };
  });
  await P.reopenTab("a", { engine: chr.id });
  expect(wv.close).toHaveBeenCalledWith("cr_new");
  expect(wv.close).not.toHaveBeenCalledWith(old);
  expect(P.pages.value.a).toMatchObject({ wvId: old, engine: "system", starting: undefined });
  expect(tab("a").engine).toBe("system");
});

it("engine.changed updates defaults without replacing running pages or their overrides", async () => {
  useEngines("system"); R.startEngineEvents();
  await open("a", "https://a.example/"); await P.ensurePage(tab("a"));
  await S.dispatch({ type: "update", id: "a", patch: { engine: "system" } });
  const source = P.pages.value.a.wvId; wv.close.mockClear(); wv.create.mockClear();
  busHandlers.get("engine.changed")!({ state: { current: chr.id } });
  await flush();
  expect(R.currentEngine.value).toBe(chr.id);
  expect(tab("a").engine).toBe("system"); expect(P.pages.value.a.wvId).toBe(source);
  expect(wv.create).not.toHaveBeenCalled(); expect(wv.close).not.toHaveBeenCalled();
  await open("b", "https://b.example/"); await P.ensurePage(tab("b"));
  expect(P.pages.value.b.engine).toBe(chr.id);
});

it("persists mute, suppresses audibility, and reapplies mute across an engine switch", async () => {
  useEngines("system"); await open("a", "https://a.example/"); await P.ensurePage(tab("a"));
  const id = P.pages.value.a.wvId!;
  evHandler!({ id, event: "audible", audible: true }); expect(P.audible.value.has("a")).toBe(true);
  await P.setTabMuted("a", true);
  expect(wv.setMuted).toHaveBeenCalledWith(id, true, expect.any(String)); expect(P.audible.value.has("a")).toBe(false);
  await S.refreshTabs(); expect(tab("a").muted).toBe(true);
  evHandler!({ id, event: "audible", audible: true }); expect(P.audible.value.has("a")).toBe(false);
  await P.reopenTab("a", { engine: chr.id });
  expect(wv.setMuted).toHaveBeenCalledWith(P.pages.value.a.wvId, true, expect.any(String));
  await P.setTabMuted("a"); expect(tab("a").muted).toBe(false);
  expect(wv.setMuted).toHaveBeenLastCalledWith(P.pages.value.a.wvId, false, expect.any(String));
});

it("marks a tab whose page shares the screen, keeps it through a mute, and drops it when the page goes", async () => {
  useEngines("system"); await open("a", "https://a.example/"); await P.ensurePage(tab("a"));
  const id = P.pages.value.a.wvId as string;
  evHandler?.({ id, event: "sharing", sharing: true }); expect(P.sharing.value.has("a")).toBe(true);
  await P.setTabMuted("a", true); expect(P.sharing.value.has("a")).toBe(true); // a mute never hides a share
  evHandler?.({ id, event: "sharing", sharing: false }); expect(P.sharing.value.has("a")).toBe(false);
  evHandler?.({ id, event: "sharing", sharing: true }); expect(P.sharing.value.has("a")).toBe(true);
  await P.reopenTab("a", { engine: chr.id }); // the old page view is replaced: what it reported goes with it
  expect(P.sharing.value.has("a")).toBe(false);
  const next = P.pages.value.a.wvId as string;
  evHandler?.({ id: next, event: "sharing", sharing: true }); expect(P.sharing.value.has("a")).toBe(true);
  evHandler?.({ id: next, event: "closed" }); expect(P.sharing.value.has("a")).toBe(false);
});

it("republishes the holder's record when the page starts or stops sharing, so another view's sidebar shows it", async () => {
  useEngines("system"); await open("a", "https://a.example/"); await P.ensurePage(tab("a"));
  const id = P.pages.value.a.wvId as string;
  await vi.waitFor(() => expect(P.owners.value.a?.sharing).toBeFalsy());
  evHandler?.({ id, event: "sharing", sharing: true });
  await vi.waitFor(() => expect(P.owners.value.a?.sharing).toBe(true));
  evHandler?.({ id, event: "sharing", sharing: false });
  await vi.waitFor(() => expect(P.owners.value.a?.sharing).toBe(false));
});

it("preserves offscreen and native WebAudio events during legacy audibility polling", async () => {
  useEngines("system");
  for (const id of ["native", "off", "legacy"]) { await open(id, `https://${id}.example/`); await P.ensurePage(tab(id)); }
  await P.reopenTab("off", { engine: chr.id });
  for (const id of ["native", "off"]) evHandler!({ id: P.pages.value[id].wvId, event: "audible", audible: true });
  for (const id of ["native", "off", "legacy"]) evHandler!({ id: P.pages.value[id].wvId, event: "loaded" });
  wv.eval.mockClear(); wv.eval.mockResolvedValue(false);
  await P.pollAudible();
  expect([...P.audible.value]).toEqual(expect.arrayContaining(["native", "off"]));
  expect(wv.eval.mock.calls.map(([id]) => id)).toEqual([P.pages.value.legacy.wvId]);
});


it("falls back to media-element muting on an older host", async () => {
  useEngines("system"); await open("a", "https://a.example/"); await P.ensurePage(tab("a"));
  stop.forEach((s) => s()); stop = [];
  wv.setMuted.mockRejectedValueOnce(Object.assign(new Error("host.webview has no operation setMuted."), { code: "not_found" }));
  await P.setTabMuted("a", true);
  expect(wv.eval).toHaveBeenCalledWith(P.pages.value.a.wvId, expect.stringContaining("el.muted = true"));
  expect(tab("a").muted).toBe(true);
});

it("shows a mute whose transport failed as failed, without the partial eval fallback", async () => {
  useEngines("system"); await open("a", "https://a.example/"); await P.ensurePage(tab("a"));
  stop.forEach((s) => s()); stop = [];
  wv.eval.mockClear();
  wv.setMuted.mockRejectedValueOnce(Object.assign(new Error("The host did not answer in time."), { code: "timeout" }));
  await P.setTabMuted("a", true);
  expect(wv.eval).not.toHaveBeenCalledWith(P.pages.value.a.wvId, expect.stringContaining("el.muted"));
  expect(P.muteStatus.value.a).toEqual({ muted: true, state: "failed", error: "The host did not answer in time." });
});

it("preserves and restores the live source when async destination navigation fails after create, then commits once loaded", async () => {
  useEngines("system"); await open("a", "https://a.example/"); await P.ensurePage(tab("a"));
  await S.dispatch({ type: "update", id: "a", patch: { engine: "system" } });
  const old = P.pages.value.a.wvId!;
  wv.close.mockClear();
  wv.create.mockResolvedValueOnce({ id: "cr_async_bad", loading: true, kind: "offscreen" });
  await P.reopenTab("a", { engine: chr.id });
  expect(wv.close).not.toHaveBeenCalledWith(old);
  expect(tab("a").engine).toBe("system");

  evHandler!({ id: "cr_async_bad", event: "loadError", error: "net::ERR_CONNECTION_REFUSED" });
  expect(wv.close).toHaveBeenCalledWith("cr_async_bad");
  expect(wv.close).not.toHaveBeenCalledWith(old);
  expect(P.pages.value.a).toMatchObject({ wvId: old, engine: "system", failed: undefined });
  expect(tab("a").engine).toBe("system");

  wv.create.mockResolvedValueOnce({ id: "cr_async_good", loading: true, kind: "offscreen" });
  await P.reopenTab("a", { engine: chr.id });
  expect(wv.close).not.toHaveBeenCalledWith(old);
  evHandler!({ id: "cr_async_good", event: "loaded" });
  await flush();
  expect(wv.close).toHaveBeenCalledWith(old);
  expect(P.pages.value.a).toMatchObject({ wvId: "cr_async_good", engine: chr.id, loading: false });
  expect(tab("a").engine).toBe(chr.id);
});

describe("downloads of a replaced page", () => {
  const fire = (e: unknown) => { if (!evHandler) throw new Error("no webview handler"); evHandler(e); };
  const oldPageId = () => { const id = P.pages.value.a?.wvId; if (!id) throw new Error("page a has no webview"); return id; };
  const firstDownload = (live: typeof import("./live")) => { const d = live.downloads.value[0]; if (!d) throw new Error("no download row"); return d; };
  const started = (wvId: string) => [{ id: "d1", wvId, state: "started" as const, name: "f.bin", url: "https://a.example/f.bin", startedAt: 1 }];

  it("fail when a deferred switch commits and closes the old page", async () => {
    const live = await import("./live");
    useEngines("system"); await open("a", "https://a.example/"); await P.ensurePage(tab("a"));
    const old = oldPageId();
    live.downloads.value = started(old);
    wv.create.mockResolvedValueOnce({ id: "dl_dest", loading: true, kind: "offscreen" });
    await P.reopenTab("a", { engine: chr.id });
    expect(firstDownload(live).state).toBe("started");
    fire({ id: "dl_dest", event: "loaded" });
    await flush();
    expect(wv.close).toHaveBeenCalledWith(old);
    expect(firstDownload(live).state).toBe("failed");
  });

  it("fail when an immediate switch closes the old page", async () => {
    const live = await import("./live");
    useEngines("system"); await open("a", "https://a.example/"); await P.ensurePage(tab("a"));
    const old = oldPageId();
    live.downloads.value = started(old);
    await P.reopenTab("a", { engine: chr.id });
    expect(wv.close).toHaveBeenCalledWith(old);
    expect(firstDownload(live).state).toBe("failed");
  });

  it("fail when the tab closes while a switch is pending", async () => {
    const live = await import("./live");
    useEngines("system"); await open("a", "https://a.example/"); await P.ensurePage(tab("a"));
    const old = oldPageId();
    live.downloads.value = started(old);
    wv.create.mockResolvedValueOnce({ id: "dl_dest2", loading: true, kind: "offscreen" });
    await P.reopenTab("a", { engine: chr.id });
    await P.closePage("a");
    expect(wv.close).toHaveBeenCalledWith(old);
    expect(firstDownload(live).state).toBe("failed");
  });
});

it.each([
  { state: "confirmed" as const, expected: undefined },
  { state: "failed" as const, expected: { muted: true, state: "failed", error: "Frame refused." } },
])("keeps the retained page's $state muteState that lands during a pending switch, ignores its other events, and shows it after rollback", async ({ state, expected }) => {
  useEngines("system"); await open("a", "https://a.example/"); await P.ensurePage(tab("a"));
  await S.dispatch({ type: "update", id: "a", patch: { engine: "system" } });
  const old = P.pages.value.a.wvId!;
  evHandler!({ id: old, event: "audible", audible: true });
  wv.setMuted.mockImplementationOnce(async (_id: string, _m: boolean, requestId?: string) => ({ state: "pending", requestId }) as never);
  await P.setTabMuted("a", true);
  const requestId = (wv.setMuted.mock.calls as unknown as [string, boolean, string][]).find(([id]) => id === old)![2];
  expect(P.muteStatus.value.a).toEqual({ muted: true, state: "pending" });

  wv.close.mockClear();
  wv.create.mockResolvedValueOnce({ id: "cr_mute_bad", loading: true, kind: "offscreen" });
  await P.reopenTab("a", { engine: chr.id });
  await flush();
  const before = { url: tab("a").url, title: tab("a").title, audible: P.audible.value.has("a") };

  // The old page is unmapped while the switch is pending: everything but its mute outcome is ignored.
  evHandler!({ id: old, event: "navigated", url: "https://elsewhere.example/", loading: false });
  evHandler!({ id: old, event: "title", title: "Stray title" });
  evHandler!({ id: old, event: "audible", audible: !before.audible });
  evHandler!({ id: old, event: "loadError", error: "net::ERR_ABORTED" });
  evHandler!({ id: old, event: "muteState", muted: true, state: "confirmed", requestId: "someone-else" });
  evHandler!({ id: old, event: "muteState", muted: true, state, requestId, ...(state === "failed" ? { error: "Frame refused." } : {}) });
  await flush();
  expect(tab("a")).toMatchObject({ url: before.url, title: before.title, engine: "system" });
  expect(P.audible.value.has("a")).toBe(before.audible);
  expect(P.pages.value.a.failed).toBeUndefined();

  evHandler!({ id: "cr_mute_bad", event: "loadError", error: "net::ERR_CONNECTION_REFUSED" });
  await flush();
  expect(P.pages.value.a).toMatchObject({ wvId: old, engine: "system", failed: undefined });
  expect(wv.close).not.toHaveBeenCalledWith(old);
  // The rolled-back tab shows the old page's own outcome (not a pending mute it already settled, not nothing).
  expect(P.muteStatus.value.a).toEqual(expected);
});

it("retryPage re-navigates a retained webview after loadError", async () => {
  useEngines(chr.id); await open("a", "https://a.example/"); await P.ensurePage(tab("a"));
  const id = P.pages.value.a.wvId!;
  evHandler!({ id, event: "loadError", error: "net::ERR_CONNECTION_REFUSED" });
  expect(P.pages.value.a.failed).toContain("ERR_CONNECTION_REFUSED");
  wv.navigate.mockClear();
  await P.retryPage("a");
  expect(wv.navigate).toHaveBeenCalledWith(id, "https://a.example/");
  expect(P.pages.value.a.failed).toBeUndefined();
});

it("does not treat native Started navigated events without loading: false as load settlement", async () => {
  useEngines(chr.id); await open("a", "https://a.example/"); await P.ensurePage(tab("a"));
  await S.dispatch({ type: "update", id: "a", patch: { engine: chr.id } });
  const old = P.pages.value.a.wvId!;
  wv.close.mockClear();

  // Case 1: early Started `navigated` queued during create, followed by async `loadError`
  wv.create.mockImplementationOnce(async () => {
    evHandler!({ id: "wk_started_only", event: "navigated", url: "https://a.example/" });
    return { id: "wk_started_only", loading: true, kind: "native" };
  });
  await P.reopenTab("a", { engine: "system" });
  expect(wv.close).not.toHaveBeenCalledWith(old);
  expect(tab("a").engine).toBe(chr.id);

  // Live Started `navigated` still does not commit before load finishes
  evHandler!({ id: "wk_started_only", event: "navigated", url: "https://a.example/redirect" });
  expect(wv.close).not.toHaveBeenCalledWith(old);
  evHandler!({ id: "wk_started_only", event: "loadError", error: "TLS handshake failed" });
  expect(wv.close).toHaveBeenCalledWith("wk_started_only");
  expect(wv.close).not.toHaveBeenCalledWith(old);
  expect(P.pages.value.a).toMatchObject({ wvId: old, engine: chr.id });
  expect(tab("a").engine).toBe(chr.id);

  // Case 2: commits once `navigated` with `loading: false` (or `loaded`) arrives
  wv.create.mockResolvedValueOnce({ id: "wk_finished", loading: true, kind: "native" });
  await P.reopenTab("a", { engine: "system" });
  evHandler!({ id: "wk_finished", event: "navigated", url: "https://a.example/" });
  expect(wv.close).not.toHaveBeenCalledWith(old);
  evHandler!({ id: "wk_finished", event: "navigated", url: "https://a.example/", loading: false });
  await flush();
  expect(wv.close).toHaveBeenCalledWith(old);
  expect(P.pages.value.a).toMatchObject({ wvId: "wk_finished", engine: "system", loading: false });
  expect(tab("a").engine).toBe("system");
});

it("keeps the original engine if its native page cannot be hidden", async () => {
  useEngines("system");
  await open("a", "https://a.example/");
  await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("wv1"));
  wv.create.mockResolvedValueOnce({ id: "candidate", loading: true, kind: "offscreen" });
  wv.hide.mockRejectedValue(new Error("host offline"));
  try {
    await P.reopenTab("a", { engine: chr.id });
    expect(wv.close).toHaveBeenCalledWith("candidate");
    expect(wv.close).not.toHaveBeenCalledWith("wv1");
    expect(wv.show).not.toHaveBeenCalledWith("candidate");
    expect(P.pages.value.a).toMatchObject({ wvId: "wv1", engine: "system" });
  } finally { wv.hide.mockResolvedValue({}); }
});

it("discards an engine switch if the original tab closes during its hide", async () => {
  useEngines("system");
  await open("a", "https://a.example/");
  await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("wv1"));
  wv.create.mockResolvedValueOnce({ id: "candidate", loading: true, kind: "offscreen" });
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  wv.hide.mockImplementationOnce(async () => { await pending; return {}; });
  const switching = P.reopenTab("a", { engine: chr.id });
  try {
    await vi.waitFor(() => expect(wv.hide).toHaveBeenCalledWith("wv1"));
    await P.closePage("a");
  } finally { finish(); }
  await switching;
  expect(wv.close).toHaveBeenCalledWith("candidate");
  expect(P.pages.value.a).toBeUndefined();
});

it("does not persist destination engine when loadError is queued during hide/mute replay", async () => {
  useEngines("system"); await open("a", "https://a.example/"); await P.ensurePage(tab("a"));
  await S.dispatch({ type: "update", id: "a", patch: { engine: "system" } });
  await P.setTabMuted("a", true);
  const old = P.pages.value.a.wvId!;
  wv.close.mockClear();

  wv.create.mockResolvedValueOnce({ id: "cr_replay_err", loading: true, kind: "offscreen" });
  wv.hide.mockImplementationOnce(async () => {
    evHandler!({ id: "cr_replay_err", event: "loadError", error: "net::ERR_NAME_NOT_RESOLVED" });
    return {};
  });
  await P.reopenTab("a", { engine: chr.id });
  expect(wv.close).toHaveBeenCalledWith("cr_replay_err");
  expect(wv.close).not.toHaveBeenCalledWith(old);
  expect(P.pages.value.a).toMatchObject({ wvId: old, engine: "system", failed: undefined });
  expect(tab("a").engine).toBe("system");
});

describe("external browser opened against mini-desktop port", () => {
  it("keeps the iframe until a Chromium response without loading commits, then navigates Chromium", async () => {
    desktopShell = false;
    useEngines("system");
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.iframeSrc.value.a).toBe("https://a.example/"));
    wv.create.mockResolvedValueOnce({ id: "chromium", kind: "offscreen" });
    await P.reopenAll(chr.id);
    expect(P.iframeSrc.value.a).toBe("https://a.example/");
    expect(P.pages.value.a.wvId).toBe("chromium");
    expect(store.get("browser.owners")).toMatchObject({ a: { instance: "i1" } });
    P.onFrameLoad("a");
    expect(P.pages.value.a.loading).toBe(true);
    evHandler!({ id: "chromium", event: "navigated", loading: false, url: "https://a.example/" });
    await vi.waitFor(() => expect(P.iframeSrc.value.a).toBeUndefined());
    await P.navigate("a", "https://a.example/next");
    expect(wv.navigate).toHaveBeenCalledWith("chromium", "https://a.example/next");
  });

  it("restores a frame after Chromium fails and navigates it without another switch", async () => {
    desktopShell = false;
    useEngines("system");
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.iframeSrc.value.a).toBe("https://a.example/"));
    wv.create.mockResolvedValueOnce({ id: "chromium-bad", kind: "offscreen" });
    await P.reopenAll(chr.id);
    await P.navigate("a", "https://a.example/pending");
    expect(wv.navigate).toHaveBeenCalledWith("chromium-bad", "https://a.example/pending");
    evHandler!({ id: "chromium-bad", event: "loadError", error: "navigation failed" });
    await vi.waitFor(() => expect(tab("a").engine).toBe("system"));
    expect(wv.close).toHaveBeenCalledWith("chromium-bad");
    expect(P.pages.value.a.wvId).toBeUndefined();
    expect(P.pages.value.a.failed).toBeUndefined();
    expect(P.iframeSrc.value.a).toBe("https://a.example/pending");
    await P.navigate("a", "https://a.example/next");
    expect(P.iframeSrc.value.a).toBe("https://a.example/next");
    expect(wv.create).toHaveBeenCalledTimes(1);
  });

  it("does not select a refused global engine for a live Chromium page", async () => {
    desktopShell = false;
    useEngines(chr.id);
    await open("a", "https://a.example/");
    await P.ensurePage(tab("a"));
    expect(await P.reopenAll("system")).toBe(0);
    expect(R.currentEngine.value).toBe(chr.id);
    await P.navigate("a", "https://a.example/next");
    expect(wv.navigate).toHaveBeenCalledWith(P.pages.value.a.wvId, "https://a.example/next");
  });

  it("retains a live offscreen page when switching to an unconfirmed iframe", async () => {
    desktopShell = false;
    useEngines(chr.id);
    await open("a", "https://a.example/");
    await P.ensurePage(tab("a"));
    const id = P.pages.value.a.wvId;
    wv.create.mockClear(); wv.close.mockClear();
    await P.reopenTab("a", { engine: "system" });
    expect(wv.close).not.toHaveBeenCalledWith(id);
    expect(wv.create).not.toHaveBeenCalled();
    expect(P.pages.value.a.wvId).toBe(id);
    expect(P.iframeSrc.value.a).toBeUndefined();
  });

  it("adopts live offscreen Chromium tabs but retains desktop native ownership", async () => {
    desktopShell = false;
    useEngines("system");
    const now = Date.now();
    store.set("browser.owners", {
      desk_native: { instance: "desk_pane", at: now, wvId: "wk_1", engine: "system", adapter: "native", loading: false },
      desk_chr: { instance: "desk_pane", at: now, wvId: "cr_1", engine: chr.id, adapter: "offscreen", loading: false },
    });
    await open("desk_native", "https://native.example/", { activate: false });
    await open("desk_chr", "https://chr.example/", { engine: chr.id });

    // Taking the desktop Built-in tab must NOT call wv.adopt("wk_1") or flip mode to native
    wv.adopt.mockClear();
    await P.takePage("desk_native");
    expect(wv.adopt).not.toHaveBeenCalledWith("wk_1");
    expect(P.mode.value).toBe("iframe");
    expect(P.iframeSrc.value.desk_native).toBeUndefined();
    expect(store.get("browser.owners")).toMatchObject({ desk_native: { instance: "desk_pane", wvId: "wk_1" } });

    // Taking the desktop Chromium tab adopts cr_1 live in-place
    wv.adopt.mockResolvedValueOnce({ adopted: true, kind: "offscreen", engine: chr.id, loading: false, muted: false });
    await P.takePage("desk_chr");
    expect(wv.adopt).toHaveBeenCalledWith("cr_1");
    expect(P.mode.value).toBe("iframe");
    expect(P.pages.value.desk_chr).toMatchObject({ wvId: "cr_1", adapter: "offscreen", engine: chr.id, elsewhere: false });
  });
});

describe("mute status across views", () => {
  it("the holder publishes its unsettled mute in its owner entry, and drops it once confirmed", async () => {
    useEngines("system"); await open("a", "https://a.example/"); await P.ensurePage(tab("a"));
    wv.setMuted.mockRejectedValueOnce(Object.assign(new Error("a frame refused"), { code: "upstream_error" }));
    await P.setTabMuted("a", true);
    expect(P.tabMuteStatus.value.a).toMatchObject({ muted: true, state: "failed" });
    await vi.waitFor(() => expect(store.get("browser.owners")).toMatchObject({ a: { instance: "i1", mute: { muted: true, state: "failed" } } }));
    await P.retryTabMute("a");
    expect(tab("a").muteAsk).toBeGreaterThan(0);
    expect(wv.setMuted).toHaveBeenLastCalledWith(P.pages.value.a.wvId, true, expect.any(String));
    expect(P.tabMuteStatus.value.a).toBeUndefined();
    await vi.waitFor(() => expect((store.get("browser.owners") as any)?.a?.mute).toBeUndefined());
  });

  it("a view without the page shows the holder's status and persists its retry for the holder", async () => {
    useEngines("system"); await open("b", "https://b.example/", { activate: false });
    await S.dispatch({ type: "update", id: "b", patch: { muted: true } });
    const holder = { b: { instance: "other", at: Date.now(), wvId: "theirs", mute: { muted: true, state: "failed", error: "a frame refused" } } };
    store.set("browser.owners", holder); P.owners.value = holder as never;
    expect(P.pages.value.b?.wvId).toBeUndefined();
    expect(P.tabMuteStatus.value.b).toEqual({ muted: true, state: "failed", error: "a frame refused" });
    const calls = wv.setMuted.mock.calls.length;
    await P.retryTabMute("b");
    // Not a no-op: the ask is persisted (the holder's sync sends it), and this view sends nothing for a page it lacks.
    await S.refreshTabs();
    expect(tab("b")).toMatchObject({ muted: true, muteAsk: expect.any(Number) });
    expect(wv.setMuted.mock.calls.length).toBe(calls);
    // A holder that went away (its entry expired) is not believed.
    P.owners.value = { b: { ...holder.b, at: Date.now() - 60_000 } } as never;
    expect(P.tabMuteStatus.value.b).toBeUndefined();
  });
});

it.each(["still current", "newer navigation"] as const)("only shows a rejected Retry for its own load (%s)", async kind => {
  const original = "https://fixture.example/first";
  const next = "https://fixture.example/next";
  useEngines(chr.id);
  await open("a", original);
  await P.ensurePage(tab("a"));
  const id = P.pages.value.a?.wvId;
  if (!id || !evHandler) throw new Error("Expected a fixture webview");
  evHandler({ id, event: "loadError", error: "net::ERR_CONNECTION_REFUSED" });

  let reject = (_reason: Error): void => { throw new Error("Expected a pending retry"); };
  wv.navigate.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
  const retry = P.retryPage("a");
  await vi.waitFor(() => expect(wv.navigate).toHaveBeenCalledWith(id, original));
  if (kind === "newer navigation") {
    await P.navigate("a", next);
    expect(tab("a").url).toBe(next);
  }
  reject(new Error("The original retry failed"));
  await retry;
  if (kind === "still current") expect(P.pages.value.a?.failed).toBe("The original retry failed");
  else expect(P.pages.value.a).toMatchObject({ wvId: id, failed: undefined, loading: true });
});
