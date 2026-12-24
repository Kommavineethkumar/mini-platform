// Lasso a region without a drag: an arrow key puts a box on the page, arrows move it, Shift with an arrow resizes it, Enter takes it.
import { signal } from "@preact/signals";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const regionLasso = signal<unknown>(null);
const finishRegion = vi.fn(async () => {});
const cancelRegionLasso = vi.fn(() => { regionLasso.value = null; });
vi.mock("../pages", () => ({ pages: signal({}) }));
vi.mock("../regionLasso", () => ({ regionLasso, finishRegion, cancelRegionLasso, askAboutRegion: vi.fn(), copyRegion: vi.fn(), dropStaleRegion: vi.fn(), saveRegionText: vi.fn() }));
vi.mock("../shell", () => ({ occlude: () => () => {} }));
vi.mock("../state", () => ({ activeTab: signal({ id: "t1" }), tabs: signal({ tabs: [] }) }));
const { RegionLasso } = await import("./RegionLasso");
const { MIN_REGION, regionByKey } = await import("../core/regionLasso");

const bounds = { x: 0, y: 80, w: 1000, h: 600 };
const base = { tabId: "t1", url: "https://h.example/", bounds };
const page = { mediaType: "image/png", data: "UEFHRQ==" };
let root: HTMLElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); finishRegion.mockClear(); });
afterEach(() => { render(null, root); root.remove(); regionLasso.value = null; });
const key = async (name: string, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init });
  await act(async () => { document.activeElement?.dispatchEvent(event); });
  return event;
};
const start = async () => {
  regionLasso.value = { ...base, phase: "starting" };
  await act(() => { render(h(RegionLasso, { onMarkUp: undefined }), root); });
  await act(() => { regionLasso.value = { ...base, phase: "picking", page }; });
};

it("chooses the region with the keyboard alone and says how", async () => {
  await start();
  expect(document.activeElement).toBe(root.querySelector(".region-layer"));
  expect(root.querySelector(".region-tip")?.textContent).toContain("Arrow keys work too");
  expect((await key("ArrowDown")).defaultPrevented).toBe(true);
  expect(root.querySelector(".region-rect")).not.toBeNull();
  expect(root.querySelector(".region-tip")?.textContent).toContain("Enter takes it");
  await key("ArrowRight");
  await key("ArrowUp", { shiftKey: true });
  expect((await key("ArrowRight", { metaKey: true })).defaultPrevented).toBe(false);
  await key("Enter", { repeat: true });
  expect(finishRegion).not.toHaveBeenCalled();
  await key("Enter");
  expect(finishRegion).toHaveBeenCalledExactlyOnceWith({ x: 266, y: 230, w: 500, h: 284 });
});

it("keeps the box inside the page and never too small to take", () => {
  let box = regionByKey(null, "Enter", false, bounds);
  for (let i = 0; i < 100; i++) box = regionByKey(box, "ArrowRight", false, bounds);
  expect(box).toEqual({ x: 500, y: 230, w: 500, h: 300 });
  for (let i = 0; i < 100; i++) box = regionByKey(box, "ArrowUp", true, bounds);
  expect(box?.h).toBe(MIN_REGION);
  expect(regionByKey(box, "a", false, bounds)).toBeNull();
});

it("gives focus back to the button it was started from when it is cancelled", async () => {
  const opener = document.body.appendChild(document.createElement("button"));
  try {
    opener.focus();
    await start();
    expect(document.activeElement).not.toBe(opener);
    await key("Escape");
    expect(root.querySelector(".region-layer")).toBeNull();
    expect(document.activeElement).toBe(opener);
  } finally { opener.remove(); }
});
