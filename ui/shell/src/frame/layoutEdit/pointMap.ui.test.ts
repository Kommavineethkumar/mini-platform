// @vitest-environment happy-dom
// "Change it by pointing" (settings.html#point), round forty-one: "With nothing under the pointer, ⌘, turns every part into a target
// and the next click picks one", and "the window turns into a diagram of itself". While pointing, every part that can be picked (the
// shell's, and the parts an app frame named) is faintly outlined; ⌘, with the pointer moving over the window but over no part starts
// pointing, where a click picks a part. It only shows and opens: nothing is changed, and a resting pointer still opens Settings.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { markReady, registerFrame, type FrameCtx } from "../bridge";
import { apps, contexts, layout, route } from "../../state/store";
import { emptyLayout } from "../../state/layout";
import { labPoint, resetLabsForTest } from "../../state/labs";
import { closePart, openPart, pointPhase, pointTarget, pointVia, resetPointForTests, startPointing, stopPointing } from "./point";
import { resetPointFrameForTests, takeFrameList } from "./pointFrame";
import { HOVER_FRESH_MS, noteHover, pointGestureClock, resetPointGestureForTests, settingsKey, settingsKeyFromFrame } from "./pointGesture";
import { pointHintSeen } from "./pointHint";
import PointOverlay from "./PointOverlay";

vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})), saveSettings: vi.fn() } };
});

const NOTES = "dev.mini.notes";
const LIST = { id: "note-list", label: "Notes list", section: "settings" as const, row: "sort", rect: { x: 0, y: 0, w: 240, h: 500 } };
type Posted = { type: string; [k: string]: unknown };
const fakeWin = () => ({ postMessage: vi.fn() }) as unknown as Window & { postMessage: ReturnType<typeof vi.fn> };
const sent = (w: { postMessage: ReturnType<typeof vi.fn> }) => w.postMessage.mock.calls.map(([m]) => m as Posted);
const box = (el: Element, x: number, y: number, w: number, hh: number) => { el.getBoundingClientRect = () => ({ x, y, left: x, top: y, width: w, height: hh, right: x + w, bottom: y + hh, toJSON() {} }) as DOMRect; };
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
const q = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s);
const ghosts = () => [...document.querySelectorAll<HTMLElement>(".pt-ghost")];
const ghostBoxes = () => ghosts().map((g) => [g.style.left, g.style.top, g.style.width, g.style.height].map((v) => parseFloat(v)));
const flush = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); });
const panel = () => q<HTMLElement>('.pt-panel[role="dialog"]');
const key = (k: string) => act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
const pointerAt = (type: string, x: number, y: number) => act(() => { must(q(".pt")).dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true })); });
/** The layer drawn as the host draws it while pointing is on. */
async function drawn() {
  act(() => { render(pointPhase.peek() === "off" ? null : h(PointOverlay, {}), root); });
  await flush();
}

const regs: { unregister(): void }[] = [];
let shell: HTMLElement;
let root: HTMLElement;
let win: ReturnType<typeof fakeWin>;
let ctx: FrameCtx;
let t = 1_000_000;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  layout.value = emptyLayout();
  route.value = "";
  localStorage.clear();
  contexts.value = { local: [{ id: "w1", name: "Personal" }], accounts: [], active: { workspace: "w1" } } as never;
  apps.value = [{ id: NOTES, enabled: true, manifest: { name: "Notes", views: [], settings: [{ key: "sort", type: "enum", title: "Sort notes by", options: ["recent", "title"], default: "recent" }] } } as never];
  const quiet = console.error;
  vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => { if (!String(a[0]).includes("Iframe page loading is disabled")) quiet(...a); });
  // The top bar across, the sidebar down the left, and one pane whose app frame sits over its body at (300, 100), 800 by 600.
  // Below and right of the pane (1200, 800) is a gap where no part is.
  shell = document.createElement("div"); shell.className = "shell";
  shell.innerHTML = '<div data-mini-region="shell.topband"></div><div data-mini-region="shell.sidebar"></div>'
    + '<div class="pane" data-pane="p1"><div class="pbody" data-mini-region="shell.pane-body" data-mini-region-label="Pane body"></div></div><iframe data-item="p1"></iframe>';
  document.body.appendChild(shell);
  box(must(q('[data-mini-region="shell.topband"]')), 260, 0, 1140, 44);
  box(must(q('[data-mini-region="shell.sidebar"]')), 0, 0, 260, 900);
  box(must(q('[data-mini-region="shell.pane-body"]')), 300, 100, 800, 600);
  box(must(q("iframe")), 300, 100, 800, 600);
  win = fakeWin();
  const r = registerFrame({ itemId: "p1", appId: NOTES, win, hostOrigin: "http://127.0.0.1:7410", handler: vi.fn() });
  markReady(r.ctx);
  ctx = r.ctx;
  regs.push(r);
  t = 1_000_000;
  pointGestureClock.now = () => t;
  labPoint.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => { resetPointForTests(); resetPointFrameForTests(); resetLabsForTest(); render(null, root); });
  for (const r of regs.splice(0)) r.unregister();
  resetPointGestureForTests();
  root.remove(); shell.remove(); localStorage.clear(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});

