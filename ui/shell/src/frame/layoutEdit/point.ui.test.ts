// @vitest-environment happy-dom
// "Change it by pointing" in the frame (labs.point): off by default, with no palette command and no overlay; on, the palette lists it and
// running it starts pointing mode, which holds occlusion, outlines the part under the pointer (or reached with Tab) with its name, and
// opens the part's settings in a popover by it. A row opens Settings on that row; Esc closes the popover, then leaves.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Frame } from "../Frame";
import { PALETTE_COMMANDS, paletteCommands, runCommand } from "../commands";
import { api } from "../../api/client";
import { apps, contexts, layout, paletteOpen, route, sidebarCollapsed, winW } from "../../state/store";
import { labPoint, resetLabsForTest } from "../../state/labs";
import { phase, resetLayoutEditForTests, startEdit } from "../../state/layoutEdit";
import { occlusionReasons } from "../../state/occlusion";
import { politeText } from "../../state/announce";
import { emptyLayout } from "../../state/layout";
import { PARTS } from "./partRegistry";
import { pointPhase, pointTarget, resetPointForTests } from "./point";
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
const menu = () => q<HTMLElement>('[role="menu"]');
const rows = () => [...(menu()?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];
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
  act(() => render(null, root)); root.remove(); vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("switch", () => {
  it("is off by default: no palette command, and running it by name does nothing", async () => {
    expect(labPoint.value).toBe(false);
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

  it("a click on a part lists its settings, each with its line, and Open in Settings", async () => {
    await startPointing();
    pointerAt("pointermove", 100, 300);
    pointerAt("pointerdown", 100, 300);
    await settle();
    expect(pointPhase.value).toBe("open");
    expect(menu()!.getAttribute("aria-label")).toBe("Sidebar list settings");
    const want = PARTS["shell.sidebar.list"]!.settings;
    const r = rows();
    expect(r).toHaveLength(want.length + 1);
    want.forEach((s, i) => { expect(r[i]!.textContent).toContain(s.title); expect(r[i]!.textContent).toContain(s.sub); });
    expect(r.at(-1)!.textContent).toContain("Open in Settings");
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
    expect(menu()!.getAttribute("aria-label")).toBe("Sidebar settings");
    key("Escape");
    await settle();
    expect(pointPhase.value).toBe("pointing");
    expect(menu()).toBeNull();
    expect(pointTarget.value).toBe(regionEl("shell.sidebar"));
    key("Escape");
    await settle();
    expect(pointPhase.value).toBe("off");
  });

  it("a row opens Settings on its section and row, and pointing ends", async () => {
    await startPointing();
    pointerAt("pointerdown", 600, 20);
    await settle();
    const first = PARTS["shell.topband"]!.settings[0]!;
    act(() => { rows()[0]!.click(); });
    await settle();
    expect(pointPhase.value).toBe("off");
    expect(layer()).toBeNull();
    expect(route.value).toBe(`settings/${first.section}`);
    const page = layout.value.items.find((i) => i.viewId === "settings");
    expect(page?.params).toMatchObject({ section: first.section, row: first.row });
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
