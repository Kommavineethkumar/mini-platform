// Settings and tools around the page: the third-party cookie setting reaching the engine, Reopen closed tab, Inspect element,
// and the questions a page asks (permission, sign-in, dialog, file) going out and coming back, against a fake host.webview.
import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, unknown>();
let events: ((e: unknown) => void) | null = null;
let n = 0;

const wv = {
  create: vi.fn(async (_a: unknown) => ({ id: `wv${++n}` })),
  navigate: vi.fn(async () => ({})), setBounds: vi.fn(async () => ({})), show: vi.fn(async () => ({})), hide: vi.fn(async () => ({})), close: vi.fn(async () => ({})), zoom: vi.fn(async () => ({})),
  eval: vi.fn(async (_id: string, _s: string): Promise<unknown> => ({})),
  capture: vi.fn(), overlay: vi.fn(async () => ({})),
  setStorePolicy: vi.fn(async (_s: string, _p: string) => ({})),
  inspect: vi.fn(async (_id: string) => ({})),
  answerDialog: vi.fn(async () => ({})), answerPermission: vi.fn(async () => ({})), answerFileChooser: vi.fn(async () => ({})), answerAuth: vi.fn(async () => ({})),
  onEvent: vi.fn((fn: any) => { events = fn; return () => {}; }),
};

vi.mock("./webview", () => ({ wv }));
vi.mock("./mini", () => ({
  standalone: false, isVisible: () => true,
  iframeRect: async () => ({ x: 0, y: 0, w: 900, h: 700 }), refreshRect: async () => ({ x: 0, y: 0, w: 900, h: 700 }),
  hostRole: async () => null, viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}),
  ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    handle: () => {}, on: () => () => {},
    kv: {
      get: async (k: string) => store.get(k),
      set: async (k: string, v: unknown) => { store.set(k, JSON.parse(JSON.stringify(v))); },
      delete: async (k: string) => { store.delete(k); }, list: async () => [],
    },
    ui: { toast: vi.fn(), openView: vi.fn(), askDeveloperMode: vi.fn(async () => ({ enabled: true })) }, cap: vi.fn(async () => ({})),
  },
}));

const P = await import("./pages");
const S = await import("./state");
const T = await import("./tabActions");
const Live = await import("./live");
const { profiles } = await import("./profileState");
const Reg = await import("./engines/registry");
const { KV } = await import("./core/types");
const { closedIds } = await import("./core/closed");
const { buildEntries } = await import("./core/sidebar");
const { citedTabOf } = await import("./core/kinCited");

const open = (id: string, url: string, extra: Record<string, unknown> = {}) => S.dispatch({ type: "open", id, url, now: Date.now(), ...extra } as never);
let wid = "wv1";
const emit = (e: Record<string, unknown>) => events!({ type: "webview.event", id: wid, ...e });
const ready = async (tabId: string) => { await vi.waitFor(() => expect(P.pages.value[tabId]?.wvId, tabId).toBeTruthy()); wid = P.pages.value[tabId].wvId!; return wid; };
const flush = () => new Promise((r) => setTimeout(r, 0));

let stop: (() => void)[] = [];
beforeEach(async () => {
  stop.forEach((s) => s()); stop = [];
  store.clear(); n = 0; events = null;
  Object.values(wv).forEach((f) => (f as any).mockClear?.());
  wv.setStorePolicy.mockReset().mockResolvedValue({});
  wv.eval.mockReset().mockResolvedValue({});
  wv.inspect.mockReset().mockResolvedValue({});
  for (const id of Object.keys(P.pages.value)) await P.closePage(id);
  S.tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 };
  P.mode.value = "unknown"; P.visible.value = true; P.cover.value = false;
  Reg.engines.value = []; Reg.currentEngine.value = undefined;
  Live.prompts.value = []; Live.sitePerms.value = {};
  T.closedCount.value = 0;
  S.settings.value = { ...S.settings.value, blockThirdPartyCookies: true };
  P.resetStorePolicy();
  const el = document.createElement("div");
  (el as any).getBoundingClientRect = () => ({ left: 0, top: 0, width: 900, height: 600, right: 900, bottom: 600 });
  P.setContainer(el);
});

