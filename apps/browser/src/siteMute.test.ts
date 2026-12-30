// Mute a whole site: a rule kept per site (`browser.siteMute`) that mutes the site's ordinary tabs, now and when a tab arrives
// on the site later. Private and agent tabs neither write nor receive it. The rule reaches the page through the tab's own
// `muted` flag (pageAudio's sync), so these tests also run that real sync against a mocked page.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildEntries, CommandError, MAX_ACTIONS, planAction, tabActions } from "./core/sidebar";

const KEY = "browser.siteMute";
const store = new Map<string, unknown>();
let workspace = "w1";
const contextHandlers = new Set<() => void>();
const storageHandlers = new Set<(e: unknown) => void>();
/** Another Browser window keeps other rules. */
const elsewhere = (next: unknown) => { store.set(scoped(KEY), next); for (const fn of [...storageHandlers]) fn({ appId: "dev.mini.browser", workspace, key: KEY }); };
let afterRead: (() => void) | undefined;
let failRead = false;
/** Tab saves (any key but the site rules) are refused by the host. */
let failTabWrites = false;
const scoped = (k: string) => `${workspace}|${k}`;
const get = async (k: string) => {
  if (k === KEY && failRead) throw new Error("host unavailable");
  const snapshot = store.get(scoped(k));
  if (k === KEY) { const after = afterRead; afterRead = undefined; after?.(); }
  return snapshot;
};
const compareExchange = vi.fn(async (k: string, before: unknown, next: unknown) => {
  if (store.get(scoped(k)) !== before) return false;
  store.set(scoped(k), next);
  return true;
});
const setMuted = vi.fn(async (_id: string, muted: boolean) => ({ ok: true, muted, state: "confirmed" }));
const toast = vi.fn();
const toastError = vi.fn();
const cap = vi.fn(async (..._a: unknown[]) => ({}));
const handlers = new Map<string, (i: unknown) => Promise<unknown>>();
vi.mock("./webview", () => ({ wv: { setMuted: (...a: unknown[]) => setMuted(...(a as [string, boolean])), eval: vi.fn(async () => ({})), onEvent: vi.fn(() => () => {}) } }));
vi.mock("./mini", () => ({
  standalone: false, isVisible: () => true,
  iframeRect: async () => null, refreshRect: async () => null, hostRole: async () => null, viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}),
  ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    get context() { return { workspace }; },
    handle: (a: string, f: (i: unknown) => Promise<unknown>) => { handlers.set(a, f); },
    app: { id: "dev.mini.browser" },
    on: (event: string, fn: () => void) => {
      if (event === "storage.changed") { storageHandlers.add(fn); return () => { storageHandlers.delete(fn); }; }
      if (event !== "context") return () => {};
      contextHandlers.add(fn);
      return () => { contextHandlers.delete(fn); };
    },
    kv: {
      get, compareExchange,
      set: async (k: string, v: unknown) => {
        if (failTabWrites && k !== KEY) throw new Error("host unavailable");
        store.set(scoped(k), JSON.parse(JSON.stringify(v)));
      },
      delete: async (k: string) => { store.delete(scoped(k)); }, list: async () => [],
    },
    ui: { toast, toastError, openView: vi.fn(), focus: vi.fn() }, cap, request: vi.fn(async () => ({})),
  },
}));

const S = await import("./state");
const { mini } = await import("./mini");
const M = await import("./siteMute");
const A = await import("./pageAudio");
const B = await import("./sidebar");

const rules = (ws = "w1") => store.get(`${ws}|${KEY}`);
const open = (id: string, url: string, extra: Record<string, unknown> = {}) => S.dispatch({ type: "open", id, url, now: Date.now(), ...extra } as never);
const go = (id: string, url: string) => S.dispatch({ type: "update", id, patch: { url } });
const mutedOf = (id: string) => S.tabs.value.tabs.find((t) => t.id === id)?.muted;
const tick = () => new Promise((r) => setTimeout(r, 0));
const switchTo = (ws: string) => { workspace = ws; for (const fn of [...contextHandlers]) fn(); };

