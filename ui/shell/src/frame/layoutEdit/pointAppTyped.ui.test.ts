// @vitest-environment happy-dom
// "Change it by pointing" inside app frames, typing a number (docs/design/mini-vision/settings.html#point; LABS-BUILT round sixty-seven's
// not-built "typing a number"). With `labs.pointlive` on, the value between a number's minus and plus is a field: a number typed there
// is saved only on Enter, through the app's own settings route, held to the range the app clamps to (with a line saying so), as one
// Undo step with the buttons. Something that is not a number saves nothing; Escape or leaving the field keeps the saved value; while
// something typed waits, Escape and ⌘Z are the field's own and the panel stays open.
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
import { numberRange, rangeWords, readTypedNumber, resetPointAppControlsForTests, typedWords } from "./pointAppControls";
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



const field = (panel: HTMLElement, k = "fontSize") => must(panel.querySelector<HTMLInputElement>(`[data-point-setting="${k}"] input.pt-num-v`));
const lineOf = (panel: HTMLElement, k = "fontSize") => panel.querySelector(`[data-point-setting="${k}"] .pt-num-say`)?.textContent ?? "";
const type = (el: HTMLInputElement, text: string) => act(() => { el.focus(); el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); });
const keyIn = async (el: HTMLElement, k: string, mods: KeyboardEventInit = {}) => {
  await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...mods })); });
  await flush();
};

describe("reading a typed number", () => {
  const font = must(numberRange(TERMINAL, "fontSize"));
  const rate = must(numberRange("dev.mini.voice", "rate"));
  const sleep = must(numberRange("dev.mini.browser", "sleepAfterMinutes"));

  it("takes a number in range as typed, on the step's decimals, a comma as a point", () => {
    expect(readTypedNumber(font, " 20 ")).toEqual({ ok: true, value: 20 });
    expect(readTypedNumber(font, "12.6")).toEqual({ ok: true, value: 13 });
    expect(readTypedNumber(rate, "1,5")).toEqual({ ok: true, value: 1.5 });
    expect(readTypedNumber(rate, ".8")).toEqual({ ok: true, value: 0.8 });
    expect(readTypedNumber(sleep, "240")).toEqual({ ok: true, value: 240 });
  });

  it("holds one past a bound to that bound and says which", () => {
    expect(readTypedNumber(font, "40")).toEqual({ ok: true, value: 32, held: "max" });
    expect(readTypedNumber(font, "2")).toEqual({ ok: true, value: 9, held: "min" });
    expect(readTypedNumber(sleep, "-5")).toEqual({ ok: true, value: 0, held: "min" });
    expect(readTypedNumber(sleep, "99999")).toEqual({ ok: true, value: 99999 });
  });

  it("refuses what is not one number", () => {
    for (const t of ["", " ", "big", "12px", "1 2", "1.2.3", "--3", "Infinity", "0x10", "1e3"]) expect(readTypedNumber(font, t), t).toEqual({ ok: false });
  });

  it("words the line under the row", () => {
    expect(rangeWords(font)).toBe("9 to 32");
    expect(rangeWords(sleep)).toBe("0 or more");
    expect(typedWords({ ok: false }, font, "Font size", "Terminal")).toBe("Font size needs a number, 9 to 32.");
    expect(typedWords({ ok: true, value: 32, held: "max" }, font, "Font size", "Terminal")).toBe("Terminal takes Font size up to 32, so it is 32.");
    expect(typedWords({ ok: true, value: 0, held: "min" }, sleep, "Sleep tabs after", "Browser")).toBe("Browser takes Sleep tabs after down to 0, so it is 0.");
    expect(typedWords({ ok: true, value: 20 }, font, "Font size", "Terminal")).toBe("");
  });
});

