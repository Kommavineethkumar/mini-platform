import { effect } from "@preact/signals";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_SAVED_TABS_BYTES } from "./core/tabs";
import { KV, type Tab, type TabsState } from "./core/types";
import { asHostRead } from "./test-support/hostJson";

const storage = new Map<string, unknown>();
let beforeWrite: ((view: string, key: string) => Promise<void>) | undefined;
const listeners = new Map<string, (payload: unknown) => void>();
let failGet = false;
let failSet = false;
let setCalls: string[] = [];

type Value = { present: false } | { present: true; value: unknown };
const serialize = (value: unknown) => JSON.stringify(asHostRead(value));

/** The host keeps at most 1 MB under one key (crates/mini-caps/src/kv.rs). */
const fits = (value: unknown) => {
  if (new TextEncoder().encode(JSON.stringify(value) ?? "").length > MAX_SAVED_TABS_BYTES) throw Object.assign(new Error("value is larger than 1 MB"), { code: "invalid_input" });
};

/** Isolated copies of the state module, as in two view documents sharing one app KV. */
async function frame(view: string, cas = true) {
  vi.resetModules();
  vi.doMock("./mini", () => ({
    viewInstance: () => view,
    viewParams: () => ({}),
    standalone: false,
    ready: async () => ({ settings: {} }),
    mini: {
      app: { id: "dev.mini.browser" },
      context: { workspace: "desk" },
      on: (name: string, fn: (payload: unknown) => void) => { listeners.set(`${view}:${name}`, fn); return () => {}; },
      kv: {
        get: async (key: string) => {
          if (failGet) throw new Error("storage unavailable");
          return asHostRead(structuredClone(storage.get(key)));
        },
        set: async (key: string, value: unknown) => {
          setCalls.push(key);
          if (failSet) throw new Error("storage unavailable");
          await beforeWrite?.(view, key);
          fits(value);
          storage.set(key, structuredClone(value));
        },
        delete: async (key: string) => { storage.delete(key); },
        list: async (prefix = "") => [...storage.keys()].filter((k) => k.startsWith(prefix)).sort(),
      },
      cap: async (cap: string, op: string, { key, expected, replacement }: { key: string; expected: Value; replacement: Value }) => {
        expect([cap, op]).toEqual(["storage.kv", "compareExchange"]);
        if (!cas) throw Object.assign(new Error("storage.kv has no operation `compareExchange`"), { code: "invalid_input" });
        await beforeWrite?.(view, key);
        if (serialize(storage.get(key)) !== serialize(expected.present ? expected.value : undefined)) return { swapped: false };
        if (replacement.present) fits(replacement.value);
        if (replacement.present) storage.set(key, structuredClone(replacement.value));
        else storage.delete(key);
        return { swapped: true };
      },
    },
  }));
  return import("./state");
}

type View = Awaited<ReturnType<typeof frame>>;
const ids = (view: View) => view.tabs.value.tabs.map((t) => t.id).sort();
const open = (view: View, id: string, now: number, isPrivate = false) => view.dispatch({ type: "open", id, url: `https://${id}.example/`, private: isPrivate, now });

// The first import reads and compiles all that state.ts uses, which on a busy computer takes longer than one test may.
beforeAll(async () => { await frame("first"); vi.doUnmock("./mini"); vi.resetModules(); }, 60_000);
beforeEach(() => { storage.clear(); listeners.clear(); beforeWrite = undefined; failGet = false; failSet = false; setCalls = []; });
afterEach(() => { vi.doUnmock("./mini"); vi.restoreAllMocks(); });

it("refreshes bookmarks in an already open peer pane only for matching storage events", async () => {
  const a = await frame("a"), b = await frame("b");
  await b.boot({ wipePrivate: false });
  const item = { id: "saved", title: "Saved", url: "https://saved.example/", at: 1 };
  await a.mutateBookmarks(s => a.bm.add(s, item));
  const event = { appId: "dev.mini.browser", workspace: "desk", key: KV.bookmarks };
  const handle = (payload: unknown) => listeners.get("b:storage.changed")?.(payload);
  handle({ ...event, workspace: "another" });
  handle({ ...event, appId: "another" });
  handle({ ...event, key: KV.history });
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(b.bookmarks.value.items).toEqual([]);
  handle(event);
  await vi.waitFor(() => expect(b.bookmarks.value.items).toMatchObject([{ id: "saved" }]));
  await a.mutateBookmarks(s => a.bm.remove(s, item.id));
  handle(event);
  await vi.waitFor(() => expect(b.bookmarks.value.items).toEqual([]));
});

