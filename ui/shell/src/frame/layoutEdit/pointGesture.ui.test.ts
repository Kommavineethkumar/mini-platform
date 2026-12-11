// @vitest-environment happy-dom
// "Change it by pointing" as a gesture (settings.html#point): ⌘, (Ctrl+,) over a part opens only that part's settings in place; with no
// part being pointed at, the lab off, or the pointer resting, left or just clicked, ⌘, opens Settings as before. A panel the gesture
// opened closes in one Esc and gives focus back; ⌘, again opens Settings on the part's first row. On touch, a two-finger long press.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Frame } from "../Frame";
import { runCommand } from "../commands";
import { apps, contexts, layout, route, sidebarCollapsed, winW } from "../../state/store";
import { labPoint, resetLabsForTest } from "../../state/labs";
import { resetLayoutEditForTests } from "../../state/layoutEdit";
import { emptyLayout } from "../../state/layout";
import { PARTS } from "./partRegistry";
import { pointPhase, pointTarget, pointVia, resetPointForTests } from "./point";
import { POINT_COMMAND } from "./pointCommands";
import { HOVER_FRESH_MS, pointGestureClock, resetPointGestureForTests } from "./pointGesture";

vi.mock("../sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("../Panes", () => ({ Panes: () => null, isInteracting: () => false, ViewBody: () => null, PaneHeader: () => null, dropHoverSignal: { value: null } }));
vi.mock("../layer/FrameLayer", () => ({ FrameLayer: () => null }));
vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

const key = (k: string, o: KeyboardEventInit = {}) => act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); });
/** ⌘, on a Mac, Ctrl+, elsewhere: both modifiers, so it is the Settings shortcut whichever platform the test thinks it is on. */
const settingsKey = () => key(",", { metaKey: true, ctrlKey: true });
const settle = async () => { await act(async () => { await vi.dynamicImportSettled(); await new Promise((r) => setTimeout(r, 0)); }); await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const q = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s);
const panel = () => q<HTMLElement>('.pt-panel[role="dialog"]');
const panelName = () => { const id = panel()?.getAttribute("aria-labelledby"); return id ? document.getElementById(id)?.textContent ?? "" : ""; };
async function waitPanel() { for (let i = 0; i < 50 && !panel(); i++) await settle(); }
const pointer = (type: string, x: number, y: number, o: PointerEventInit = {}, target: EventTarget = window) =>
  act(() => { target.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true, pointerType: "mouse", ...o })); });
const settingsPage = () => layout.value.items.find((i) => i.viewId === "settings");

const BOXES: Record<string, [number, number, number, number]> = {
  "shell.topband": [260, 0, 1140, 44],
  "shell.sidebar": [0, 0, 260, 900],
  "shell.sidebar.list": [0, 120, 260, 600],
  "shell.pane-body": [260, 44, 1140, 856],
};
const boxed = (el: HTMLElement, b: [number, number, number, number]) => {
  el.getBoundingClientRect = () => ({ x: b[0], y: b[1], left: b[0], top: b[1], width: b[2], height: b[3], right: b[0] + b[2], bottom: b[1] + b[3], toJSON() {} }) as DOMRect;
};
function layOut() { for (const el of document.querySelectorAll<HTMLElement>("[data-mini-region]")) boxed(el, BOXES[el.getAttribute("data-mini-region") ?? ""] ?? [0, 0, 0, 0]); }

