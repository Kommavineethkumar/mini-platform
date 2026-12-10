// @vitest-environment happy-dom
// "Change it by pointing" needs a one-time hint (settings.html#point, Trade-offs): the first time ⌘, opens the whole Settings window
// while the lab could have pointed, a notice says ⌘, over a part opens only its settings, with Show me (which only starts pointing).
// Once shown, or once the gesture was used, never again; with the lab off, never.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Frame } from "../Frame";
import { runCommand } from "../commands";
import { apps, contexts, layout, route, sidebarCollapsed, toasts, winW } from "../../state/store";
import { api } from "../../api/client";
import { labPoint, resetLabsForTest } from "../../state/labs";
import { resetLayoutEditForTests } from "../../state/layoutEdit";
import { emptyLayout } from "../../state/layout";
import { pointPhase, pointTarget, pointVia, resetPointForTests } from "./point";
import { POINT_COMMAND } from "./pointCommands";
import { HOVER_FRESH_MS, pointGestureClock, resetPointGestureForTests } from "./pointGesture";
import { POINT_HINT_KEY, offerPointHint, pointHintSeen, pointHintText } from "./pointHint";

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
  resetPointGestureForTests();
  pointGestureClock.now = () => t;
  toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(Frame, {}), root));
  layOut();
});
afterEach(() => {
  act(() => { resetPointForTests(); resetLabsForTest(); resetLayoutEditForTests(); });
  act(() => render(null, root)); root.remove(); resetPointGestureForTests(); vi.unstubAllGlobals(); vi.clearAllMocks();
});

const hints = () => toasts.value.filter((x) => x.text === pointHintText(false) || x.text === pointHintText(true));

describe("pointHintText", () => {
  it("names this platform's Settings shortcut", () => {
    expect(pointHintText(true)).toBe("Next time, point at a part of Mini and press ⌘, to open only that part's settings.");
    expect(pointHintText(false)).toBe("Next time, point at a part of Mini and press Ctrl+, to open only that part's settings.");
  });
});

describe("the one-time hint", () => {
  beforeEach(async () => { labPoint.value = true; await settle(); });

  it("the first ⌘, that opens the whole Settings window raises it once, with Show me; the next one does not", async () => {
    settingsKey();
    await settle();
    expect(route.value).toBe("settings");
    expect(settingsPage()).toBeDefined();
    expect(hints()).toHaveLength(1);
    expect((hints()[0] as NonNullable<ReturnType<typeof hints>[number]>).action).toBe("Show me");
    expect(pointHintSeen()).toBe(true);
    expect(localStorage.getItem(POINT_HINT_KEY)).toBe("1");
    // The pointer resting where the person types: Settings again, and no second notice.
    pointer("pointermove", 100, 300);
    t += HOVER_FRESH_MS + 1;
    settingsKey();
    await settle();
    expect(route.value).toBe("settings");
    expect(hints()).toHaveLength(1);
  });

  it("Show me only starts pointing: nothing is changed or saved", async () => {
    settingsKey();
    await settle();
    const h = (hints()[0] as NonNullable<ReturnType<typeof hints>[number]>);
    act(() => { h.onAction?.(); });
    for (let i = 0; i < 50 && !q(".pt"); i++) await settle();
    expect(pointPhase.value).toBe("pointing");
    expect(pointVia.value).toBe("palette");
    expect(panel()).toBeNull();
    expect(vi.mocked(api.saveCoreSettings)).not.toHaveBeenCalled();
    key("Escape");
    await settle();
    expect(pointPhase.value).toBe("off");
  });

  it("Show me does nothing once pointing can't start (the lab went off)", async () => {
    settingsKey();
    await settle();
    const h = (hints()[0] as NonNullable<ReturnType<typeof hints>[number]>);
    act(() => { labPoint.value = false; });
    act(() => { h.onAction?.(); });
    await settle();
    expect(pointPhase.value).toBe("off");
  });

  it("is never raised once the gesture was used", async () => {
    pointer("pointermove", 100, 300);
    settingsKey();
    await waitPanel();
    expect(pointPhase.value).toBe("open");
    expect(pointHintSeen()).toBe(true);
    key("Escape");
    await settle();
    t += HOVER_FRESH_MS + 1;
    settingsKey();
    await settle();
    expect(route.value).toBe("settings");
    expect(hints()).toHaveLength(0);
  });

  it("a two-finger long press counts as using the gesture", async () => {
    pointGestureClock.longPressMs = 20;
    pointer("pointerdown", 90, 300, { pointerType: "touch", pointerId: 1 });
    pointer("pointerdown", 110, 300, { pointerType: "touch", pointerId: 2 });
    await act(async () => { await new Promise((r) => setTimeout(r, 40)); });
    await waitPanel();
    expect(pointPhase.value).toBe("open");
    expect(pointHintSeen()).toBe(true);
    pointer("pointerup", 90, 300, { pointerType: "touch", pointerId: 1 });
    pointer("pointerup", 110, 300, { pointerType: "touch", pointerId: 2 });
    key("Escape");
    await settle();
  });

  it("is not raised when ⌘, leaves palette pointing with nothing outlined, or opens a panel's first row", async () => {
    act(() => { runCommand(POINT_COMMAND); });
    for (let i = 0; i < 50 && !q(".pt"); i++) await settle();
    expect(pointTarget.value).toBeNull();
    settingsKey();
    await settle();
    expect(route.value).toBe("settings");
    expect(hints()).toHaveLength(0);
    expect(pointHintSeen()).toBe(false);
  });

  it("a device that already saw it stays quiet", async () => {
    resetPointGestureForTests();
    pointGestureClock.now = () => t;
    localStorage.setItem(POINT_HINT_KEY, "1");
    settingsKey();
    await settle();
    expect(route.value).toBe("settings");
    expect(hints()).toHaveLength(0);
  });
});

describe("with the lab off", () => {
  it("⌘, opens Settings with no notice and nothing remembered", async () => {
    labPoint.value = false;
    await settle();
    settingsKey();
    await settle();
    expect(route.value).toBe("settings");
    expect(hints()).toHaveLength(0);
    expect(pointHintSeen()).toBe(false);
    expect(localStorage.getItem(POINT_HINT_KEY)).toBeNull();
    expect(offerPointHint()).toBe(false);
  });
});