it("saving one bookmark among two thousand changes that one, and its own write read back changes nothing", async () => {
  const a = await frame("a");
  await a.boot({ wipePrivate: false });
  const at = (i: number) => ({ id: `b${i}`, title: `Page ${i}`, url: `https://site${i}.example/`, folder: "f", addedAt: i });
  await a.mutateBookmarks(() => ({ folders: [{ id: "f", name: "Work" }], items: Array.from({ length: 2000 }, (_, i) => at(i)) }));
  const before = a.bookmarks.value;
  let shown = 0;
  const stop = a.bookmarks.subscribe(() => { shown++; });
  await a.mutateBookmarks(s => a.bm.rename(s, "b7", "New name"));
  const after = a.bookmarks.value;
  expect(after.items.filter((b, i) => b !== before.items[i]).map((b) => b.title)).toEqual(["New name"]);
  expect(after.folders).toBe(before.folders);
  listeners.get("a:storage.changed")?.({ appId: "dev.mini.browser", workspace: "desk", key: KV.bookmarks });
  await vi.waitFor(() => expect(a.bookmarksRead.value).toBeUndefined());
  stop();
  expect(shown).toBe(2); // the list as it was, and the rename
});

it.each(["refresh", "title save"])("releases a tab snoozed by another pane on %s without taking its selection", async path => {
  const a = await frame("a"), b = await frame("b");
  await open(a, "later", 1);
  await open(b, "other", 2);
  await b.dispatch({ type: "snooze", id: "later", now: 3, until: 100 });
  if (path === "refresh") await a.refreshTabs();
  else await a.dispatch({ type: "update", id: "later", patch: { title: "Late title" } });
  expect(a.activeTab.value).toBeNull();
  expect(a.tabs.value.tabs.find(t => t.id === "later")?.snoozedUntil).toBe(100);
  expect(b.activeTab.value?.id).toBe("other");
  await a.dispatch({ type: "activate", id: "later", now: 4 });
  expect(a.activeTab.value).toMatchObject({ id: "later", snoozedUntil: null });
  await b.refreshTabs();
  expect(b.activeTab.value?.id).toBe("other");
});

it.each([false, true])("keeps Peek local through refresh until promotion (private=%s)", async (privateTab) => {
  const a = await frame("a"), b = await frame("b");
  await open(a, "source", 1, privateTab);
  await a.dispatch({ type: "open", peek: true, id: "peek", parentId: "source", after: "source", url: "https://preview.example/", private: privateTab, now: 2 });
  await a.dispatch({ type: "update", id: "peek", patch: { title: "Preview" } });
  await open(b, "other", 3);
  await a.refreshTabs();
  expect(a.activeTab.value).toMatchObject({ id: "peek", title: "Preview", peek: true });
  expect(ids(b)).not.toContain("peek");
  expect(JSON.stringify([...storage.values()])).not.toContain("preview.example");
  await a.dispatch({ type: "update", id: "peek", patch: { peek: undefined } }, { type: "activate", id: "peek", now: 4 });
  await b.refreshTabs();
  expect(ids(b)).toEqual(["other", "peek", "source"]);
  expect(b.tabs.value.tabs.find(t => t.id === "peek")).toMatchObject({ title: "Preview", private: privateTab });
});

it("a title that changed in another window is one changed tab here, not two hundred", async () => {
  const a = await frame("a"), b = await frame("b");
  await a.dispatch({ type: "createGroup", id: "g", name: "Work", color: "#3b82f6" }, ...Array.from({ length: 200 }, (_, i) => ({ type: "open" as const, id: `t${i}`, url: `https://site${i}.example/`, title: `Page ${i}`, now: i })));
  await b.refreshTabs();
  const before = a.tabs.value;
  await b.dispatch({ type: "update", id: "t7", patch: { title: "New title" } });
  await a.refreshTabs();
  // The tab strip, the sidebar and the address bar do their work again for each tab that is a new object.
  const changed = a.tabs.value.tabs.filter((t, i) => t !== before.tabs[i]);
  expect(changed.map((t) => t.title)).toEqual(["New title"]);
  expect(a.tabs.value.groups).toBe(before.groups);
  // A change of the group alone leaves every tab as it was.
  await b.dispatch({ type: "renameGroup", id: "g", name: "Home" });
  const list = a.tabs.value.tabs;
  await a.refreshTabs();
  expect(a.tabs.value.groups[0]?.name).toBe("Home");
  expect(a.tabs.value.tabs).toBe(list);
});

