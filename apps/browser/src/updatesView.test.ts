// Page updates in a Browser view: having looked, the offer to reload an older page, the way to a change, and the sidebar's rows.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Watch } from "./watch/core/types";

const store = new Map<string, unknown>();
const listeners = new Map<string, Set<(v: unknown) => void>>();
const emit = (event: string, v: unknown) => { for (const f of [...(listeners.get(event) ?? [])]) f(v); };
const toast = vi.fn(), sent = vi.fn(async (..._a: unknown[]) => ({}));
const cap = vi.fn(async (c: string, op: string, a: any = {}) => {
  if (c === "shell.sidebar") return sent(op, a);
  if (c !== "storage.kv") return {};
  if (op === "get") return { value: structuredClone(store.get(a.key)) ?? null };
  if (op === "compareExchangeMany") {
    for (const [k, v] of Object.entries(a.entries)) store.set(k, v);
    for (const key of Object.keys(a.entries)) emit("storage.changed", { appId: "dev.mini.browser", workspace: "w1", key });
    return { swapped: true };
  }
  return {};
});
const showPassage = vi.fn(async (..._a: unknown[]) => "found");
vi.mock("./passageOpen", () => ({ showPassage: (...a: unknown[]) => showPassage(...a) }));
vi.mock("./webview", () => ({ wv: { reload: vi.fn(async () => ({})), setMuted: vi.fn(async () => ({})), eval: vi.fn(async () => ({})), onEvent: vi.fn(() => () => {}) } }));
vi.mock("./mini", () => ({
  standalone: false, isVisible: () => true, iframeRect: async () => null, refreshRect: async () => null, hostRole: async () => null,
  viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}), openBrowserView: vi.fn(),
  ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    app: { id: "dev.mini.browser" }, context: { workspace: "w1" }, handle: vi.fn(), request: vi.fn(async () => ({})), cap,
    on: (event: string, fn: (v: unknown) => void) => { const all = listeners.get(event) ?? new Set(); listeners.set(event, all.add(fn)); return () => all.delete(fn); },
    kv: { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, structuredClone(v)); }, delete: async () => {}, list: async () => [] },
    ui: { toast, toastError: vi.fn(), openView: vi.fn(), focus: vi.fn() },
  },
}));

const S = await import("./state");
const P = await import("./pages");
const U = await import("./updatesView");
const B = await import("./sidebar");
const { startUpdates } = await import("./startUpdates");
const { UPDATES_KV } = await import("./watch/updates");
const { WATCH_KV } = await import("./watch/store");
const { MORE_UPDATES_ID, UPDATE_SEEN_ACTION, UPDATES_ALL_SEEN_ACTION } = await import("./core/sidebar");

let now = 1_800_000_000_000;
const watch = (id: string, over: Partial<Watch> = {}): Watch => ({
  id, url: `https://${id}.example/page`, title: `Page ${id}`, ask: "", rule: { kind: "change" }, every: 60, once: false, tell: "notice", allowModel: false,
  owner: { kind: "person" }, status: "on", createdAt: 1, updatedAt: 1, until: now * 2, nextAt: now, fails: 0, matches: 1, lastMatch: { at: now, quote: "Doors open at eight" }, ...over,
});
/** What each found last stands in the watcher's log too: that is where the news is read from. */
const watches = (...list: Watch[]) => {
  store.set(WATCH_KV.list, { v: 1, watches: list });
  store.set(WATCH_KV.events, { v: 1, next: 9, events: list.flatMap((w, i) => (w.lastMatch ? [{ seq: i + 1, kind: "match", watch: { id: w.id, url: w.url, title: w.title, ask: "" }, ...(w.lastMatch.quote ? { added: [w.lastMatch.quote] } : {}), ...w.lastMatch }] : [])) });
};
const seen = () => Object.keys((store.get(UPDATES_KV.seen) as { pages?: object } | undefined)?.pages ?? {});
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); };
const tab = (id: string, url: string, over = {}) => ({ id, url, title: `Tab ${id}`, pinned: false, private: false, agent: false, lastActive: 1, ...over });
const open = (list: ReturnType<typeof tab>[], activeId: string | null) => {
  S.tabs.value = { tabs: list, groups: [], activeId, rev: 1 } as never;
  store.set("browser.tabs", { tabs: list.filter((t) => !t.private), groups: [], activeId, rev: 1 });
};
const load = (id: string) => { P.pages.value = { ...P.pages.value, [id]: { wvId: `wv_${id}`, loading: true } }; };
const loaded = (id: string) => { P.pages.value = { ...P.pages.value, [id]: { wvId: `wv_${id}`, loading: false } }; };
let stop: () => void = () => {};

