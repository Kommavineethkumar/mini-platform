// @vitest-environment happy-dom
// "Change it by pointing" in the frame (labs.point): off by default, with no palette command and no overlay; on, the palette lists it and
// running it starts pointing mode, which holds occlusion, outlines the part under the pointer (or reached with Tab) with its name, and
// opens the part's settings in a panel by it. A plain choice changes in place (at once, with Undo and ⌘Z); another row opens Settings on
// that row; Esc closes the panel, then leaves.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Frame } from "../Frame";
import { PALETTE_COMMANDS, paletteCommands, runCommand } from "../commands";
import { api } from "../../api/client";
import { apps, contexts, layout, paletteOpen, route, sidebarCollapsed, sidebarHidden, winW } from "../../state/store";
import { densityPref } from "../../state/appearance";
import { textSizePref } from "../../state/looks";
import { setTextSize } from "@mini/kit";
import { labPoint, resetLabsForTest } from "../../state/labs";
import { phase, resetLayoutEditForTests, startEdit } from "../../state/layoutEdit";
import { occlusionReasons } from "../../state/occlusion";
import { politeText } from "../../state/announce";
import { emptyLayout } from "../../state/layout";
import { PARTS } from "./partRegistry";
import { pointPhase, pointTarget, pointUndo, resetPointForTests } from "./point";
import { controlFor } from "./pointControls";
import { POINT_COMMAND } from "./pointCommands";

vi.mock("../sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("../Panes", () => ({ Panes: () => null, isInteracting: () => false, ViewBody: () => null, PaneHeader: () => null, dropHoverSignal: { value: null } }));
vi.mock("../layer/FrameLayer", () => ({ FrameLayer: () => null }));
vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

const key = (k: string, o: KeyboardEventInit = {}) => act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); });
const settle = async () => { await act(async () => { await vi.dynamicImportSettled(); await new Promise((r) => setTimeout(r, 0)); }); await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const q = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s);
const layer = () => q(".pt");
const panel = () => q<HTMLElement>('.pt-panel[role="dialog"]');
/** The open panel, or a failed test. */
function shown(): HTMLElement { const p = panel(); if (!p) throw new Error("no panel"); return p; }
function must<T>(v: T | null | undefined, what: string): T { if (v == null) throw new Error(`missing ${what}`); return v; }
/** The panel's accessible name (its heading, through aria-labelledby). */
const panelName = () => { const id = panel()?.getAttribute("aria-labelledby"); return id ? document.getElementById(id)?.textContent ?? "" : ""; };
/** Rows that open Settings. */
const links = () => [...(panel()?.querySelectorAll<HTMLButtonElement>(".pt-link") ?? [])];
const row = (id: string) => must(shown().querySelector<HTMLElement>(`[data-point-setting="${id}"]`), id);
const tab = (id: string, label: string) => must([...row(id).querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent === label), label);
const undoBtn = () => [...(panel()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent === "Undo") ?? null;
const select = (id: string) => must(row(id).querySelector<HTMLSelectElement>("select"), `${id} list`);
const choose = (id: string, v: string) => act(() => { const s = select(id); s.value = v; s.dispatchEvent(new Event("change", { bubbles: true })); });
const undo = () => must(undoBtn(), "Undo");
const pointerAt = (type: string, x: number, y: number) => act(() => { layer()!.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true })); });

/** Give the shell's real regions boxes (happy-dom lays nothing out): the top bar across, the sidebar down the left, its list inside it. */
const BOXES: Record<string, [number, number, number, number]> = {
  "shell.topband": [260, 0, 1140, 44],
  "shell.sidebar": [0, 0, 260, 900],
  "shell.sidebar.list": [0, 120, 260, 600],
};
function layOut() {
  for (const el of document.querySelectorAll<HTMLElement>("[data-mini-region]")) {
    const b = BOXES[el.getAttribute("data-mini-region") ?? ""] ?? [0, 0, 0, 0];
    el.getBoundingClientRect = () => ({ x: b[0], y: b[1], left: b[0], top: b[1], width: b[2], height: b[3], right: b[0] + b[2], bottom: b[1] + b[3], toJSON() {} }) as DOMRect;
  }
}
const regionEl = (id: string) => q<HTMLElement>(`[data-mini-region="${id}"]`)!;
async function startPointing() {
  act(() => { runCommand(POINT_COMMAND); });
  // The overlay is its own chunk: the first load can take more than a tick.
  for (let i = 0; i < 50 && !layer(); i++) await settle();
  expect(pointPhase.value).toBe("pointing");
  expect(layer()).not.toBeNull();
}

