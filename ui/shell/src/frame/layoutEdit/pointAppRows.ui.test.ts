// @vitest-environment happy-dom
// "Change it by pointing" inside app frames, a part with several settings (round thirty-four): an app part may name a few rows of its
// own settings, not only one (`rows` beside `row`, at most five; @mini/types/pointParts). The panel lists each in the app's own words,
// first `row`, and leaves out a key the manifest does not declare. With `labs.pointlive` off every row only opens the app's settings,
// on its own row. With it on, each plain choice changes in place on the person's press, one key at a time, with one Undo step per
// row taken back newest first, while text, guards and numbers with no known range stay links that open their own row (the Terminal's
// Font size has one, so it steps: pointAppNumbers.ui.test.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { markReady, registerFrame } from "../bridge";
import { apps, contexts, layout, route } from "../../state/store";
import { emptyLayout } from "../../state/layout";
import { labPoint, labPointLive, resetLabsForTest } from "../../state/labs";
import { api } from "../../api/client";
import { pointPhase, pointUndo, resetPointForTests, startPointing } from "./point";
import { resetPointFrameForTests, settingsOfPart, type AppSettingInfo } from "./pointFrame";
import { resetPointAppControlsForTests } from "./pointAppControls";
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

// As the Terminal's manifest words them (apps/terminal/manifest.json), cut to what the screen names.
const SETTINGS = [
  { key: "fontSize", type: "number", title: "Font size", description: "In pixels, 9 to 32.", default: 13 },
  { key: "cursorStyle", type: "enum", title: "Cursor", options: ["block", "bar", "underline"], default: "block" },
  { key: "cursorBlink", type: "boolean", title: "Blinking cursor", default: true },
  { key: "scheme", type: "enum", title: "Colour scheme", options: ["mini", "midnight", "paper", "contrast"], default: "mini" },
  { key: "copyOnSelect", type: "boolean", title: "Copy on select", default: false },
];
// The screen names five rows; `gone` is not in the manifest and is left out.
const SCREEN = { id: "screen", label: "Terminal screen", section: "settings", row: "fontSize", rows: ["cursorStyle", "cursorBlink", "gone", "scheme"], rect: { x: 0, y: 0, w: 700, h: 500 } };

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
  stored = { fontSize: 13, cursorStyle: "block", cursorBlink: true, scheme: "mini", copyOnSelect: false };
  settingsMock.mockReset().mockImplementation(async () => ({ ...stored }));
  saveMock.mockReset().mockImplementation(async (_id: string, patch: Record<string, unknown>) => { Object.assign(stored, patch); return { ...stored }; });
  labPoint.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => { resetPointForTests(); resetPointFrameForTests(); resetPointAppControlsForTests(); resetLabsForTest(); render(null, root); });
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

const rowKeys = (panel: HTMLElement) => [...panel.querySelectorAll<HTMLElement>("[data-point-setting]")].map((e) => e.dataset.pointSetting);
const openedRow = () => layout.value.items.find((i) => i.viewId === "library")?.params as Record<string, unknown> | undefined;

describe("the rows a part names", () => {
  it("are the manifest's settings, row first, in the part's order, leaving out what it does not declare", () => {
    const defs = SETTINGS as AppSettingInfo[];
    expect(settingsOfPart(defs, SCREEN as never).map((s) => s.key)).toEqual(["fontSize", "cursorStyle", "cursorBlink", "scheme"]);
    expect(settingsOfPart(defs, { section: "settings", row: "fontSize" }).map((s) => s.key)).toEqual(["fontSize"]);
    expect(settingsOfPart(defs, { section: "data", row: "fontSize", rows: ["scheme"] })).toEqual([]);
  });
});

