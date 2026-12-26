// Flow BRW-22: the layer shows the page picture and draws the dragged region; the card asks what to do with it.
import { signal } from "@preact/signals";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const regionLasso = signal<unknown>(null);
const finishRegion = vi.fn(async () => {});
const askAboutRegion = vi.fn(async () => {});
const copyRegion = vi.fn(async () => {});
const saveRegionText = vi.fn(async () => {});
const cancelRegionLasso = vi.fn(() => { regionLasso.value = null; });
const dropStaleRegion = vi.fn();
const occlude = vi.fn(() => () => {});
const activeTab = signal<{ id: string } | null>({ id: "t1" });
const tabs = signal({ tabs: [] });
vi.mock("../pages", () => ({ pages: signal({}) }));
vi.mock("../regionLasso", () => ({ regionLasso, finishRegion, askAboutRegion, copyRegion, cancelRegionLasso, dropStaleRegion, saveRegionText }));
vi.mock("../shell", () => ({ occlude }));
vi.mock("../state", () => ({ activeTab, tabs }));

const { RegionLasso } = await import("./RegionLasso");
const bounds = { x: 0, y: 80, w: 1000, h: 600 };
const page = { mediaType: "image/png", data: "UEFHRQ==" };
let root: HTMLDivElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); for (const f of [finishRegion, askAboutRegion, copyRegion, saveRegionText, cancelRegionLasso, dropStaleRegion, occlude]) f.mockClear(); activeTab.value = { id: "t1" }; });
afterEach(() => { render(null, root); root.remove(); regionLasso.value = null; });
const show = async () => { await act(async () => { render(h(RegionLasso, { onMarkUp: undefined }), root); }); };
const pointer = (type: string, x: number, y: number) => new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0, pointerId: 1 });