describe("legacy permission migration", () => {
  it("migrates only denials to personal without leaking across profiles", async () => {
    store.set("browser.sitePerms", {
      "https://a.example": { camera: "allow", geolocation: "deny" },
      "https://b.example": { microphone: "deny" },
      '["project-ac2","https://a.example"]': { camera: "deny" },
    });
    await Live.loadSitePerms();
    expect(store.get(KV.sitePerms)).toEqual({
      "https://a.example": { geolocation: "deny" },
      "https://b.example": { microphone: "deny" },
    });
    expect(Live.rememberedAnswer("https://a.example", "camera")).toBeNull();
    expect(Live.rememberedAnswer("https://a.example", "geolocation")).toBe("deny");
    expect(Live.rememberedAnswer("https://a.example", "geolocation", "project-ac2")).toBeNull();
    Live.forgetAnswer("https://a.example", "geolocation");
    Live.sitePerms.value = {};
    await Live.loadSitePerms();
    expect(Live.rememberedAnswer("https://a.example", "geolocation")).toBeNull();
  });

  it("never overwrites existing v2 decisions, including an empty store", async () => {
    store.set("browser.sitePerms", { "https://a.example": { camera: "deny" } });
    for (const existing of [{}, { "https://a.example": { camera: "allow" } }]) {
      store.set(KV.sitePerms, existing);
      Live.sitePerms.value = {};
      await Live.loadSitePerms();
      expect(Live.sitePerms.value).toEqual(existing);
      expect(store.get(KV.sitePerms)).toEqual(existing);
    }
  });
});

describe("third-party cookie setting", () => {
  it("is applied to both stores when the Browser starts, and passed when a page is created", async () => {
    stop = P.startPageEffects();
    await vi.waitFor(() => expect(wv.setStorePolicy).toHaveBeenCalledTimes(2));
    expect(wv.setStorePolicy).toHaveBeenCalledWith("personal", "block");
    expect(wv.setStorePolicy).toHaveBeenCalledWith("agent", "block");
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(wv.create).toHaveBeenCalled());
    expect(wv.create).toHaveBeenCalledWith(expect.objectContaining({ thirdPartyCookies: "block" }));
  });

  it("follows the person's change, once per change", async () => {
    stop = P.startPageEffects();
    await vi.waitFor(() => expect(wv.setStorePolicy).toHaveBeenCalledTimes(2));
    S.settings.value = { ...S.settings.value, blockThirdPartyCookies: false };
    await vi.waitFor(() => expect(wv.setStorePolicy).toHaveBeenCalledTimes(4));
    expect(wv.setStorePolicy).toHaveBeenLastCalledWith("agent", "allow");
    expect(P.cookiePolicy()).toBe("allow");
    await P.applyStorePolicy("allow"); // nothing new to say
    expect(wv.setStorePolicy).toHaveBeenCalledTimes(4);
    await P.applyStorePolicy("allow", true); // unless asked to say it again (a new engine)
    expect(wv.setStorePolicy).toHaveBeenCalledTimes(6);
  });

  it("an engine or host that cannot is tried again later, not marked done", async () => {
    wv.setStorePolicy.mockRejectedValue(Object.assign(new Error("no"), { code: "unsupported" }));
    expect(await P.applyStorePolicy("block")).toBe(false);
    wv.setStorePolicy.mockResolvedValue({});
    expect(await P.applyStorePolicy("block")).toBe(true);
  });

  it("one store failing does not stop the other", async () => {
    wv.setStorePolicy.mockImplementation(async (s: string) => { if (s === "personal") throw new Error("x"); return {}; });
    expect(await P.applyStorePolicy("block")).toBe(true);
    expect(wv.setStorePolicy).toHaveBeenCalledWith("agent", "block");
  });
});

