import { describe, expect, it } from "vitest";
import { openView, type ShellLayout, type ViewItem } from "./layout";
import { parseTabDrag, tabDropRequest, outsideTabDrop } from "./tabDrop";
const appId = "dev.mini.browser";
const pane = (id: string, app = appId): ViewItem => ({ id, appId: app, viewId: "main", slot: "pane" });
const tab = { appId, tabId: "tab1", url: "https://example.test", title: "Example", sourceInstance: "a" };
describe("individual tab transfers", () => {
  it.each([0, 1])("grows one pane to two, inserting at %s", (index) => {
    const l: ShellLayout = { mode: 1, items: [pane("a")] };
    const r = tabDropRequest(l, tab, { index })!;
    if (!("index" in r)) throw new Error("Expected a split request");
    const next = openView(l, r, { index: r.index, placement: r.placement });
    expect(next.layout.mode).toBe(2);
    expect(next.closed).toEqual([]);
    expect(next.layout.items[index]).toMatchObject({ params: { tabId: "tab1", adoptFrom: "a", moveTab: true } });
    expect(next.layout.items[1 - index]!.id).toBe("a");
  });
  it("grows two panes to three between existing panes", () => {
    const l: ShellLayout = { mode: 2, items: [pane("a"), pane("b", "notes")] };
    const r = tabDropRequest(l, tab, { index: 1 })!;
    if (!("index" in r)) throw new Error("Expected a split request");
    const next = openView(l, r, { index: r.index, placement: r.placement });
    expect(next.layout.mode).toBe(3);
    expect(next.layout.items.map((i) => i.id)).toEqual(["a", next.id, "b"]);
  });
  it("opens a window at capacity instead of replacing a running pane", () => {
    const l: ShellLayout = { mode: 3, items: [pane("a"), pane("b"), pane("c")] };
    expect(tabDropRequest(l, tab, { index: 0 })).toMatchObject({ slot: "window", params: { moveTab: true } });
    expect(tabDropRequest({ mode: 1, items: [pane("a")] }, tab, { window: true })).toMatchObject({ slot: "window" });
  });
  it("targets exactly the receiving instance and rejects self/wrong-app drops", () => {
    const l: ShellLayout = { mode: 3, items: [pane("a"), pane("b"), pane("c", "notes")] };
    expect(tabDropRequest(l, tab, { instance: "b" })).toEqual({ appId, viewId: "main", instance: "b", params: { tabId: "tab1", adoptFrom: "a", moveTab: true } });
    for (const instance of ["a", "c", "missing"]) expect(tabDropRequest(l, tab, { instance })).toBeNull();
  });
  it("accepts only complete Browser tab payloads", () => {
    expect(parseTabDrag(tab)).toEqual(tab);
    for (const value of [null, { ...tab, appId: "notes" }, { ...tab, tabId: "" }, { ...tab, sourceInstance: 1 }, { ...tab, url: "x".repeat(20000) }]) expect(parseTabDrag(value)).toBeNull();
  });
});

it("recognizes outside-window drops but ignores ordinary or invalid coordinates", () => {
  expect(outsideTabDrop(-1, 100, 1200, 800)).toBe(true);
  expect(outsideTabDrop(1200, 100, 1200, 800)).toBe(true);
  expect(outsideTabDrop(100, 800, 1200, 800)).toBe(true);
  expect(outsideTabDrop(0, 0, 1200, 800)).toBe(false);
  expect(outsideTabDrop(100, 100, 1200, 800)).toBe(false);
  expect(outsideTabDrop(NaN, 100, 1200, 800)).toBe(false);
});
