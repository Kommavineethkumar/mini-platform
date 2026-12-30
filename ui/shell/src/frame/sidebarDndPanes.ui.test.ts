// @vitest-environment happy-dom
// An app icon or row dragged out of the sidebar onto the workspace (frame/sidebar/dnd.ts, frame/Panes.tsx): labelled
// arrangement slots and a ghost while it is held; a drop places the app without collapsing the split.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Panes } from "./Panes";
import { Sidebar } from "./Sidebar";
import { columns, type ShellLayout, type ViewItem } from "../state/layout";
import { apps, closeView, dragging, focusedId, layout, sidebarCollapsed, winW } from "../state/store";
import { endDrag, externalPaneDrag, externalPaneHover, lastAttached, paneDropHint, placeExternal, sbDrag, startDrag } from "./sidebar/dnd";

import { sidebarCommand } from "./sidebar/commands";
import type { SbEntry } from "../state/sidebarModel";

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

const app = (id: string, slots = ["pane", "dock"]) => ({ id, enabled: true, scope: { kind: "user" }, manifest: { name: id.toUpperCase(), capabilities: [], entry: { ui: "ui/index.html" }, views: [{ id: "main", title: id.toUpperCase(), slots }] } }) as never;
const item = (appId: string): ViewItem => ({ id: `${appId}1`, appId, viewId: "main", slot: "pane" }) as ViewItem;
let root: HTMLElement;
let under: Element | null = null;
let opened: unknown[][] = [];

function mount(l: ShellLayout) {
  layout.value = l; focusedId.value = l.items[0]?.id ?? null;
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h("div", { class: "shell" }, h(Sidebar as never, {}), h("main", { class: "main" }, h(Panes, {}))), root));
}
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  under = null; opened = [];
  (document as unknown as { elementsFromPoint: () => Element[] }).elementsFromPoint = () => (under ? [under] : []);
  vi.spyOn(window, "open").mockImplementation((...a: unknown[]) => { opened.push(a); return {} as Window; });
  winW.value = 1600; sidebarCollapsed.value = false;
  apps.value = [app("a"), app("b"), app("c"), app("v", ["full-page"])];
});
afterEach(() => {
  endDrag();
  vi.clearAllMocks();
  act(() => render(null, root)); root.remove();
  for (const i of [...layout.value.items]) closeView(i.id);
  apps.value = []; layout.value = { mode: 1, items: [] }; focusedId.value = null; dragging.value = null;
  externalPaneDrag.value = null; externalPaneHover.value = null; lastAttached.value = null;
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

const btn = (id: string) => root.querySelector<HTMLElement>(`.sidebar .app-btn[aria-label="${id.toUpperCase()}"]`)!;
const ptr = (el: EventTarget, type: string, x: number, y = 200) => act(() => { el.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerId: 1, button: 0 })); });
const zones = () => [...root.querySelectorAll<HTMLElement>(".zone.xz[data-drop]")].map((e) => e.dataset.drop!);
const zone = (k: string) => root.querySelector<HTMLElement>(`.zone.xz[data-drop="${k}"]`);
const cols = () => columns(layout.value).map((c) => c.appId);
/** Press the app's icon, carry it out over the workspace and hover the slot `drop`. */
function lift(id: string, drop: string | null) {
  expect(btn(id), `app button ${id}`).not.toBeNull();
  ptr(btn(id), "pointerdown", 40);
  ptr(window, "pointermove", 400);
  if (drop) { under = zone(drop); expect(under, `zone ${drop}`).not.toBeNull(); ptr(window, "pointermove", 420); }
}
const release = () => ptr(window, "pointerup", 420);

it("shows nothing for a press that does not move", () => {
  mount({ mode: 1, items: [item("a")] } as ShellLayout);
  ptr(btn("b"), "pointerdown", 40);
  ptr(window, "pointermove", 43);
  expect(externalPaneDrag.value).toBeNull();
  expect(zones()).toEqual([]);
  ptr(window, "pointerup", 43);
  expect(root.querySelector(".sb-drag-ghost")).toBeNull();
});