describe("Reopen closed tab", () => {
  it("brings back the last closed tab with its group and scroll position, and empties its place in the list", async () => {
    stop = P.startPageEffects();
    await S.dispatch({ type: "createGroup", id: "g1", name: "Research", color: "#336699" } as never);
    await open("a", "https://a.example/doc", { title: "Doc", group: "g1" });
    await open("b", "https://b.example/", { title: "B" });
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBeTruthy());
    wv.eval.mockImplementation(async (_id: string, s: string) => (s.includes("scrollY") ? [0, 640] : {}));
    await T.closeTab("a");
    await vi.waitFor(() => expect(T.closedCount.value).toBe(1));
    expect(store.get(KV.closed)).toEqual([expect.objectContaining({ url: "https://a.example/doc", title: "Doc", group: expect.objectContaining({ name: "Research" }), scroll: { x: 0, y: 640 } })]);
    expect(S.tabs.value.tabs.map((t) => t.id)).toEqual(["b"]);

    const e = await T.reopenClosedTab();
    expect(e!.url).toBe("https://a.example/doc");
    const back = S.tabs.value.tabs.find((t) => t.url === "https://a.example/doc")!;
    expect(back).toMatchObject({ title: "Doc", group: "g1" });
    expect(S.tabs.value.activeId).toBe(back.id);
    expect(T.closedCount.value).toBe(0);
    expect(store.get(KV.closed)).toEqual([]);
    // the scroll goes back once the page has loaded
    await vi.waitFor(() => expect(P.pages.value[back.id]?.wvId).toBeTruthy());
    wv.eval.mockClear();
    const wvId = P.pages.value[back.id].wvId!;
    events!({ type: "webview.event", id: wvId, event: "loaded" });
    await vi.waitFor(() => expect(wv.eval.mock.calls.some((c) => /scrollTo/.test(String(c[1])) && /640/.test(String(c[1])))).toBe(true));
  });

  it.each(["read","write"] as const)("closes without claiming Undo when the closed-tab history %s fails", async (failure) => {
    const { mini } = await import("./mini");
    const previous = [{ tabId:"t_kept", url:"https://kept.example/", title:"Older tab", closedAt:1 }];
    store.set(KV.closed, previous);
    await T.loadClosed();
    await open("t_new", "https://new.example/");
    const get = mini.kv.get.bind(mini.kv), put = mini.kv.set.bind(mini.kv);
    const reader = vi.spyOn(mini.kv,"get").mockImplementation(async key => {
      if (failure === "read" && key === KV.closed) throw new Error("Fixture refused to read history");
      return get(key);
    });
    const writer = vi.spyOn(mini.kv,"set").mockImplementation(async (key,value) => {
      if (failure === "write" && key === KV.closed) throw new Error("Fixture refused to write history");
      return put(key,value);
    });
    try {
      expect(await T.closeTab("t_new")).toBe(false);
      expect(S.tabs.value.tabs.some(t=>t.id==="t_new")).toBe(false);
      expect(T.closedList.value).toMatchObject(previous);
      expect(store.get(KV.closed)).toEqual(previous);
      if (failure === "read") expect(writer.mock.calls.some(([key])=>key===KV.closed)).toBe(false);
    } finally { reader.mockRestore(); writer.mockRestore(); }
    expect(await T.undoCloseTab("t_new")).toBeNull();
    await open("t_after", "https://later.example/");
    expect(await T.closeTab("t_after")).toBe(true);
    expect(await T.undoCloseTab("t_after")).toBe("t_after");
    expect(store.get(KV.closed)).toMatchObject(previous);
  });

  it("keeps known recently closed tabs visible during an unavailable history read", async () => {
    const { mini } = await import("./mini");
    const prior = [{ tabId:"t_kept",url:"https://kept.example/",title:"Older tab",closedAt:1 }];
    store.set(KV.closed, prior);
    await T.loadClosed();
    const get = mini.kv.get.bind(mini.kv);
    const spy = vi.spyOn(mini.kv,"get").mockImplementation(async key => {
      if (key === KV.closed) throw new Error("Fixture could not read history");
      return get(key);
    });
    try {
      await T.loadClosed();
      await expect(T.reopenClosedTab()).rejects.toThrow("Fixture could not read history");
      expect(T.closedList.value).toMatchObject(prior);
      expect(T.closedCount.value).toBe(1);
      expect(store.get(KV.closed)).toEqual(prior);
      expect(S.tabs.value.tabs).toEqual([]);
    } finally { spy.mockRestore(); }
    expect((await T.reopenClosedTab())?.tabId).toBe("t_kept");
    expect(T.closedCount.value).toBe(0);
    expect(S.tabs.value.tabs.filter(t=>t.id==="t_kept")).toHaveLength(1);
  });

  it("recreates a group that was deleted since, and returns null when nothing was closed", async () => {
    stop = P.startPageEffects();
    expect(await T.reopenClosedTab()).toBeNull();
    store.set(KV.closed, [{ url: "https://g.example/", title: "G", closedAt: 1, group: { id: "gone", name: "Old", color: "#112233" } }]);
    await T.loadClosed();
    expect(T.closedCount.value).toBe(1);
    await T.reopenClosedTab();
    expect(S.tabs.value.groups.map((g) => g.name)).toEqual(["Old"]);
    expect(S.tabs.value.tabs[0].group).toBe("gone");
  });

  it("is last in, first out, and never records private tabs or the start page", async () => {
    stop = P.startPageEffects();
    await open("a", "https://a.example/");
    await open("b", "https://b.example/");
    await open("p", "https://p.example/", { private: true });
    await open("n", "mini://newtab");
    for (const id of ["a", "b", "p", "n"]) await T.closeTab(id);
    await vi.waitFor(() => expect(T.closedCount.value).toBe(2));
    expect((await T.reopenClosedTab())!.url).toBe("https://b.example/");
    expect((await T.reopenClosedTab())!.url).toBe("https://a.example/");
    expect(await T.reopenClosedTab()).toBeNull();
    expect(JSON.stringify([...store.values()])).not.toContain("p.example");
  });

  it("keeps only the newest entries, in storage the Browser can read back after a restart", async () => {
    for (let i = 0; i < 25; i++) { await open(`t${i}`, `https://s.example/${i}`); await T.closeTab(`t${i}`); }
    await vi.waitFor(() => expect((store.get(KV.closed) as unknown[])?.length).toBe(20));
    expect((store.get(KV.closed) as any[])[0].url).toBe("https://s.example/24");
    T.closedCount.value = 0;
    await T.loadClosed();
    expect(T.closedCount.value).toBe(20);
  });
});