it("keeps both opens when two views write from the same snapshot", async () => {
  const source = await frame("source");
  const destination = await frame("destination");
  beforeWrite = async (view, key) => {
    if (view !== "source" || key !== KV.tabs) return;
    beforeWrite = undefined;
    await open(destination, "b", 2);
  };
  await open(source, "a", 1);
  await destination.refreshTabs();
  expect(ids(source)).toEqual(["a", "b"]);
  expect(ids(destination)).toEqual(["a", "b"]);
  expect(source.tabs.value.activeId).toBe("a");
  expect(destination.tabs.value.activeId).toBe("b");
  await destination.dispatch({ type: "activate", id: "b", now: 3 });
  expect(storage.get(KV.tabs)).toMatchObject({ activeId: "b" });
});

it.each([true, false])("persists a second view closing the last private tab (CAS: %s)", async (cas) => {
  const source = await frame("source", cas);
  await open(source, "secret", 1, true);
  const destination = await frame("destination", cas);
  await destination.refreshTabs();
  expect(ids(destination)).toEqual(["secret"]);
  await destination.dispatch({ type: "close", id: "secret" });
  await source.refreshTabs();
  await destination.refreshTabs();
  expect(ids(source)).toEqual([]);
  expect(ids(destination)).toEqual([]);
  expect(storage.has(KV.tabs)).toBe(false);
});

it("retries the private part of a mixed batch without restoring a closed tab or repeating the public toggle", async () => {
  const source = await frame("source");
  await open(source, "public", 1);
  await source.dispatch({ type: "createGroup", id: "group", name: "Group", tabId: "public" });
  await open(source, "secret", 2, true);
  const destination = await frame("destination");
  await destination.refreshTabs();
  let publicWrites = 0;
  beforeWrite = async (view, key) => {
    if (view !== "source") return;
    if (key === KV.tabs) publicWrites++;
    if (key === KV.private) await destination.dispatch({ type: "closePrivate" });
  };
  await source.dispatch({ type: "toggleGroup", id: "group" }, { type: "update", id: "secret", patch: { title: "Late title" } });
  await destination.refreshTabs();
  expect(ids(source)).toEqual(["public"]);
  expect(ids(destination)).toEqual(["public"]);
  expect(destination.tabs.value.groups).toEqual([expect.objectContaining({ id: "group", collapsed: true })]);
  expect(publicWrites).toBe(1);
});

it("saves a close and the replacement open a synchronous effect dispatches, in order, in one write", async () => {
  const source = await frame("source");
  await open(source, "a", 1);
  const snapshots: string[][] = [];
  beforeWrite = async (_view, key) => {
    if (key === KV.tabs) snapshots.push((storage.get(key) as TabsState).tabs.map((t) => t.id));
  };
  let replacement: Promise<TabsState> | undefined;
  const stop = effect(() => {
    if (source.tabs.value.tabs.length === 0 && !replacement) replacement = open(source, "home", 2);
  });
  try {
    const closed = source.dispatch({ type: "close", id: "a" });
    expect(ids(source)).toEqual(["home"]);
    await closed;
    expect(ids(source)).toEqual(["home"]);
    await replacement;
    // The open joined the close's batch (its save had not started): one write, from ["a"] straight to ["home"].
    expect(snapshots).toEqual([["a"]]);
    expect((storage.get(KV.tabs) as TabsState).tabs.map((t) => t.id)).toEqual(["home"]);
    expect(source.tabs.value.activeId).toBe("home");
  } finally { stop(); }
});

it("keeps CAS enabled after a transient save failure", async () => {
  const source = await frame("source");
  const destination = await frame("destination");
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  beforeWrite = async (view) => {
    if (view !== "source") return;
    beforeWrite = undefined;
    throw new Error("storage unavailable");
  };
  await open(source, "unsaved", 1);
  expect(warn).toHaveBeenCalledTimes(1);
  expect(storage.has(KV.tabs)).toBe(false);
  beforeWrite = async (view, key) => {
    if (view !== "source" || key !== KV.tabs) return;
    beforeWrite = undefined;
    await open(destination, "b", 2);
  };
  await open(source, "a", 3);
  // The tab storage missed goes along with the next save.
  expect(ids(source)).toEqual(["a", "b", "unsaved"]);
  expect((storage.get(KV.tabs) as TabsState).tabs.map(t => t.id).sort()).toEqual(["a", "b", "unsaved"]);
});