it("dragging an app out of the sidebar shows the Left / Right / Replace / dock slots and a ghost", () => {
  mount({ mode: 1, items: [item("a")] } as ShellLayout);
  lift("b", null);
  expect(dragging.value).toBe("sidebar:app:b");
  expect(externalPaneDrag.value).toMatchObject({ appId: "b", title: "B" });
  const z = zones();
  expect(z).toEqual(expect.arrayContaining(["insert:0", "insert:1", "swap:0", "dock"]));
  expect(zone("insert:0")!.textContent).toBe("Left");
  expect(zone("insert:1")!.textContent).toBe("Right");
  expect(zone("swap:0")!.textContent).toBe("Replace A");
  expect(zone("dock")!.textContent).toMatch(/dock/i);
  const ghost = root.querySelector<HTMLElement>(".sb-drag-ghost")!;
  expect(ghost.textContent).toContain("B");
  expect(ghost.style.left).toBe("400px");
  // Hovering a slot lights it and names it in the ghost.
  under = zone("insert:0"); ptr(window, "pointermove", 420);
  expect(externalPaneHover.value).toBe("insert:0");
  expect(zone("insert:0")!.classList.contains("hot")).toBe(true);
  expect(root.querySelector(".sb-drag-ghost .hint")!.textContent).toBe("Open on the left");
  release();
});

it("releasing on the left split opens the app in column 0 and keeps the open pane in column 1", () => {
  mount({ mode: 1, items: [item("a")] } as ShellLayout);
  lift("b", "insert:0");
  release();
  expect(layout.value.mode).toBe(2);
  expect(cols()).toEqual(["b", "a"]);
  expect(externalPaneDrag.value).toBeNull();
  expect(dragging.value).toBeNull();
  expect(zones()).toEqual([]);
  expect(root.querySelector(".sb-drag-ghost")).toBeNull();
  // The placed pane plays the magnetic attach.
  const placed = columns(layout.value)[0].id;
  expect(lastAttached.value).toBe(placed);
  expect(root.querySelector(`[data-pane="${placed}"]`)!.classList.contains("attaching")).toBe(true);
});

it("releasing on the right split adds the column after the open one", () => {
  mount({ mode: 1, items: [item("a")] } as ShellLayout);
  lift("b", "insert:1");
  release();
  expect(layout.value.mode).toBe(2);
  expect(cols()).toEqual(["a", "b"]);
});

it("releasing on an empty slot of a two-column split fills it and stays split", () => {
  mount({ mode: 2, items: [item("a")] } as ShellLayout);
  lift("b", null);
  expect(zones()).toContain("slot:1");
  expect(zone("slot:1")!.textContent).toBe("Open here");
  under = zone("slot:1"); ptr(window, "pointermove", 420);
  release();
  expect(layout.value.mode).toBe(2);
  expect(cols()).toEqual(["a", "b"]);
});

it("a full-page app dropped into a split becomes a column, not the whole page", () => {
  mount({ mode: 2, items: [item("a")] } as ShellLayout);
  lift("v", "slot:1");
  release();
  expect(layout.value.mode).toBe(2);
  expect(cols()).toEqual(["a", "v"]);
});

it("Replace swaps the column in place and keeps the split", () => {
  mount({ mode: 2, items: [item("a"), item("b")] } as ShellLayout);
  lift("c", "swap:1");
  release();
  expect(layout.value.mode).toBe(2);
  expect(cols()).toEqual(["a", "c"]);
});

it.each([null, "swap:0"])("does not replace a pane when the highlighted slot changes to %s before release", (next) => {
  mount({ mode: 2, items: [item("a"), item("b")] } as ShellLayout);
  const before = layout.value, focus = focusedId.value;
  lift("c", "swap:1");
  expect(externalPaneHover.value).toBe("swap:1");
  // The workspace changes under a stationary pointer. There is no final pointermove.
  under = next ? zone(next) : root.querySelector(".main");
  expect(under).not.toBeNull();
  release();
  expect(layout.value).toBe(before);
  expect(focusedId.value).toBe(focus);
  expect(opened).toHaveLength(0);
  expect(lastAttached.value).toBeNull();
  expect(externalPaneDrag.value).toBeNull();
  expect(externalPaneHover.value).toBeNull();
  expect(zones()).toEqual([]);
  // A fresh drag onto the same slot still places exactly once.
  lift("c", "swap:1");
  release();
  const placed = layout.value;
  release();
  expect(layout.value).toBe(placed);
  expect(cols()).toEqual(["a", "c"]);
});

