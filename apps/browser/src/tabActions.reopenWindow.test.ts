// Reopen closed window: what the command does with the records pop-out windows left behind. Against a fake host (the
// real tab list and Browser state; a key-value store that can also exchange a value atomically).
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TabAction } from "./core/tabs";

const store = new Map<string, unknown>();
const kvSet = vi.fn(async (k: string, v: unknown) => { store.set(k, JSON.parse(JSON.stringify(v))); });
const openView = vi.fn();
const fail = vi.hoisted(() => ({ read: false, exchange: "" as "" | "unsupported" }));
const wv = {
  create: vi.fn(async () => ({ id: "wv1" })), navigate: vi.fn(async () => ({})), setBounds: vi.fn(async () => ({})), show: vi.fn(async () => ({})), hide: vi.fn(async () => ({})),
  close: vi.fn(async () => ({})), zoom: vi.fn(async () => ({})), eval: vi.fn(async () => ({})), capture: vi.fn(), onEvent: vi.fn(() => () => {}),
};
vi.mock("./webview", () => ({ wv }));
vi.mock("./mini", () => ({
  standalone: false, isVisible: () => true, iframeRect: async () => ({ x: 0, y: 0, w: 900, h: 700 }), refreshRect: async () => ({ x: 0, y: 0, w: 900, h: 700 }),
  hostRole: async () => "server", viewId: () => "main", viewInstance: () => "me", viewSlot: () => "pane", viewParams: () => ({}), onSlot: () => () => {},
  openBrowserView: (o: unknown) => openView(o),
  ready: async () => ({ view: { id: "main", instance: "me", slot: "pane" }, settings: {} }),
  mini: {
    context: { workspace: "ws1" },
    handle: () => {}, on: () => () => {},
    kv: {
      get: async (k: string) => store.get(k), set: kvSet, delete: async (k: string) => { store.delete(k); },
      getPrefix: async (p: string) => {
        if (fail.read) throw new Error("offline");
        return [...store.entries()].filter(([k]) => k.startsWith(p)).map(([key, value]) => ({ key, value }));
      },
      list: async () => [],
    },
    ui: { toast: vi.fn(), toastError: vi.fn(), openView: vi.fn(), focus: vi.fn() },
    cap: vi.fn(async (_cap: string, op: string, a: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
      if (op !== "compareExchange") return {};
      if (fail.exchange === "unsupported") throw new Error("storage.kv has no operation compareExchange");
      const now = store.has(a.key) ? { present: true, value: store.get(a.key) } : { present: false };
      if (JSON.stringify(now) !== JSON.stringify(a.expected)) return { swapped: false };
      if (a.replacement.present) store.set(a.key, a.replacement.value); else store.delete(a.key);
      return { swapped: true };
    }),
  },
}));

const S = await import("./state");
const P = await import("./pages");
const TA = await import("./tabActions");
const { KV } = await import("./core/types");

const NOW = 1_700_000_000_000;
const rec = (front: string, held: string[] = [front], extra: Record<string, unknown> = {}) => ({ v: 1, at: NOW - 60_000, ended: NOW - 50_000, front, held, ...extra });
const put = (instance: string, value: unknown) => store.set(`browser.window.${instance}`, value);
const open = (id: string, extra: Record<string, unknown> = {}) => S.dispatch({ type: "open", id, url: `https://${id}.example/`, title: `Title ${id}`, now: NOW, activate: false, ...extra } as TabAction);
const windowKeys = () => [...store.keys()].filter((k) => k.startsWith("browser.window."));

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  store.clear(); kvSet.mockClear(); openView.mockClear(); fail.read = false; fail.exchange = "";
  for (const id of Object.keys(P.pages.value)) await P.closePage(id);
  S.tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 };
  P.owners.value = {};
  await open("front", { activate: true }); await open("a"); await open("b");
});