describe("while storage does not answer for a moment", () => {
  beforeEach(() => { vi.spyOn(console, "warn").mockImplementation(() => {}); });
  const down = (code = "network_error") => { beforeWrite = async (view) => { if (view === "a") throw Object.assign(new Error("storage unavailable"), { code }); }; };
  const stored = () => (storage.get(KV.tabs) as TabsState);

  it("keeps a tab opened then in the strip, and one closed then closed, through the next refresh, and stores both", async () => {
    const a = await frame("a"), b = await frame("b");
    await open(a, "old", 1);
    down();
    await open(a, "new", 2);
    await a.dispatch({ type: "close", id: "old" });
    beforeWrite = undefined;
    await open(b, "peer", 3);
    await a.refreshTabs();
    expect(ids(a)).toEqual(["new", "peer"]);
    expect(a.tabs.value.activeId).toBe("new");
    expect(stored().tabs.map(t => t.id).sort()).toEqual(["new", "peer"]);
    // Stored now: closing it in the other view is not undone by what was sent again.
    await b.refreshTabs();
    await b.dispatch({ type: "close", id: "new" });
    await a.refreshTabs();
    expect(ids(a)).toEqual(["peer"]);
  });

  it("stores it when the view is left before anything else happens", async () => {
    const a = await frame("a");
    down();
    await open(a, "new", 1);
    beforeWrite = undefined;
    await a.flushTabs();
    expect(stored().tabs.map(t => t.id)).toEqual(["new"]);
  });

  it("does not make a group twice or fold it back when only the answer was lost", async () => {
    const a = await frame("a");
    await open(a, "one", 1);
    const set = storage.set.bind(storage);
    const lost = vi.spyOn(storage, "set").mockImplementation((key, value) => { set(key, value); throw new Error("the answer was lost"); });
    await a.dispatch({ type: "createGroup", id: "g", name: "Trip", tabId: "one" }, { type: "toggleGroup", id: "g" });
    lost.mockRestore();
    await a.refreshTabs();
    expect(a.tabs.value.groups).toEqual([expect.objectContaining({ id: "g", name: "Trip", collapsed: true })]);
    expect(stored().groups).toEqual([expect.objectContaining({ id: "g", collapsed: true })]);
  });

  it("says it once when storage goes on failing, and again when the tabs are saved, but nothing about a short hiccup", async () => {
    const a = await frame("a"), said = () => live.toasts.value.map((t) => t.text), live = await import("./live");
    let now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    down();
    await open(a, "one", 1);
    beforeWrite = undefined;
    await a.refreshTabs();
    expect(said()).toEqual([]);
    down("internal");
    await open(a, "two", 2);
    now += 60_000;
    await a.refreshTabs();
    await open(a, "three", 3);
    expect(said()).toEqual([expect.stringContaining("aren’t saved yet")]);
    beforeWrite = undefined;
    await a.refreshTabs();
    expect(said()).toEqual([expect.stringContaining("aren’t saved yet"), "Your tabs are saved again."]);
    expect(stored().tabs.map(t => t.id)).toEqual(["one", "two", "three"]);
    beforeWrite = async () => { throw new Error("kv: database or disk is full"); };
    await open(a, "four", 4);
    now += 60_000;
    await a.refreshTabs();
    expect(said().at(-1)).toContain("disk is full");
  });

  it("does not send a change again that the host refused, so later ones are still saved", async () => {
    const a = await frame("a");
    down("invalid_input");
    await open(a, "refused", 1);
    beforeWrite = undefined;
    await open(a, "next", 2);
    expect(stored().tabs.map(t => t.id)).toEqual(["next"]);
  });
});

