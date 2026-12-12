// @vitest-environment happy-dom
// "Change it by pointing" inside app frames, a number changed in place (docs/design/mini-vision/settings.html#point: "Try the Sidebar,
// the top band or the text"). With `labs.pointlive` on, a number of Mini's own apps whose range Mini knows (the Terminal's Font size,
// the island's Entries shown, Voice's Speaking rate, the Browser's tab sleep) steps in the part's panel: a button each way, one step a
// press, never past the app's own bounds, saved through the app's own settings route, with the panel's Undo, ⌘Z and the notice after
// it closes. With the switch off, or for a number with no known range, the row stays a link and nothing is saved.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { markReady, registerFrame } from "../bridge";
import { apps, contexts, layout, toasts } from "../../state/store";
import { emptyLayout } from "../../state/layout";
import { labPoint, labPointLive, resetLabsForTest } from "../../state/labs";
import { api } from "../../api/client";
import { pointPhase, pointUndo, resetPointForTests, startPointing } from "./point";
import { resetPointFrameForTests, type AppSettingInfo } from "./pointFrame";
import { NUMBER_RANGES, appControlKind, clampNumber, controlValue, numberRange, resetPointAppControlsForTests, stepNumber, valueWords } from "./pointAppControls";
import { forgetPointKeepKeyForTests } from "./pointKeep";
import PointOverlay from "./PointOverlay";

vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return {
    ...m,
    api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})), settings: vi.fn(), saveSettings: vi.fn() },
  };
});

const TERMINAL = "dev.mini.terminal";
type Posted = { type: string; [k: string]: unknown };
const fakeWin = () => ({ postMessage: vi.fn() }) as unknown as Window & { postMessage: ReturnType<typeof vi.fn> };
const sent = (w: { postMessage: ReturnType<typeof vi.fn> }) => w.postMessage.mock.calls.map(([m]) => m as Posted);
const say = (source: Window, data: Record<string, unknown>) => act(() => { window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, ...data }, source: source as unknown as MessageEventSource, origin: "null" })); });
const box = (el: Element, x: number, y: number, w: number, hh: number) => { el.getBoundingClientRect = () => ({ x, y, left: x, top: y, width: w, height: hh, right: x + w, bottom: y + hh, toJSON() {} }) as DOMRect; };
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
const q = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s);
const layer = () => must(q<HTMLElement>(".pt"));
const pointerAt = (type: string, x: number, y: number) => act(() => { layer().dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true })); });
const key = (k: string, mods: KeyboardEventInit = {}) => act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...mods })); });
const flush = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); });
const settingsMock = vi.mocked(api.settings);
const saveMock = vi.mocked(api.saveSettings);

// As the Terminal's manifest words them (apps/terminal/manifest.json).
const FONT: AppSettingInfo = { key: "fontSize", type: "number", title: "Font size", description: "In pixels, 9 to 32.", default: 13 };
const SCROLL: AppSettingInfo = { key: "scrollback", type: "number", title: "Scrollback lines", description: "Lines kept for scrolling and Find, per session (500 to 100000).", default: 5000 };
const SETTINGS: AppSettingInfo[] = [FONT, SCROLL, { key: "cursorBlink", type: "boolean", title: "Blinking cursor", default: true }];
const SCREEN = { id: "screen", label: "Terminal screen", section: "settings", row: "fontSize", rows: ["cursorBlink"], rect: { x: 0, y: 0, w: 700, h: 500 } };

const regs: { unregister(): void }[] = [];
let shell: HTMLElement;
let root: HTMLElement;
let win: ReturnType<typeof fakeWin>;
let stored: Record<string, unknown>;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  layout.value = emptyLayout();
  contexts.value = { local: [{ id: "w1", name: "Personal" }], accounts: [], active: { workspace: "w1" } } as never;
  const quiet = console.error;
  vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => { if (!String(a[0]).includes("Iframe page loading is disabled")) quiet(...a); });
  shell = document.createElement("div"); shell.className = "shell";
  shell.innerHTML = '<div class="pane" data-pane="p1"><div class="pbody" data-mini-region="shell.pane-body" data-mini-region-label="Pane body"></div></div><iframe data-item="p1"></iframe>';
  document.body.appendChild(shell);
  box(must(q('[data-mini-region="shell.pane-body"]')), 300, 100, 800, 600);
  box(must(q("iframe")), 300, 100, 800, 600);
  win = fakeWin();
  stored = { fontSize: 13, scrollback: 5000, cursorBlink: true };
  settingsMock.mockReset().mockImplementation(async () => ({ ...stored }));
  saveMock.mockReset().mockImplementation(async (_id: string, patch: Record<string, unknown>) => { Object.assign(stored, patch); return { ...stored }; });
  labPoint.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => { resetPointForTests(); resetPointFrameForTests(); resetPointAppControlsForTests(); resetLabsForTest(); render(null, root); toasts.value = []; });
  forgetPointKeepKeyForTests();
  for (const r of regs.splice(0)) r.unregister();
  root.remove(); shell.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});