describe("reopenClosedWindow", () => {
  it("reopen_opens_a_window_on_the_front_tab_with_adoptFrom_the_dead_instance", async () => {
    put("dead", rec("b", ["b", "a"]));
    expect(await TA.reopenClosedWindow()).toEqual({ kind: "opened", others: 1 });
    expect(openView).toHaveBeenCalledTimes(1);
    expect(openView).toHaveBeenCalledWith({ view: "main", slot: "window", newInstance: true, params: { tabId: "b", adoptFrom: "dead", moveTab: true, reportMissingMove: true } });
  });

  it("says nothing about other tabs for a window that held one", async () => {
    put("dead", rec("a"));
    expect(await TA.reopenClosedWindow()).toEqual({ kind: "opened", others: 0 });
  });

  it("reopen_consumes_the_record_so_a_second_call_finds_none", async () => {
    put("dead", rec("a"));
    await TA.reopenClosedWindow();
    expect(windowKeys()).toEqual([]);
    expect(await TA.reopenClosedWindow()).toEqual({ kind: "none" });
    expect(openView).toHaveBeenCalledTimes(1);
  });

  it("two_views_running_it_at_once_open_one_window", async () => {
    put("dead", rec("a"));
    const both = await Promise.all([TA.reopenClosedWindow(), TA.reopenClosedWindow()]);
    expect(openView).toHaveBeenCalledTimes(1);
    expect(both.map((r) => r.kind).sort()).toEqual(["none", "opened"]);
  });

  it("brings the next window back when the first is taken", async () => {
    put("newer", rec("a", ["a"], { ended: NOW - 10_000 }));
    put("older", rec("b", ["b"], { ended: NOW - 40_000 }));
    await TA.reopenClosedWindow();
    expect(openView.mock.calls[0]?.[0].params).toMatchObject({ tabId: "a", adoptFrom: "newer" });
    await TA.reopenClosedWindow();
    expect(openView.mock.calls[1]?.[0].params).toMatchObject({ tabId: "b", adoptFrom: "older" });
  });

  it("a_refused_open_puts_the_record_back", async () => {
    const stored = rec("a", ["a", "b"]);
    put("dead", stored);
    openView.mockImplementationOnce(() => { throw new Error("popups blocked"); });
    expect(await TA.reopenClosedWindow()).toEqual({ kind: "failed" });
    expect(store.get("browser.window.dead")).toEqual(stored);
  });

  it("reopen_never_touches_the_closed_tab_ring", async () => {
    put("dead", rec("a"));
    const before = TA.closedCount.value;
    await TA.reopenClosedWindow();
    expect(kvSet.mock.calls.filter((c) => c[0] === KV.closed)).toEqual([]);
    expect(TA.closedCount.value).toBe(before);
  });

  it("says none when nothing was closed", async () => {
    expect(await TA.reopenClosedWindow()).toEqual({ kind: "none" });
    expect(openView).not.toHaveBeenCalled();
  });

  it("does not offer this view's own window or one that is still running", async () => {
    put("me", rec("a"));
    put("live", rec("b", ["b"], { ended: undefined, at: NOW - 1000 }));
    expect(await TA.reopenClosedWindow()).toEqual({ kind: "none" });
    expect(windowKeys().sort()).toEqual(["browser.window.live", "browser.window.me"]);
  });

  it("says the tabs are open elsewhere when every one is shown by another window", async () => {
    put("dead", rec("a", ["a", "b"]));
    P.owners.value = { a: { instance: "other", at: NOW }, b: { instance: "other", at: NOW } };
    store.set(KV.owners, P.owners.value);
    expect(await TA.reopenClosedWindow()).toEqual({ kind: "elsewhere" });
    expect(openView).not.toHaveBeenCalled();
  });

  it("drops a record whose tabs are all gone and tries the next one", async () => {
    put("gone", rec("zzz", ["zzz"], { ended: NOW - 1000 }));
    put("dead", rec("a", ["a"], { ended: NOW - 9000 }));
    expect(await TA.reopenClosedWindow()).toEqual({ kind: "opened", others: 0 });
    expect(windowKeys()).toEqual([]);
  });

  it("never opens a private tab", async () => {
    await open("p", { private: true });
    put("dead", rec("p"));
    expect(await TA.reopenClosedWindow()).toEqual({ kind: "none" });
  });

  it("when storage cannot be read, says so and deletes nothing", async () => {
    put("dead", rec("a"));
    fail.read = true;
    expect(await TA.reopenClosedWindow()).toEqual({ kind: "failed" });
    expect(windowKeys()).toEqual(["browser.window.dead"]);
    expect(openView).not.toHaveBeenCalled();
  });

  it("on a host without atomic exchange, takes the record with a plain delete", async () => {
    put("dead", rec("a"));
    fail.exchange = "unsupported";
    expect(await TA.reopenClosedWindow()).toEqual({ kind: "opened", others: 0 });
    expect(windowKeys()).toEqual([]);
  });
});