describe("a tab list too long for one stored value", () => {
  const PARTS = `${KV.tabs}.shard.`;
  const partKeys = () => [...storage.keys()].filter((k) => k.startsWith(PARTS));
  const many = (n: number, query = "") => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, url: `https://many.example/${i}${query}`, now: i }));
  const shown = (view: View) => view.tabs.value.tabs.map((t) => t.id);
  beforeEach(() => { vi.spyOn(console, "warn").mockImplementation(() => {}); });

  it("keeps saving when a few hundred tabs have very long addresses", async () => {
    const a = await frame("a");
    const items = many(700, `?q=${"x".repeat(1600)}`);
    for (let i = 0; i < items.length; i += 100) await a.dispatch({ type: "openMany", items: items.slice(i, i + 100) });
    await open(a, "one-more", 1000);
    const b = await frame("b");
    await b.boot({ wipePrivate: true });
    expect(shown(b)).toEqual([...items.map((t) => t.id), "one-more"]);
    // And back to one value, with nothing left behind.
    await b.dispatch(...items.slice(10).map((t) => ({ type: "close" as const, id: t.id })));
    expect(partKeys()).toEqual([]);
    expect((storage.get(KV.tabs) as TabsState).tabs).toHaveLength(11);
  });

  it("keeps every tab, and goes on saving, after Mini stopped half way through a save", async () => {
    const a = await frame("a");
    await a.dispatch({ type: "openMany", items: many(1600) });
    // The first value is never written: Mini was closed just then.
    beforeWrite = async (_view, key) => { if (key === KV.tabs) throw new Error("stopped"); };
    await a.dispatch({ type: "open", id: "first", url: "https://first.example/", before: [], now: 2000 });
    beforeWrite = undefined;
    const b = await frame("b");
    await b.boot({ wipePrivate: true });
    expect(shown(b)).toEqual(many(1600).map((t) => t.id));
    await open(b, "later", 3000);
    await b.refreshTabs();
    const c = await frame("c");
    await c.boot({ wipePrivate: false });
    expect(shown(c)).toEqual([...many(1600).map((t) => t.id), "later"]);
  });

  it("goes on saving a list an older Mini left with a tab in two parts", async () => {
    const row = (id: string) => ({ id, url: `https://${id}.example/`, title: "", pinned: false, private: false, agent: false, lastActive: 1 });
    storage.set(KV.tabs, { tabs: [row("a"), row("b")], groups: [], activeId: "a", rev: 3, shards: 1 });
    storage.set(`${PARTS}1`, { tabs: [row("b"), row("c")], groups: [], activeId: null, rev: 4 });
    const view = await frame("a");
    await view.boot({ wipePrivate: false });
    await open(view, "d", 5);
    expect((storage.get(KV.tabs) as TabsState).tabs.map((t) => t.id)).toEqual(["a", "b", "c", "d"]);
  });

  it("loses no other tab when two windows close tabs at once", async () => {
    const a = await frame("a"), b = await frame("b");
    await a.dispatch({ type: "openMany", items: many(1600) });
    await b.refreshTabs();
    await Promise.all([a.dispatch({ type: "close", id: "t0" }), b.dispatch({ type: "close", id: "t1" }, { type: "close", id: "t2" })]);
    await a.refreshTabs();
    expect(shown(a)).toEqual(many(1600).slice(3).map((t) => t.id));
    expect(partKeys()).toEqual((storage.get(KV.tabs) as { parts: string[] }).parts);
  });

  it("deletes every part of the last session's private tabs when the Browser starts", async () => {
    const a = await frame("a");
    await a.dispatch({ type: "openMany", items: many(1600).map((t) => ({ ...t, private: true })) });
    expect([...storage.keys()].some((k) => k.startsWith(`${KV.private}.shard.`))).toBe(true);
    const b = await frame("b");
    await b.boot({ wipePrivate: true });
    await vi.waitFor(() => expect([...storage.entries()].filter(([k, v]) => k.startsWith(KV.private) || JSON.stringify(v).includes("many.example"))).toEqual([]));
  });
});

it("lets go of the owner records of tabs that are gone when the Browser starts, and of no other", async () => {
  const a = await frame("a"), key = (id: string) => `browser.handoff.tab.${id}`;
  await open(a, "here", 1);
  const now = `t_${Date.now().toString(36)}abcde`;
  for (const id of ["here", "gone-1", "gone-2", now]) storage.set(key(id), { v: 2, epoch: 1, applied: [], holder: "old" });
  const records = () => [...storage.keys()].filter((k) => k.startsWith("browser.handoff.tab."));
  const b = await frame("b");
  await b.boot({ wipePrivate: false });
  expect(records()).toHaveLength(4);
  const c = await frame("c");
  await c.boot({ wipePrivate: true });
  // One made just now may be of a tab whose save is still on its way.
  await vi.waitFor(() => expect(records()).toEqual([key("here"), key(now)]));
});