async function openScreen(part: Record<string, unknown> = SCREEN) {
  apps.value = [{ id: TERMINAL, enabled: true, manifest: { name: "Terminal", views: [], settings: SETTINGS } } as never];
  const r = registerFrame({ itemId: "p1", appId: TERMINAL, win, hostOrigin: "http://127.0.0.1:7410", handler: vi.fn() });
  markReady(r.ctx);
  regs.push(r);
  act(() => { expect(startPointing()).toBe(true); render(h(PointOverlay, {}), root); });
  await flush();
  pointerAt("pointermove", 340, 120);
  const ask = must(sent(win).filter((m) => m.type === "point.at").at(-1));
  say(win, { type: "point.part", seq: ask.seq, part });
  pointerAt("pointerdown", 340, 120);
  expect(pointPhase.value).toBe("open");
  await flush();
  return must(q<HTMLElement>('.pt-panel[role="dialog"]'));
}

const shown = (panel: HTMLElement, k = "fontSize") => must(panel.querySelector<HTMLInputElement>(`[data-point-setting="${k}"] .pt-num-v`)).value;
const stepBtn = (panel: HTMLElement, dir: "up" | "down", k = "fontSize") => must(panel.querySelector<HTMLButtonElement>(`[data-point-setting="${k}"] [data-point-step="${dir}"]`));
const press = async (b: HTMLButtonElement) => { await act(async () => { b.click(); }); await flush(); };

describe("the ranges a number steps within", () => {
  it("are the bounds each app clamps to, and nothing else steps", () => {
    expect(numberRange(TERMINAL, "fontSize")).toEqual({ min: 9, max: 32, step: 1 });
    expect(numberRange("dev.mini.island", "maxVisible")).toEqual({ min: 1, max: 5, step: 1 });
    expect(numberRange("dev.mini.voice", "rate")).toEqual({ min: 0.5, max: 2, step: 0.1 });
    expect(numberRange("dev.mini.browser", "sleepAfterMinutes")).toEqual({ min: 0, step: 1 });
    expect(numberRange(TERMINAL, "scrollback")).toBeUndefined();
    expect(numberRange("com.example.term", "fontSize")).toBeUndefined();
    expect(numberRange(TERMINAL, "toString")).toBeUndefined();
    expect(Object.keys(NUMBER_RANGES).every((id) => id.startsWith("dev.mini."))).toBe(true);
  });

  it("step one press at a time, land on the step's decimals and never pass a bound", () => {
    const font = must(numberRange(TERMINAL, "fontSize"));
    expect(stepNumber(font, 13, 1)).toBe(14);
    expect(stepNumber(font, 32, 1)).toBe(32);
    expect(stepNumber(font, 9, -1)).toBe(9);
    const rate = must(numberRange("dev.mini.voice", "rate"));
    expect(stepNumber(rate, 1, 1)).toBe(1.1);
    expect(stepNumber(rate, 1.1, 1)).toBe(1.2);
    expect(stepNumber(rate, 0.5, -1)).toBe(0.5);
    const sleep = must(numberRange("dev.mini.browser", "sleepAfterMinutes"));
    expect(stepNumber(sleep, 0, -1)).toBe(0);
    expect(stepNumber(sleep, 600, 1)).toBe(601);
    expect(clampNumber(font, 40)).toBe(32);
    expect(clampNumber(font, 12.6)).toBe(13);
  });

  it("read a saved number as the app does: held to its range, the default when nothing usable is saved", () => {
    const font = FONT;
    const r = numberRange(TERMINAL, "fontSize");
    expect(controlValue(font, 40, r)).toBe(32);
    expect(controlValue(font, undefined, r)).toBe(13);
    expect(controlValue(font, "big", r)).toBe(13);
    expect(controlValue(font, 15, r)).toBe(15);
    expect(valueWords(1.5)).toBe("1.5");
  });

  it("step only with the in-place switch on, never for the Agent, another maker's app or a number with no known range", () => {
    labPointLive.value = false;
    expect(appControlKind(TERMINAL, FONT)).toBeUndefined();
    labPointLive.value = true;
    expect(appControlKind(TERMINAL, FONT)).toBe("number");
    expect(appControlKind(TERMINAL, SCROLL)).toBeUndefined();
    expect(appControlKind("com.example.term", FONT)).toBeUndefined();
    expect(appControlKind("dev.mini.agent", { key: "maxConcurrentRuns", type: "number", title: "Runs at once" })).toBeUndefined();
    // A number whose words say it guards what is kept stays a link even with a range.
    expect(appControlKind("dev.mini.browser", { key: "maxLiveTabs", type: "number", title: "Open tabs kept in memory" })).toBeUndefined();
  });
});