let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = [];
  contexts.value = { local: [{ id: "w1", name: "Personal" }], accounts: [], active: { workspace: "w1" } } as never;
  winW.value = 1400; sidebarCollapsed.value = false;
  layout.value = emptyLayout();
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(Frame, {}), root));
  layOut();
});
afterEach(() => {
  act(() => { resetPointForTests(); resetLabsForTest(); resetLayoutEditForTests(); });
  act(() => { densityPref.value = "comfortable"; document.documentElement.removeAttribute("data-density"); setTextSize("default"); sidebarCollapsed.value = false; sidebarHidden.value = false; });
  act(() => render(null, root)); root.remove(); vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("switch", () => {
  it("turned off: no palette command, and running it by name does nothing", async () => {
    labPoint.value = false;
    const cmd = PALETTE_COMMANDS.find((c) => c.name === POINT_COMMAND)!;
    expect(cmd.title).toBe("Change it by pointing");
    expect(cmd.available()).toBe(false);
    expect(paletteCommands().filter((c) => c.available()).some((c) => c.name === POINT_COMMAND)).toBe(false);
    act(() => { runCommand(POINT_COMMAND); });
    await settle();
    expect(pointPhase.value).toBe("off");
    expect(layer()).toBeNull();
  });

  it("on, the palette lists it; it is not offered while the layout editor is up", () => {
    labPoint.value = true;
    expect(paletteCommands().filter((c) => c.available()).some((c) => c.name === POINT_COMMAND)).toBe(true);
    act(() => { startEdit(); });
    expect(PALETTE_COMMANDS.find((c) => c.name === POINT_COMMAND)!.available()).toBe(false);
  });

  it("turning the lab off while pointing leaves pointing", async () => {
    labPoint.value = true;
    await startPointing();
    act(() => { labPoint.value = false; });
    await settle();
    expect(pointPhase.value).toBe("off");
    expect(layer()).toBeNull();
  });
});

describe("pointing mode", () => {
  beforeEach(() => { labPoint.value = true; });

  it("starts from the palette, closes the palette, holds occlusion, announces itself, and Esc leaves", async () => {
    paletteOpen.value = true;
    await startPointing();
    expect(paletteOpen.value).toBe(false);
    expect(occlusionReasons.value).toContain("point");
    expect(layer()!.getAttribute("role")).toBe("application");
    expect(politeText.value).toMatch(/Change it by pointing/);
    key("Escape");
    await settle();
    expect(pointPhase.value).toBe("off");
    expect(layer()).toBeNull();
    expect(occlusionReasons.value).not.toContain("point");
  });

  it("outlines the innermost part under the pointer with its name", async () => {
    await startPointing();
    pointerAt("pointermove", 100, 300);
    expect(pointTarget.value).toBe(regionEl("shell.sidebar.list"));
    expect(q(".pt-box")).not.toBeNull();
    expect(q(".pt-tag")!.textContent).toContain("Sidebar list");
    pointerAt("pointermove", 100, 800);
    expect(pointTarget.value).toBe(regionEl("shell.sidebar"));
    expect(q(".pt-tag")!.textContent).toContain("Sidebar");
    pointerAt("pointermove", 600, 20);
    expect(pointTarget.value).toBe(regionEl("shell.topband"));
  });

  it("a click on a part opens a panel by it with its settings, each with its line, and Open in Settings", async () => {
    await startPointing();
    pointerAt("pointermove", 100, 300);
    pointerAt("pointerdown", 100, 300);
    await settle();
    expect(pointPhase.value).toBe("open");
    expect(shown().getAttribute("aria-modal")).toBe("false");
    expect(panelName()).toBe("Sidebar list settings");
    const want = PARTS["shell.sidebar.list"]?.settings ?? [];
    expect(want.length).toBeGreaterThan(0);
    for (const s of want) {
      const r = row(s.row);
      expect(r.textContent).toContain(s.title);
      expect(r.textContent).toContain(s.sub);
      // A plain choice is a live control named by its row; anything else opens Settings.
      if (controlFor(s)) expect(r.querySelector(`[role="radiogroup"][aria-label="${s.title}"], select[aria-label="${s.title}"]`)).not.toBeNull();
      else expect(r.matches(".pt-link")).toBe(true);
    }
    expect([...shown().querySelectorAll("button")].some((b) => b.textContent === "Open in Settings")).toBe(true);
    expect(undoBtn()).toBeNull();
  });

  it("Tab and the arrows move between parts in reading order, Enter opens, Esc closes the popover and then leaves", async () => {
    await startPointing();
    key("Tab");
    // Reading order: top to bottom, then left to right; the sidebar (x 0) comes before the top bar (x 260) on the first row.
    expect(pointTarget.value).toBe(regionEl("shell.sidebar"));
    expect(politeText.value === "" || /Sidebar/.test(politeText.value)).toBe(true);
    key("Tab");
    expect(pointTarget.value).toBe(regionEl("shell.topband"));
    key("ArrowDown");
    expect(pointTarget.value).toBe(regionEl("shell.sidebar.list"));
    key("Tab", { shiftKey: true });
    expect(pointTarget.value).toBe(regionEl("shell.topband"));
    key("ArrowRight"); key("ArrowRight");
    expect(pointTarget.value).toBe(regionEl("shell.sidebar")); // wraps
    key("Enter");
    await settle();
    expect(pointPhase.value).toBe("open");
    expect(panelName()).toBe("Sidebar settings");
    // Focus goes into the panel, on its first control (the sidebar's first row is a list of layouts).
    expect(shown().contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.getAttribute("aria-label")).toBe(PARTS["shell.sidebar"]?.settings[0]?.title);
    key("Escape");
    await settle();
    expect(pointPhase.value).toBe("pointing");
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(layer());
    expect(pointTarget.value).toBe(regionEl("shell.sidebar"));
    key("Escape");
    await settle();
    expect(pointPhase.value).toBe("off");
  });

  it("a row that is more than a choice opens Settings on its section and row, and pointing ends", async () => {
    await startPointing();
    pointerAt("pointerdown", 600, 20);
    await settle();
    const first = must(PARTS["shell.topband"]?.settings[0], "first row");
    const link = must(links()[0], "first link");
    expect(controlFor(first)).toBeUndefined();
    expect(link.textContent).toContain(first.title);
    expect(link.textContent).toContain("Opens in");
    act(() => { link.click(); });
    await settle();
    expect(pointPhase.value).toBe("off");
    expect(layer()).toBeNull();
    expect(route.value).toBe(`settings/${first.section}`);
    const page = layout.value.items.find((i) => i.viewId === "settings");
    expect(page?.params).toMatchObject({ section: first.section, row: first.row });
    // The route names the part, so Settings lists only its rows (pages/settings/partFilter.ts).
    expect(page?.params).toMatchObject({ part: "shell.topband", partName: "Top bar" });
    expect(typeof (page?.params as { partAt?: unknown } | undefined)?.partAt).toBe("number");
  });

  it("Open in Settings names the part in the route too", async () => {
    await startPointing();
    pointerAt("pointermove", 100, 300);
    pointerAt("pointerdown", 100, 300);
    await settle();
    const open = must([...shown().querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Open in Settings"), "Open in Settings");
    act(() => { open.click(); });
    await settle();
    expect(pointPhase.value).toBe("off");
    const first = must(PARTS["shell.sidebar.list"]?.settings[0], "first row");
    const page = layout.value.items.find((i) => i.viewId === "settings");
    expect(page?.params).toMatchObject({ section: first.section, row: first.row, part: "shell.sidebar.list", partName: "Sidebar list" });
  });

  it("a choice changes at once through the same setting, and Undo puts it back", async () => {
    await startPointing();
    pointerAt("pointerdown", 100, 300);
    await settle();
    act(() => { tab("density", "Compact").click(); });
    expect(densityPref.value).toBe("compact");
    expect(document.documentElement.getAttribute("data-density")).toBe("compact");
    expect(tab("density", "Compact").getAttribute("aria-checked")).toBe("true");
    expect(pointPhase.value).toBe("open");
    await settle();
    expect(politeText.value).toBe("Density: Compact.");
    expect(undo().getAttribute("aria-label")).toBe("Undo Density");
    act(() => { undo().click(); });
    expect(densityPref.value).toBe("comfortable");
    expect(document.documentElement.hasAttribute("data-density")).toBe(false);
    expect(undoBtn()).toBeNull();
    await settle();
    expect(politeText.value).toBe("Undid Density. Back to Comfortable.");
    expect(shown().contains(document.activeElement)).toBe(true);
  });

  it("changes to one row are one step for Undo, and Ctrl+Z undoes them back to the first value", async () => {
    await startPointing();
    pointerAt("pointerdown", 100, 300);
    await settle();
    const was = textSizePref.value;
    choose("text-size", "large");
    choose("text-size", "larger");
    expect(textSizePref.value).toBe("larger");
    act(() => { tab("density", "Compact").click(); });
    expect(pointUndo.value.map((c) => c.key)).toEqual(["appearance/text-size", "appearance/density"]);
    key("z", { ctrlKey: true });
    expect(densityPref.value).toBe("comfortable");
    expect(pointPhase.value).toBe("open");
    key("z", { ctrlKey: true });
    expect(textSizePref.value).toBe(was);
    expect(pointUndo.value).toEqual([]);
  });

  it("a press outside closes the panel and keeps the change; another part starts with nothing to undo", async () => {
    await startPointing();
    pointerAt("pointerdown", 100, 300);
    await settle();
    act(() => { tab("density", "Compact").click(); });
    pointerAt("pointerdown", 600, 20);
    await settle();
    expect(pointPhase.value).toBe("pointing");
    expect(panel()).toBeNull();
    expect(densityPref.value).toBe("compact");
    pointerAt("pointerdown", 600, 20);
    await settle();
    expect(panelName()).toBe("Top bar settings");
    expect(pointUndo.value).toEqual([]);
  });

  it("collapsing the sidebar from its own panel keeps the panel up, and Undo expands it again", async () => {
    await startPointing();
    pointerAt("pointerdown", 100, 800);
    await settle();
    expect(panelName()).toBe("Sidebar settings");
    act(() => { tab("sidebar", "Collapsed").click(); });
    await settle();
    expect(sidebarHidden.value).toBe(true);
    expect(panel()).not.toBeNull();
    expect(pointUndo.value).toHaveLength(1);
    act(() => { undo().click(); });
    expect(sidebarCollapsed.value).toBe(false);
    expect(sidebarHidden.value).toBe(false);
  });

  it("Tab stays inside the panel", async () => {
    await startPointing();
    pointerAt("pointerdown", 100, 300);
    await settle();
    const focusable = [...shown().querySelectorAll<HTMLElement>('button:not([tabindex="-1"]), select')];
    must(focusable.at(-1), "last control").focus();
    act(() => { must(document.activeElement, "focus").dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })); });
    expect(shown().contains(document.activeElement)).toBe(true);
    expect(pointPhase.value).toBe("open");
  });

  it("the window blurring leaves, except while one of the panel's lists is open", async () => {
    await startPointing();
    pointerAt("pointerdown", 100, 300);
    await settle();
    select("text-size").focus();
    act(() => { window.dispatchEvent(new Event("blur")); });
    expect(pointPhase.value).toBe("open");
    tab("density", "Comfortable").focus();
    act(() => { window.dispatchEvent(new Event("blur")); });
    await settle();
    expect(pointPhase.value).toBe("off");
    expect(layer()).toBeNull();
  });

  it("does nothing on empty space, and a right-click leaves", async () => {
    await startPointing();
    pointerAt("pointermove", 1300, 600);
    expect(pointTarget.value).toBeNull();
    pointerAt("pointerdown", 1300, 600);
    expect(pointPhase.value).toBe("pointing");
    act(() => { layer()!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    await settle();
    expect(pointPhase.value).toBe("off");
  });

  it("the layout editor opening ends pointing", async () => {
    await startPointing();
    act(() => { startEdit(); });
    await settle();
    expect(phase.value).not.toBe("off");
    expect(pointPhase.value).toBe("off");
  });
});

void api;
