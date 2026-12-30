// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, options, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout } from "../../state/store";
import { attachStage, enterStrip, openOnStage } from "../../state/stageMode";
import { visibleFrames } from "../../state/frames";
import type { ViewItem } from "../../state/layout";
import { FrameLayer, FrameSlot, syncFrameLayerNow } from "./FrameLayer";
import { onPlaced } from "./placed";

vi.mock("../AppFrame", () => ({ AppFrame: ({ item }: { item: { id: string } }) => h("iframe", { "data-item": item.id }) }));

let root: HTMLDivElement;
let activated = true;
let shown = true;
const item = { id: "terminal", appId: "dev.test.app", viewId: "main", slot: "pane" } satisfies ViewItem;
const box = new DOMRect(0, 0, 800, 600);
const frame = () => root.querySelector<HTMLIFrameElement>("iframe")!;
const open = () => openOnStage(() => { focusedId.value = item.id; });

beforeEach(() => {
  activated = true; shown = true;
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.stubGlobal("navigator", { userActivation: { get isActive() { return activated; } } });
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) { return this.classList.contains("fl-slot") && !shown ? new DOMRect() : box; });
  vi.spyOn(HTMLElement.prototype, "checkVisibility").mockImplementation(function (this: HTMLElement) { return !this.closest("[data-hidden], .fl-covered"); });
  apps.value = [{
    id: item.appId, version: "1.0.0", scope: { kind: "user" }, enabled: true, required: false,
    source: "test", sha256: "", installedAt: 0, dir: "",
    manifest: { id: item.appId, name: "Test", version: "1.0.0", publisher: { id: "test", name: "Test" }, entry: { ui: "index.html" }, views: [{ id: "main", title: "Test", slots: ["pane"] }], actions: [], capabilities: [] },
  }];
  layout.value = { mode: 1, items: [item] };
  focusedId.value = null;
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h("div", {}, h(FrameSlot, { item }), h(FrameLayer, {})), root));
});

afterEach(() => {
  act(() => render(null, root)); root.remove();
  attachStage(); apps.value = []; layout.value = { mode: 1, items: [] }; focusedId.value = null;
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

it("parks a pane scrolled entirely off stage and restores it as it scrolls back", () => {
  root.className = "main";
  const slot = root.querySelector<HTMLElement>(".fl-slot");
  if (!slot) throw new Error("Expected a frame slot");
  const rect = vi.spyOn(slot, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 600, 800, 300));
  act(() => syncFrameLayerNow());
  expect(visibleFrames.peek().has(item.id)).toBe(false);
  rect.mockReturnValue(new DOMRect(0, 500, 800, 300));
  act(() => syncFrameLayerNow());
  expect(visibleFrames.peek().has(item.id)).toBe(true);
  expect(frame().closest<HTMLElement>(".fl-host")?.style.clipPath).toContain("200px");
});

it("shows the side panel's frame whole beside the stage, in the column on the right", () => {
  // The stage ends where the column starts: a frame cut to the stage would have no area left and be parked.
  act(() => render(h("div", {}, h("main", { class: "main" }), h("aside", { class: "sb-panel tools-panel" }, h(FrameSlot, { item })), h(FrameLayer, {})), root));
  const slot = root.querySelector<HTMLElement>(".fl-slot");
  if (!slot) throw new Error("Expected a frame slot");
  vi.spyOn(slot, "getBoundingClientRect").mockReturnValue(new DOMRect(800, 0, 300, 600));
  act(() => syncFrameLayerNow());
  expect(visibleFrames.peek().has(item.id)).toBe(true);
  const host = frame().closest<HTMLElement>(".fl-host");
  expect([host?.style.width, host?.style.clipPath || "none"]).toEqual(["300px", "none"]);
});

it("shows the view docked under the top bar whole, above the stage", () => {
  // The strip takes its height from the stage, which starts where the strip ends: cut to the stage, nothing of it would be left.
  act(() => render(h("div", {}, h("main", { class: "main" }, h("section", { class: "band-dock" }, h("div", { class: "band-dock-body" }, h(FrameSlot, { item })))), h(FrameLayer, {})), root));
  const slot = root.querySelector<HTMLElement>(".fl-slot"), main = root.querySelector<HTMLElement>(".main");
  if (!slot || !main) throw new Error("Expected a frame slot in the stage");
  vi.spyOn(main, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 300, 800, 300));
  vi.spyOn(slot, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 40, 800, 260));
  act(() => syncFrameLayerNow());
  expect(visibleFrames.peek().has(item.id)).toBe(true);
  const host = frame().closest<HTMLElement>(".fl-host");
  expect([host?.style.height, host?.style.clipPath || "none"]).toEqual(["260px", "none"]);
});