describe("debounced cosmetic saves (perf #9)", () => {
  let writes = 0;
  const title = (view: View, id: string, t: string) => view.dispatch({ type: "update", id, patch: { title: t } });
  const storedTitle = (id: string) => (storage.get(KV.tabs) as TabsState).tabs.find((t) => t.id === id)?.title;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    writes = 0;
  });
  afterEach(() => { vi.useRealTimers(); });
  const counting = () => { beforeWrite = async (_view, key) => { if (key === KV.tabs) writes++; }; };

  it("a burst of title patches nobody waits on is one write, after the debounce", async () => {
    const source = await frame("source");
    await open(source, "a", 1);
    counting();
    for (let i = 0; i < 20; i++) void title(source, "a", `Title ${i}`);
    expect(source.tabs.value.tabs[0]?.title).toBe("Title 19");
    await vi.advanceTimersByTimeAsync(source.TAB_SAVE_DEBOUNCE_MS - 1);
    expect(writes).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    await source.flushTabs();
    expect(writes).toBe(1);
    expect(storedTitle("a")).toBe("Title 19");
  });

  it("awaiting a cosmetic dispatch stores it at once", async () => {
    const source = await frame("source");
    await open(source, "a", 1);
    await title(source, "a", "Now");
    expect(storedTitle("a")).toBe("Now");
  });

  it("an urgent dispatch carries the waiting cosmetic ones in the same write", async () => {
    const source = await frame("source");
    await open(source, "a", 1);
    counting();
    void title(source, "a", "Late");
    void source.dispatch({ type: "activate", id: "a", now: 2 });
    await open(source, "b", 3);
    expect(writes).toBe(1);
    expect(storedTitle("a")).toBe("Late");
  });

  it("pagehide, a hidden page and flushTabs store what still waits", async () => {
    const source = await frame("source");
    await open(source, "a", 1);
    void title(source, "a", "Before quit");
    window.dispatchEvent(new Event("pagehide"));
    await source.flushTabs();
    expect(storedTitle("a")).toBe("Before quit");

    void title(source, "a", "Hidden");
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    await source.flushTabs();
    expect(storedTitle("a")).toBe("Hidden");
  });

  it("a deferred change survives another view's write in between", async () => {
    const source = await frame("source");
    const destination = await frame("destination");
    await open(source, "a", 1);
    void title(source, "a", "Mine");
    await open(destination, "b", 2);
    await source.flushTabs();
    expect((storage.get(KV.tabs) as TabsState).tabs.map((t) => t.id).sort()).toEqual(["a", "b"]);
    expect(storedTitle("a")).toBe("Mine");
  });
});