it("tears out only when the pointer still releases at the window edge", () => {
  mount({ mode: 1, items: [item("a")] } as ShellLayout);
  const before = layout.value;
  lift("b", null);
  ptr(window, "pointermove", window.innerWidth);
  expect(externalPaneHover.value).toBe("tear");
  release();
  expect(opened).toHaveLength(0);
  lift("b", null);
  ptr(window, "pointermove", window.innerWidth);
  ptr(window, "pointerup", window.innerWidth);
  expect(opened).toHaveLength(1);
  expect(layout.value).toBe(before);
});

const row: SbEntry = { appId: "c", id: "c-row", kind: "task", title: "C task" };
function rowEvent(type: string, x: number) {
  const event = new DragEvent(type, { bubbles: true, cancelable: true });
  // Happy DOM's DragEvent does not populate the MouseEvent coordinates.
  Object.defineProperties(event, { clientX: { value: x }, clientY: { value: 200 } });
  return event;
}
function dragRowTo(drop: string | null, x = 420) {
  under = null;
  act(() => startDrag(row, rowEvent("dragstart", 40)));
  act(() => { root.dispatchEvent(rowEvent("dragover", 400)); });
  under = drop ? zone(drop) : null;
  act(() => { (under ?? root).dispatchEvent(rowEvent("dragover", x)); });
}
function dropRowAt(target: Element | null, x = 420) {
  act(() => { (target ?? root).dispatchEvent(rowEvent("drop", x)); });
}

it.each([null, "swap:0"])("a row does not replace a pane when the highlighted slot changes to %s before drop", (next) => {
  mount({ mode: 2, items: [item("a"), item("b")] } as ShellLayout);
  const before = layout.value, focus = focusedId.value;
  dragRowTo("swap:1");
  expect(externalPaneHover.value).toBe("swap:1");
  // No additional dragover occurred after the workspace changed under the pointer.
  under = next ? zone(next) : root.querySelector(".main");
  expect(under).not.toBeNull();
  dropRowAt(under);
  expect(layout.value).toBe(before);
  expect(focusedId.value).toBe(focus);
  expect(lastAttached.value).toBeNull();
  expect(opened).toHaveLength(0);
  expect(sidebarCommand).not.toHaveBeenCalled();
  expect(sbDrag.value).toBeNull();
  expect(dragging.value).toBeNull();
  expect(externalPaneDrag.value).toBeNull();
  expect(externalPaneHover.value).toBeNull();
  expect(zones()).toEqual([]);

  dragRowTo("swap:1");
  dropRowAt(under);
  expect(cols()).toEqual(["a", "c"]);
  expect(sidebarCommand).toHaveBeenCalledExactlyOnceWith(row, "activate");
});

it("a row tears out only if its edge hover is still current on drop", () => {
  mount({ mode: 1, items: [item("a")] } as ShellLayout);
  const before = layout.value;
  dragRowTo(null, window.innerWidth);
  expect(externalPaneHover.value).toBe("tear");
  dropRowAt(null);
  expect(opened).toHaveLength(0);

  dragRowTo(null, window.innerWidth);
  dropRowAt(null, window.innerWidth);
  expect(opened).toHaveLength(1);
  expect(layout.value).toBe(before);
});

it("the dock slot opens the app in the bottom dock", () => {
  mount({ mode: 1, items: [item("a")] } as ShellLayout);
  lift("b", "dock");
  release();
  expect(cols()).toEqual(["a"]);
  expect(layout.value.items.find((i) => i.appId === "b")?.slot).toBe("dock");
});

it("Escape cancels the drag and leaves the layout alone", () => {
  mount({ mode: 1, items: [item("a")] } as ShellLayout);
  const before = layout.value;
  lift("b", "insert:0");
  act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(externalPaneDrag.value).toBeNull();
  expect(externalPaneHover.value).toBeNull();
  expect(dragging.value).toBeNull();
  expect(zones()).toEqual([]);
  expect(root.querySelector(".sb-drag-ghost")).toBeNull();
  expect(layout.value).toBe(before);
  // The listeners are gone: a later release does nothing.
  release();
  expect(layout.value).toBe(before);
});

