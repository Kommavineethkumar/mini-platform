// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Panes } from "./Panes";
import { apps, dragging, focusedId, layout, winW } from "../state/store";
import { setTabDrag, tabDrag } from "../state/tabDrag";
import { occlusionReasons } from "../state/occlusion";
import { startDrag, endDrag } from "./sidebar/dnd";
import { BROWSER_TAB_MIME } from "../state/tabDrop";
vi.mock("./CorePage", () => ({ CorePage: () => null }));
vi.mock("./layer/FrameLayer", () => ({ FrameSlot: () => null }));
const appId = "dev.mini.browser";
const tab = { appId, tabId: "tab", title: "Example", url: "https://example.test", sourceInstance: "a" };
// A window that loses its focus ends a drag on a Mac and on Windows; Linux has its own way (state/tabDrag.ui.test.ts).
const onMac = () => vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  apps.value = [{ id: appId, enabled: true, manifest: { name: "Browser", views: [{ id: "main", title: "Browser", slots: ["pane"] }], entry: {}, actions: [] } } as never];
  winW.value = 1600; focusedId.value = "a";
  layout.value = { mode: 1, items: [{ id: "a", appId, viewId: "main", slot: "pane" }] };
});
afterEach(() => { act(() => render(null, root)); root.remove(); endDrag(); vi.restoreAllMocks(); });
const show = () => act(() => { setTabDrag(tab); render(h(Panes, {}), root); });
const drop = (zone: Element) => act(() => { zone.dispatchEvent(new Event("ondrop" in zone ? "drop" : "Drop", { bubbles: true, cancelable: true })); });
describe("Panes tab drop interaction", () => {
  it("offers both split edges and grows the layout on a left drop", () => {
    show();
    expect(root.textContent).toContain("Open on the left"); expect(root.textContent).toContain("Open on the right");
    expect(occlusionReasons.value).toContain("browser-tab-drag");
    drop(root.querySelector('[data-tab-drop="Open on the left"]')!);
    expect(layout.value.mode).toBe(2);
    expect(layout.value.items[0].params).toEqual({ tabId: "tab", adoptFrom: "a", moveTab: true });
    expect(layout.value.items[1].id).toBe("a");
    expect(tabDrag.value).toBeNull(); expect(occlusionReasons.value).not.toContain("browser-tab-drag");
  });
  it("transfers onto a different Browser pane without adding a column", () => {
    layout.value = { mode: 2, items: [...layout.value.items, { id: "b", appId, viewId: "main", slot: "pane" }] };
    show(); drop(root.querySelector('[data-tab-drop="Move tab here"]')!);
    expect(layout.value.items).toHaveLength(2); expect(focusedId.value).toBe("b");
    expect(layout.value.items[1].params).toMatchObject({ tabId: "tab", adoptFrom: "a", moveTab: true });
  });
  it("offers New window at the three-column limit", () => {
    layout.value = { mode: 3, items: ["a", "b", "c"].map((id) => ({ id, appId, viewId: "main", slot: "pane" })) };
    show(); expect(root.querySelector('[data-tab-drop="New window"]')).not.toBeNull(); expect(root.textContent).not.toContain("Open on the left");
  });
  it.each(["blur", "dragend", "drop", "Escape"])("releases native-page occlusion on %s", async (event) => {
    if (event === "blur") onMac();
    show();
    window.dispatchEvent(event === "Escape" ? new KeyboardEvent("keydown", { key: "Escape" }) : new Event(event));
    await Promise.resolve();
    expect(tabDrag.value).toBeNull(); expect(occlusionReasons.value).not.toContain("browser-tab-drag");
  });
  it("sidebar drags carry the tab payload alongside URL text", () => {
    onMac();
    const data = new Map<string, string>();
    const ev = { dataTransfer: { setData: (k: string, v: string) => data.set(k, v) } } as unknown as DragEvent;
    startDrag({ id: tab.tabId, appId, kind: "tab", title: tab.title, url: tab.url, ownerInstance: "a" }, ev);
    expect(JSON.parse(data.get(BROWSER_TAB_MIME)!)).toEqual(tab);
    expect(data.get("text/uri-list")).toBe(tab.url); expect(data.get("text/plain")).toBe(tab.url);
    expect(tabDrag.value).toEqual(tab);
    window.dispatchEvent(new Event("blur"));
    expect(tabDrag.value).toBeNull(); expect(dragging.value).toBeNull();
  });
});

it("keeps a right split visible below the automatic three-pane breakpoint", () => {
  winW.value = 1000;
  show(); drop(root.querySelector('[data-tab-drop="Open on the right"]')!);
  expect(layout.value.mode).toBe(2);
  expect(root.querySelectorAll("[data-pane]")).toHaveLength(2);
});

// The areas are out of flow, and such a layer takes the grid's own edge where its column or row names no end: those of the left pane
// lay over the panes to its right, and a tab dropped on one of them landed beside the first.
it.each([2, 3])("keeps the areas of each of %i panes over that pane", (mode) => {
  layout.value = { mode, items: ["a", "b", "c"].slice(0, mode).map((id) => ({ id, appId, viewId: "main", slot: "pane" })) } as never;
  show();
  const panels = [...root.querySelectorAll<HTMLElement>(".tab-drop-panel")];
  expect(panels.map((p) => p.style.gridColumn.replace(/\s/g, ""))).toEqual(["1/2", "3/4", "5/6"].slice(0, mode));
  for (const p of panels) expect(p.style.gridRow).toMatch(/^1\s*\/\s*-?\d$/);
});
