// BRW-06: zoom remembered per site. A change on an ordinary tab is kept for its site and reaches the site's other tabs; a tab
// that arrives on the site opens at that zoom; Reset forgets it; private and agent tabs neither read nor write the store.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, unknown>();
const stored = new Set<(e: unknown) => void>();
const switched = new Set<() => void>();
let afterZoomRead: (() => void) | undefined;
const get = async (k: string) => {
  const snapshot = store.get(k);
  if (k === KEY) { const after = afterZoomRead; afterZoomRead = undefined; after?.(); }
  return snapshot;
};
const compareExchange = vi.fn(async (k: string, before: unknown, next: unknown) => {
  if (store.get(k) !== before) return false;
  store.set(k, next);
  return true;
});
const wv = {
  create: vi.fn(async () => ({ id: "wv1" })), navigate: vi.fn(async () => ({})), setBounds: vi.fn(async () => ({})), show: vi.fn(async () => ({})),
  hide: vi.fn(async () => ({})), close: vi.fn(async () => ({})), zoom: vi.fn(async () => ({})), eval: vi.fn(async () => ({})),
  onEvent: vi.fn(() => () => {}),
};
vi.mock("./webview", () => ({ wv }));
vi.mock("./mini", () => ({
  standalone: false, isVisible: () => true,
  iframeRect: async () => null, refreshRect: async () => null, hostRole: async () => null, viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}),
  ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    handle: () => {}, app: { id: "dev.mini.browser" }, context: { workspace: "w" },
    on: (event: string, fn: (e: unknown) => void) => {
      if (event === "storage.changed") stored.add(fn);
      if (event === "context") switched.add(fn as () => void);
      return () => { stored.delete(fn); switched.delete(fn as () => void); };
    },
    kv: {
      get, compareExchange,
      set: async (k: string, v: unknown) => { store.set(k, JSON.parse(JSON.stringify(v))); },
      delete: async (k: string) => { store.delete(k); }, list: async () => [],
    },
    ui: { toast: vi.fn() }, cap: vi.fn(async () => ({})), request: vi.fn(async () => ({})),
  },
}));

const S = await import("./state");
const Z = await import("./siteZoom");
const P = await import("./pages");
const { mini } = await import("./mini");
const KEY = "browser.siteZoom";

const open = (id: string, url: string, extra: Record<string, unknown> = {}) => S.dispatch({ type: "open", id, url, now: Date.now(), ...extra } as never);
const zoomOf = (id: string) => S.tabs.value.tabs.find((t) => t.id === id)?.zoom ?? 1;
const go = (id: string, url: string) => S.dispatch({ type: "update", id, patch: { url } });

let stop = () => {};
beforeEach(async () => {
  stop();
  store.clear();
  afterZoomRead = undefined;
  S.tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 } as never;
  Z.siteZooms.value = {};
});
afterEach(() => { stop(); });
/** Start watching the tabs once the store is read (the loader is async). */
const start = async () => { stop = Z.startSiteZoom(); await new Promise((r) => setTimeout(r, 0)); };