it("names every slot, and refuses a key it does not know", () => {
  expect(paneDropHint(null)).toBe("Drag onto the workspace");
  expect(paneDropHint("insert:2", ["A", "B"])).toBe("Open on the right");
  expect(paneDropHint("insert:1", ["A", "B"])).toBe("Open in between");
  expect(paneDropHint("swap:0", ["A"])).toBe("Replace A");
  expect(paneDropHint("tear")).toBe("Open in new window");
  mount({ mode: 1, items: [item("a")] } as ShellLayout);
  const before = layout.value;
  expect(placeExternal({ appId: "b", title: "B", x: 0, y: 0 }, "nonsense:9")).toBeNull();
  expect(placeExternal({ appId: "nope", title: "?", x: 0, y: 0 }, "insert:0")).toBeNull();
  expect(layout.value).toBe(before);
});

// A Browser tab row: with the Browser open already, each of these used to open a Browser on a new tab and left the dragged one behind.
const BROWSER = "dev.mini.browser";
const tabRow = (ownerInstance = "b1"): SbEntry => ({ appId: BROWSER, id: "t1", kind: "tab", title: "Trains", url: "https://trains.example/", ownerInstance });
const adopts = { tabId: "t1", adoptFrom: "b1", moveTab: true };
const browserAt = (id: string): ViewItem => ({ id, appId: BROWSER, viewId: "main", slot: "pane" });
/** Carry the tab's row out over the workspace to `drop` and let it go there. */
function dropTab(e: SbEntry, drop: string, x = 420) {
  act(() => startDrag(e, rowEvent("dragstart", 40)));
  act(() => { root.dispatchEvent(rowEvent("dragover", 400)); });
  under = drop === "tear" ? null : zone(drop);
  act(() => { (under ?? root).dispatchEvent(rowEvent("dragover", x)); });
  expect(externalPaneHover.value).toBe(drop);
  dropRowAt(under, x);
}

it("a tab dropped beside the Browser it is in moves to a pane of its own", () => {
  apps.value = [...apps.value, app(BROWSER)];
  mount({ mode: 1, items: [browserAt("b1")] } as ShellLayout);
  dropTab(tabRow(), "insert:1");
  expect(cols()).toEqual([BROWSER, BROWSER]);
  expect(columns(layout.value)[1]?.params).toEqual(adopts);
});

it("a tab dropped on another app's pane takes that place", () => {
  apps.value = [...apps.value, app(BROWSER)];
  mount({ mode: 2, items: [browserAt("b1"), item("a")] } as ShellLayout);
  dropTab(tabRow(), "swap:1");
  expect(cols()).toEqual([BROWSER, BROWSER]);
  expect(columns(layout.value)[1]?.params).toEqual(adopts);
});

it("a tab dropped on a Browser pane shows there, and no Browser is closed for it", () => {
  apps.value = [...apps.value, app(BROWSER)];
  mount({ mode: 2, items: [browserAt("b1"), browserAt("b2")] } as ShellLayout);
  dropTab(tabRow(), "swap:1");
  expect(columns(layout.value).map((c) => c.id)).toEqual(["b1", "b2"]);
  expect(columns(layout.value)[1]?.params).toEqual(adopts);
  expect(focusedId.value).toBe("b2");
  // On the pane that holds it already, it only comes to the front there.
  dropTab(tabRow("b2"), "swap:1");
  expect(columns(layout.value).map((c) => c.id)).toEqual(["b1", "b2"]);
  expect(sidebarCommand).toHaveBeenCalledExactlyOnceWith(tabRow("b2"), "activate");
});

it("a tab dropped at the window's edge opens in the new window", () => {
  apps.value = [...apps.value, app(BROWSER)];
  mount({ mode: 1, items: [browserAt("b1")] } as ShellLayout);
  dropTab(tabRow(), "tear", window.innerWidth);
  expect(opened).toHaveLength(1);
  expect(JSON.parse(new URL(String(opened[0]?.[0])).searchParams.get("params") ?? "null")).toEqual(adopts);
});

it("a tab dropped on the dock opens there, and the Browser it was in stays", () => {
  apps.value = [...apps.value, app(BROWSER)];
  mount({ mode: 1, items: [browserAt("b1")] } as ShellLayout);
  dropTab(tabRow(), "dock");
  expect(columns(layout.value).map((c) => c.id)).toEqual(["b1"]);
  expect(layout.value.items.find((i) => i.slot === "dock")?.params).toEqual(adopts);
});