let root: HTMLElement;
let t = 1_000_000;
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = [];
  contexts.value = { local: [{ id: "w1", name: "Personal" }], accounts: [], active: { workspace: "w1" } } as never;
  winW.value = 1400; sidebarCollapsed.value = false;
  layout.value = emptyLayout();
  route.value = "";
  t = 1_000_000;
  pointGestureClock.now = () => t;
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(Frame, {}), root));
  layOut();
});
afterEach(() => {
  act(() => { resetPointForTests(); resetLabsForTest(); resetLayoutEditForTests(); });
  act(() => render(null, root)); root.remove(); resetPointGestureForTests(); vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("⌘, with the lab off", () => {
  it("opens Settings, even over a part", async () => {
    labPoint.value = false;
    await settle();
    pointer("pointermove", 100, 300);
    settingsKey();
    await settle();
    expect(pointPhase.value).toBe("off");
    expect(route.value).toBe("settings");
    expect(settingsPage()).toBeDefined();
  });
});

describe("⌘, over a part", () => {
  beforeEach(async () => { labPoint.value = true; await settle(); });

  it("opens only that part's panel, in place, with no pointing hint, and one Esc gives focus back", async () => {
    const before = document.createElement("button");
    before.textContent = "Somewhere";
    document.body.appendChild(before);
    before.focus();
    pointer("pointermove", 100, 300);
    settingsKey();
    expect(pointPhase.value).toBe("open");
    expect(pointVia.value).toBe("gesture");
    await waitPanel();
    expect(panelName()).toBe("Sidebar list settings");
    expect(panel()!.contains(document.activeElement)).toBe(true);
    expect(q(".pt-hint")).toBeNull();
    expect(route.value).toBe("");
    expect(settingsPage()).toBeUndefined();
    key("Escape");
    await settle();
    expect(pointPhase.value).toBe("off");
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(before);
    before.remove();
  });

  it("⌘, again opens Settings on the part's first row", async () => {
    pointer("pointermove", 600, 20);
    settingsKey();
    await waitPanel();
    expect(panelName()).toBe("Top bar settings");
    expect(panel()!.textContent).toContain("Open in Settings");
    settingsKey();
    await settle();
    const first = PARTS["shell.topband"]!.settings[0]!;
    expect(pointPhase.value).toBe("off");
    expect(route.value).toBe(`settings/${first.section}`);
    expect(settingsPage()?.params).toMatchObject({ section: first.section, row: first.row, part: "shell.topband", partName: "Top bar" });
  });

  it("a press outside the gesture's panel leaves pointing", async () => {
    pointer("pointermove", 100, 300);
    settingsKey();
    await waitPanel();
    pointer("pointerdown", 900, 600, {}, q(".pt")!);
    await settle();
    expect(pointPhase.value).toBe("off");
  });

  it("over an app frame, the pane is the part (the pointer entering the frame is all the shell sees)", async () => {
    const body = document.createElement("div");
    body.setAttribute("data-mini-region", "shell.pane-body");
    const frame = document.createElement("iframe"); // not attached: happy-dom does not load frames, and only its box is read
    document.querySelector(".shell")!.appendChild(body);
    boxed(body, BOXES["shell.pane-body"]!);
    boxed(frame, BOXES["shell.pane-body"]!);
    // The pointer crosses the frame's left edge, from the sidebar: reported in the shell at the edge, with the frame as where it went.
    pointer("pointerout", 260, 400, { relatedTarget: frame }, document.querySelector(".sidebar") ?? document.body);
    settingsKey();
    await waitPanel();
    expect(panelName()).toBe("Pane settings");
    key("Escape");
    await settle();
    body.remove();
  });
});

describe("⌘, with nothing pointed at opens Settings as before", () => {
  beforeEach(async () => { labPoint.value = true; await settle(); });
  const expectSettings = async () => {
    settingsKey();
    await settle();
    expect(pointPhase.value).toBe("off");
    expect(q(".pt")).toBeNull();
    expect(route.value).toBe("settings");
  };

  it("the pointer has not moved", expectSettings);

  it("the pointer rested longer than a few seconds (where the person types)", async () => {
    pointer("pointermove", 100, 300);
    t += HOVER_FRESH_MS + 1;
    await expectSettings();
  });

  it("the pointer left the window", async () => {
    pointer("pointermove", 100, 300);
    pointer("pointerout", -1, 300, { relatedTarget: null }, document.body);
    await expectSettings();
  });

  it("the last thing the pointer did was a click; moving on counts again", async () => {
    pointer("pointermove", 100, 300);
    pointer("pointerdown", 100, 300);
    pointer("pointermove", 102, 301); // a hand's tremble is not pointing
    await expectSettings();
    pointer("pointermove", 120, 330);
    settingsKey();
    expect(pointPhase.value).toBe("open");
    await waitPanel();
    key("Escape");
    await settle();
  });

  it("while pointing from the palette, ⌘, opens the outlined part, or Settings when none is", async () => {
    act(() => { runCommand(POINT_COMMAND); });
    for (let i = 0; i < 50 && !q(".pt"); i++) await settle();
    pointer("pointermove", 600, 20, {}, q(".pt")!);
    expect(pointTarget.value).toBe(q('[data-mini-region="shell.topband"]'));
    settingsKey();
    await waitPanel();
    expect(panelName()).toBe("Top bar settings");
    // A panel from the palette closes back to pointing, as before.
    key("Escape");
    await settle();
    expect(pointPhase.value).toBe("pointing");
    act(() => { pointTarget.value = null; });
    await expectSettings();
  });
});

describe("two-finger long press on touch", () => {
  beforeEach(async () => { labPoint.value = true; pointGestureClock.longPressMs = 20; await settle(); });
  const finger = (type: string, id: number, x: number, y: number) => pointer(type, x, y, { pointerType: "touch", pointerId: id, isPrimary: id === 1 });
  const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

  it("opens the part's panel, and the fingers lifting press nothing under them", async () => {
    const pressed = vi.fn();
    const btn = document.createElement("button");
    document.body.appendChild(btn);
    btn.addEventListener("click", pressed);
    finger("pointerdown", 1, 580, 20);
    finger("pointerdown", 2, 620, 24);
    await wait(40);
    expect(pointPhase.value).toBe("open");
    expect(pointVia.value).toBe("gesture");
    await waitPanel();
    expect(panelName()).toBe("Top bar settings");
    act(() => { btn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); });
    expect(pressed).not.toHaveBeenCalled();
    finger("pointerup", 1, 580, 20);
    finger("pointerup", 2, 620, 24);
    t += 1000;
    act(() => { btn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); });
    expect(pressed).toHaveBeenCalledTimes(1);
    btn.remove();
  });

  it("the lab going off while the fingers are down: no panel opens, and a later press goes through", async () => {
    const pressed = vi.fn();
    const btn = document.createElement("button");
    document.body.appendChild(btn);
    btn.addEventListener("click", pressed);
    finger("pointerdown", 1, 580, 20);
    finger("pointerdown", 2, 620, 24);
    act(() => { labPoint.value = false; });
    await settle();
    await wait(40);
    expect(pointPhase.value).toBe("off");
    act(() => { btn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); });
    expect(pressed).toHaveBeenCalledTimes(1);
    btn.remove();
  });

  it("one finger, a finger that moves (a swipe), or a lift before the time do nothing", async () => {
    finger("pointerdown", 1, 100, 300);
    await wait(40);
    expect(pointPhase.value).toBe("off");
    finger("pointerdown", 2, 120, 300);
    finger("pointermove", 2, 120, 360);
    await wait(40);
    expect(pointPhase.value).toBe("off");
    finger("pointerup", 1, 100, 300);
    finger("pointerup", 2, 120, 360);
    finger("pointerdown", 3, 100, 300);
    finger("pointerdown", 4, 120, 300);
    finger("pointerup", 4, 120, 300);
    await wait(40);
    expect(pointPhase.value).toBe("off");
  });

  it("does nothing with the lab off", async () => {
    act(() => { labPoint.value = false; });
    await settle();
    finger("pointerdown", 1, 580, 20);
    finger("pointerdown", 2, 620, 24);
    await wait(40);
    expect(pointPhase.value).toBe("off");
  });
});
