// Kin round one hundred and thirty-two (shell LABS-BUILT): a take-over that brings a moved tab back may say the tab was pinned in
// this view's row (`tabPinned: true`, beside `tabIndex`). The view pins it again when it is no longer pinned (not when the person
// put it in a group meanwhile) and puts it among the row's pinned tabs at that place; pinned tabs lead the list, so a place is
// clamped to the row's pinned tabs for a pinned tab and to the rest for any other. Without `tabIndex`, nothing changes.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import { rowOrder, tabPinnedOf } from "./core/tabPlace";
import { tabsReducer, type TabAction } from "./core/tabs";
import type { Tab, TabsState } from "./core/types";

const tabs = signal<TabsState>({ tabs: [], groups: [], activeId: null, rev: 0 });
const owners = signal<Record<string, { instance: string; at: number }>>({});
const pages = signal<Record<string, unknown>>({});
const activate = vi.fn(), openTab = vi.fn(), openBrowserView = vi.fn();
const takePage = vi.fn(async (id: string) => {
  owners.value = { ...owners.value, [id]: { instance: "b", at: Date.now() } };
});
const dispatch = vi.fn(async (...actions: TabAction[]) => { tabs.value = actions.reduce(tabsReducer, tabs.value); return tabs.value; });
vi.mock("./pages", () => ({ owners, pages, takePageCommitted: takePage }));
vi.mock("./state", () => ({ tabs, dispatch, refreshTabs: async () => {} }));
vi.mock("./tabActions", () => ({ activate, openTab }));
vi.mock("./mini", () => ({ mini: { kv: { get: async () => { throw new Error("no app KV"); }, set: async () => { throw new Error("no app KV"); } } }, openBrowserView, viewInstance: () => "b" }));
const { handleViewParams } = await import("./viewHandoff");

const tab = (id: string, pinned = false, group: string | null = null): Tab =>
  ({ id, url: `https://${id}.example/`, title: id, pinned, group, private: false, agent: false, lastActive: 1 });
const held = (map: Record<string, string>) => { const at = Date.now(); owners.value = Object.fromEntries(Object.entries(map).map(([id, instance]) => [id, { instance, at }])); };
const ids = () => tabs.value.tabs.map((t) => t.id);
const pinnedIds = () => tabs.value.tabs.filter((t) => t.pinned).map((t) => t.id);

describe("rowOrder with pinned tabs", () => {
  const mine = (id: string) => ["p", "q", "r", "s"].includes(id);
  it("puts a pinned tab among the row's pinned tabs, clamped to them", () => {
    // Pinned lead the list: p and q (this view) and x (another view) are pinned.
    const list = [tab("p", true), tab("x", true), tab("q", true), tab("t", true), tab("r"), tab("s")];
    expect(rowOrder(list, "t", 0, mine)).toBe(0); // before p
    expect(rowOrder(list, "t", 1, mine)).toBe(2); // before q
    expect(rowOrder(list, "t", 3, mine)).toBeNull(); // clamped to after q: where it is
  });
  it("puts any other tab after the row's pinned tabs, clamped to the rest", () => {
    const list = [tab("p", true), tab("q", true), tab("t"), tab("r"), tab("s")];
    expect(rowOrder(list, "t", 0, mine)).toBeNull(); // clamped to the first place after the pinned: where it is now
    expect(rowOrder([tab("p", true), tab("q", true), tab("r"), tab("t"), tab("s")], "t", 0, mine)).toBe(2); // before r
    expect(rowOrder(list, "t", 9, mine)).toBe(4); // after s
  });
  it("takes only true as tabPinned", () => {
    expect([tabPinnedOf(true), tabPinnedOf("true"), tabPinnedOf(1), tabPinnedOf(undefined)]).toEqual([true, false, false, false]);
  });
});