describe("Lasso a region layer (BRW-22)", () => {
  it("covers the page with its picture, holds the occlusion and turns a drag into a region", async () => {
    regionLasso.value = { phase: "picking", tabId: "t1", url: "https://h.example/", bounds, page };
    await show();
    const layer = root.querySelector<HTMLElement>(".region-layer") as HTMLElement;
    expect(layer.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,UEFHRQ==");
    expect(layer.textContent).toContain("Drag over the part you want · Esc cancels");
    expect(occlude).toHaveBeenCalledWith("Select part of the page");
    await act(async () => { layer.dispatchEvent(pointer("pointerdown", 120, 308)); });
    await act(async () => { layer.dispatchEvent(pointer("pointermove", 740, 512)); });
    expect(root.querySelector(".region-rect")).not.toBeNull();
    await act(async () => { layer.dispatchEvent(pointer("pointerup", 740, 512)); });
    expect(finishRegion).toHaveBeenCalledWith({ x: 120, y: 308, w: 620, h: 204 });
  });

  it.each([false, true])("respects focus moved while preparing the lasso picture (moved: %s)", async (moved) => {
    const opener = document.body.appendChild(document.createElement("button"));
    const address = document.body.appendChild(document.createElement("input"));
    const original = { tabId: "t1", url: "https://h.example/", bounds };
    try {
      opener.focus();
      regionLasso.value = { ...original, phase: "starting" };
      await show();
      expect(root.querySelector(".region-layer")).toBeNull();
      if (moved) address.focus();
      await act(() => { regionLasso.value = { ...original, phase: "picking", page }; });
      const layer = root.querySelector(".region-layer");
      expect(layer).not.toBeNull();
      expect(document.activeElement === (moved ? address : layer)).toBe(true);
    } finally {
      opener.remove();
      address.remove();
    }
  });

  it.each([false, true])("focuses the new action card without taking focus from elsewhere (moved: %s)", async (moved) => {
    const original = { tabId: "t1", url: "https://h.example/", bounds, page };
    regionLasso.value = { ...original, phase: "picking" };
    await show();
    const layer = root.querySelector(".region-layer");
    expect(document.activeElement).toBe(layer);
    const outside = document.body.appendChild(document.createElement("input"));
    try {
      if (moved) outside.focus();
      await act(() => { regionLasso.value = { ...original, phase: "picked", rect: { x: 120, y: 308, w: 620, h: 204 }, share: "62×34%", picture: page }; });
      const card = root.querySelector('[role="dialog"]');
      expect(card).not.toBeNull();
      expect(document.activeElement).toBe(moved ? outside : card);
    } finally { outside.remove(); }
  });

  it("asks what to do with the region: Ask about it, Copy image, Save text to Notes or Cancel", async () => {
    regionLasso.value = { phase: "picked", tabId: "t1", url: "https://h.example/", bounds, page, rect: { x: 120, y: 308, w: 620, h: 204 }, share: "62×34%", picture: page };
    await show();
    const card = root.querySelector<HTMLElement>("[role=dialog]") as HTMLElement;
    expect(card.textContent).toContain("Part selected");
    expect(card.textContent).toMatch(/\b\d+% of the page/);
    const press = async (name: string) => { const b = [...card.querySelectorAll("button")].find((x) => x.textContent?.includes(name)); await act(async () => { b?.click(); }); };
    await press("Ask about it");
    expect(askAboutRegion).toHaveBeenCalled();
    await press("Copy image");
    expect(copyRegion).toHaveBeenCalled();
    await press("Save text to Notes");
    expect(saveRegionText).toHaveBeenCalled();
    expect(card.querySelector("[role=status]")).toBeNull();
  });

  it("offers Mark it up only where Main hands it the way there (Labs, Mark up a page)", async () => {
    const rect = { x: 120, y: 308, w: 620, h: 204 };
    regionLasso.value = { phase: "picked", tabId: "t1", url: "https://h.example/", bounds, page, rect, share: "62×34%", picture: page };
    await show();
    const button = () => [...root.querySelectorAll("button")].find((b) => b.textContent === "Mark it up");
    expect(button()).toBeUndefined();
    const onMarkUp = vi.fn();
    await act(async () => { render(h(RegionLasso, { onMarkUp }), root); });
    await act(async () => { button()?.click(); });
    expect(onMarkUp).toHaveBeenCalledWith("t1", { rect, bounds });
    expect(cancelRegionLasso).toHaveBeenCalled();
  });

  it("says plainly when the region has no text for Notes", async () => {
    regionLasso.value = { phase: "picked", tabId: "t1", url: "https://h.example/", bounds, page, rect: { x: 120, y: 308, w: 620, h: 204 }, share: "62×34%", picture: page, notice: "This area has no text to keep. Notes keeps text." };
    await show();
    expect(root.querySelector("[role=dialog] [role=status]")?.textContent).toBe("This area has no text to keep. Notes keeps text.");
  });

  it("only cancels for a fresh, unhandled Escape outside of composition", async () => {
    regionLasso.value = { phase: "picking", tabId: "t1", url: "https://h.example/", bounds, page };
    await show();
    const layer = root.querySelector<HTMLElement>(".region-layer");
    if (!layer) throw new Error("Missing lasso");
    const send = async (init: KeyboardEventInit = {}, handled = false, legacyComposition = false) => {
      const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...init });
      if (handled) event.preventDefault();
      if (legacyComposition) Object.defineProperty(event, "keyCode", { value: 229 });
      await act(() => { layer.dispatchEvent(event); });
      return event;
    };
    expect((await send({ isComposing: true })).defaultPrevented).toBe(false);
    expect((await send({}, false, true)).defaultPrevented).toBe(false);
    expect((await send({ repeat: true })).defaultPrevented).toBe(false);
    expect((await send({ altKey: true })).defaultPrevented).toBe(false);
    await send({}, true);
    expect(cancelRegionLasso).not.toHaveBeenCalled();
    expect(layer.isConnected).toBe(true);
    expect((await send()).defaultPrevented).toBe(true);
    expect(cancelRegionLasso).toHaveBeenCalledOnce();
    expect(layer.isConnected).toBe(false);
  });

  it("Escape and another tab in front both cancel", async () => {
    regionLasso.value = { phase: "picking", tabId: "t1", url: "https://h.example/", bounds, page };
    await show();
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    expect(cancelRegionLasso).toHaveBeenCalled();
    regionLasso.value = { phase: "picking", tabId: "t1", url: "https://h.example/", bounds, page };
    cancelRegionLasso.mockClear();
    await act(async () => { activeTab.value = { id: "t2" }; });
    expect(cancelRegionLasso).toHaveBeenCalled();
  });
});

it("clears the lasso outline when a drag is cancelled and waits for a fresh drag", async () => {
  regionLasso.value = { phase: "picking", tabId: "t1", url: "https://h.example/", bounds, page };
  await show();
  const layer = root.querySelector<HTMLElement>(".region-layer")!;
  await act(async () => { layer.dispatchEvent(pointer("pointerdown", 120, 308)); });
  await act(async () => { layer.dispatchEvent(pointer("pointermove", 740, 512)); });
  expect(root.querySelector(".region-rect")).not.toBeNull();
  await act(async () => { layer.dispatchEvent(pointer("pointercancel", 740, 512)); });
  expect(root.querySelector(".region-rect")).toBeNull();
  await act(async () => { layer.dispatchEvent(pointer("pointerup", 740, 512)); });
  expect(finishRegion).not.toHaveBeenCalled();
  await act(async () => {
    layer.dispatchEvent(pointer("pointerdown", 200, 330));
    layer.dispatchEvent(pointer("pointerup", 500, 640));
  });
  expect(finishRegion).toHaveBeenCalledExactlyOnceWith({ x: 200, y: 330, w: 300, h: 310 });
});
