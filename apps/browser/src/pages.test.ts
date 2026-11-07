// Native page hosting against a fake host.webview: placement, visibility rules, events, iframe fallback.
import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, unknown>();
let handler: ((e: any) => void) | null = null;
let n = 0;
const wv = {
  create: vi.fn(async (_a: any) => ({ id: `wv${++n}` })),
  navigate: vi.fn(async () => ({})), setBounds: vi.fn(async () => ({})), show: vi.fn(async () => ({})), hide: vi.fn(async () => ({})),
  back: vi.fn(async () => ({})), forward: vi.fn(async () => ({})), reload: vi.fn(async () => ({})), stop: vi.fn(async () => ({})),
  close: vi.fn(async () => ({})), zoom: vi.fn(async () => ({})), find: vi.fn(async () => ({ found: true })),
  eval: vi.fn(async (_id: string, _s: string): Promise<any> => ({})),
  capture: vi.fn(), list: vi.fn(),
  onEvent: vi.fn((fn: any) => { handler = fn; return () => {}; }),
};

vi.mock("./host", async (orig) => {
  const real = await orig<typeof import("./host")>();
  return {
    ...real,
    mini: {
      standalone: false, visible: true,
      init: { view: { id: "main", instance: "i1", slot: "pane" }, settings: {} },
      ready: async () => ({}),
      on: () => () => {},
      kv: {
        get: async (k: string) => store.get(k),
        set: async (k: string, v: unknown) => { store.set(k, JSON.parse(JSON.stringify(v))); },
        delete: async (k: string) => { store.delete(k); },
        list: async () => [],
      },
      ui: { lastRect: { x: 100, y: 50, w: 900, h: 700 }, rect: async () => ({ x: 100, y: 50, w: 900, h: 700 }), toast: vi.fn(), openView: vi.fn() },
      webview: wv,
      notify: { toast: vi.fn(async () => ({})) },
    },
  };
});

const { HostError } = await import("./host");
const P = await import("./pages");
const S = await import("./state");

const flush = () => new Promise((r) => setTimeout(r, 0));
const open = (id: string, url: string, extra: Record<string, unknown> = {}) => S.dispatch({ type: "open", id, url, now: Date.now(), ...extra } as any);

let stop: (() => void)[] = [];
beforeEach(async () => {
  stop.forEach((s) => s()); stop = [];
  store.clear(); n = 0; handler = null;
  Object.values(wv).forEach((f) => (f as any).mockClear?.());
  wv.create.mockImplementation(async () => ({ id: `wv${++n}` }));
  for (const id of Object.keys(P.pages.value)) await P.closePage(id);
  S.tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 };
  S.history.value = [];
  P.mode.value = "unknown"; P.visible.value = true; P.overlays.value = 0; P.cover.value = false;
  const el = document.createElement("div");
  (el as any).getBoundingClientRect = () => ({ left: 10, top: 40, width: 800, height: 600, right: 810, bottom: 640 });
  P.setContainer(el);
  stop = P.startPageEffects();
});