beforeEach(() => {
  store.clear(); toast.mockClear(); showPassage.mockClear(); sent.mockClear();
  now = 1_800_000_000_000; vi.spyOn(Date, "now").mockImplementation(() => now);
  P.visible.value = true; P.cover.value = false; P.pages.value = {}; open([], null);
  U.resetUpdatesForTests(); B.resetPublished();
});
afterEach(() => { stop(); stop = () => {}; vi.restoreAllMocks(); });

describe("looking at a change", () => {
  it("is showing the page from a load that began after it was found, and only in front of the person", async () => {
    watches(watch("a")); open([tab("t", "https://a.example/page")], "t");
    P.visible.value = false;
    stop = U.startUpdates(); await settle();
    now += 1000; load("t"); loaded("t"); await settle();
    expect(seen()).toEqual([]);
    P.visible.value = true; await settle();
    expect(seen()).toEqual(["a"]);
    expect(U.placedUpdates.value.tabs.size).toBe(0);
    expect(toast).not.toHaveBeenCalled();
  });
  it("offers Reload once on a page from before the change, and never reloads by itself", async () => {
    watches(watch("a", { lastMatch: undefined })); open([tab("t", "https://a.example/page")], "t");
    stop = U.startUpdates(); load("t"); loaded("t"); await settle();
    now += 5000; watches(watch("a", { lastMatch: { at: now, quote: "Doors open at nine" } }));
    emit("storage.changed", { appId: "dev.mini.browser", workspace: "w1", key: WATCH_KV.list }); await settle();
    expect(toast.mock.calls).toEqual([["This page changed: “Doors open at nine”", U.RELOAD_FOR_UPDATE]]);
    expect(seen()).toEqual([]);
    expect(P.pages.value.t?.loading).toBe(false);
    open([tab("t", "https://a.example/page"), tab("x", "https://x.example/")], "x"); open([tab("t", "https://a.example/page"), tab("x", "https://x.example/")], "t"); await settle();
    expect(toast).toHaveBeenCalledTimes(1);
    now += 10; load("t"); loaded("t"); await settle();
    expect(seen()).toEqual(["a"]);
  });
  it("is never a private tab showing the same page", async () => {
    watches(watch("a")); open([tab("p", "https://a.example/page", { private: true })], "p");
    stop = U.startUpdates(); await settle(); now += 1000; load("p"); loaded("p"); await settle();
    expect(seen()).toEqual([]);
    expect(U.placedUpdates.value.others.map((u) => u.id)).toEqual(["a"]);
  });
});

describe("the new tab page", () => {
  it("has the same list, and clearing a row there makes it quiet everywhere", async () => {
    watches(watch("a"), watch("b", { lastMatch: { at: now - 5 } })); open([], null);
    stop = U.startUpdates(); await settle();
    expect(startUpdates.value.map((u) => [u.kind, u.title, u.what])).toEqual([["changed", "Page a", "“Doors open at eight”"], ["changed", "Page b", undefined]]);
    await startUpdates.value[0]?.dismiss();
    expect(seen()).toEqual(["a"]);
    expect(startUpdates.value.map((u) => u.id)).toEqual(["b"]);
    expect(B.currentEntries().map((e) => e.id)).toEqual(["update:b"]);
  });
});