it("places and focuses the selected embedding element synchronously during navigation", () => {
  const focus = vi.spyOn(frame(), "focus");
  open();
  expect(visibleFrames.peek().has(item.id)).toBe(true);
  expect(focus).toHaveBeenCalledWith({ preventScroll: true });
});

it("creates a newly opened frame before routing focus", () => {
  const next = { ...item, id: "new-terminal" };
  const focus = vi.spyOn(HTMLIFrameElement.prototype, "focus");
  openOnStage(() => {
    layout.value = { mode: 1, items: [next] }; focusedId.value = next.id;
    render(h("div", {}, h(FrameSlot, { item: next }), h(FrameLayer, {})), root);
  });
  const opened = root.querySelector<HTMLIFrameElement>('iframe[data-item="new-terminal"]');
  expect(opened).not.toBeNull();
  expect(focus.mock.contexts).toContain(opened);
});

it("focuses after attaching the stage from the launcher strip", () => {
  act(() => enterStrip());
  const focus = vi.spyOn(frame(), "focus");
  open();
  expect(focus).toHaveBeenCalledOnce();
});

it("routes focus only to the visible app without checkVisibility", () => {
  const f = frame();
  Object.defineProperty(f, "checkVisibility", { value: undefined });
  const focus = vi.spyOn(f, "focus");
  f.style.visibility = "hidden";
  open();
  expect(focus).not.toHaveBeenCalled();
  f.style.visibility = "visible";
  open();
  expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
  shown = false;
  open();
  expect(focus).toHaveBeenCalledOnce();
});

it("keeps native page keyboard ownership", () => {
  frame().setAttribute("data-native", "1");
  const focus = vi.spyOn(frame(), "focus");
  open();
  expect(focus).not.toHaveBeenCalled();
});

it("leaves a hidden or covered frame unfocused", () => {
  const focus = vi.spyOn(frame(), "focus");
  shown = false; open();
  expect(focus).not.toHaveBeenCalled();
  shown = true;
  vi.mocked(HTMLElement.prototype.checkVisibility).mockReturnValue(false);
  open();
  expect(focus).not.toHaveBeenCalled();
});

it("does not steal focus without activation or from a background window", () => {
  const focus = vi.spyOn(frame(), "focus");
  activated = false; open();
  expect(focus).not.toHaveBeenCalled();
  activated = true;
  vi.mocked(document.hasFocus).mockReturnValue(false); open();
  expect(focus).not.toHaveBeenCalled();
  vi.mocked(document.hasFocus).mockReturnValue(true);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden"); open();
  expect(focus).not.toHaveBeenCalled();
});

it("unregisters focus routing when the layer unmounts", () => {
  const focus = vi.spyOn(frame(), "focus");
  act(() => render(null, root));
  open();
  expect(focus).not.toHaveBeenCalled();
});

it("restores the render scheduler when navigation throws", () => {
  const previous = options.debounceRendering;
  expect(() => openOnStage(() => { throw new Error("navigation failed"); })).toThrow("navigation failed");
  expect(options.debounceRendering).toBe(previous);
});

it("does not mount an incompatible app and shows why in its kept slot", () => {
  act(() => {
    apps.value = [{ ...apps.peek()[0], enabled: false, notices: [{ kind: "host_range", keepSlot: true, message: "Update Mini to open Test." }] } as never];
  });
  expect(root.querySelector("iframe")).toBeNull();
  expect(root.querySelector('[role="status"]')?.textContent).toBe("Update Mini to open Test.");
});

it("tells the frame when only its corner radius changed", () => {
  root.className = "main pane";
  const corners = (r: string) => { for (const c of ["TopLeft", "TopRight", "BottomLeft", "BottomRight"]) root.style.setProperty(`border-${c.replace(/([a-z])([A-Z])/, "$1-$2").toLowerCase()}-radius`, r); };
  // A measured radius is kept until something that can change it happens; a window resize is one such moment, and it
  // leaves the rect as it was, so only the radius differs between the passes below.
  const remeasure = () => act(() => { window.dispatchEvent(new Event("resize")); syncFrameLayerNow(); });
  const host = () => frame().closest<HTMLElement>(".fl-host")?.style.borderRadius;
  corners("12px");
  remeasure();
  const rounded = host();
  expect(rounded).toContain("12px");
  const placed = vi.fn();
  const off = onPlaced(item.id, placed);
  remeasure();
  expect(placed).not.toHaveBeenCalled();
  corners("0px");
  remeasure();
  off();
  expect(host()).not.toBe(rounded);
  expect(placed).toHaveBeenCalledTimes(1);
});