describe("native webview placement", () => {
  it("creates the active tab's webview at rect + container offset and shows it", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("wv1"));
    expect(wv.create).toHaveBeenCalledWith(expect.objectContaining({ url: "https://a.example/", bounds: { x: 110, y: 90, w: 800, h: 600 }, private: false, agent: false }));
    expect(P.mode.value).toBe("native");
  });

  it("shows only the active tab and hides the others", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("wv1"));
    await open("b", "https://b.example/");
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("wv2"));
    await vi.waitFor(() => expect(wv.hide).toHaveBeenCalledWith("wv1"));
  });

  it("hides while a popover is open or the view is not visible, and while the app covers the page", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalled());
    wv.hide.mockClear();
    P.overlays.value = 1;
    await vi.waitFor(() => expect(wv.hide).toHaveBeenCalledWith("wv1"));
    wv.show.mockClear();
    P.overlays.value = 0;
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("wv1"));
    wv.hide.mockClear();
    P.visible.value = false;
    await vi.waitFor(() => expect(wv.hide).toHaveBeenCalledWith("wv1"));
    P.visible.value = true;
    wv.hide.mockClear();
    P.cover.value = true;
    await vi.waitFor(() => expect(wv.hide).toHaveBeenCalledWith("wv1"));
  });

  it("does not create webviews for internal pages and closes pages of closed tabs", async () => {
    await open("h", "mini://history");
    await flush();
    expect(wv.create).not.toHaveBeenCalled();
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value["a"]?.wvId).toBe("wv1"));
    await S.dispatch({ type: "close", id: "a" });
    await vi.waitFor(() => expect(wv.close).toHaveBeenCalledWith("wv1"));
  });

  it("passes private and agent flags through", async () => {
    await open("p", "https://p.example/", { private: true });
    await vi.waitFor(() => expect(wv.create).toHaveBeenCalledWith(expect.objectContaining({ private: true })));
    await open("g", "https://g.example/", { agent: true, activate: false });
    await P.ensurePage(S.tabs.value.tabs.find((t) => t.id === "g")!);
    expect(wv.create).toHaveBeenLastCalledWith(expect.objectContaining({ agent: true, private: false }));
  });

  it("sleeping closes the webview; activating wakes it with a new one", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value["a"]?.wvId).toBe("wv1"));
    await open("b", "https://b.example/");
    await vi.waitFor(() => expect(P.pages.value["b"]?.wvId).toBe("wv2"));
    await P.sleepTab("a");
    expect(wv.close).toHaveBeenCalledWith("wv1");
    expect(S.tabs.value.tabs.find((t) => t.id === "a")!.sleeping).toBe(true);
    await S.dispatch({ type: "activate", id: "a", now: Date.now() });
    await vi.waitFor(() => expect(P.pages.value["a"]?.wvId).toBe("wv3"));
  });
});

describe("webview events", () => {
  it("navigated updates the tab and records history; title patches it", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(handler).toBeTruthy());
    handler!({ type: "webview.event", id: "wv1", event: "navigated", url: "https://a.example/next" });
    await vi.waitFor(() => expect(S.tabs.value.tabs[0]!.url).toBe("https://a.example/next"));
    handler!({ type: "webview.event", id: "wv1", event: "title", url: "https://a.example/next", title: "Next page" });
    await vi.waitFor(() => expect(S.tabs.value.tabs[0]!.title).toBe("Next page"));
    await S.flushHistory();
    expect(S.history.value.map((h) => [h.url, h.title])).toContainEqual(["https://a.example/next", "Next page"]);
  });

  it("private tabs never reach history", async () => {
    await open("p", "https://secret.example/", { private: true });
    await vi.waitFor(() => expect(handler).toBeTruthy());
    handler!({ type: "webview.event", id: "wv1", event: "navigated", url: "https://secret.example/x" });
    handler!({ type: "webview.event", id: "wv1", event: "title", title: "Secret" });
    await flush();
    await S.flushHistory();
    // The page address lives only in the session-scoped private key, never in history or the shared tab list.
    expect(JSON.stringify(store.get("browser.history") ?? [])).not.toContain("secret.example");
    expect(JSON.stringify(store.get("browser.tabs") ?? {})).not.toContain("secret.example");
    expect(S.history.value).toEqual([]);
  });

  it("agent tabs are recorded as agent visits", async () => {
    await open("g", "https://g.example/", { agent: true, activate: true });
    await vi.waitFor(() => expect(handler).toBeTruthy());
    handler!({ type: "webview.event", id: "wv1", event: "navigated", url: "https://g.example/" });
    await S.flushHistory();
    expect(S.history.value[0]).toMatchObject({ by: "agent" });
  });

  it("loading/loaded drive the loading flag and release waiters", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(handler).toBeTruthy());
    handler!({ type: "webview.event", id: "wv1", event: "loading" });
    expect(P.pages.value["a"]!.loading).toBe(true);
    const done = P.waitLoaded("a", 1000);
    handler!({ type: "webview.event", id: "wv1", event: "loaded" });
    expect(await done).toBe(true);
    expect(P.pages.value["a"]!.loading).toBe(false);
  });

  it("newWindow opens a tab next to the source, as an agent tab when the source is one", async () => {
    await open("g", "https://g.example/", { agent: true, activate: true });
    await vi.waitFor(() => expect(handler).toBeTruthy());
    handler!({ type: "webview.event", id: "wv1", event: "newWindow", url: "https://popup.example/" });
    await vi.waitFor(() => expect(S.tabs.value.tabs.some((t) => t.url === "https://popup.example/")).toBe(true));
    expect(S.tabs.value.tabs.find((t) => t.url === "https://popup.example/")).toMatchObject({ agent: true });
  });

  it("ignores events of unknown webviews", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(handler).toBeTruthy());
    handler!({ type: "webview.event", id: "nope", event: "navigated", url: "https://evil.example/" });
    await flush();
    expect(S.tabs.value.tabs[0]!.url).toBe("https://a.example/");
  });
});