describe("the way to a change", () => {
  it("is the open tab, else the page, at the words that are new", async () => {
    watches(watch("a"), watch("b"));
    open([tab("t", "https://a.example/page")], null);
    expect(await U.updateTarget("a")).toEqual({ tabId: "t", quote: "Doors open at eight" });
    expect(await U.updateTarget("b")).toEqual({ url: "https://b.example/page", quote: "Doors open at eight" });
    expect(await U.updateTarget("gone")).toBeNull();
    // A tab that still shows the old page has no such words: Reload is offered there.
    loaded("t");
    expect(await U.updateTarget("a")).toEqual({ tabId: "t" });
  });
  it("still opens a page that was looked at meanwhile", async () => {
    watches(watch("a")); store.set(UPDATES_KV.seen, { v: 1, pages: { a: now } });
    expect(await U.updateTarget("a")).toMatchObject({ url: "https://a.example/page" });
  });
});

describe("the sidebar", () => {
  it("publishes the mark and the rows from the first list on, and takes them away once seen", async () => {
    watches(watch("a"), watch("b")); open([tab("t", "https://a.example/page"), tab("x", "https://x.example/")], "x");
    await B.publishNow();
    const [, first] = sent.mock.calls.find(([op]) => op === "set") as [string, { entries: any[] }];
    expect(first.entries.map((e) => [e.id, e.state?.unread ?? false])).toEqual([["t", true], ["x", false], ["update:b", true]]);
    sent.mockClear();
    expect(await B.handleSidebarCommand("sidebar.action", { id: "update:b", action: UPDATE_SEEN_ACTION })).toEqual({ ok: true });
    expect(seen()).toEqual(["b"]);
    await B.publishNow();
    expect(sent.mock.calls.filter(([op]) => op === "remove")).toEqual([["remove", { ids: ["update:b"] }]]);
  });
  it("marks all of them from the row that stands for the rest, and refuses what only a tab can do", async () => {
    watches(...["a", "b", "c", "d"].map((id) => watch(id)));
    await U.loadUpdates();
    expect(B.currentEntries().map((e) => e.title)).toEqual(["Page a", "Page b", "2 more updates"]);
    await expect(B.handleSidebarCommand("sidebar.close", { id: "update:a" })).rejects.toMatchObject({ code: "conflict" });
    await B.handleSidebarCommand("sidebar.action", { id: MORE_UPDATES_ID, action: UPDATE_SEEN_ACTION });
    expect(seen().sort()).toEqual(["a", "b", "c", "d"]);
    expect(B.currentEntries()).toEqual([]);
  });
  it("marks all of them from any row, open tabs too, and Undo makes them new again without naming a page", async () => {
    watches(watch("a"), watch("b"), watch("c")); open([tab("t", "https://a.example/page")], null);
    await U.loadUpdates(); cap.mockClear();
    await B.handleSidebarCommand("sidebar.action", { id: "update:b", action: UPDATES_ALL_SEEN_ACTION });
    expect(seen().sort()).toEqual(["a", "b", "c"]);
    expect(U.placedUpdates.value.tabs.size + U.placedUpdates.value.others.length).toBe(0);
    const [said] = cap.mock.calls.filter(([c, op]) => c === "notify" && op === "toast").map((x) => x[2] as Record<string, unknown>);
    expect(said).toEqual({ text: "Marked 3 page updates as seen.", action: "Undo", undo: { action: "browser.watch.seen.v1", input: { ids: expect.arrayContaining(["a", "b", "c"]), seen: false } } });
    // What the button runs, in the worker.
    const { setSeen } = await import("./watch/updates");
    await setSeen({ cap } as never, ["a", "b", "c"], false); await U.loadUpdates();
    expect(U.pageUpdates.value.map((u) => u.id).sort()).toEqual(["a", "b", "c"]);
  });
});
