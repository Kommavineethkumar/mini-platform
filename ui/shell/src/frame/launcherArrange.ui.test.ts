// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Launcher } from "./Launcher";
import { apps, focusedId, layout, winH, winW } from "../state/store";
import { launcher, launcherDrag, arrangeFor } from "../state/launcher";
import { politeText, resetAnnouncements } from "../state/announce";

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "user" }, manifest: { name, capabilities: [], views: [{ id: "main", slots: ["pane"] }], entry: { ui: "ui/index.html" } } }) as never;
let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  winW.value = 1400; winH.value = 900;
  apps.value = [app("a", "Alpha"), app("b", "Beta"), app("c", "Gamma")];
  layout.value = { mode: 1, items: [] }; focusedId.value = null;
  launcher.replacePinned(["a", "b", "c"]); resetAnnouncements(); launcher.show();
  root = document.createElement("div"); document.body.appendChild(root); act(() => render(h(Launcher, {}), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); launcher.hide(); launcher.replacePinned(null); arrangeFor.value = null; launcherDrag.value = null; apps.value = []; layout.value = { mode: 1, items: [] }; resetAnnouncements(); vi.unstubAllGlobals(); });
const tile = (id: string, group = "pinned") => root.querySelector<HTMLElement>(`.lc-grid[data-group="${group}"] .lc-row[data-app="${id}"] .lc-open`)!;
const key = (target: Element, k: string, o: KeyboardEventInit = {}) => act(() => { target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); });
const bar = () => root.querySelector<HTMLElement>('.lc-arrbar[role="toolbar"]');
const pinnedOrder = () => [...root.querySelectorAll<HTMLElement>('.lc-grid[data-group="pinned"] .lc-row')].map((r) => r.dataset.app);

it("keeps the launcher's structure and draws Pinned as its own grid", () => {
  expect(root.querySelector('.lc-panel[role="dialog"]')).not.toBeNull(); expect(root.querySelector("#lc-body")).not.toBeNull();
  expect(pinnedOrder()).toEqual(["a", "b", "c"]);
  expect(tile("a").id).toBe("lc-opt-a");
  expect(root.querySelector('.lc-row[data-app="a"] .lc-pin')!.getAttribute("aria-pressed")).toBe("true");
  // All apps leaves out what Pinned already shows: with every app pinned there is nothing left for it.
  expect(root.querySelectorAll('.lc-grid[data-group="all"] .lc-row')).toHaveLength(0);
});

it("Alt+Return opens the arrange bar and 2 splits", () => {
  tile("b").focus();
  key(tile("b"), "Enter", { altKey: true });
  expect(bar()).not.toBeNull(); expect(bar()!.getAttribute("aria-label")).toBe("Open Beta as");
  expect([...bar()!.querySelectorAll("button")].map((b) => b.dataset.target)).toEqual(["attach-right", "split", "dock-bottom", "window"]);
  expect(bar()!.querySelector('[data-target="dock-bottom"]')!.getAttribute("aria-disabled")).toBe("true");
  expect(bar()!.contains(document.activeElement)).toBe(true);
  key(document.activeElement!, "2");
  expect(layout.value.mode).toBe(2);
  expect(layout.value.items.map((i) => i.appId)).toEqual(["b"]);
  expect(launcher.open.value).toBe(false);
});

it("a target that is not available says why and keeps the bar", async () => {
  tile("a").focus();
  key(tile("a"), "Enter", { altKey: true });
  key(document.activeElement!, "3");
  await Promise.resolve();
  expect(politeText.value).toBe("Alpha cannot be shown in the dock.");
  expect(bar()).not.toBeNull(); expect(launcher.open.value).toBe(true); expect(layout.value.items).toEqual([]);
});

it("Alt+Shift+ArrowRight reorders a pin, announces it, and keeps focus on it", async () => {
  tile("a").focus();
  key(tile("a"), "ArrowRight", { altKey: true, shiftKey: true });
  await Promise.resolve();
  expect(launcher.pinned.value).toEqual(["b", "a", "c"]); expect(pinnedOrder()).toEqual(["b", "a", "c"]);
  expect(politeText.value).toBe("Alpha, position 2 of 3");
  expect(document.activeElement).toBe(tile("a"));
  key(tile("a"), "ArrowRight", { altKey: true, shiftKey: true });
  key(tile("a"), "ArrowRight", { altKey: true, shiftKey: true });
  await Promise.resolve();
  expect(launcher.pinned.value).toEqual(["b", "c", "a"]); expect(politeText.value).toBe("Alpha is already last.");
});

