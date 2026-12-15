// Kin round one hundred and twenty-nine (shell LABS-BUILT): the take-over params may say where the tab goes in this view's row
// of tabs (`tabIndex`). The view puts it there once it is taken, clamped to the row it holds now; without it, or with one that
// is not a place, nothing moves in the list, as before.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import { rowOrder, tabIndexOf } from "./core/tabPlace";

const tabs = signal<{ tabs: { id: string; url: string }[] }>({ tabs: [] });
const owners = signal<Record<string, { instance: string; at: number }>>({});
const pages = signal<Record<string, unknown>>({});
const activate = vi.fn(), openTab = vi.fn(), openBrowserView = vi.fn();
const takePage = vi.fn(async (id: string) => {
  owners.value = { ...owners.value, [id]: { instance: "b", at: Date.now() } };
});
const dispatch = vi.fn(async () => tabs.value);
vi.mock("./pages", () => ({ owners, pages, takePageCommitted: takePage }));
vi.mock("./state", () => ({ tabs, dispatch, refreshTabs: async () => {} }));
vi.mock("./tabActions", () => ({ activate, openTab }));
vi.mock("./mini", () => ({ mini: { kv: { get: async () => { throw new Error("no app KV"); }, set: async () => { throw new Error("no app KV"); } } }, openBrowserView, viewInstance: () => "b" }));
const { handleViewParams } = await import("./viewHandoff");

const tab = (id: string) => ({ id, url: `https://${id}.example/` });
/** Tabs x and y are held by another view; p, q and r by this view ("b"); t (the one coming back) by the view "n". */
const held = (map: Record<string, string>) => { const at = Date.now(); owners.value = Object.fromEntries(Object.entries(map).map(([id, instance]) => [id, { instance, at }])); };

describe("rowOrder", () => {
  const list = ["x", "p", "t", "y", "q", "r"].map(tab);
  const mine = (id: string) => ["p", "q", "r"].includes(id);
  it("puts the tab before the row's tab now at that place", () => {
    expect(rowOrder(list, "t", 0, mine)).toBe(1); // before p
    expect(rowOrder(list, "t", 2, mine)).toBe(4); // before r (x p y q r without t)
  });
  it("puts it after the row's last tab when the place is past the row, clamped", () => {
    expect(rowOrder(list, "t", 3, mine)).toBe(5);
    expect(rowOrder(list, "t", 99, mine)).toBe(5);
  });
  it("moves nothing when the tab already stands there, is not in the list, or the row holds no other tab", () => {
    expect(rowOrder(list, "t", 1, mine)).toBeNull(); // after p, before q: where it is
    expect(rowOrder(list, "gone", 0, mine)).toBeNull();
    expect(rowOrder(list, "t", 0, () => false)).toBeNull();
  });
  it("takes only whole places from 0", () => {
    expect([tabIndexOf(0), tabIndexOf(3), tabIndexOf(-1), tabIndexOf(1.5), tabIndexOf("2"), tabIndexOf(undefined), tabIndexOf(1e9)]).toEqual([0, 3, null, null, null, null, null]);
  });
});

describe("a take-over with tabIndex", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tabs.value = { tabs: ["p", "q", "x", "r", "t"].map(tab) };
    held({ p: "b", q: "b", x: "n", r: "b", t: "n" });
    pages.value = {};
  });
  const back = (extra: Record<string, unknown>) => handleViewParams({ tabId: "t", adoptFrom: "n", moveTab: true, ...extra });

  it("puts the tab back at that place in this view's row once it is taken", async () => {
    await back({ tabIndex: 1 });
    expect(takePage).toHaveBeenCalledWith("t");
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: "moveTo", id: "t", order: 1 }); // between p and q
    expect(takePage.mock.invocationCallOrder[0]).toBeLessThan(dispatch.mock.invocationCallOrder[0] ?? 0);
  });

  it("does not reorder a returning tab now in another pane", async () => {
    takePage.mockImplementationOnce(async () => {
      held({ p: "b", q: "b", x: "n", r: "b", t: "c" });
    });

    await back({ tabIndex: 0 });

    expect(takePage).toHaveBeenCalledExactlyOnceWith("t");
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("clamps the place to the row this view holds now", async () => {
    tabs.value = { tabs: ["t", "p", "x", "q"].map(tab) };
    await back({ tabIndex: 7 });
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: "moveTo", id: "t", order: 3 }); // after q, this view's last tab
  });

  it("moves nothing in the list without a tabIndex, with one that is not a place, or when it already stands there", async () => {
    await back({});
    await back({ tabIndex: -1 });
    await back({ tabIndex: "1" });
    await back({ tabIndex: 3 }); // after r, its place now
    expect(takePage).toHaveBeenCalledTimes(4);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("does nothing with it on a plain tabId that only brings a tab forward, or when the take fails", async () => {
    held({ p: "b", q: "b", x: "n", r: "b", t: "b" });
    pages.value = { t: { wvId: "w" } };
    await handleViewParams({ tabId: "t", tabIndex: 0 });
    expect(dispatch).not.toHaveBeenCalled();
    held({ p: "b", q: "b", x: "n", r: "b", t: "n" });
    pages.value = {};
    takePage.mockImplementationOnce(async () => { throw new Error("engine down"); });
    await expect(back({ tabIndex: 0 })).rejects.toThrow("engine down");
    expect(dispatch).not.toHaveBeenCalled();
  });
});