describe("a part with several settings", () => {
  it("with changes in place off, lists each row as a link that opens the app's settings on that row, and saves nothing", async () => {
    labPointLive.value = false;
    const panel = await openScreen();
    expect(rowKeys(panel)).toEqual(["fontSize", "cursorStyle", "cursorBlink", "scheme"]);
    expect(panel.querySelector("select, [role='switch']")).toBeNull();
    expect(panel.textContent).toContain("Terminal keeps them in its own settings");
    expect(panel.textContent).toContain("Colour scheme");
    expect(settingsMock).not.toHaveBeenCalled();
    act(() => { must(panel.querySelector<HTMLButtonElement>('button[data-point-setting="scheme"]')).click(); });
    expect(route.value).toBe(`library/app/${TERMINAL}`);
    expect(openedRow()).toMatchObject({ appId: TERMINAL, section: "settings", row: "scheme" });
    expect(pointPhase.value).toBe("off");
    expect(saveMock).not.toHaveBeenCalled();
  });

  it("the panel's own button opens the part's first row", async () => {
    labPointLive.value = false;
    const panel = await openScreen();
    act(() => { must([...panel.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Open in Terminal settings")).click(); });
    expect(openedRow()).toMatchObject({ row: "fontSize" });
  });

  it("with changes in place on, each plain choice is live, Font size steps, and Undo takes rows back newest first", async () => {
    labPointLive.value = true;
    const panel = await openScreen();
    expect(rowKeys(panel)).toEqual(["fontSize", "cursorStyle", "cursorBlink", "scheme"]);
    expect(panel.textContent).toContain("Changes apply at once and are saved in Terminal settings");
    // Font size is a number with a range the Terminal holds it to: a stepper, not a link. The other three are controls.
    expect(panel.querySelector('button.pt-link[data-point-setting="fontSize"]')).toBeNull();
    expect(must(panel.querySelector<HTMLInputElement>('[data-point-setting="fontSize"] .pt-num-v')).value).toBe("13");
    const blink = () => must(panel.querySelector<HTMLButtonElement>('[data-point-setting="cursorBlink"] [role="switch"]'));
    const scheme = () => must(panel.querySelector<HTMLSelectElement>('[data-point-setting="scheme"] select'));
    expect(must(panel.querySelector<HTMLSelectElement>('[data-point-setting="cursorStyle"] select')).value).toBe("block");
    expect(blink().getAttribute("aria-checked")).toBe("true");
    expect(saveMock).not.toHaveBeenCalled();

    act(() => { blink().click(); });
    await flush();
    expect(saveMock).toHaveBeenLastCalledWith(TERMINAL, { cursorBlink: false });
    act(() => { const s = scheme(); s.value = "paper"; s.dispatchEvent(new Event("change", { bubbles: true })); });
    await flush();
    expect(saveMock).toHaveBeenLastCalledWith(TERMINAL, { scheme: "paper" });
    expect(saveMock).toHaveBeenCalledTimes(2);
    expect(pointUndo.value.map((c) => [c.title, c.was])).toEqual([["Blinking cursor", "On"], ["Colour scheme", "mini"]]);
    expect(must([...panel.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Undo")).getAttribute("aria-label")).toBe("Undo Colour scheme");

    key("z", { metaKey: true });
    await flush();
    expect(stored.scheme).toBe("mini");
    expect(stored.cursorBlink).toBe(false);
    key("z", { metaKey: true });
    await flush();
    expect(stored.cursorBlink).toBe(true);
    expect(pointUndo.value).toEqual([]);
    expect(blink().getAttribute("aria-checked")).toBe("true");
    expect(scheme().value).toBe("mini");
    expect(pointPhase.value).toBe("open");
  });

  it("a guard among the rows stays a link that says why, and opens its own row", async () => {
    labPointLive.value = true;
    const panel = await openScreen({ ...SCREEN, rows: ["copyOnSelect", "cursorBlink"] });
    expect(rowKeys(panel)).toEqual(["fontSize", "copyOnSelect", "cursorBlink"]);
    expect(panel.querySelector('[data-point-setting="cursorBlink"] [role="switch"]')).not.toBeNull();
    const guard = must(panel.querySelector<HTMLButtonElement>('button[data-point-setting="copyOnSelect"]'));
    expect(must(guard.querySelector('[data-point-held="guard"]')).textContent).toBe("Changes only in Terminal settings, because it decides what is asked, sent, kept or shared.");
    act(() => { guard.click(); });
    expect(openedRow()).toMatchObject({ row: "copyOnSelect" });
    expect(saveMock).not.toHaveBeenCalled();
  });

  it("an older part with one row is drawn as before", async () => {
    labPointLive.value = true;
    const panel = await openScreen({ ...SCREEN, row: "scheme", rows: undefined });
    expect(rowKeys(panel)).toEqual(["scheme"]);
    expect(panel.querySelector('[data-point-setting="scheme"] select')).not.toBeNull();
  });
});
