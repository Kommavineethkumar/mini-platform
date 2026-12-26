// @vitest-environment happy-dom
// Dragging a pane header (magnetic-layout-and-runtimes.md § 3.2): insert between columns, swap, dock, tear off.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Panes, moveWords } from "./Panes";
import { columns, columnSlots, dockOf, type ShellLayout, type ViewItem } from "../state/layout";
import { apps, dragging, focusedId, layout, winW } from "../state/store";

const app = (id: string) => ({ id, enabled: true, manifest: { name: id.toUpperCase(), views: [{ id: "main", title: id.toUpperCase(), slots: ["pane", "dock"] }] } }) as never;
const item = (appId: string, slot: ViewItem["slot"] = "pane"): ViewItem => ({ id: `${appId}1`, appId, viewId: "main", slot }) as ViewItem;
const root = document.createElement("div");
document.body.appendChild(root);
let under: Element | null = null;
let opened: unknown[][] = [];

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  under = null; opened = [];
  (document as unknown as { elementsFromPoint: () => Element[] }).elementsFromPoint = () => (under ? [under] : []);
  vi.spyOn(window, "open").mockImplementation((...a: unknown[]) => { opened.push(a); return {} as Window; });
  winW.value = 1400;
  apps.value = [app("a"), app("b"), app("c")];
  layout.value = { mode: 3, items: [item("a"), item("b"), item("c")] } as ShellLayout;
  act(() => render(h(Panes, {}), root));
});
afterEach(() => { act(() => render(null, root)); apps.value = []; layout.value = { mode: 1, items: [] }; focusedId.value = null; dragging.value = null; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const head = (id: string) => root.querySelector<HTMLElement>(`[data-pane="${id}"] .phead`)!;
const ptr = (el: Element, type: string, x: number, y = 100) => act(() => { el.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerId: 1, button: 0 })); });
const zones = () => [...root.querySelectorAll<HTMLElement>("[data-drop]")].map((e) => e.dataset.drop!);
const order = () => columns(layout.value).map((c) => c.id);
/** Lift pane `id`, hover the zone `drop`, and let go. */
function dragTo(id: string, drop: string | null, at = 300) {
  const hd = head(id);
  ptr(hd, "pointerdown", 100);
  ptr(hd, "pointermove", 140);
  under = drop ? root.querySelector(`[data-drop="${drop}"]`) : null;
  if (drop) expect(under, `zone ${drop}`).not.toBeNull();
  ptr(hd, "pointermove", at);
  return hd;
}

it("shows no zones until a pane is lifted, and a small movement is not a drag", () => {
  expect(zones()).toEqual([]);
  ptr(head("a1"), "pointerdown", 100);
  ptr(head("a1"), "pointermove", 102);
  expect(dragging.value).toBeNull();
  ptr(head("a1"), "pointerup", 102);
  expect(zones()).toEqual([]);
});

it("offers swap, insert, dock and tear zones, but no insert where nothing would change", () => {
  ptr(head("a1"), "pointerdown", 100);
  ptr(head("a1"), "pointermove", 140);
  expect(dragging.value).toBe("a1");
  expect(root.querySelector('[data-pane="a1"]')!.classList.contains("lifting")).toBe(true);
  const z = zones();
  expect(z).toContain("swap:1");
  expect(z).toContain("swap:2");
  expect(z).not.toContain("swap:0");
  expect(z).toContain("insert:2");
  expect(z).toContain("insert:3");
  expect(z).not.toContain("insert:0");
  expect(z).not.toContain("insert:1");
  expect(z).toContain("dock");
  expect(z.filter((k) => k === "tear").length).toBeGreaterThanOrEqual(3);
  expect(z).not.toContain("side");
  ptr(head("a1"), "pointerup", 140);
  expect(zones()).toEqual([]);
  expect(order()).toEqual(["a1", "b1", "c1"]);
});

it("lights the hovered zone", () => {
  dragTo("a1", "insert:3");
  expect(root.querySelector('[data-drop="insert:3"] .zone.ins')!.classList.contains("hot")).toBe(true);
  expect(root.querySelector('[data-drop="swap:2"]')!.classList.contains("hot")).toBe(false);
  ptr(head("a1"), "pointercancel", 300);
});

it("says beside the pointer what letting go would do, and names the pane it changes places with", () => {
  const said = () => root.querySelector(".move-words")?.textContent;
  const hd = dragTo("a1", null);
  expect(said()).toBeUndefined();
  for (const [key, words] of [["swap:2", "Swap with C"], ["insert:2", "Move in between"], ["insert:3", "Move to the right"], ["dock", "Dock at the bottom"]]) {
    under = root.querySelector(`[data-drop="${key}"]`);
    ptr(hd, "pointermove", 320);
    expect(said(), key).toBe(words);
  }
  ptr(hd, "pointercancel", 320);
  expect(said()).toBeUndefined();
});