describe("history and bookmark writes", () => {
  const stored = (url: string) => ({ url, title: url, visitedAt: 1, by: "you" });
  const tab: Tab = { id: "t", url: "https://example.com/", title: "", pinned: false, private: false, agent: false, lastActive: 0 };
  const stored_urls = () => (storage.get(KV.history) as { url: string }[]).map((h) => h.url);

  it("rolls the newest mixed history under the UTF-8 storage limit through restart, title growth, clear and undo", async () => {
    const source = await frame("a");
    const url = (i: number) => `https://example.com/path?q=${i}`;
    const title = "本".repeat(100);
    for (let i = 0; i < 4000; i++) {
      source.noteVisit(tab, url(i), title);
      if (i % 20 === 0) source.noteVisit({ ...tab, private: true }, "https://private.example/");
    }
    await source.flushHistory();
    const bytes = () => new TextEncoder().encode(JSON.stringify(storage.get(KV.history))).byteLength;
    expect(bytes()).toBeLessThanOrEqual(1024 * 1024);
    expect(source.history.value.length).toBeGreaterThan(2500);
    expect(stored_urls()).not.toContain("https://private.example/");
    expect(stored_urls().at(-1)).toBe(url(3999));
    const reopened = await frame("b");
    await reopened.loadHistory();
    expect(reopened.history.value).toEqual(source.history.value);
    reopened.noteTitle(tab, url(3999), "🧭".repeat(10000));
    await reopened.flushHistory();
    expect(reopened.history.value.at(-1)?.title).toBe("🧭".repeat(300));
    expect(bytes()).toBeLessThanOrEqual(1024 * 1024);
    const { removed } = await reopened.clearHistorySince(0);
    expect(stored_urls()).toEqual([]);
    reopened.noteVisit(tab, url(4000), title);
    await reopened.flushHistory();
    await reopened.restoreHistory(removed);
    expect(bytes()).toBeLessThanOrEqual(1024 * 1024);
    expect(stored_urls().slice(-2)).toEqual([url(3999), url(4000)]);
  });

  it("skips an individually oversized cache entry without truncating a URL or evicting adjacent visits", async () => {
    const view = await frame("a");
    const before = "https://before.example/", after = "https://after.example/";
    view.noteVisit(tab, before);
    view.noteVisit(tab, `https://large.example/?${"x".repeat(1024 * 1024)}`);
    view.noteVisit(tab, after);
    await view.flushHistory();
    expect(stored_urls()).toEqual([before, after]);
  });

  it("skips a whole history write when a burst settles on the stored title", async () => {
    const view = await frame("a");
    const url = "https://a.example/";
    storage.set(KV.history, Array.from({ length: 5000 }, (_, i) => stored(i === 4999 ? url : `https://example.com/${i}`)));
    for (let i = 0; i < 200; i++) view.noteTitle(tab, url, `Tick ${i}`);
    view.noteTitle(tab, `${url}#last`, url);
    view.noteTitle(tab, "https://unknown.example/", "Missing");
    await view.flushHistory();
    expect(setCalls).not.toContain(KV.history);
    expect(view.history.value).toHaveLength(5000);
    view.noteTitle(tab, url, "Changed");
    await view.flushHistory();
    expect(setCalls).toEqual([KV.history]);
    expect(view.history.value.at(-1)?.title).toBe("Changed");
  });

  it("stores a title arriving alongside navigation in the first write", async () => {
    const view = await frame("a");
    const url = "https://a.example/";
    view.noteVisit(tab, url);
    view.noteTitle(tab, url, "Ready");
    await view.flushHistory();
    expect(setCalls).toEqual([KV.history]);
    expect(storage.get(KV.history)).toEqual([expect.objectContaining({ url, title: "Ready" })]);
  });

  it("attempts a burst of visits once on storage failure and retries the full batch", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const view = await frame("a");
    const urls = Array.from({ length: 100 }, (_, i) => `https://example.com/${i}`);
    failSet = true;
    for (const url of urls) view.noteVisit(tab, url);
    await view.flushHistory();
    expect(setCalls).toEqual([KV.history]);
    failSet = false;
    await view.flushHistory();
    expect(stored_urls()).toEqual(urls);
  });

  it("keeps visits for a retry when the history read fails, without writing a stale list", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    storage.set(KV.history, [stored("https://other-view.example/")]);
    const view = await frame("a");
    failGet = true;
    view.noteVisit(tab, "https://a.example/", "A");
    await view.flushHistory();
    expect(setCalls).not.toContain(KV.history);
    failGet = false;
    await view.flushHistory();
    expect(stored_urls()).toEqual(expect.arrayContaining(["https://other-view.example/", "https://a.example/"]));
  });

  it("writes visits on the next flush after the history write failed", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const view = await frame("a");
    failSet = true;
    view.noteVisit(tab, "https://a.example/", "A");
    await view.flushHistory();
    expect(storage.has(KV.history)).toBe(false);
    failSet = false;
    await view.flushHistory();
    expect(stored_urls()).toEqual(["https://a.example/"]);
  });

  it.each(["all", "range"])("clears a visit even if its save is still in flight (%s)", async (scope) => {
    const view = await frame("a");
    let clearing: Promise<unknown> | undefined;
    beforeWrite = async (_, key) => {
      if (key !== KV.history) return;
      beforeWrite = undefined;
      clearing = scope === "all" ? view.clearHistory() : view.clearHistorySince(0);
      // Let any competing clear reach storage before the original write completes.
      await new Promise(resolve => setTimeout(resolve, 0));
    };
    view.noteVisit(tab, "https://a.example/", "A");
    await view.flushHistory();
    expect(clearing).toBeDefined();
    await clearing;
    expect(storage.get(KV.history)).toEqual([]);
    expect(view.history.value).toEqual([]);
  });

  it.each(["all", "range"])("never retries a visit cleared during a failed write (%s)", async (scope) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const view = await frame("a");
    let clearing: Promise<unknown> | undefined;
    beforeWrite = async (_, key) => {
      if (key !== KV.history) return;
      beforeWrite = undefined;
      clearing = scope === "all" ? view.clearHistory() : view.clearHistorySince(0);
      throw new Error("write failed");
    };
    view.noteVisit(tab, "https://a.example/", "A");
    await view.flushHistory();
    expect(clearing).toBeDefined();
    await clearing;
    await view.flushHistory();
    expect(storage.get(KV.history) ?? []).toEqual([]);
  });

  it("does not duplicate a requeued visit", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const view = await frame("a");
    failSet = true;
    view.noteVisit(tab, "https://a.example/", "A");
    await view.flushHistory();
    await view.flushHistory();
    failSet = false;
    await view.flushHistory();
    await view.flushHistory();
    expect(stored_urls()).toEqual(["https://a.example/"]);
  });

  it("backs off its retries while storage keeps failing and starts over after a write lands", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const view = await frame("a");
      failSet = true;
      view.noteVisit(tab, "https://a.example/", "A");
      await vi.advanceTimersByTimeAsync(0);
      const writes = () => setCalls.filter((k) => k === KV.history).length;
      expect(writes()).toBe(1);
      await vi.advanceTimersByTimeAsync(1200);
      expect(writes()).toBe(2);
      await vi.advanceTimersByTimeAsync(1200);
      expect(writes()).toBe(2);
      await vi.advanceTimersByTimeAsync(1200);
      expect(writes()).toBe(3);
      failSet = false;
      await vi.advanceTimersByTimeAsync(4800);
      expect(stored_urls()).toEqual(["https://a.example/"]);
      view.noteVisit(tab, "https://b.example/", "B");
      await vi.advanceTimersByTimeAsync(0);
      expect(stored_urls()).toEqual(["https://a.example/", "https://b.example/"]);
      failSet = true;
      view.noteVisit(tab, "https://c.example/", "C");
      await vi.advanceTimersByTimeAsync(0);
      const before = writes();
      await vi.advanceTimersByTimeAsync(1200);
      expect(writes()).toBe(before + 1);
    } finally { vi.useRealTimers(); }
  });

  it("does not leave a rejection unhandled when pagehide cannot store history", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const view = await frame("a");
    const stop = effect(() => { if (view.history.value.length) throw new Error("subscriber failed"); });
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      view.noteVisit(tab, "https://a.example/", "A");
      window.dispatchEvent(new Event("pagehide"));
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(unhandled).not.toHaveBeenCalled();
    } finally { process.off("unhandledRejection", unhandled); stop(); }
  });

  it("reads non-array stored history as empty and refuses to read malformed bookmarks as empty", async () => {
    const malformed = { folders: "x", items: [{ nope: 1 }] };
    storage.set(KV.history, { not: "an array" });
    storage.set(KV.bookmarks, malformed);
    const view = await frame("a");
    await view.loadHistory();
    // An unreadable list must not look empty, or the next change would overwrite what is saved.
    await expect(view.loadBookmarks()).rejects.toThrow("Couldn’t read the complete saved bookmarks list.");
    expect(view.history.value).toEqual([]);
    expect(view.bookmarks.value).toEqual({ folders: [], items: [] });
    expect(storage.get(KV.bookmarks)).toEqual(malformed);
    view.noteVisit(tab, "https://a.example/", "A");
    await view.flushHistory();
    expect(stored_urls()).toEqual(["https://a.example/"]);
  });

  it("rejects a bookmark change when the read fails and leaves storage alone", async () => {
    const view = await frame("a");
    failGet = true;
    await expect(view.mutateBookmarks((s) => s)).rejects.toThrow("storage unavailable");
    expect(setCalls).not.toContain(KV.bookmarks);
  });
});