describe("controls, find, eval, reader", () => {
  it("navigate uses webview.navigate; controls map to ops; zoom is clamped and stored", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value["a"]?.wvId).toBe("wv1"));
    await P.navigate("a", "https://a.example/other");
    expect(wv.navigate).toHaveBeenCalledWith("wv1", "https://a.example/other");
    await P.control("a", "back"); await P.control("a", "reload");
    expect(wv.back).toHaveBeenCalledWith("wv1"); expect(wv.reload).toHaveBeenCalledWith("wv1");
    await P.setZoom("a", 9);
    expect(wv.zoom).toHaveBeenCalledWith("wv1", 3);
    expect(S.tabs.value.tabs[0]!.zoom).toBe(3);
  });

  it("findIn calls webview.find and counts through eval", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value["a"]?.wvId).toBe("wv1"));
    wv.eval.mockResolvedValueOnce({ count: 12 });
    expect(await P.findIn("a", "memory")).toEqual({ found: true, count: 12 });
    expect(wv.find).toHaveBeenCalledWith("wv1", "memory", false);
  });

  it("fetchArticle evals the snapshot script and extracts the article", async () => {
    await open("a", "https://a.example/post");
    await vi.waitFor(() => expect(P.pages.value["a"]?.wvId).toBe("wv1"));
    const p = "Calm software asks for attention only when it matters, and gives it back quickly, which is rare. ";
    wv.eval.mockResolvedValueOnce({ url: "https://a.example/post", html: `<html><head><title>Calm</title></head><body><article><p>${p.repeat(2)}</p><p>Second paragraph, with its own words and commas, so it stays. ${p}</p></article></body></html>` });
    const a = await P.fetchArticle("a");
    expect(a.title).toBe("Calm");
    expect(a.blocks.length).toBe(2);
    expect(a.url).toBe("https://a.example/post");
  });
});

describe("iframe fallback", () => {
  it("switches to iframe mode when host.webview is unsupported and points frames at the tab URLs", async () => {
    wv.create.mockRejectedValue(new HostError("unsupported_role", "no desktop"));
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.mode.value).toBe("iframe"));
    await vi.waitFor(() => expect(P.iframeSrc.value["a"]).toBe("https://a.example/"));
    await open("b", "https://b.example/");
    await vi.waitFor(() => expect(P.iframeSrc.value["b"]).toBe("https://b.example/"));
    expect(wv.show).not.toHaveBeenCalled();
  });

  it("other failures are shown on the page, not swallowed into a fallback", async () => {
    wv.create.mockRejectedValue(new HostError("upstream_error", "The desktop refused."));
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value["a"]?.failed).toBe("The desktop refused."));
    expect(P.mode.value).toBe("unknown");
  });
});