describe("Reopen from the core sidebar (TAB-33, TAB-11)", () => {
  it("keeps when a closed tab was opened, so the sidebar can say it was open at an hour", async () => {
    stop = P.startPageEffects();
    await open("a", "https://a.example/", { now: 1_000 });
    await T.closeTab("a");
    await vi.waitFor(() => expect(T.closedList.value).toHaveLength(1));
    expect(T.closedList.value[0]).toMatchObject({ url: "https://a.example/", openedAt: 1_000 });
    expect(store.get(KV.closed)).toEqual([expect.objectContaining({ openedAt: 1_000 })]);
  });

  it("reopens the records asked for, through the same path as Shift+Cmd+T, and leaves the others in the ring", async () => {
    stop = P.startPageEffects();
    store.set(KV.closed, [
      { url: "https://c.example/", title: "C", closedAt: 30, group: { id: "gone", name: "Trip", color: "#112233" } },
      { url: "https://b.example/", title: "B", closedAt: 20 },
      { url: "https://a.example/", title: "A", closedAt: 10, group: { id: "gone", name: "Trip", color: "#112233" } },
    ]);
    await T.loadClosed();
    const ids = closedIds(T.closedList.value);
    const back = await T.reopenClosed([ids[0] ?? "", ids[2] ?? ""]);
    expect(back.map((b) => b.entry.title)).toEqual(["C", "A"]);
    // One group made again for both, the most recently closed in front, and only B left to bring back.
    expect(S.tabs.value.groups.map((g) => g.name)).toEqual(["Trip"]);
    expect(S.tabs.value.tabs.map((t) => [t.title, t.group])).toEqual(expect.arrayContaining([["C", "gone"], ["A", "gone"]]));
    expect(S.tabs.value.activeId).toBe(back[0]?.id);
    expect((store.get(KV.closed) as { title: string }[]).map((e) => e.title)).toEqual(["B"]);
    expect(T.closedCount.value).toBe(1);
    // The same press again finds nothing: nothing opens twice.
    expect(await T.reopenClosed([ids[0] ?? ""])).toEqual([]);
    expect(S.tabs.value.tabs).toHaveLength(2);
    // Shift+Cmd+T still takes the newest that is left.
    expect((await T.reopenClosedTab())?.title).toBe("B");
  });
});