let stop = () => {};
beforeEach(async () => {
  stop();
  store.clear();
  workspace = "w1";
  contextHandlers.clear();
  afterRead = undefined;
  failRead = false;
  failTabWrites = false;
  setMuted.mockClear();
  compareExchange.mockClear();
  for (const id of ["wv1", "wv2", "wv3"]) A.forgetPageAudio(id);
  S.tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 } as never;
  M.siteMutes.value = {};
});
afterEach(() => { stop(); });
/** Start watching once the store is read (the loader is async). */
const start = async () => { stop = M.startSiteMute(); await tick(); };

describe("pure site mute rules", () => {
  it("parseSiteMutes keeps only true values on keys the Browser would make, and never throws", () => {
    expect(M.parseSiteMutes({ "docs.example": true, "other.example": false, "x": 1, "not a host": true, "a.example:8080": true })).toEqual({ "docs.example": true, "a.example:8080": true });
    for (const junk of [null, undefined, "docs.example", 7, ["docs.example"], true]) expect(M.parseSiteMutes(junk)).toEqual({});
  });

  it("withSiteMute adds, removes with off, and evicts the oldest past the cap", () => {
    const one = M.withSiteMute({}, "https://docs.example/guide", true);
    expect(one).toEqual({ "docs.example": true });
    expect(M.withSiteMute(one, "https://docs.example/other", true)).toBe(one);
    expect(M.withSiteMute(one, "https://docs.example/other", false)).toEqual({});
    expect(M.withSiteMute({}, "https://docs.example/", false)).toEqual({});
    expect(M.withSiteMute(one, "about:blank", true)).toBe(one);
    let full: Record<string, true> = {};
    for (let i = 0; i < M.SITE_MUTE_MAX; i++) full = M.withSiteMute(full, `https://s${i}.example/`, true);
    expect(Object.keys(full)).toHaveLength(M.SITE_MUTE_MAX);
    const next = M.withSiteMute(full, "https://new.example/", true);
    expect(Object.keys(next)).toHaveLength(M.SITE_MUTE_MAX);
    expect("s0.example" in next).toBe(false);
    expect(next["new.example"]).toBe(true);
    expect("s1.example" in next).toBe(true);
  });

  it("siteMutedFor matches the same site on another path or query, and not another site", () => {
    const m = { "docs.example": true } as const;
    expect(M.siteMutedFor(m, "https://docs.example/a/b?x=1#top")).toBe(true);
    expect(M.siteMutedFor(m, "https://other.example/")).toBe(false);
    expect(M.siteMutedFor(m, "about:blank")).toBe(false);
    expect(M.siteMutedFor(m, undefined)).toBe(false);
  });

  it("tabTakesSiteMute is false for private tabs, agent tabs, about: pages and non-web addresses", () => {
    const base = { private: false, agent: false, url: "https://docs.example/" };
    expect(M.tabTakesSiteMute(base)).toBe(true);
    expect(M.tabTakesSiteMute({ ...base, private: true })).toBe(false);
    expect(M.tabTakesSiteMute({ ...base, agent: true })).toBe(false);
    expect(M.tabTakesSiteMute({ ...base, url: "about:blank" })).toBe(false);
    expect(M.tabTakesSiteMute({ ...base, url: "file:///tmp/a.html" })).toBe(false);
  });
});

const tab = (extra: Record<string, unknown> = {}) => ({ id: "t1", url: "https://docs.example/guide", title: "Guide", private: false, agent: false, lastActive: 1, ...extra }) as never;
const state = (...tabs: never[]) => ({ tabs, groups: [], activeId: null, rev: 0 }) as never;
const siteRows = (actions: { id: string }[]) => actions.filter((a) => a.id === "muteSite" || a.id === "unmuteSite");

