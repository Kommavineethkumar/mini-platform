// What links to this page (Labs), the live half: when apps are asked, what is kept when one does not answer, what is forgotten, and
// that no call ever says which page is open.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PageLinksIndex } from "./core/pageLinks";
import type { TabsState } from "./core/types";

const fx = vi.hoisted(() => ({
  calls: [] as unknown[][],
  answer: null as unknown,
  context: { account: "acct", workspace: "local:a", project: undefined as string | undefined },
  listeners: new Map<string, (v?: unknown) => void>(),
}));
vi.mock("./mini", async (orig) => ({
  ...(await orig<typeof import("./mini")>()),
  standalone: false,
  mini: new Proxy({
    app: { id: "dev.mini.browser" },
    get context() { return fx.context; },
    on: (name: string, fn: (v?: unknown) => void) => { fx.listeners.set(name, fn); return () => fx.listeners.delete(name); },
    cap: async (...args: unknown[]) => { fx.calls.push(args); return { actions: [{ appId: "dev.mini.notes", appName: "Notes", id: "notes.page.links.v1", sideEffect: "none", handler: "worker" }] }; },
    invoke: async (...args: unknown[]) => { fx.calls.push(args); return { status: "ok", output: fx.answer }; },
    ui: { openView: (...args: unknown[]) => { fx.calls.push(args); }, toastError: () => {} },
    kv: { get: async () => undefined, set: async (...args: unknown[]) => { fx.calls.push(args); } },
  }, {}),
}));

const { AT_ONCE, ASK_MS, FIRST_LOOK_MS, RETURN_MS, TAB_MS, createPageLinks, openPageLink, pageLinksFor, pageLinksIndex, startPageLinks } = await import("./pageLinks");
const { settings, tabs } = await import("./state");
const { visible } = await import("./pages");

const URL_A = "https://example.com/a";
const thing = (id: string, page = URL_A) => ({ id, title: `Thing ${id}`, open: { view: "main", params: { id } }, pages: [page] });
const ok = (...items: unknown[]) => ({ status: "ok", output: { items } });
const action = (name: string) => ({ appId: `dev.mini.${name}`, appName: name, id: `${name}.page.links.v1`, sideEffect: "none", handler: "worker" });
const settle = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };

function rig(apps: string[] = ["notes"]) {
  const state = { on: true, shown: true, open: true, context: "a", now: 1_000_000 };
  const timers = new Set<{ at: number; fn: () => void }>();
  let index: PageLinksIndex | null = null;
  const catalog = vi.fn(async (): Promise<unknown> => ({ actions: apps.map(action) }));
  const ask = vi.fn(async (_action: string): Promise<unknown> => ok(thing("one")));
  const links = createPageLinks({
    self: "dev.mini.browser", on: () => state.on, shown: () => state.shown, hasOpenTab: () => state.open, context: () => state.context,
    catalog, ask, now: () => state.now,
    after: (ms, fn) => { const t = { at: state.now + ms, fn }; timers.add(t); return () => { timers.delete(t); }; },
    publish: (i) => { index = i; },
  });
  const pass = async (ms: number) => {
    state.now += ms;
    for (const t of [...timers]) if (t.at <= state.now && timers.delete(t)) t.fn();
    await settle();
  };
  /** Up, on screen and through the first look. */
  const begin = async () => { links.changed(); await pass(FIRST_LOOK_MS); };
  const found = () => [...(index ?? new Map<string, { from: { appName: string }; item: { id: string } }[]>()).values()].flat().map((n) => `${n.from.appName}:${n.item.id}`).sort();
  return { state, links, catalog, ask, pass, begin, found, timers, known: () => index !== null };
}