it("the words follow what a drop would do: an empty place, a dock that is taken, a view that cannot go there", () => {
  const l = (items: ViewItem[], mode: 1 | 2 | 3 = 2): ShellLayout => ({ mode, items });
  const a = item("a"), b = item("b"), dock = item("c", "dock");
  expect(moveWords(l([a]), a, "swap:1", 3)).toBe("Move here");
  expect(moveWords(l([a, b, dock]), a, "dock", 3)).toBe("Swap with C");
  expect(moveWords(l([a, b]), b, "insert:0", 3)).toBe("Move to the left");
  expect(moveWords(l([a, b]), a, "tear", 3)).toBeNull();
  // From the dock with every column taken, an edge changes places with the nearest one.
  expect(moveWords(l([a, b, dock]), dock, "insert:2", 2)).toBe("Swap with B");
  apps.value = [app("a"), { id: "b", enabled: true, manifest: { name: "B", views: [{ id: "main", title: "B", slots: ["pane"] }] } } as never, app("c")];
  expect(moveWords(l([a, b, dock]), dock, "swap:1", 3)).toBe("B can’t go in the dock");
});

it("inserts between columns, shifting the others", () => {
  ptr(dragTo("a1", "insert:3"), "pointerup", 300);
  expect(order()).toEqual(["b1", "c1", "a1"]);
  expect(dragging.value).toBeNull();
});

it("swaps with the column it is dropped on", () => {
  ptr(dragTo("a1", "swap:2"), "pointerup", 300);
  expect(order()).toEqual(["c1", "b1", "a1"]);
});

it("docks at the bottom", () => {
  ptr(dragTo("b1", "dock"), "pointerup", 300);
  expect(order()).toEqual(["a1", "c1"]);
  expect(dockOf(layout.value)?.id).toBe("b1");
});

it("tears off into a new window when dropped on the rim or outside the window", () => {
  ptr(dragTo("b1", "tear"), "pointerup", 300);
  expect(opened).toHaveLength(1);
  expect(String(opened[0][0])).toContain("pop=b%2Fmain");
  expect(order()).toEqual(["a1", "c1"]);
  const hd = dragTo("c1", null, 0);
  expect(root.querySelector(".tear-chip")!.textContent).toBe("New window");
  ptr(hd, "pointerup", 0);
  expect(opened).toHaveLength(2);
  expect(order()).toEqual(["a1"]);
});

it("Escape and a cancelled pointer put the pane back", () => {
  dragTo("a1", "insert:3");
  act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(dragging.value).toBeNull();
  expect(order()).toEqual(["a1", "b1", "c1"]);
  ptr(dragTo("a1", "swap:2"), "pointercancel", 300);
  expect(order()).toEqual(["a1", "b1", "c1"]);
});

it("moves the first pane into the empty second slot of a 2-split view and back without snapping back", () => {
  act(() => { layout.value = { mode: 2, items: [item("a")] } as ShellLayout; });
  expect(root.querySelector<HTMLElement>('[data-pane="a1"]')!.style.gridColumn).toBe("1 / 2");
  expect(root.querySelector<HTMLElement>('[aria-label="Empty pane 2"]')!.style.gridColumn).toBe("3 / 4");

  const hd = dragTo("a1", "swap:1");
  expect(root.querySelector('[data-pane="a1"]')!.classList.contains("lifting")).toBe(true);
  ptr(hd, "pointerup", 300);

  expect(columnSlots(layout.value).map((c) => c?.id ?? null)).toEqual([null, "a1"]);
  expect(root.querySelector<HTMLElement>('[data-pane="a1"]')!.style.gridColumn).toBe("3 / 4");
  expect(root.querySelector<HTMLElement>('[aria-label="Empty pane 1"]')!.style.gridColumn).toBe("1 / 2");

  const hdBack = dragTo("a1", "swap:0");
  ptr(hdBack, "pointerup", 100);
  expect(columnSlots(layout.value).map((c) => c?.id ?? null)).toEqual(["a1", null]);
  expect(root.querySelector<HTMLElement>('[data-pane="a1"]')!.style.gridColumn).toBe("1 / 2");
});

it("swaps the first pane into the second pane in a 2-split view and preserves .lifting mid-drag", () => {
  act(() => { layout.value = { mode: 2, items: [item("a"), item("b")] } as ShellLayout; });
  const hd = dragTo("a1", "swap:1");
  expect(root.querySelector('[data-pane="a1"]')!.classList.contains("lifting")).toBe(true);
  ptr(hd, "pointerup", 300);
  expect(order()).toEqual(["b1", "a1"]);
});
