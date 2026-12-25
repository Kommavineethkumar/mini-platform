// @vitest-environment happy-dom
// Choosing an area with the keyboard alone. Before this the layer only took a drag: the keyboard could open it and leave it, no more.
// Nothing is asked of an app until Enter, Escape at any point asks nothing, and the card that opens on the picture has the keyboard.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, type MockInstance, vi } from "vitest";
import { politeText, resetAnnouncements } from "../state/announce";
import { closeLasso, lassoRun, lassoSelection } from "../state/lasso";
import { captureDeps, KEY_STEP, lassoCapturing, startLassoCapture } from "../state/lassoCapture";
import { focusedId } from "../state/store";
import { Lasso } from "./Lasso";
import { LassoCapture } from "./LassoCapture";

const PNG = { output: { mediaType: "image/png", data: "AAAA" } };
let root: HTMLElement, field: HTMLInputElement;
let ask: MockInstance<typeof captureDeps.ask>;
const layer = () => document.querySelector<HTMLElement>(".lc");
const box = () => { const s = document.querySelector<HTMLElement>(".lc-box")?.style; return s ? [s.left, s.top, s.width, s.height].map(Number.parseFloat) : null; };
const key = (k: string, o: KeyboardEventInit = {}) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o }); act(() => { (document.activeElement ?? document.body).dispatchEvent(e); }); return e; };
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); });
const start = () => act(() => { startLassoCapture(); });

beforeEach(() => {
  vi.stubGlobal("innerWidth", 1000);
  vi.stubGlobal("innerHeight", 800);
  const frame = (id: string, appName: string, x: number) => ({ id, app: `dev.mini.${id}`, appName, box: { x, y: 100, w: 400, h: 600 }, layout: { w: 400, h: 600 } });
  vi.spyOn(captureDeps, "frames").mockReturnValue([frame("notes", "Notes", 0), frame("browser", "Browser", 400)]);
  ask = vi.spyOn(captureDeps, "ask").mockResolvedValue(PNG);
  focusedId.value = "browser";
  root = document.createElement("div");
  field = document.createElement("input");
  document.body.append(field, root);
  field.focus();
  act(() => render([h(Lasso, {}), h(LassoCapture, {})], root));
});
afterEach(() => {
  act(() => { closeLasso(); lassoCapturing.value = false; focusedId.value = null; });
  act(() => render(null, root));
  root.remove(); field.remove();
  resetAnnouncements();
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

it("an arrow key puts a box on the app in front, arrows move it and Shift with arrows sizes it", () => {
  start();
  expect(document.activeElement).toBe(layer());
  expect(box()).toBeNull(); // nothing is chosen for someone about to drag
  expect(document.querySelector(".lc-hint")?.textContent).toContain("press an arrow key");
  key("ArrowRight");
  expect(box()).toEqual([500, 250, 200, 300]);
  expect(document.querySelector(".lc-size")?.textContent).toBe("200 × 300 · Browser");
  expect(document.querySelector(".lc-hint")?.textContent).toContain("Enter to capture");
  key("ArrowLeft"); key("ArrowDown");
  expect(box()).toEqual([500 - KEY_STEP, 250 + KEY_STEP, 200, 300]);
  key("ArrowRight", { shiftKey: true }); key("ArrowUp", { shiftKey: true });
  expect(box()).toEqual([500 - KEY_STEP, 250 + KEY_STEP, 200 + KEY_STEP, 300 - KEY_STEP]);
  expect(ask).not.toHaveBeenCalled();
});

it("the box stays in the window and never gets too small to capture", () => {
  start(); key("ArrowRight");
  for (let i = 0; i < 80; i++) key("ArrowRight");
  expect(box()).toEqual([800, 250, 200, 300]);
  for (let i = 0; i < 80; i++) key("ArrowDown", { shiftKey: true });
  expect(box()).toEqual([800, 250, 200, 550]);
  for (let i = 0; i < 80; i++) key("ArrowLeft", { shiftKey: true });
  expect(box()?.[2]).toBe(12);
  for (let i = 0; i < 80; i++) { key("ArrowLeft"); key("ArrowUp"); }
  expect(box()?.slice(0, 2)).toEqual([0, 0]);
});

it("Escape asks no app for anything, says so, and gives the keyboard back", async () => {
  start(); key("ArrowRight"); key("ArrowRight"); key("Escape");
  await settle();
  expect(layer()).toBeNull();
  expect(ask).not.toHaveBeenCalled();
  expect(lassoSelection.value).toBeNull();
  expect(politeText.value).toBe("Cancelled. Nothing was captured.");
  expect(document.activeElement).toBe(field);
});

it("only Enter on a chosen area takes the picture, and the card then has the keyboard with nothing sent", async () => {
  start();
  key("Enter", { repeat: true }); // still held down from the palette
  expect(box()).toBeNull();
  key("Enter"); // no area yet: this shows one
  expect(box()).not.toBeNull();
  expect(ask).not.toHaveBeenCalled();
  key("Enter", { repeat: true });
  expect(ask).not.toHaveBeenCalled();
  key("Enter");
  await settle();
  expect(ask).toHaveBeenCalledExactlyOnceWith("browser", { x: 100, y: 150, w: 200, h: 300 });
  const card = document.querySelector<HTMLElement>(".ls");
  expect(document.activeElement).toBe(card);
  key("Enter"); // on the card itself this picks nothing
  expect(lassoRun.value.status).toBe("idle");
  key("ArrowDown");
  expect(document.activeElement?.getAttribute("role")).toBe("option");
  key("Escape");
  await settle();
  expect(lassoSelection.value).toBeNull();
  expect(document.activeElement).toBe(field);
});

it("Tab does not reach the shell behind the layer, and a drag still works after the arrow keys", async () => {
  start(); key("ArrowRight");
  expect(key("Tab").defaultPrevented).toBe(true);
  const pointer = (type: string, x: number, y: number) => act(() => { layer()?.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, button: 0, pointerId: 1, bubbles: true, cancelable: true })); });
  pointer("pointerdown", 20, 120); pointer("pointermove", 120, 220);
  expect(box()).toEqual([20, 120, 100, 100]);
  pointer("pointerup", 120, 220);
  await settle();
  expect(ask).toHaveBeenCalledExactlyOnceWith("notes", { x: 20, y: 20, w: 100, h: 100 });
  expect(document.querySelector(".ls")?.contains(document.activeElement)).toBe(false); // the card opened by a drag takes no focus, as before
});