describe("page links: when apps are asked", () => {
  it("waits a moment after the Browser is up, then asks each app once", async () => {
    const r = rig(["board", "notes"]);
    r.links.changed(); r.links.tabInFront();
    await r.pass(FIRST_LOOK_MS - 1);
    expect(r.catalog).not.toHaveBeenCalled();
    await r.pass(1);
    expect(r.ask.mock.calls).toEqual([["board.page.links.v1"], ["notes.page.links.v1"]]);
    expect(r.found()).toEqual(["board:one", "notes:one"]);
    expect(r.timers.size).toBe(0); // nothing is left running
  });
  it("never looks while hidden: the wait starts again when it shows", async () => {
    const r = rig();
    r.links.changed();
    await r.pass(1_000);
    r.state.shown = false; r.links.changed();
    await r.pass(60_000);
    expect(r.catalog).not.toHaveBeenCalled();
    r.state.shown = true; r.links.changed();
    await r.pass(FIRST_LOOK_MS - 1);
    expect(r.catalog).not.toHaveBeenCalled();
    await r.pass(1);
    expect(r.catalog).toHaveBeenCalledOnce();
    r.state.shown = false; r.links.changed(); r.links.tabInFront();
    await r.pass(TAB_MS * 2);
    expect(r.catalog).toHaveBeenCalledOnce();
  });
  it("looks again on return after 30 seconds, and on another tab after 2 minutes", async () => {
    const r = rig();
    await r.begin();
    const back = () => { r.state.shown = false; r.links.changed(); r.state.shown = true; r.links.changed(); };
    await r.pass(RETURN_MS - 1); back(); await settle();
    expect(r.catalog).toHaveBeenCalledTimes(1);
    await r.pass(1); back(); await settle();
    expect(r.catalog).toHaveBeenCalledTimes(2);
    await r.pass(TAB_MS - 1); r.links.tabInFront(); await settle();
    expect(r.catalog).toHaveBeenCalledTimes(2);
    await r.pass(1); r.links.tabInFront(); await settle();
    expect(r.catalog).toHaveBeenCalledTimes(3);
  });
  it("looks again once after a thing was opened from the list and the person came back", async () => {
    const r = rig();
    await r.begin();
    r.links.back(); await settle();
    expect(r.catalog).toHaveBeenCalledTimes(1);
    r.links.opened(); r.links.back(); await settle();
    r.links.back(); await settle();
    expect(r.catalog).toHaveBeenCalledTimes(2);
  });
  it("asks no app while every open tab is private, and looks when one that is not comes to the front", async () => {
    const r = rig();
    r.state.open = false;
    await r.begin();
    expect(r.catalog).not.toHaveBeenCalled();
    r.state.open = true; r.links.tabInFront(); await settle();
    expect(r.found()).toEqual(["notes:one"]);
  });
  it("runs one look at a time and at most four calls at once", async () => {
    const r = rig(["a", "b", "c", "d", "e", "f"]);
    let now = 0, most = 0;
    const done: (() => void)[] = [];
    r.ask.mockImplementation(() => { most = Math.max(most, ++now); return new Promise((res) => done.push(() => { now--; res(ok(thing("one"))); })); });
    await r.begin();
    r.links.opened(); r.links.back(); r.links.tabInFront(); await settle();
    expect(r.catalog).toHaveBeenCalledOnce();
    expect(done).toHaveLength(AT_ONCE);
    while (done.length) { done.shift()?.(); await settle(); }
    expect(most).toBe(AT_ONCE);
    expect(r.found()).toHaveLength(6);
  });
  it("asks nothing with the switch off, and forgets at once when it goes off", async () => {
    const r = rig();
    r.state.on = false;
    await r.begin();
    expect(r.catalog).not.toHaveBeenCalled();
    r.state.on = true; await r.begin();
    expect(r.known()).toBe(true);
    r.state.on = false; r.links.changed();
    expect(r.known()).toBe(false);
  });
});

