// @vitest-environment happy-dom
// "The bar knows the pane", previews (Labs: labs.bar, command.html#bar, BUILD.md row 15): with the bar open over a pane,
// selecting a pane or layout command the shell can describe draws its result as a ghost over the panes, in the palette's
// own scrim. Nothing runs until Return. App actions declare no preview, so they draw none; with the lab off, none at all.
import { keyWord } from "@mini/kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enterWord } from "@mini/kit";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout, paletteOpen, winH, winW } from "../state/store";
import { emptyLayout, type ViewItem } from "../state/layout";
import { labBar } from "../state/labs";
import { Palette } from "./Palette";
import { DOCK_SHARE, PREVIEW_COMMANDS, barPreview, rowCommand, type PreviewContext } from "./palette/preview";

const FILES = "dev.mini.files", NOTES = "dev.mini.notes";
const HOST_ACTIONS = [{ id: "notes.new", title: "New note", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes" }];
const { invoke } = vi.hoisted(() => ({ invoke: vi.fn(async () => ({ status: "ok" })) }));

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => HOST_ACTIONS, coreSettings: async () => ({}), iconUrl: () => "", invoke } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

let root: HTMLElement;
let els: HTMLElement[] = [];
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const input = () => root.querySelector<HTMLInputElement>(".pal-head input")!;
const selected = () => root.querySelector<HTMLElement>(".pal-item[aria-selected='true']");
const ghost = () => root.querySelector<HTMLElement>(".pal-scrim .pal-ghost-layer");
const boxes = (tone: string) => [...root.querySelectorAll<HTMLElement>(`.pal-ghost.${tone}`)].map((b) => [b.style.left, b.style.top, b.style.width, b.style.height].map((v) => parseFloat(v)));
const type = async (text: string) => { act(() => { input().value = text; input().dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };
/** Move the selection to the row titled `title`. */
async function select(title: string) {
  for (let i = 0; i < 40 && selected()?.querySelector(".a")?.textContent !== title; i++) {
    act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
    await flush();
  }
  expect(selected()?.querySelector(".a")?.textContent).toBe(title);
}

const rect = (x: number, y: number, w: number, hh: number) => ({ left: x, top: y, width: w, height: hh, right: x + w, bottom: y + hh, x, y, toJSON: () => ({}) }) as DOMRect;
function box(el: HTMLElement, r: [number, number, number, number]) { el.getBoundingClientRect = () => rect(...r); document.body.appendChild(el); els.push(el); return el; }
function pane(id: string, r: [number, number, number, number]) {
  const el = document.createElement("section"); el.className = "pane"; el.dataset.pane = id;
  const body = document.createElement("div"); body.className = "pbody"; body.getBoundingClientRect = () => rect(r[0], r[1] + 34, r[2], r[3] - 34);
  el.appendChild(body);
  return box(el, r);
}

function twoPanes() {
  apps.value = [FILES, NOTES].map((id) => ({ id, enabled: true, version: "1", scope: { kind: "personal" }, manifest: { name: id === NOTES ? "Notes" : "Files", views: [{ id: "main", title: "Main" }], actions: [] } })) as never;
  const f: ViewItem = { id: "f1", appId: FILES, viewId: "main", slot: "pane" };
  const n: ViewItem = { id: "n1", appId: NOTES, viewId: "main", slot: "pane" };
  layout.value = { mode: 2, items: [f, n] } as never;
  focusedId.value = "n1";
  const area = document.createElement("div"); area.className = "panes"; box(area, [100, 50, 1200, 800]);
  pane("f1", [100, 50, 600, 800]);
  pane("n1", [700, 50, 600, 800]);
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = []; layout.value = emptyLayout(); focusedId.value = null;
  winW.value = 1400; winH.value = 900;
  labBar.value = true;
  paletteOpen.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  for (const el of els) el.remove();
  els = [];
  labBar.value = false; paletteOpen.value = false;
  vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("bar previews", () => {
  it("draws the result of a layout command over the panes, and changes nothing until Return", async () => {
    twoPanes();
    const before = layout.value;
    act(() => render(h(Palette, {}), root)); await flush();
    expect(root.querySelector(".palette")!.classList.contains("anchored")).toBe(true);
    await type("restore default layout");
    await select("Restore default layout");
    expect(ghost()?.dataset.preview).toBe("layout.restoreDefault");
    expect(boxes("to")).toEqual([[100, 50, 1200, 800]]);
    expect(root.querySelector(".pal-ghost-cap")?.textContent).toContain("commit");
    // The row says the same in words, as its description.
    const desc = selected()!.getAttribute("aria-describedby")!;
    expect(document.getElementById(desc)?.textContent).toContain("One pane fills the workspace");
    expect(root.querySelector(".pal-preview-note")?.textContent).toContain(`Nothing changes until you press ${enterWord()}`);
    // Selecting it ran nothing.
    expect(layout.value).toBe(before);
    expect(invoke).not.toHaveBeenCalled();
    // Return asks its one line first (flow SHL-22); the step's Restore commits it.
    act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); }); await flush();
    expect(root.querySelector(".pal-confirm")?.textContent).toContain("Put the panes back to the default? Undo stays in the toast.");
    expect(layout.value).toBe(before);
    const restore = [...root.querySelectorAll<HTMLButtonElement>(".pal-confirm button")].find((b) => b.textContent === "Restore");
    expect(restore).toBeTruthy();
    act(() => { restore?.click(); }); await flush();
    expect(layout.value).not.toBe(before);
    expect(layout.value.mode).toBe(1);
  });

  it("previews an arrangement as its columns", async () => {
    twoPanes();
    act(() => render(h(Palette, {}), root)); await flush();
    await type("focus left 67");
    await select("Arrange: Focus left (67 / 33)");
    expect(boxes("to")).toEqual([[100, 50, 800, 800], [900, 50, 400, 800]]);
  });

  it("draws no preview for an app's own action, or with the bar not anchored", async () => {
    twoPanes();
    act(() => render(h(Palette, {}), root)); await flush();
    await select("New note");
    expect(ghost()).toBeNull();
    expect(selected()!.hasAttribute("aria-describedby")).toBe(false);
    act(() => render(null, root));
    // No pane on screen: centred palette, no previews.
    for (const el of els) el.remove();
    els = [];
    act(() => render(h(Palette, {}), root)); await flush();
    await type("restore default layout");
    await select("Restore default layout");
    expect(ghost()).toBeNull();
  });

  it("with the lab off there is no preview", async () => {
    labBar.value = false;
    twoPanes();
    act(() => render(h(Palette, {}), root)); await flush();
    await type("restore default layout");
    await select("Restore default layout");
    expect(ghost()).toBeNull();
    expect(root.querySelector(".pal-preview-note")).toBeNull();
    expect(selected()!.hasAttribute("aria-describedby")).toBe(false);
  });
});

describe("barPreview", () => {
  const ctx = (over: Partial<PreviewContext> = {}): PreviewContext => ({
    pane: { left: 700, top: 50, width: 600, height: 800 }, slot: "pane",
    cols: [{ left: 100, top: 50, width: 600, height: 800 }, { left: 700, top: 50, width: 600, height: 800 }], at: 1,
    area: { left: 100, top: 50, width: 1200, height: 800 }, win: { w: 1400, h: 900 }, ...over,
  });
  it("moves and swaps target the neighbouring column; none past the edge", () => {
    expect(barPreview("pane.move.left", ctx())!.boxes).toEqual([{ left: 700, top: 50, width: 600, height: 800, tone: "from" }, { left: 100, top: 50, width: 600, height: 800, tone: "to" }]);
    expect(barPreview("pane.move.right", ctx())).toBeNull();
    expect(barPreview("pane.swapNext", ctx())!.boxes[1]).toMatchObject({ left: 100, tone: "to" });
  });
  it("docking shows the lower part of the panes area; up only from the dock", () => {
    const d = barPreview("pane.dock", ctx())!.boxes[1]!;
    expect(d.top).toBe(Math.round(50 + 800 * (1 - DOCK_SHARE)));
    expect(barPreview("pane.move.up", ctx())).toBeNull();
    expect(barPreview("pane.move.up", ctx({ slot: "dock" }))).not.toBeNull();
  });
  it("covers popping out, filling the window and closing; nothing for unknown commands", () => {
    expect(barPreview("pane.popOut", ctx())!.label).toBe("Leaves for its own window");
    expect(barPreview("toggleSkin", ctx())!.boxes).toEqual([{ left: 0, top: 0, width: 1400, height: 900, tone: "to" }]);
    expect(barPreview("toggleSkin", ctx({ fullSkin: true }))).toBeNull();
    expect(barPreview("closeView", ctx())!.boxes.map((b) => b.tone)).toEqual(["from"]);
    expect(barPreview("openInbox", ctx())).toBeNull();
    expect(PREVIEW_COMMANDS).toContain("arrange.split-even");
  });
  it("reads a row's command only from shell command rows", () => {
    expect(rowCommand({ id: "command:layout.undo", kind: "view", title: "Undo", data: { command: "layout.undo" } })).toBe("layout.undo");
    expect(rowCommand({ id: "action:x", kind: "action", title: "X", data: { command: "layout.undo" } })).toBeNull();
  });
});