describe("a number in the part's panel", () => {
  it("with changes in place off, is a link that opens its row, and nothing is read or saved", async () => {
    labPointLive.value = false;
    const panel = await openScreen();
    expect(panel.querySelector(".pt-num")).toBeNull();
    expect(panel.querySelector('button.pt-link[data-point-setting="fontSize"]')).not.toBeNull();
    expect(settingsMock).not.toHaveBeenCalled();
    expect(saveMock).not.toHaveBeenCalled();
  });

  it("steps one press at a time through the app's own settings route, and repeated presses are one Undo step", async () => {
    labPointLive.value = true;
    const panel = await openScreen();
    expect(must(panel.querySelector('[data-point-setting="fontSize"] .pt-num')).getAttribute("aria-label")).toBe("Font size");
    expect(shown(panel)).toBe("13");
    expect(stepBtn(panel, "up").getAttribute("aria-label")).toBe("Increase Font size");
    expect(saveMock).not.toHaveBeenCalled();

    await press(stepBtn(panel, "up"));
    expect(saveMock).toHaveBeenLastCalledWith(TERMINAL, { fontSize: 14 });
    expect(shown(panel)).toBe("14");
    await press(stepBtn(panel, "up"));
    expect(saveMock).toHaveBeenLastCalledWith(TERMINAL, { fontSize: 15 });
    expect(pointUndo.value.map((c) => [c.title, c.was])).toEqual([["Font size", "13"]]);

    // The arrow keys on either button step too.
    await act(async () => { stepBtn(panel, "down").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
    await flush();
    expect(saveMock).toHaveBeenLastCalledWith(TERMINAL, { fontSize: 14 });
    expect(pointUndo.value).toHaveLength(1);

    // ⌘Z reads what is saved now, then puts back the size before the first press.
    key("z", { metaKey: true });
    await flush();
    expect(stored.fontSize).toBe(13);
    expect(shown(panel)).toBe("13");
    expect(pointUndo.value).toEqual([]);
    expect(pointPhase.value).toBe("open");
  });

  it("never goes past the app's bounds: a button at a bound says so, keeps the focus and saves nothing", async () => {
    labPointLive.value = true;
    stored.fontSize = 40;
    const panel = await openScreen();
    // The Terminal reads 40 as 32, so the panel does too.
    expect(shown(panel)).toBe("32");
    const up = stepBtn(panel, "up");
    expect(up.getAttribute("aria-disabled")).toBe("true");
    expect(up.disabled).toBe(false);
    up.focus();
    await press(up);
    expect(saveMock).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(up);
    expect(stepBtn(panel, "down").getAttribute("aria-disabled")).toBeNull();
    await press(stepBtn(panel, "down"));
    expect(saveMock).toHaveBeenLastCalledWith(TERMINAL, { fontSize: 31 });
  });

  it("a refused save changes nothing and leaves no Undo", async () => {
    labPointLive.value = true;
    const panel = await openScreen();
    saveMock.mockRejectedValueOnce(new Error("no"));
    await press(stepBtn(panel, "up"));
    expect(shown(panel)).toBe("13");
    expect(pointUndo.value).toEqual([]);
  });

  it("after the panel closes, the notice's Undo puts the size back, and leaves one changed elsewhere since", async () => {
    labPointLive.value = true;
    let panel = await openScreen();
    await press(stepBtn(panel, "up"));
    key("Escape");
    await flush();
    const notice = must(toasts.value.at(-1));
    expect(notice.text).toBe("Changed from pointing: Font size.");
    await act(async () => { notice.onAction?.(); });
    await flush();
    expect(stored.fontSize).toBe(13);

    act(() => { resetPointForTests(); render(null, root); });
    toasts.value = [];
    panel = await openScreen();
    await press(stepBtn(panel, "up"));
    key("Escape");
    await flush();
    // The person changed it with ⌘+ in the Terminal meanwhile: Undo leaves it.
    stored.fontSize = 18;
    const saves = saveMock.mock.calls.length;
    await act(async () => { must(toasts.value.at(-1)).onAction?.(); });
    await flush();
    expect(saveMock.mock.calls.length).toBe(saves);
    expect(stored.fontSize).toBe(18);
  });
});