describe("page links: an app that does not answer", () => {
  const again = async (r: ReturnType<typeof rig>) => { await r.pass(TAB_MS); r.links.tabInFront(); await settle(); };
  it("keeps what it said last when the reason passes: an error, or no answer in time", async () => {
    const r = rig();
    await r.begin();
    r.ask.mockRejectedValueOnce(Object.assign(new Error("no"), { code: "network_error" }));
    await again(r);
    expect(r.found()).toEqual(["notes:one"]);
    let late: (v: unknown) => void = () => {};
    r.ask.mockReturnValueOnce(new Promise((res) => { late = res; }));
    await again(r);
    await r.pass(ASK_MS);
    late(ok(thing("late"))); await settle();
    expect(r.found()).toEqual(["notes:one"]);
    r.catalog.mockRejectedValueOnce(Object.assign(new Error("no"), { code: "timeout" }));
    await again(r);
    expect(r.found()).toEqual(["notes:one"]);
    await again(r);
    expect(r.ask).toHaveBeenCalledTimes(4);
  });
  it("drops an app that is gone, refuses or answers nonsense, and asks a refusing one again another time", async () => {
    for (const said of [
      async () => { throw Object.assign(new Error("gone"), { code: "not_found" }); },
      async () => ({ status: "denied", error: { code: "denied_by_rule" } }),
      async () => ({ status: "ok", output: { items: 3 } }),
      async () => null,
    ]) {
      const r = rig();
      await r.begin();
      r.ask.mockImplementationOnce(said);
      await again(r);
      expect(r.found()).toEqual([]);
      await again(r);
      expect(r.found()).toEqual(["notes:one"]);
    }
    const r = rig();
    await r.begin();
    r.catalog.mockResolvedValueOnce({ actions: [] });
    await again(r);
    expect(r.found()).toEqual([]);
  });
  it("leaves alone for good an app whose rule says ask, and still asks the others", async () => {
    const r = rig(["board", "notes"]);
    r.ask.mockImplementation(async (a) => (a === "board.page.links.v1" ? { status: "pending", request: { id: "req_1" } } : ok(thing("one"))));
    await r.begin();
    await again(r); await again(r);
    r.state.context = "b"; r.links.contextChanged(); await settle();
    expect(r.ask.mock.calls.filter(([a]) => a === "board.page.links.v1")).toHaveLength(1);
    expect(r.found()).toEqual(["notes:one"]);
  });
  it("stops asking when the Browser is hidden halfway, keeps what was known, and looks again on return", async () => {
    const r = rig(["a", "b", "c", "d", "e"]);
    await r.begin();
    r.ask.mockClear();
    const done: (() => void)[] = [];
    r.ask.mockImplementation(() => new Promise((res) => done.push(() => res(ok(thing("two"))))));
    await again(r);
    r.state.shown = false; r.links.changed();
    for (const d of done.splice(0)) d();
    await settle();
    expect(r.ask).toHaveBeenCalledTimes(AT_ONCE);
    expect(r.found()).toEqual(["a:two", "b:two", "c:two", "d:two", "e:one"]);
    r.state.shown = true; r.links.changed(); await settle();
    expect(r.catalog).toHaveBeenCalledTimes(3);
  });
});

describe("page links: another account, workspace or project", () => {
  it("forgets at once, drops an answer that belongs to the one before, and looks here", async () => {
    const r = rig();
    await r.begin();
    let old: (v: unknown) => void = () => {};
    r.ask.mockReturnValueOnce(new Promise((res) => { old = res; }));
    await r.pass(TAB_MS); r.links.tabInFront(); await settle();
    r.ask.mockResolvedValueOnce(ok(thing("here")));
    r.state.context = "b"; r.links.contextChanged();
    expect(r.known()).toBe(false);
    await settle();
    old(ok(thing("there"))); await settle();
    expect(r.found()).toEqual(["notes:here"]);
  });
  it("does nothing when the context said again is the same one", async () => {
    const r = rig();
    await r.begin();
    r.links.contextChanged(); await settle();
    expect(r.known()).toBe(true);
    expect(r.catalog).toHaveBeenCalledOnce();
  });
});