describe("the map of every part while pointing", () => {
  it("outlines each part faintly, adds an app's named parts once it lists them, and hides while a panel is open", async () => {
    act(() => { expect(startPointing()).toBe(true); });
    await drawn();
    const map = must(q(".pt-map"));
    expect(map.getAttribute("aria-hidden")).toBe("true");
    // Reading order: the sidebar and the top bar (both at the top), then the pane.
    expect(ghostBoxes()).toEqual([[0, 0, 260, 900], [260, 0, 1140, 44], [300, 100, 800, 600]]);
    // The frame was asked for its parts; its answer joins the map, placed over the frame, right after the pane.
    const ask = must(sent(win).filter((m) => m.type === "point.list").at(-1));
    act(() => { takeFrameList(ctx, { type: "point.parts", seq: ask.seq as number, parts: [LIST] }, pointPhase.peek() !== "off"); });
    await flush();
    expect(ghostBoxes()).toEqual([[0, 0, 260, 900], [260, 0, 1140, 44], [300, 100, 800, 600], [300, 100, 240, 500]]);
    expect(must(q<HTMLElement>(".pt-map")).dataset.parts).toBe("4");
    // The map is only drawn: it takes no pointer, and the hovered part still gets its own outline above it.
    pointerAt("pointermove", 100, 300);
    expect(pointTarget.value).toBe(q('[data-mini-region="shell.sidebar"]'));
    expect(q(".pt-box")).not.toBeNull();
    expect(ghosts()).toHaveLength(4);
    // A panel open: only that part is outlined.
    act(() => { openPart(must(pointTarget.peek())); });
    await flush();
    expect(q(".pt-map")).toBeNull();
    act(() => { closePart(); });
    await flush();
    expect(ghosts()).toHaveLength(4);
    act(() => { stopPointing(); });
    await drawn();
    expect(q(".pt")).toBeNull();
    expect(ghosts()).toHaveLength(0);
  });

  it("leaves out a part with no size (a collapsed sidebar)", async () => {
    box(must(q('[data-mini-region="shell.sidebar"]')), 0, 0, 0, 900);
    act(() => { startPointing(); });
    await drawn();
    expect(ghostBoxes()).toEqual([[260, 0, 1140, 44], [300, 100, 800, 600]]);
  });
});

describe("⌘, with nothing under the pointer", () => {
  it("starts pointing with every part outlined; the next click picks one, and its panel's Esc gives focus back", async () => {
    const before = document.createElement("button");
    before.textContent = "Somewhere";
    document.body.appendChild(before);
    before.focus();
    act(() => { noteHover(1200, 800); });
    let did = "";
    act(() => { did = settingsKey(); });
    expect(did).toBe("pointing");
    expect(pointPhase.value).toBe("pointing");
    expect(pointVia.value).toBe("gesture");
    expect(route.value).toBe("");
    // Using it counts as having found the gesture: the one-time hint is not needed.
    expect(pointHintSeen()).toBe(true);
    await drawn();
    expect(ghosts()).toHaveLength(3);
    expect(panel()).toBeNull();
    expect(q(".pt-hint")).not.toBeNull();
    // The next click picks the part under it.
    pointerAt("pointermove", 600, 20);
    pointerAt("pointerdown", 600, 20);
    await flush();
    expect(pointPhase.value).toBe("open");
    expect(panel()).not.toBeNull();
    // Only shown: nothing saved, no page opened.
    expect(vi.mocked(api.saveSettings)).not.toHaveBeenCalled();
    expect(vi.mocked(api.saveCoreSettings)).not.toHaveBeenCalled();
    expect(route.value).toBe("");
    key("Escape");
    await drawn();
    expect(pointPhase.value).toBe("off");
    expect(document.activeElement).toBe(before);
    before.remove();
  });

  it("Esc before anything is picked leaves and gives focus back", async () => {
    const before = document.createElement("input");
    document.body.appendChild(before);
    before.focus();
    act(() => { noteHover(1200, 800); settingsKey(); });
    await drawn();
    expect(document.activeElement).not.toBe(before);
    key("Escape");
    await drawn();
    expect(pointPhase.value).toBe("off");
    expect(document.activeElement).toBe(before);
    before.remove();
  });

  it("⌘, again with nothing outlined opens Settings", async () => {
    act(() => { noteHover(1200, 800); settingsKey(); });
    await drawn();
    let did = "";
    act(() => { did = settingsKey(); });
    expect(did).toBe("settings");
    expect(pointPhase.value).toBe("off");
    expect(route.value).toBe("settings");
  });

  it("a resting pointer is not pointing: Settings opens as before", async () => {
    act(() => { noteHover(1200, 800); });
    t += HOVER_FRESH_MS + 1;
    let did = "";
    act(() => { did = settingsKey(); });
    expect(did).toBe("settings");
    expect(pointPhase.value).toBe("off");
    expect(route.value).toBe("settings");
  });

  it("an app frame that says its pointer rests inside it never starts pointing from nothing", async () => {
    act(() => { noteHover(1200, 800); });
    let did = "";
    act(() => { did = settingsKeyFromFrame(ctx, { here: false, part: null }); });
    expect(did).toBe("settings");
    expect(pointPhase.value).toBe("off");
  });

  it("does nothing new with the lab off", async () => {
    labPoint.value = false;
    act(() => { noteHover(1200, 800); });
    let did = "";
    act(() => { did = settingsKey(); });
    expect(did).toBe("settings");
    expect(pointPhase.value).toBe("off");
  });
});