it("the tips under More… name the keys that move a pin, beside the drag", () => {
  const more = [...root.querySelectorAll<HTMLButtonElement>(".lc-foot button")].find((b) => b.textContent?.startsWith("More"));
  act(() => { more?.click(); });
  expect(root.querySelector(".lc-foot")?.textContent).toMatch(/Drag a tile to arrange it.*←.*→ move a pin/);
});

it("Return still opens the first result", () => {
  const input = root.querySelector<HTMLInputElement>('input[role="combobox"]')!;
  key(input, "Enter");
  expect(layout.value.items.map((i) => i.appId)).toEqual(["a"]); expect(layout.value.mode).toBe(1);
  expect(launcher.open.value).toBe(false);
});

it("Esc closes the bar before the launcher", () => {
  tile("c").focus();
  key(tile("c"), "Enter", { altKey: true });
  expect(bar()).not.toBeNull();
  key(document.activeElement!, "Escape");
  expect(bar()).toBeNull(); expect(launcher.open.value).toBe(true); expect(document.activeElement).toBe(tile("c"));
  key(document.activeElement!, "Escape");
  expect(launcher.open.value).toBe(false);
});

it("Esc clears what is typed before it closes the launcher, and the panel keeps its height while searching", () => {
  const input = root.querySelector<HTMLInputElement>('input[role="combobox"]')!, body = root.querySelector<HTMLElement>("#lc-body")!;
  Object.defineProperty(body, "offsetHeight", { configurable: true, value: 412 });
  const type = (t: string) => act(() => { input.value = t; input.dispatchEvent(new Event("input", { bubbles: true })); });
  type("gam");
  expect(root.querySelectorAll('.lc-grid[data-group="results"] .lc-row')).toHaveLength(1);
  expect(body.style.flexBasis).toBe("412px");
  key(input, "Escape");
  expect(launcher.open.value).toBe(true); expect(input.value).toBe(""); expect(body.style.flexBasis).toBe("");
  expect(document.activeElement).toBe(input); expect(pinnedOrder()).toEqual(["a", "b", "c"]);
  key(input, "Escape");
  expect(launcher.open.value).toBe(false);
});

it("a drag past 6 px lifts the tile, shows the drop targets, and a release on one arranges", () => {
  const t = tile("b");
  const ev = (type: string, x: number, y: number) => act(() => { t.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerId: 1, button: 0 })); });
  ev("pointerdown", 400, 300); ev("pointermove", 403, 302);
  expect(launcherDrag.value).toBeNull(); expect(document.querySelector(".lc-drop")).toBeNull();
  ev("pointermove", 1300, 400);
  expect(launcherDrag.value).toMatchObject({ appId: "b", from: "pinned", over: "attach-right" });
  expect(root.querySelector(".lc-panel")!.hasAttribute("data-dragging")).toBe(true);
  expect(root.querySelector('.lc-row[data-app="b"]')!.hasAttribute("data-lift")).toBe(true);
  expect(root.querySelector('.lc-drop[data-target="attach-right"]')!.classList.contains("hot")).toBe(true);
  expect(root.querySelectorAll(".lc-drop")).toHaveLength(4);
  ev("pointerup", 1300, 400);
  expect(launcherDrag.value).toBeNull(); expect(layout.value.items.map((i) => i.appId)).toEqual(["b"]); expect(launcher.open.value).toBe(false);
});

it("a drag released nowhere cancels and opens nothing", () => {
  const t = tile("b");
  const ev = (type: string, x: number, y: number) => act(() => { t.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerId: 1, button: 0 })); });
  ev("pointerdown", 400, 300); ev("pointermove", 500, 200); ev("pointerup", 500, 200);
  act(() => t.click());
  expect(layout.value.items).toEqual([]); expect(launcher.open.value).toBe(true); expect(document.querySelector(".lc-drop")).toBeNull();
});

it("gives focus back to what opened it when it closes", () => {
  act(() => render(null, root));
  const opener = document.createElement("button");
  document.body.appendChild(opener);
  opener.focus();
  launcher.show();
  act(() => render(h(Launcher, {}), root));
  expect(root.contains(document.activeElement)).toBe(true);
  act(() => render(null, root));
  expect(document.activeElement).toBe(opener);
  opener.remove();
});