describe("page links: this Browser", () => {
  const TITLE = "Quarterly secret plan";
  const tab = (over: object = {}) => ({ id: "t1", url: `${URL_A}?token=s3cret`, title: TITLE, pinned: false, private: false, agent: false, lastActive: 1, ...over });
  const show = (...list: ReturnType<typeof tab>[]) => { tabs.value = { tabs: list, groups: [], activeId: list[0]?.id ?? null, rev: 1 } as TabsState; };
  let stop = () => {};
  beforeEach(() => {
    vi.useFakeTimers();
    fx.calls.length = 0; fx.answer = { items: [thing("n1")] };
    visible.value = true;
    settings.value = { ...settings.peek(), labsPageLinks: true };
  });
  afterEach(() => { stop(); vi.useRealTimers(); settings.value = { ...settings.peek(), labsPageLinks: false }; fx.context = { account: "acct", workspace: "local:a", project: undefined }; show(); });

  it("never puts the page's address or title in a call, whatever the person does", async () => {
    show(tab());
    stop = startPageLinks();
    await vi.advanceTimersByTimeAsync(FIRST_LOOK_MS);
    const groups = pageLinksFor(tab());
    expect(groups?.map((g) => g.items.map((i) => i.id))).toEqual([["n1"]]);
    const first = groups?.[0], item = first?.items[0];
    if (!first || !item) throw new Error("nothing found");
    openPageLink(first.appId, item);
    dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(TAB_MS);
    show(tab({ id: "t2", url: "https://other.example/private-path", title: "Other title" }), tab());
    await vi.advanceTimersByTimeAsync(10);
    visible.value = false; await vi.advanceTimersByTimeAsync(RETURN_MS); visible.value = true;
    await vi.advanceTimersByTimeAsync(10);
    fx.context = { ...fx.context, workspace: "local:b" }; fx.listeners.get("context")?.();
    await vi.advanceTimersByTimeAsync(10);
    // Five looks (first, back, another tab, on screen again, another workspace), each the catalogue and one app, and one view opened.
    expect(fx.calls).toHaveLength(11);
    expect(new Set(fx.calls.map((c) => JSON.stringify(c)))).toEqual(new Set([
      JSON.stringify(["actions.invoke", "list", {}]),
      JSON.stringify(["notes.page.links.v1", {}, { waitMs: 0 }]),
      JSON.stringify([{ app: "dev.mini.notes", view: "main", slot: "pane", params: { id: "n1" } }]),
    ]));
    const said = JSON.stringify(fx.calls);
    for (const word of ["example.com", "other.example", "s3cret", TITLE, "Other title"]) expect(said).not.toContain(word);
  });
  it("shows nothing for a private tab, the Agent's tab or a page that is not on the web, and does not read a private address", async () => {
    show(tab());
    stop = startPageLinks();
    await vi.advanceTimersByTimeAsync(FIRST_LOOK_MS);
    expect(pageLinksFor(tab())).not.toBeNull();
    expect(pageLinksFor({ private: true, get url(): string { throw new Error("read"); } })).toBeNull();
    expect(pageLinksFor(tab({ agent: true }))).toBeNull();
    expect(pageLinksFor(tab({ url: "mini://newtab" }))).toBeNull();
    expect(pageLinksFor(tab({ url: "https://example.com/b" }))).toBeNull();
    expect(pageLinksFor(null)).toBeNull();
  });
  it("asks nothing with only private tabs open, or with the switch off", async () => {
    show(tab({ private: true }));
    stop = startPageLinks();
    await vi.advanceTimersByTimeAsync(FIRST_LOOK_MS * 2);
    expect(fx.calls).toEqual([]);
    stop();
    settings.value = { ...settings.peek(), labsPageLinks: false };
    show(tab());
    stop = startPageLinks();
    await vi.advanceTimersByTimeAsync(TAB_MS);
    expect(fx.calls).toEqual([]);
  });
  it("forgets when it stops", async () => {
    show(tab());
    stop = startPageLinks();
    await vi.advanceTimersByTimeAsync(FIRST_LOOK_MS);
    expect(pageLinksIndex.value).not.toBeNull();
    stop();
    expect(pageLinksIndex.value).toBeNull();
  });
});