describe("typing a number in the part's panel", () => {
  it("is not offered with changes in place off", async () => {
    labPointLive.value = false;
    const panel = await openScreen();
    expect(panel.querySelector("input.pt-num-v")).toBeNull();
  });

  it("is a spin button that saves only on Enter, as one Undo step with the buttons, and ⌘Z then undoes it", async () => {
    labPointLive.value = true;
    const panel = await openScreen();
    const f = field(panel);
    expect(f.getAttribute("role")).toBe("spinbutton");
    expect(f.getAttribute("aria-valuenow")).toBe("13");
    expect(f.getAttribute("aria-valuemin")).toBe("9");
    expect(f.getAttribute("aria-valuemax")).toBe("32");
    expect(f.value).toBe("13");

    type(f, "20");
    await flush();
    expect(saveMock).not.toHaveBeenCalled();
    expect(lineOf(panel)).toBe("Press Enter to set Font size, or Escape to keep 13.");
    expect(f.hasAttribute("data-point-draft")).toBe(true);

    await keyIn(f, "Enter");
    expect(saveMock).toHaveBeenLastCalledWith(TERMINAL, { fontSize: 20 });
    expect(stored.fontSize).toBe(20);
    expect(f.value).toBe("20");
    expect(f.hasAttribute("data-point-draft")).toBe(false);
    expect(lineOf(panel)).toBe("");
    // The up arrow in the field steps as the plus button does, on the same Undo step.
    await keyIn(f, "ArrowUp");
    expect(saveMock).toHaveBeenLastCalledWith(TERMINAL, { fontSize: 21 });
    expect(pointUndo.value.map((c) => [c.title, c.was])).toEqual([["Font size", "13"]]);

    // With nothing typed waiting, ⌘Z in the field is the panel's: back to the size before.
    await keyIn(f, "z", { metaKey: true });
    expect(stored.fontSize).toBe(13);
    expect(field(panel).value).toBe("13");
    expect(pointPhase.value).toBe("open");
  });

  it("holds a number past a bound to it and says so", async () => {
    labPointLive.value = true;
    const panel = await openScreen();
    type(field(panel), "40");
    await keyIn(field(panel), "Enter");
    expect(saveMock).toHaveBeenLastCalledWith(TERMINAL, { fontSize: 32 });
    expect(field(panel).value).toBe("32");
    expect(lineOf(panel)).toBe("Terminal takes Font size up to 32, so it is 32.");
  });

  it("refuses what is not a number, and Escape then keeps the saved value with the panel open", async () => {
    labPointLive.value = true;
    const panel = await openScreen();
    type(field(panel), "big");
    await keyIn(field(panel), "Enter");
    expect(saveMock).not.toHaveBeenCalled();
    expect(field(panel).getAttribute("aria-invalid")).toBe("true");
    expect(lineOf(panel)).toBe("Font size needs a number, 9 to 32.");

    await keyIn(field(panel), "Escape");
    expect(pointPhase.value).toBe("open");
    expect(field(panel).value).toBe("13");
    expect(field(panel).hasAttribute("aria-invalid")).toBe(false);
    expect(lineOf(panel)).toBe("");
    expect(saveMock).not.toHaveBeenCalled();
    // The next Escape, with nothing typed, goes back to pointing as before.
    await keyIn(field(panel), "Escape");
    expect(pointPhase.value).toBe("pointing");
  });

  it("leaving the field keeps the saved value and saves nothing", async () => {
    labPointLive.value = true;
    const panel = await openScreen();
    type(field(panel), "24");
    await act(async () => { field(panel).dispatchEvent(new FocusEvent("blur")); });
    await flush();
    expect(field(panel).value).toBe("13");
    expect(saveMock).not.toHaveBeenCalled();
  });

  it("while something typed waits, ⌘Z is the field's own and undoes no saved change", async () => {
    labPointLive.value = true;
    const panel = await openScreen();
    type(field(panel), "20");
    await keyIn(field(panel), "Enter");
    expect(pointUndo.value).toHaveLength(1);
    type(field(panel), "2");
    await keyIn(field(panel), "z", { metaKey: true });
    expect(stored.fontSize).toBe(20);
    expect(pointUndo.value).toHaveLength(1);
    expect(pointPhase.value).toBe("open");
  });

  it("the same number again saves nothing", async () => {
    labPointLive.value = true;
    const panel = await openScreen();
    type(field(panel), "13.0");
    await keyIn(field(panel), "Enter");
    expect(saveMock).not.toHaveBeenCalled();
    expect(pointUndo.value).toEqual([]);
    expect(field(panel).value).toBe("13");
  });
});