describe("zoom per site", () => {
  it("keeps a change for the site, and the site's other ordinary tabs follow (private ones do not)", async () => {
    await open("a", "https://docs.example/guide");
    await open("b", "https://docs.example/api");
    await open("p", "https://docs.example/secret", { private: true });
    await open("c", "https://other.example/");
    await start();
    await Z.zoomTab("a", 1.25);
    expect(store.get(KEY)).toEqual({ "docs.example": 1.25 });
    expect([zoomOf("a"), zoomOf("b"), zoomOf("p"), zoomOf("c")]).toEqual([1.25, 1.25, 1, 1]);
  });

  it("does not let an older zoom overwrite the user's newer choice after a slow page reply", async () => {
    await open("a", "https://docs.example/guide");
    P.pages.value = { a: { wvId: "wv1", loading: false } };
    let finish!: (reply: object) => void;
    wv.zoom.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const old = Z.zoomTab("a", 1.25);
    try {
      await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
      await Z.zoomTab("a", 1.5);
    } finally {
      finish?.({});
      await old;
      P.pages.value = {};
    }
    expect(zoomOf("a")).toBe(1.5);
    expect(store.get(KEY)).toEqual({ "docs.example": 1.5 });
  });

  it.each([
    ["default port", "https://docs.example/guide", "docs.example", 1.5],
    ["default port", "https://docs.example/guide", "docs.example", 1],
    ["explicit HTTP :443", "http://docs.example:443/guide", "docs.example:443", 1.5],
    ["explicit HTTP :443", "http://docs.example:443/guide", "docs.example:443", 1],
  ] as const)("keeps a %s zoom through a late saved read (%s, %s, %s)", async (_location, url, key, factor) => {
    await open("a", url);
    await open("b", "https://another.example/page");
    const hasBareControl = key !== "docs.example";
    if (hasBareControl) await open("bare", "https://docs.example/guide");
    const otherSites: Record<string, number> = { "another.example": 1.75 };
    if (hasBareControl) otherSites["docs.example"] = 1.1;
    const old = { ...otherSites, [key]: 1.25 };
    store.set(KEY, old);
    let release!: (snapshot: typeof old) => void;
    const held = new Promise<typeof old>(resolve => { release = resolve; });
    const get = vi.spyOn(mini.kv, "get").mockReturnValueOnce(held);
    try {
      stop = Z.startSiteZoom();
      expect(get).toHaveBeenCalledWith(KEY);
      await Z.zoomTab("a", factor);
      expect(zoomOf("a")).toBe(factor);
      const expected = { ...otherSites, ...(factor === 1 ? {} : { [key]: factor }) };
      expect(store.get(KEY)).toEqual(expected);

      release(old);
      await vi.waitFor(() => expect(zoomOf("b")).toBe(1.75));
      expect(zoomOf("a")).toBe(factor);
      if (hasBareControl) expect(zoomOf("bare")).toBe(1.1);
      expect(Z.siteZooms.peek()).toEqual(expected);
      expect(store.get(KEY)).toEqual(expected);
    } finally {
      release(old);
      get.mockRestore();
    }
  });

  it("preserves another Browser pane's saved zoom when its write beats ours", async () => {
    await open("a", "https://docs.example/guide");
    afterZoomRead = () => { store.set(KEY, { "design.example": 1.75 }); };
    await Z.zoomTab("a", 1.25);
    expect(store.get(KEY)).toEqual({ "design.example": 1.75, "docs.example": 1.25 });
    expect(zoomOf("a")).toBe(1.25);
  });

  it("opens a tab that arrives on the site at its zoom, and 100% elsewhere", async () => {
    store.set(KEY, { "docs.example": 1.5 });
    await open("a", "https://start.example/");
    await start();
    await go("a", "https://docs.example/page");
    await vi.waitFor(() => expect(zoomOf("a")).toBe(1.5));
    await go("a", "https://plain.example/");
    await vi.waitFor(() => expect(zoomOf("a")).toBe(1));
    await open("n", "https://docs.example/new");
    await vi.waitFor(() => expect(zoomOf("n")).toBe(1.5));
  });

  it("another workspace's tabs open at the zoom kept there, not at the one of the workspace before", async () => {
    store.set(KEY, { "docs.example": 1.5 });
    await start();
    store.set(KEY, { "news.example": 1.25 });
    try {
      mini.context.workspace = "w2";
      for (const fn of [...switched]) fn();
      await new Promise((r) => setTimeout(r, 0));
      await open("a", "https://docs.example/guide");
      await open("b", "https://news.example/today");
      await vi.waitFor(() => expect(zoomOf("b")).toBe(1.25));
      expect(zoomOf("a")).toBe(1);
    } finally { mini.context.workspace = "w"; }
  });

  it("Reset forgets the site and brings its tabs back to 100%", async () => {
    store.set(KEY, { "docs.example": 1.5, "keep.example": 0.8 });
    await open("a", "https://docs.example/");
    await open("b", "https://docs.example/two");
    await start();
    await vi.waitFor(() => expect([zoomOf("a"), zoomOf("b")]).toEqual([1.5, 1.5]));
    await Z.zoomTab("a", 1);
    expect(store.get(KEY)).toEqual({ "keep.example": 0.8 });
    expect([zoomOf("a"), zoomOf("b")]).toEqual([1, 1]);
  });

  it("a private tab neither takes the site's zoom nor writes it", async () => {
    store.set(KEY, { "docs.example": 1.5 });
    await open("p", "https://start.example/", { private: true });
    await start();
    await go("p", "https://docs.example/");
    await new Promise((r) => setTimeout(r, 10));
    expect(zoomOf("p")).toBe(1);
    await Z.zoomTab("p", 2);
    expect(zoomOf("p")).toBe(2);
    expect(store.get(KEY)).toEqual({ "docs.example": 1.5 });
  });

  it("an agent tab neither takes the site's zoom nor writes it", async () => {
    store.set(KEY, { "docs.example": 1.5 });
    await open("g", "https://docs.example/", { agent: true });
    await start();
    await new Promise((r) => setTimeout(r, 10));
    expect(zoomOf("g")).toBe(1);
    await Z.zoomTab("g", 0.5);
    expect(store.get(KEY)).toEqual({ "docs.example": 1.5 });
  });

  it("a restored tab keeps its own zoom when the site has none remembered", async () => {
    await open("a", "https://docs.example/");
    await S.dispatch({ type: "update", id: "a", patch: { zoom: 1.3 } });
    await start();
    await new Promise((r) => setTimeout(r, 10));
    expect(zoomOf("a")).toBe(1.3);
  });

  it.each([["another factor", 1.5], ["Reset", 1]])("follows a zoom made in another window and does not undo it (%s)", async (_what, factor) => {
    store.set(KEY, { "docs.example": 1.25 });
    await open("theirs", "https://docs.example/one");
    await open("mine", "https://docs.example/two");
    await start();
    await vi.waitFor(() => expect([zoomOf("theirs"), zoomOf("mine")]).toEqual([1.25, 1.25]));
    P.pages.value = { mine: { wvId: "wv1", loading: false } };
    wv.zoom.mockClear();
    try {
      // The other window writes the tabs first, and the site's zoom once its pages have it.
      for (const id of ["theirs", "mine"]) await S.dispatch({ type: "update", id, patch: { zoom: factor } });
      await new Promise((r) => setTimeout(r, 10));
      expect([zoomOf("theirs"), zoomOf("mine")]).toEqual([factor, factor]);
      store.set(KEY, factor === 1 ? {} : { "docs.example": factor });
      for (const fn of stored) fn({ appId: "dev.mini.browser", workspace: "w", key: KEY });
      await vi.waitFor(() => expect(wv.zoom).toHaveBeenLastCalledWith("wv1", factor));
      expect([zoomOf("theirs"), zoomOf("mine")]).toEqual([factor, factor]);
      await open("next", "https://docs.example/three");
      await new Promise((r) => setTimeout(r, 10));
      expect(zoomOf("next")).toBe(factor);
    } finally { P.pages.value = {}; }
  });
});