describe("Reopen closed tab keeps the tab's id (Kin)", () => {
  const ids = () => S.tabs.value.tabs.map((t) => t.id);
  const must = <T,>(v: T | null | undefined, what: string): T => { if (v == null) throw new Error(`no ${what}`); return v; };
  const entry = (id: string) => must(buildEntries(S.tabs.value, { now: Date.now() }).find((e) => e.id === id), id);
  const tab = (pick: (t: (typeof S.tabs.value.tabs)[number]) => boolean) => must(S.tabs.value.tabs.find(pick), "tab");
  const wvOf = (id: string) => must(P.pages.value[id]?.wvId, `page of ${id}`);
  const emitTo = (id: string, e: Record<string, unknown>) => must(events, "events")({ type: "webview.event", id, ...e });

  it("brings the tab back with its own id, opener and app row, so its relatives and their links find it again", async () => {
    stop = P.startPageEffects();
    await open("t_parent", "https://parent.example/");
    await open("t_doc", "https://doc.example/", { title: "Doc", parentId: "t_parent", openedBy: { appId: "dev.mini.terminal", id: "s1" } });
    await open("t_kid", "https://kid.example/", { parentId: "t_doc" });
    await open("t_copy", "https://doc.example/", { forkedFrom: "t_doc" });
    await vi.waitFor(() => expect(P.pages.value.t_doc?.wvId).toBeTruthy());
    wv.eval.mockImplementation(async (_id: string, s: string) => (s.includes("scrollY") ? [0, 480] : {}));
    await T.closeTab("t_doc");
    await vi.waitFor(() => expect(T.closedCount.value).toBe(1));
    expect(store.get(KV.closed)).toEqual([expect.objectContaining({ tabId: "t_doc", parentId: "t_parent", openedBy: { appId: "dev.mini.terminal", id: "s1" } })]);
    expect(entry("t_kid").from).toBeUndefined();
    expect(entry("t_copy").from).toBeUndefined();

    const e = await T.reopenClosedTab();
    expect(e?.url).toBe("https://doc.example/");
    // Back in its place, beside the tab it was opened from.
    expect(ids()).toEqual(["t_parent", "t_doc", "t_kid", "t_copy"]);
    expect(S.tabs.value.activeId).toBe("t_doc");
    expect(S.tabs.value.tabs.find((t) => t.id === "t_doc")).toMatchObject({ title: "Doc", parentId: "t_parent", openedBy: { appId: "dev.mini.terminal", id: "s1" } });
    // Its own links, and the links of the tabs opened or copied from it, are published again.
    expect(entry("t_doc").from).toEqual([{ rel: "opened", id: "t_parent" }, { rel: "opened", id: "s1", appId: "dev.mini.terminal" }]);
    expect(entry("t_kid").from).toEqual([{ rel: "opened", id: "t_doc" }]);
    expect(entry("t_copy").from).toEqual([{ rel: "forked", id: "t_doc" }]);
    // A capture to Notes from it names the same id a note already cites.
    expect(citedTabOf(tab((t) => t.id === "t_doc"))).toBe("t_doc");
    expect(store.get(KV.closed)).toEqual([]);
    // Scroll comes back on the same id.
    await vi.waitFor(() => expect(P.pages.value.t_doc?.wvId).toBeTruthy());
    wv.eval.mockClear();
    emitTo(wvOf("t_doc"), { event: "loaded" });
    await vi.waitFor(() => expect(wv.eval.mock.calls.some((c) => /scrollTo/.test(String(c[1])) && /480/.test(String(c[1])))).toBe(true));
  });

  it("never brings back a private or agent tab, and a record kept without an id opens with a new id", async () => {
    stop = P.startPageEffects();
    await open("t_priv", "https://priv.example/", { private: true });
    await open("t_agent", "https://agent.example/", { agent: true });
    await T.closeTab("t_priv"); await T.closeTab("t_agent");
    await flush();
    expect(T.closedCount.value).toBe(0);
    expect(await T.reopenClosedTab()).toBeNull();
    expect(ids()).toEqual([]);
    expect(store.get(KV.closed) ?? []).toEqual([]);

    // Closed before closed tabs kept their id (or stored by an older Browser): a new id, no links.
    store.set(KV.closed, [{ url: "https://old.example/", title: "Old", closedAt: 1, parentId: "t_x" }]);
    await T.reopenClosedTab();
    const back = tab((t) => t.url === "https://old.example/");
    expect(back.id).toMatch(/^t_/);
    expect(back.parentId).toBeUndefined();
    expect(S.tabs.value.activeId).toBe(back.id);
  });

  it("opens a new id with no links when a tab with that id is open already, and leaves that tab as it is", async () => {
    stop = P.startPageEffects();
    await open("t_parent", "https://parent.example/");
    await open("t_doc", "https://elsewhere.example/", { title: "Reopened from Kin" });
    store.set(KV.closed, [{ url: "https://doc.example/", title: "Doc", closedAt: 1, tabId: "t_doc", parentId: "t_parent" }]);
    await T.loadClosed();
    await T.reopenClosedTab();
    expect(S.tabs.value.tabs.filter((t) => t.id === "t_doc")).toEqual([expect.objectContaining({ url: "https://elsewhere.example/", title: "Reopened from Kin" })]);
    expect(tab((t) => t.id === "t_doc").parentId).toBeUndefined();
    const copy = tab((t) => t.url === "https://doc.example/");
    expect(copy.id).not.toBe("t_doc");
    expect(copy.parentId).toBeUndefined();
    expect(S.tabs.value.activeId).toBe(copy.id);
    expect(ids()).toHaveLength(3);
    expect(T.closedCount.value).toBe(0);
  });

  it("reopens the sidebar tab even when the shortcut arrives during the tab refresh", async () => {
    const { handleSidebarCommand } = await import("./sidebar");
    await open("t_fast", "https://fast.example/");
    store.set(KV.closed, [{ url: "https://older.example/", closedAt: 1, tabId: "t_older" }]);
    const closing = handleSidebarCommand("sidebar.close", { id: "t_fast" });
    const back = T.reopenClosedTab();
    await closing;
    expect((await back)?.tabId).toBe("t_fast");
    expect(ids()).toEqual(["t_fast"]);
    expect(T.closedList.value.map(t => t.tabId)).toEqual(["t_older"]);
  });

  it("waits for the old page to finish closing, so Cmd+W then Shift+Cmd+T at once keeps the new page", async () => {
    stop = P.startPageEffects();
    await open("t_fast", "https://fast.example/");
    const first = await ready("t_fast");
    let release: (() => void) | undefined;
    wv.close.mockImplementationOnce(() => new Promise((r) => { release = () => r({}); }));
    const closed = T.closeTab("t_fast");
    await vi.waitFor(() => expect(T.closedCount.value).toBe(1));
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    const back = T.reopenClosedTab();
    try {
      await flush(); await flush();
      expect(ids()).toEqual([]); // not yet: the old page is still closing
    } finally { release?.(); }
    await closed; await back;
    expect(ids()).toEqual(["t_fast"]);
    await vi.waitFor(() => expect(P.pages.value.t_fast?.wvId).toBeTruthy());
    expect(wvOf("t_fast")).not.toBe(first);
  });
});