describe("a take-over with tabPinned", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // This view ("b") holds p, q (pinned) and r; t comes back from the view "n", unpinned while it was away.
    tabs.value = { tabs: [tab("p", true), tab("q", true), tab("r"), tab("x"), tab("t")], groups: [{ id: "g", name: "Group", color: "blue", collapsed: false }], activeId: null, rev: 1 };
    held({ p: "b", q: "b", r: "b", x: "n", t: "n" });
    pages.value = {};
  });
  const back = (extra: Record<string, unknown>) => handleViewParams({ tabId: "t", adoptFrom: "n", moveTab: true, ...extra });

  it("pins the tab again and puts it among the pinned at its old place, once it is taken", async () => {
    await back({ tabIndex: 1, tabPinned: true });
    expect(takePage).toHaveBeenCalledWith("t");
    expect(dispatch.mock.calls[0]).toEqual([{ type: "pin", id: "t", pinned: true }]);
    expect(takePage.mock.invocationCallOrder[0]).toBeLessThan(dispatch.mock.invocationCallOrder[0] ?? 0);
    expect(ids()).toEqual(["p", "t", "q", "r", "x"]);
    expect(pinnedIds()).toEqual(["p", "t", "q"]);
  });

  it.each(["other pane", "no confirmed owner"] as const)("skips the old placement when the settled take leaves %s", async (outcome) => {
    const original = tabs.value;
    takePage.mockImplementationOnce(async () => {
      held({ p: "b", q: "b", r: "b", x: "n", ...(outcome === "other pane" ? { t: "c" } : {}) });
    });

    await back({ tabIndex: 0, tabPinned: true });

    expect(takePage).toHaveBeenCalledExactlyOnceWith("t");
    expect(dispatch).not.toHaveBeenCalled();
    expect(tabs.value).toBe(original);
  });

  it("does not reorder the tab after the pin reply when it is now in another pane", async () => {
    let startedPin!: () => void, releasePin!: () => void;
    const pinStarted = new Promise<void>((resolve) => { startedPin = resolve; });
    const pinReply = new Promise<void>((resolve) => { releasePin = resolve; });
    dispatch.mockImplementationOnce(async (...actions) => {
      tabs.value = actions.reduce(tabsReducer, tabs.value);
      startedPin();
      await pinReply;
      return tabs.value;
    });
    const returning = back({ tabIndex: 0, tabPinned: true });
    try {
      await Promise.race([pinStarted, returning]);
      expect(takePage).toHaveBeenCalledExactlyOnceWith("t");
      expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: "pin", id: "t", pinned: true });
      expect(owners.value.t.instance).toBe("b");
      held({ p: "b", q: "b", r: "b", x: "n", t: "c" });
    } finally {
      releasePin();
      await returning;
    }

    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(ids()).toEqual(["p", "q", "t", "r", "x"]);
    expect(pinnedIds()).toEqual(["p", "q", "t"]);
  });

  it("clamps the place to the row's pinned tabs", async () => {
    await back({ tabIndex: 7, tabPinned: true });
    expect(ids()).toEqual(["p", "q", "t", "r", "x"]);
    expect(pinnedIds()).toEqual(["p", "q", "t"]);
  });

  it("keeps a tab still pinned pinned, placed among the pinned, without pinning it again", async () => {
    tabs.value = { ...tabs.value, tabs: [tab("p", true), tab("q", true), tab("t", true), tab("r"), tab("x")] };
    await back({ tabIndex: 0, tabPinned: true });
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: "moveTo", id: "t", order: 0 });
    expect(ids()).toEqual(["t", "p", "q", "r", "x"]);
  });

  it("does not pin a tab the person put in a group meanwhile; it goes after the pinned tabs", async () => {
    tabs.value = { ...tabs.value, tabs: [tab("p", true), tab("q", true), tab("r"), tab("x"), tab("t", false, "g")] };
    await back({ tabIndex: 1, tabPinned: true });
    expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: "pin" }));
    expect(ids()).toEqual(["p", "q", "t", "r", "x"]);
    expect(tabs.value.tabs.find((t) => t.id === "t")?.group).toBe("g");
  });

  it("without tabPinned, an unpinned tab stays unpinned and goes after the pinned tabs", async () => {
    await back({ tabIndex: 0 });
    expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: "pin" }));
    expect(ids()).toEqual(["p", "q", "t", "r", "x"]);
    expect(pinnedIds()).toEqual(["p", "q"]);
  });

  it("does nothing with tabPinned without a tabIndex, with one that is not a place, or when the take fails", async () => {
    await back({ tabPinned: true });
    await back({ tabIndex: "1", tabPinned: true });
    expect(dispatch).not.toHaveBeenCalled();
    takePage.mockImplementationOnce(async () => { throw new Error("engine down"); });
    await expect(back({ tabIndex: 0, tabPinned: true })).rejects.toThrow("engine down");
    expect(dispatch).not.toHaveBeenCalled();
    expect(pinnedIds()).toEqual(["p", "q"]);
  });
});