describe("custom search engine setting", () => {
  const kagi = "https://kagi.com/search?q=%s";

  it("reads a valid name and address as the custom engine", async () => {
    const s = await frame("a");
    expect(s.readSettings({ searchEngine: "google", customSearchName: "Kagi", customSearchUrl: kagi })).toMatchObject({ searchEngine: "google", customSearch: { name: "Kagi", template: kagi } });
  });

  it("names the engine after its site when the name is empty", async () => {
    const s = await frame("a");
    expect(s.readSettings({ customSearchName: "", customSearchUrl: "https://www.ecosia.org/search?q=%s" }).customSearch).toEqual({ name: "ecosia.org", template: "https://www.ecosia.org/search?q=%s" });
  });

  it("ignores a bad address and keeps the saved built-in engine", async () => {
    const s = await frame("a");
    const read = s.readSettings({ searchEngine: "bing", customSearchName: "Mine", customSearchUrl: "http://kagi.com/search?q=%s" });
    expect(read.customSearch).toBeNull();
    expect(read.searchEngine).toBe("bing");
    expect(s.readSettings({ searchEngine: "bing" }).customSearch).toBeNull();
  });

  it("says once a session, without the address, that a saved custom address is refused", async () => {
    const s = await frame("a");
    const live = await import("./live");
    await s.boot({ wipePrivate: false });
    const send = (payload: Record<string, unknown>) => listeners.get("a:settings")?.(payload);
    send({ searchEngine: "google", customSearchUrl: "" });
    expect(live.toasts.value).toEqual([]);
    send({ searchEngine: "google", customSearchUrl: "javascript:alert(%s)" });
    expect(live.toasts.value.map((t) => t.text)).toEqual(["Custom search address isn't valid. Using Google."]);
    send({ searchEngine: "google", customSearchUrl: "ftp://x.example/%s" });
    expect(live.toasts.value).toHaveLength(1);
    send({ searchEngine: "google", customSearchUrl: kagi });
    expect(s.searchChoice.value).toEqual({ name: "kagi.com", template: kagi });
  });
});