describe("the tab menu row", () => {
  it("offers 'Mute this site' with no rule and 'Unmute this site' with one, only when the caller knows the rule", () => {
    const t = tab();
    expect(tabActions(t, state(t), undefined, false, undefined, 0, false)).toEqual(expect.arrayContaining([{ id: "muteSite", label: "Mute this site" }]));
    expect(tabActions(t, state(t), undefined, false, undefined, 0, true)).toEqual(expect.arrayContaining([{ id: "unmuteSite", label: "Unmute this site" }]));
    expect(siteRows(tabActions(t, state(t)))).toEqual([]);
  });

  it("offers no row on a private or agent tab even when a rule is passed", () => {
    for (const extra of [{ private: true }, { agent: true }]) {
      const t = tab(extra);
      expect(siteRows(tabActions(t, state(t), undefined, false, undefined, 0, false))).toEqual([]);
      expect(siteRows(tabActions(t, state(t), undefined, false, undefined, 0, true))).toEqual([]);
    }
  });

  it("keeps the menu inside MAX_ACTIONS with Close tab last", () => {
    const t = tab({ group: "g0" });
    const groups = Array.from({ length: 8 }, (_, i) => ({ id: `g${i}`, name: `Group ${i}` }));
    const actions = tabActions(t, { tabs: [t], groups, activeId: null, rev: 0 } as never, undefined, true, undefined, 5, false);
    expect(actions.length).toBeLessThanOrEqual(MAX_ACTIONS);
    expect(actions.at(-1)?.id).toBe("close");
    expect(siteRows(actions)).toHaveLength(1);
  });

  it("rebuilds a tab's entry when its site rule flips", () => {
    const t = tab();
    const s = state(t);
    const rowOf = (siteMuted: boolean) => siteRows(buildEntries(s, { now: 1, siteMuted: () => siteMuted }).flatMap((e) => e.actions ?? [])).map((a) => a.id);
    expect(rowOf(false)).toEqual(["muteSite"]);
    expect(rowOf(true)).toEqual(["unmuteSite"]);
    expect(rowOf(false)).toEqual(["muteSite"]);
  });
});

describe("planning the row", () => {
  const env = { now: 1, uid: () => "x" };
  it("turns 'muteSite' and 'unmuteSite' into one muteSite effect", () => {
    const t = tab();
    expect(planAction(state(t), t, "muteSite", env).effects).toEqual([{ kind: "muteSite", id: "t1", on: true }]);
    expect(planAction(state(t), t, "unmuteSite", env).effects).toEqual([{ kind: "muteSite", id: "t1", on: false }]);
    expect(planAction(state(t), t, "muteSite", env).actions).toEqual([]);
  });

  it("refuses with a plain sentence on a private tab, an agent tab and a page that is not on the web", () => {
    const refusal = (extra: Record<string, unknown>) => {
      const t = tab(extra);
      try { planAction(state(t), t, "muteSite", env); } catch (e) { return e; }
      return undefined;
    };
    for (const [extra, message] of [
      [{ private: true }, "Private tabs can't mute a site."],
      [{ agent: true }, "The agent's tabs can't mute a site."],
      [{ url: "about:blank" }, "This page isn't on a site that can be muted."],
    ] as const) {
      const e = refusal(extra);
      expect(e).toBeInstanceOf(CommandError);
      expect(e).toMatchObject({ code: "conflict", message });
    }
  });
});