describe("Inspect element", () => {
  it("passes pick and point options and keeps inspected tabs awake until closed", async () => {
    stop = P.startPageEffects(); await open("inspect", "https://a.example/");
    const id = await ready("inspect");
    await P.inspectTab("inspect", { mode: "pick" });
    expect(wv.inspect).toHaveBeenLastCalledWith(id, { mode: "pick" });
    await P.inspectTab("inspect", { mode: "point", x: 20, y: 30 });
    expect(wv.inspect).toHaveBeenLastCalledWith(id, { mode: "point", x: 20, y: 30 });
    expect(P.inspectedTabs.has("inspect")).toBe(true);
    await P.closePage("inspect"); expect(P.inspectedTabs.has("inspect")).toBe(false);
  });
  it("opens the engine's inspector for the tab's page", async () => {
    stop = P.startPageEffects();
    await open("i1", "https://a.example/");
    const id = await ready("i1");
    await P.inspectTab("i1");
    expect(wv.inspect).toHaveBeenCalledWith(id, {});
  });
  it("says so in a sentence when the engine has none, or there is no page", async () => {
    stop = P.startPageEffects();
    await open("i2", "https://a.example/");
    await ready("i2");
    wv.inspect.mockRejectedValueOnce(Object.assign(new Error("x"), { code: "unsupported" }));
    await expect(P.inspectTab("i2")).rejects.toMatchObject({ message: "This engine has no web inspector." });
    await expect(P.inspectTab("nope")).rejects.toMatchObject({ code: "unsupported_role" });
  });
  it("asks the shell to turn on developer mode when it is off, then opens the inspector", async () => {
    const { mini } = await import("./mini");
    const ask = mini.ui.askDeveloperMode as unknown as ReturnType<typeof vi.fn>;
    stop = P.startPageEffects();
    await open("i3", "https://a.example/");
    const id = await ready("i3");
    const off = () => Object.assign(new Error("Inspect Element needs developer mode."), { code: "forbidden", detail: { reason: "developer_mode_off" } });
    ask.mockClear().mockResolvedValueOnce({ enabled: true });
    wv.inspect.mockRejectedValueOnce(off());
    await P.inspectTab("i3");
    expect(ask).toHaveBeenCalledTimes(1);
    expect(wv.inspect).toHaveBeenCalledTimes(2);
    expect(wv.inspect).toHaveBeenLastCalledWith(id, {});
    // the person says no: a plain sentence, and the inspector is not tried again
    wv.inspect.mockClear();
    ask.mockResolvedValueOnce({ enabled: false, reason: "declined" });
    wv.inspect.mockRejectedValueOnce(off());
    await expect(P.inspectTab("i3")).rejects.toMatchObject({ message: expect.stringMatching(/stays off/) });
    expect(wv.inspect).toHaveBeenCalledTimes(1);
    // the organization locks it: the host's refusal is not a reason to ask
    wv.inspect.mockClear();
    ask.mockClear();
    wv.inspect.mockRejectedValueOnce(Object.assign(new Error("locked"), { code: "forbidden", detail: { reason: "developer_mode_locked" } }));
    await expect(P.inspectTab("i3")).rejects.toMatchObject({ detail: { reason: "developer_mode_locked" } });
    expect(ask).not.toHaveBeenCalled();
    ask.mockResolvedValueOnce({ enabled: false, reason: "locked" });
    wv.inspect.mockRejectedValueOnce(off());
    await expect(P.inspectTab("i3")).rejects.toMatchObject({ message: expect.stringMatching(/organisation/) });
  });
  it("an engine that reports no inspector is known from features.automation", async () => {
    Reg.engines.value = [
      { id: "system", family: "webkit", label: "Built-in", builtIn: true, installed: true, downloaded: true, available: true, current: true, features: { automation: { inspect: false } } },
      { id: "dev.mini.engine.chromium", family: "chromium", label: "Chromium", builtIn: false, installed: true, downloaded: true, available: true, features: { automation: { inspect: true } } },
    ];
    expect(Reg.automationOf("system")).toEqual({ inspect: false });
    expect(Reg.automationOf("dev.mini.engine.chromium")).toEqual({ inspect: true });
    expect(Reg.automationOf("unknown.engine")).toBeUndefined();
  });
});