describe("the rule store", () => {
  it("writes the rule and mutes every ordinary tab on the site, leaving other sites and private or agent tabs alone", async () => {
    await open("a", "https://docs.example/guide");
    await open("b", "https://docs.example/api?x=1");
    await open("c", "https://other.example/");
    await open("p", "https://docs.example/secret", { private: true });
    await open("g", "https://docs.example/agent", { agent: true });
    expect(await M.setSiteMute("a", true)).toEqual({ site: "docs.example" });
    expect(rules()).toEqual({ "docs.example": true });
    expect(["a", "b", "c", "p", "g"].map(mutedOf)).toEqual([true, true, undefined, undefined, undefined]);
    expect(M.siteMutes.value).toEqual({ "docs.example": true });
  });

  it("does nothing for a private tab: no rule, no change, null back", async () => {
    await open("p", "https://docs.example/secret", { private: true });
    await open("a", "https://docs.example/guide");
    expect(await M.setSiteMute("p", true)).toBeNull();
    expect(compareExchange).not.toHaveBeenCalled();
    expect(rules()).toBeUndefined();
    expect([mutedOf("p"), mutedOf("a")]).toEqual([undefined, undefined]);
  });

  it("removes the rule and sets muted:false on the site's tabs, not leaving a tab muted on another site", async () => {
    await open("a", "https://docs.example/guide");
    await open("b", "https://docs.example/api");
    await open("c", "https://other.example/");
    await M.setSiteMute("a", true);
    await S.dispatch({ type: "update", id: "c", patch: { muted: true } });
    expect(await M.setSiteMute("a", false)).toEqual({ site: "docs.example" });
    expect(rules()).toEqual({});
    expect(["a", "b", "c"].map(mutedOf)).toEqual([false, false, true]);
  });

  it("merges a change another view made meanwhile instead of overwriting it", async () => {
    await open("a", "https://docs.example/guide");
    afterRead = () => { store.set(scoped(KEY), { "other.example": true }); };
    await M.setSiteMute("a", true);
    expect(rules()).toEqual({ "other.example": true, "docs.example": true });
    expect(compareExchange.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it("tells the person plainly when the rule could not be kept, and leaves the tabs alone", async () => {
    await open("a", "https://docs.example/guide");
    compareExchange.mockRejectedValueOnce(new Error("host unavailable"));
    await expect(M.setSiteMute("a", true)).rejects.toThrow("Couldn't keep that for this site.");
    expect(mutedOf("a")).toBeUndefined();
  });

  it("loadSiteMutes tolerates a failing read and a corrupt stored value", async () => {
    failRead = true;
    await expect(M.loadSiteMutes()).resolves.toBeUndefined();
    expect(M.siteMutes.value).toEqual({});
    failRead = false;
    store.set(scoped(KEY), { "docs.example": true, "x": "yes", "not a host": true });
    await M.loadSiteMutes();
    expect(M.siteMutes.value).toEqual({ "docs.example": true });
    store.set(scoped(KEY), "corrupt");
    await M.loadSiteMutes();
    expect(M.siteMutes.value).toEqual({});
  });
});

it("remembers a site mute on HTTP's explicit port 443 without muting the unported site", async () => {
  const host = "docs.example";
  await open("ported", `http://${host}:443/guide`);
  await open("plain", `https://${host}/guide`);
  await expect(M.setSiteMute("ported", true)).resolves.toEqual({ site: `${host}:443` });
  expect(rules()).toEqual({ [`${host}:443`]: true });

  await start();
  await open("returns", `http://${host}:443/other`);
  expect(mutedOf("returns")).toBe(true);
  expect(mutedOf("plain")).not.toBe(true);

  await M.setSiteMute("plain", true);
  expect(rules()).toEqual({ [`${host}:443`]: true, [host]: true });
  await M.setSiteMute("ported", false);
  expect(rules()).toEqual({ [host]: true });
  expect(mutedOf("returns")).toBe(false);
  expect(mutedOf("plain")).toBe(true);
});

describe("the watcher", () => {
  it("mutes a tab opened onto a muted site, and not one opened elsewhere", async () => {
    store.set(scoped(KEY), { "docs.example": true });
    await start();
    await open("a", "https://docs.example/guide");
    await open("b", "https://other.example/");
    expect([mutedOf("a"), mutedOf("b")]).toEqual([true, undefined]);
  });

  it("mutes a tab that navigates onto a muted site; a private tab and an agent tab doing the same are not muted", async () => {
    store.set(scoped(KEY), { "docs.example": true });
    await open("a", "https://start.example/");
    await open("p", "https://start.example/p", { private: true });
    await open("g", "https://start.example/g", { agent: true });
    await start();
    for (const id of ["a", "p", "g"]) await go(id, "https://docs.example/page");
    expect([mutedOf("a"), mutedOf("p"), mutedOf("g")]).toEqual([true, undefined, undefined]);
  });

  it("leaves a tab the person unmuted alone until it moves to another site", async () => {
    store.set(scoped(KEY), { "docs.example": true });
    await start();
    await open("a", "https://docs.example/guide");
    expect(mutedOf("a")).toBe(true);
    await S.dispatch({ type: "update", id: "a", patch: { muted: false } });
    await go("a", "https://docs.example/other-page");
    expect(mutedOf("a")).toBe(false);
    await go("a", "https://elsewhere.example/");
    await S.dispatch({ type: "update", id: "a", patch: { muted: false } });
    await go("a", "https://docs.example/back");
    expect(mutedOf("a")).toBe(true);
  });

  it("does not change tabs that are already open when it starts", async () => {
    store.set(scoped(KEY), { "docs.example": true });
    await open("a", "https://docs.example/guide");
    await start();
    expect(mutedOf("a")).toBeUndefined();
  });

  it("does not mute a tab that appears with an old opening time (restored, not just opened)", async () => {
    store.set(scoped(KEY), { "docs.example": true });
    await start();
    await open("old", "https://docs.example/old", { now: Date.now() - 10 * 60_000 });
    await open("new", "https://docs.example/new");
    expect([mutedOf("old"), mutedOf("new")]).toEqual([undefined, true]);
  });

  it("dispatches nothing when nothing changed", async () => {
    store.set(scoped(KEY), { "docs.example": true });
    await open("a", "https://docs.example/guide");
    await start();
    const before = S.tabs.value;
    M.siteMutes.value = { ...M.siteMutes.value };
    await tick();
    expect(S.tabs.value).toBe(before);
  });

  it("two watchers on one tab end with one muted tab", async () => {
    store.set(scoped(KEY), { "docs.example": true });
    const stopFirst = M.startSiteMute();
    const stopSecond = M.startSiteMute();
    stop = () => { stopFirst(); stopSecond(); };
    await tick();
    await open("a", "https://docs.example/guide");
    expect(mutedOf("a")).toBe(true);
    expect(S.tabs.value.tabs).toHaveLength(1);
  });

  it("stops: a tab opened afterwards is not muted and a later context event does nothing", async () => {
    store.set(scoped(KEY), { "docs.example": true });
    await start();
    stop();
    expect(contextHandlers.size).toBe(0);
    await open("a", "https://docs.example/guide");
    expect(mutedOf("a")).toBeUndefined();
    switchTo("w2");
    await tick();
    expect(M.siteMutes.value).toEqual({ "docs.example": true });
  });
});

it.each([true, false])("keeps the newer saved site mute choice over an older startup read (mute=%s)", async on => {
  const url = "http://docs.example:443/";
  await open("request", url, { muted: !on });
  const previous = { "other.example": true, ...(!on ? { "docs.example:443": true } : {}) };
  const expected = { "other.example": true, ...(on ? { "docs.example:443": true } : {}) };
  store.set(scoped(KEY), previous);
  let finish!: (value: unknown) => void;
  const pending = new Promise<unknown>(resolve => { finish = resolve; });
  const read = vi.spyOn(mini.kv, "get").mockReturnValueOnce(pending);
  try {
    stop = M.startSiteMute();
    await M.setSiteMute("request", on);
    expect(mutedOf("request")).toBe(on);
    expect(rules()).toEqual(expected);
    finish(previous);
    await tick();
    await open("returns", `${url}next`);
    expect(Boolean(mutedOf("returns"))).toBe(on);
    expect(M.siteMutes.peek()).toEqual(expected);

    const peer = { ...expected, "new.example": true };
    store.set(scoped(KEY), peer);
    await M.loadSiteMutes();
    expect(M.siteMutes.peek()).toEqual(peer);
    await open("unported", "https://docs.example/normal");
    expect(mutedOf("unported")).toBeUndefined();
  } finally { finish(previous); read.mockRestore(); }
});

it("applies confirmed site mute only to tabs opened while the initial rules are loading", async () => {
  const rules = { "docs.example": true };
  store.set(scoped(KEY), rules);
  await open("already-open", "https://docs.example/existing");
  let finish!: (value: unknown) => void;
  const waiting = new Promise<unknown>(resolve => { finish = resolve; });
  const read = vi.spyOn(mini.kv, "get").mockReturnValueOnce(waiting);
  try {
    stop = M.startSiteMute();
    await open("arrives", "https://docs.example/new");
    await open("restored", "https://docs.example/restored", { now: Date.now() - 60_000 });
    await open("other", "https://other.example/new");
    expect(mutedOf("arrives")).toBeUndefined();

    finish(rules);
    await tick();
    expect(mutedOf("arrives")).toBe(true);
    expect(mutedOf("already-open")).toBeUndefined();
    expect(mutedOf("restored")).toBeUndefined();
    expect(mutedOf("other")).toBeUndefined();
    expect(M.siteMutes.peek()).toEqual(rules);
  } finally { finish(rules); read.mockRestore(); }
});

describe("workspaces", () => {
  it("never applies one workspace's rules to another's tabs; the new workspace's own rules apply only to tabs that arrive later", async () => {
    store.set(`w1|${KEY}`, { "docs.example": true });
    store.set(`w2|${KEY}`, { "news.example": true });
    await start();
    // The other workspace's tabs: one on the old workspace's muted site, one on its own muted site.
    switchTo("w2");
    S.tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 } as never;
    await tick();
    expect(M.siteMutes.value).toEqual({ "news.example": true });
    await open("x", "https://docs.example/guide");
    await open("y", "https://news.example/today");
    expect([mutedOf("x"), mutedOf("y")]).toEqual([undefined, true]);
  });

  it("does not mute the new workspace's existing tabs", async () => {
    store.set(`w2|${KEY}`, { "news.example": true });
    await start();
    workspace = "w2";
    await open("y", "https://news.example/today", { now: Date.now() });
    // The tab is in place before the switch is reported, as after a restore.
    expect(mutedOf("y")).toBeUndefined();
    for (const fn of [...contextHandlers]) fn();
    await tick();
    expect(mutedOf("y")).toBeUndefined();
  });

  it("writes and dispatches nothing when the workspace switches while setSiteMute waits", async () => {
    await open("a", "https://docs.example/guide");
    afterRead = () => { workspace = "w2"; };
    await expect(M.setSiteMute("a", true)).rejects.toThrow("The tabs workspace changed.");
    expect(rules("w1")).toBeUndefined();
    expect(rules("w2")).toBeUndefined();
    expect(mutedOf("a")).toBeUndefined();
  });

  it("a load that resolves after a switch leaves the new workspace's rules alone", async () => {
    store.set(`w1|${KEY}`, { "docs.example": true });
    store.set(`w2|${KEY}`, {});
    afterRead = () => { workspace = "w2"; };
    await M.loadSiteMutes();
    expect(M.siteMutes.value).toEqual({});
  });
});

describe("the rule reaches the page", () => {
  const pages = { a: { wvId: "wv1", loading: false }, b: { wvId: "wv2", loading: false }, p: { wvId: "wv3", loading: false } } as never;
  it("mutes the site's pages with true and never a private tab's page", async () => {
    await open("a", "https://docs.example/guide");
    await open("b", "https://docs.example/api");
    await open("p", "https://docs.example/secret", { private: true });
    await M.setSiteMute("a", true);
    A.syncPageAudio(pages, S.tabs.peek().tabs);
    await tick();
    expect(setMuted).toHaveBeenCalledWith("wv1", true, expect.any(String));
    expect(setMuted).toHaveBeenCalledWith("wv2", true, expect.any(String));
    expect(setMuted.mock.calls.map((c) => c[0])).not.toContain("wv3");
  });

  it("sends muted:false on unmute, not nothing", async () => {
    await open("a", "https://docs.example/guide");
    await M.setSiteMute("a", true);
    A.syncPageAudio(pages, S.tabs.peek().tabs);
    await tick();
    setMuted.mockClear();
    await M.setSiteMute("a", false);
    A.syncPageAudio(pages, S.tabs.peek().tabs);
    await tick();
    expect(setMuted).toHaveBeenCalledWith("wv1", false, expect.any(String));
  });
});

describe("a tab save the host refuses", () => {
  it("still mutes the tab that arrived on a muted site, and its page: the change is made before it is saved", async () => {
    store.set(scoped(KEY), { "docs.example": true });
    await start();
    failTabWrites = true;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await open("a", "https://docs.example/guide");
      await tick();
      expect(warn).toHaveBeenCalledWith("tabs not saved", expect.anything());
      expect(mutedOf("a")).toBe(true);
      A.syncPageAudio({ a: { wvId: "wv1", loading: false } } as never, S.tabs.peek().tabs);
      await tick();
      expect(setMuted).toHaveBeenCalledWith("wv1", true, expect.any(String));
    } finally { warn.mockRestore(); }
  });
});

describe("the sidebar's use of site mute", () => {
  const cmd = (name: string, args: unknown) => {
    const handler = handlers.get(name);
    if (!handler) throw new Error(`No handler for ${name}`);
    return handler(args);
  };
  const ids = (actions: { id: string }[] | undefined) => (actions ?? []).map((a) => a.id);
  /** The menu the sidebar would publish for a tab right now. */
  const rowIds = (id: string) => ids(B.currentEntries().find((e) => e.id === id)?.actions);
  /** The menu last sent to the host for a tab. */
  const sentIds = (id: string) => {
    const sent = cap.mock.calls
      .filter((c) => c[0] === "shell.sidebar")
      .flatMap((c) => ((c[2] as { entries?: { id: string; actions?: { id: string }[] }[] }).entries ?? []))
      .filter((e) => e.id === id);
    return ids(sent.at(-1)?.actions);
  };
  // Changes the live tab when the planner reads its address (after the planner's own private check): the "changed since it was
  // planned" case the effect checks again.
  const changeAfterPlanning = (id: string, change: Record<string, unknown>) => {
    const live = S.tabs.value.tabs.find((t) => t.id === id) as unknown as Record<string, unknown>;
    const url = live.url;
    Object.defineProperty(live, "url", {
      configurable: true,
      get() {
        if (!new Error().stack?.includes("planAction")) return url;
        Object.defineProperty(live, "url", { value: url, writable: true, configurable: true });
        Object.assign(live, change);
        return url;
      },
    });
  };
  beforeEach(() => {
    toast.mockClear(); toastError.mockClear(); cap.mockClear(); handlers.clear();
    B.resetPublished();
    B.registerSidebarCommands();
  });

  it("puts 'Mute this site' on an ordinary web tab, 'Unmute this site' once its site has a rule, and neither on a private, agent or non-web tab", async () => {
    await open("a", "https://docs.example/guide");
    await open("p", "https://docs.example/secret", { private: true });
    await open("g", "https://docs.example/agent", { agent: true });
    await open("n", "about:blank");
    expect(rowIds("a")).toContain("muteSite");
    expect(rowIds("a")).not.toContain("unmuteSite");
    M.siteMutes.value = { "docs.example": true };
    expect(rowIds("a")).toContain("unmuteSite");
    expect(rowIds("a")).not.toContain("muteSite");
    expect(B.currentEntries().find((e) => e.id === "a")?.actions?.find((x) => x.id === "unmuteSite")?.label).toBe("Unmute this site");
    for (const id of ["p", "g", "n"]) {
      expect(B.currentEntries().some((e) => e.id === id)).toBe(true);
      expect(rowIds(id)).not.toContain("muteSite");
      expect(rowIds(id)).not.toContain("unmuteSite");
    }
  });

  it("publishes the new row when a rule is set or cleared, without any other change to the tab", async () => {
    await open("a", "https://docs.example/guide");
    const off = B.startSidebarPublisher();
    try {
      await vi.waitFor(() => expect(sentIds("a")).toContain("muteSite"));
      M.siteMutes.value = { "docs.example": true };
      await vi.waitFor(() => expect(sentIds("a")).toContain("unmuteSite"));
      expect(sentIds("a")).not.toContain("muteSite");
      M.siteMutes.value = {};
      await vi.waitFor(() => expect(sentIds("a")).toContain("muteSite"));
      expect(sentIds("a")).not.toContain("unmuteSite");
    } finally { off(); }
  });

  it("keeps the rule and says '<site> is muted.' and '<site> is unmuted.'", async () => {
    await open("a", "https://docs.example/guide");
    await cmd("sidebar.action", { id: "a", action: "muteSite" });
    expect(toast).toHaveBeenCalledWith("docs.example is muted.");
    expect(rules()).toEqual({ "docs.example": true });
    expect(mutedOf("a")).toBe(true);
    await cmd("sidebar.action", { id: "a", action: "unmuteSite" });
    expect(toast).toHaveBeenCalledWith("docs.example is unmuted.");
    expect(rules()).toEqual({});
    expect(mutedOf("a")).toBe(false);
    expect(toastError).not.toHaveBeenCalled();
  });

  it("says plainly that a tab that stopped taking a site rule after it was planned can't be muted by site", async () => {
    await open("a", "https://docs.example/guide");
    changeAfterPlanning("a", { private: true });
    await cmd("sidebar.action", { id: "a", action: "muteSite" });
    expect(toastError).toHaveBeenCalledWith("This page can't be muted by site.");
    expect(toast).not.toHaveBeenCalled();
    expect(rules()).toBeUndefined();
  });

  it("says plainly when the rule could not be kept, and when the workspace changed meanwhile", async () => {
    await open("a", "https://docs.example/guide");
    compareExchange.mockRejectedValueOnce(new Error("host unavailable"));
    await cmd("sidebar.action", { id: "a", action: "muteSite" });
    expect(toastError).toHaveBeenLastCalledWith("Couldn't keep that for this site.");
    expect(toast).not.toHaveBeenCalled();
    expect(mutedOf("a")).toBeUndefined();
    afterRead = () => { workspace = "w2"; };
    await cmd("sidebar.action", { id: "a", action: "muteSite" });
    expect(toastError).toHaveBeenLastCalledWith("The tabs workspace changed.");
    expect(toast).not.toHaveBeenCalled();
    expect(mutedOf("a")).toBeUndefined();
  });

  it("refuses the row on a private tab with a plain sentence and keeps no rule", async () => {
    await open("p", "https://docs.example/secret", { private: true });
    await expect(cmd("sidebar.action", { id: "p", action: "muteSite" })).rejects.toThrow("Private tabs can't mute a site.");
    expect(rules()).toBeUndefined();
    expect(mutedOf("p")).toBeUndefined();
  });
});

it("a site muted or unmuted in another window counts here too, for the tabs that open next", async () => {
  await start();
  await open("x", "https://video.example/1");
  await M.setSiteMute("x", true);
  elsewhere({});
  await tick();
  await open("y", "https://video.example/2");
  expect(mutedOf("y")).toBeFalsy();
  elsewhere(M.withSiteMute({}, "https://radio.example/", true));
  await tick();
  await open("z", "https://radio.example/");
  expect(mutedOf("z")).toBe(true);
});