let qn = 0;
let qid = "";
describe("what a page asks, and the answer going back", () => {
  beforeEach(async () => {
    stop = P.startPageEffects();
    qid = `q${++qn}`;
    await open(qid, "https://a.example/");
    await ready(qid);
  });

  it("a permission, a dialog, a file request and a sign-in are queued with everything the bar needs", () => {
    emit({ event: "permission", requestId: "r1", permission: "camera", origin: "https://a.example" });
    emit({ event: "dialog", requestId: "d1", kind: "confirm", message: "Sure?" });
    emit({ event: "fileChooser", requestId: "f1", multiple: false, accept: [".png"] });
    emit({ event: "authRequest", requestId: "u1", host: "a.example", realm: "Staging", scheme: "basic" });
    expect(Live.prompts.value.map((p) => [p.kind, p.requestId, p.tabId, p.wvId])).toEqual([
      ["permission", "r1", qid, wid], ["dialog", "d1", qid, wid], ["file", "f1", qid, wid], ["auth", "u1", qid, wid],
    ]);
  });

  it("a remembered 'allow' answers at once for the person's tab, with nothing queued", () => {
    Live.rememberAnswer("https://a.example", "camera", "allow");
    emit({ event: "permission", requestId: "r2", permission: "camera", origin: "https://a.example" });
    expect(Live.prompts.value).toEqual([]);
    expect(wv.answerPermission).toHaveBeenCalledWith(wid, "r2", true);
  });

  it("fixture_c_ac2_remembered_permissions_respect_site_and_profile", async () => {
    const origin = "https://a.example";
    const otherOrigin = "https://a.example:8443";
    const previous = profiles.value;
    profiles.value = [...previous, { key: "ac2", projectId: "ac2", name: "AC-2", createdAt: 1 }];
    const ask = (id: string, site: string, requestId: string) =>
      emit({ id, event: "permission", requestId, permission: "camera", origin: site });
    const expectPrompt = (id: string, site: string, requestId: string) => {
      const calls = wv.answerPermission.mock.calls.length;
      ask(id, site, requestId);
      expect(wv.answerPermission).toHaveBeenCalledTimes(calls);
      expect(Live.prompts.value).toContainEqual(expect.objectContaining({ wvId: id, requestId }));
    };
    try {
      const personal = wid;
      Live.rememberAnswer(origin, "camera", "allow");
      ask(personal, origin, "personal");
      expect(wv.answerPermission).toHaveBeenCalledWith(personal, "personal", true);
      expectPrompt(personal, otherOrigin, "other-origin");
      await open("project", origin, { profile: "project-ac2" });
      const project = await ready("project");
      expectPrompt(project, origin, "other-profile");
      Live.rememberAnswer(origin, "camera", "deny", "project-ac2");
      Live.sitePerms.value = {};
      await Live.loadSitePerms();
      ask(project, origin, "project-deny");
      expect(wv.answerPermission).toHaveBeenCalledWith(project, "project-deny", false);
      for (const kind of ["private", "agent"]) {
        await open(kind, origin, { [kind]: true });
        await P.ensurePage(S.tabs.value.tabs.find((tab) => tab.id === kind)!);
        expectPrompt(await ready(kind), origin, kind);
      }
      Live.forgetAnswer(origin, "camera", "project-ac2");
      expectPrompt(project, origin, "forgotten");
      ask(personal, origin, "still-personal");
      expect(wv.answerPermission).toHaveBeenCalledWith(personal, "still-personal", true);
    } finally {
      profiles.value = previous;
    }
  });

  it("a private tab does not use or leave remembered answers", async () => {
    Live.rememberAnswer("https://p.example", "camera", "allow");
    await open("pv", "https://p.example/", { private: true });
    const pid = await ready("pv");
    events!({ type: "webview.event", id: pid, event: "permission", requestId: "r3", permission: "camera", origin: "https://p.example" });
    expect(wv.answerPermission).not.toHaveBeenCalled();
    expect(Live.prompts.value).toHaveLength(1);
  });

  it("questions the engine has stopped waiting for are swept away", () => {
    emit({ event: "dialog", requestId: "d1", kind: "alert", message: "Hi" });
    emit({ event: "authRequest", requestId: "u1", host: "a.example" });
    P.sweepPrompts(Date.now() + 61_000);
    expect(Live.prompts.value.map((p) => p.requestId)).toEqual(["u1"]); // the sign-in waits longer
    P.sweepPrompts(Date.now() + 121_000);
    expect(Live.prompts.value).toEqual([]);
  });

  it("a page that closes takes its questions with it", async () => {
    emit({ event: "dialog", requestId: "d1", kind: "alert", message: "Hi" });
    await P.closePage(qid);
    expect(Live.prompts.value).toEqual([]);
  });

  it("remembered answers can be taken back one at a time", () => {
    Live.rememberAnswer("https://a.example", "camera", "allow");
    Live.rememberAnswer("https://a.example", "geolocation", "deny");
    Live.forgetAnswer("https://a.example", "camera");
    expect(Live.sitePerms.value).toEqual({ "https://a.example": { geolocation: "deny" } });
    Live.forgetAnswer("https://a.example", "geolocation");
    expect(Live.sitePerms.value).toEqual({});
    void flush;
  });
});
