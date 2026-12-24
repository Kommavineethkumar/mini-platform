// @vitest-environment happy-dom
// "Change it by pointing" inside app frames (pointFrame.ts): while pointing, the pointer over a pane's body that holds an app frame
// asks the frame what is there (`point.at` in the frame's own coordinates); an app that named its parts answers `point.part`, and the
// layer outlines that part (clipped to the frame), names it with the app, and its panel opens the app's own settings at the part's
// section and row, only on a press. An app that answers nothing (or answers late, or out of turn) stays one part, the pane.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { markReady, registerFrame } from "../bridge";
import { apps, contexts, layout, route } from "../../state/store";
import { emptyLayout } from "../../state/layout";
import { labPoint, resetLabsForTest } from "../../state/labs";
import { closePart, openPart, pointPhase, pointTarget, resetPointForTests, startPointing } from "./point";
import { askFrameLists, framePart, heldFramePart, partBox, pointStops, probeFrame, resetPointFrameForTests, stepStop, takeFrameList, takeFramePart } from "./pointFrame";
import { settingsKey } from "./pointGesture";
import PointOverlay from "./PointOverlay";

vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

const NOTES = "dev.mini.notes";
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
const LIST = { id: "note-list", label: "Notes list", section: "settings", row: "sort", rect: { x: 0, y: 0, w: 240, h: 500 } };
const HEADER = { id: "note-list/header", label: "Notes list header", section: "settings", row: "sort", rect: { x: 0, y: 0, w: 240, h: 40 } };
const ITEMS = { id: "note-list/items", label: "Notes", section: "settings", row: "sort", rect: { x: 0, y: 40, w: 240, h: 460 } };
const key = (k: string, shift = false) => act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey: shift, bubbles: true, cancelable: true })); });

const regs: { unregister(): void }[] = [];
let shell: HTMLElement;
let root: HTMLElement;
let win: ReturnType<typeof fakeWin>;
let body: HTMLElement;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  layout.value = emptyLayout();
  contexts.value = { local: [{ id: "w1", name: "Personal" }], accounts: [], active: { workspace: "w1" } } as never;
  apps.value = [{ id: NOTES, enabled: true, manifest: { name: "Notes", views: [], settings: [{ key: "sort", type: "enum", title: "Sort notes by", options: ["recent", "title"] }] } } as never];
  // A pane with an app frame: the frame sits over the pane's body at (300, 100), 800 by 600.
  // happy-dom reports that it does not load frames; the frame here is only a box.
  const quiet = console.error;
  vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => { if (!String(a[0]).includes("Iframe page loading is disabled")) quiet(...a); });
  shell = document.createElement("div"); shell.className = "shell";
  shell.innerHTML = '<div class="pane" data-pane="p1"><div class="pbody" data-mini-region="shell.pane-body" data-mini-region-label="Pane body"></div></div><iframe data-item="p1"></iframe>';
  document.body.appendChild(shell);
  body = must(q<HTMLElement>('[data-mini-region="shell.pane-body"]'));
  box(body, 300, 100, 800, 600);
  box(must(q("iframe")), 300, 100, 800, 600);
  win = fakeWin();
  const r = registerFrame({ itemId: "p1", appId: NOTES, win, hostOrigin: "http://127.0.0.1:7410", handler: vi.fn() });
  markReady(r.ctx);
  regs.push(r);
  labPoint.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => { resetPointForTests(); resetPointFrameForTests(); resetLabsForTest(); render(null, root); });
  regs.splice(0).forEach((r) => r.unregister());
  root.remove(); shell.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});

async function pointing() {
  act(() => { expect(startPointing()).toBe(true); render(h(PointOverlay, {}), root); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

describe("the model", () => {
  it("places a reported rect over the frame and clips it to the frame", () => {
    expect(partBox({ x: 300, y: 100, w: 800, h: 600 }, { x: 10, y: 20, w: 100, h: 50 })).toEqual({ x: 310, y: 120, w: 100, h: 50 });
    expect(partBox({ x: 300, y: 100, w: 800, h: 600 }, { x: -50, y: 550, w: 200, h: 200 })).toEqual({ x: 300, y: 650, w: 150, h: 50 });
    expect(partBox({ x: 300, y: 100, w: 800, h: 600 }, { x: 900, y: 0, w: 100, h: 100 })).toBeNull();
  });

  it("asks the frame in its own coordinates, and only over a pane body with a ready frame", () => {
    probeFrame(body, 340, 160);
    expect(sent(win).at(-1)).toEqual({ mini: 1, type: "point.at", x: 40, y: 60, seq: 1 });
    win.postMessage.mockClear();
    probeFrame(null, 340, 160);
    probeFrame(document.body, 340, 160);
    expect(sent(win)).toEqual([]);
  });

  it("takes only the newest answer from the frame asked, and only while pointing", () => {
    const ctx = { itemId: "p1", appId: NOTES } as never;
    probeFrame(body, 340, 160);
    takeFramePart(ctx, { type: "point.part", seq: 1, part: LIST as never }, false);
    expect(framePart.value).toBeNull();
    takeFramePart(ctx, { type: "point.part", seq: 1, part: LIST as never }, true);
    expect(framePart.value?.box).toEqual({ x: 300, y: 100, w: 240, h: 500 });
    // An answer for a question never asked, or one older than the last taken, is dropped.
    takeFramePart(ctx, { type: "point.part", seq: 9, part: null }, true);
    takeFramePart(ctx, { type: "point.part", seq: 1, part: null }, true);
    expect(framePart.value?.part.id).toBe("note-list");
    // Another frame answering is not heard.
    takeFramePart({ itemId: "p2", appId: NOTES } as never, { type: "point.part", seq: 1, part: null }, true);
    expect(framePart.value?.part.id).toBe("note-list");
    // `part: null`: nothing named there, back to the pane.
    probeFrame(body, 900, 600);
    takeFramePart(ctx, { type: "point.part", seq: 2, part: null }, true);
    expect(framePart.value).toBeNull();
  });
});

describe("pointing at a part inside Notes", () => {
  it("outlines and names the app's part, and its panel opens Notes' settings on the row, only on a press", async () => {
    await pointing();
    pointerAt("pointermove", 340, 160);
    expect(pointTarget.value).toBe(body);
    const ask = must(sent(win).filter((m) => m.type === "point.at").at(-1));
    expect(ask).toMatchObject({ x: 40, y: 60 });
    // Before the app answers, the part is the pane.
    expect(q(".pt-tag")?.textContent).toContain("Pane body");
    say(win, { type: "point.part", seq: ask.seq, part: LIST });
    expect(q(".pt-tag")?.textContent).toContain("Notes list · Notes");
    expect(q(".pt-tag")?.textContent).toContain("Notes settings");
    expect(q<HTMLElement>(".pt-box")?.style.width).toBe("240px");

    pointerAt("pointerdown", 340, 160);
    expect(pointPhase.value).toBe("open");
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const panel = must(q<HTMLElement>('.pt-panel[role="dialog"]'));
    expect(panel.getAttribute("data-point-app")).toBe(NOTES);
    expect(panel.textContent).toContain("Notes list settings");
    expect(panel.textContent).toContain("Sort notes by");
    // Nothing was opened or changed by pointing and opening the panel.
    expect(route.value).not.toBe(`library/app/${NOTES}`);
    act(() => { must(panel.querySelector<HTMLButtonElement>('[data-point-setting="sort"]')).click(); });
    expect(route.value).toBe(`library/app/${NOTES}`);
    expect(pointPhase.value).toBe("off");
    // Pointing ended: the frame is told.
    expect(sent(win).at(-1)).toEqual({ mini: 1, type: "point.end" });
  });

  it("an app that answers nothing stays one part, the pane, with the shell's pane settings", async () => {
    await pointing();
    pointerAt("pointermove", 340, 160);
    pointerAt("pointerdown", 340, 160);
    const panel = must(q<HTMLElement>('.pt-panel[role="dialog"]'));
    expect(panel.hasAttribute("data-point-app")).toBe(false);
    expect(heldFramePart.value).toBeNull();
  });

  it("a late answer while the panel is open does not change it, and ⌘, there opens the app's settings", async () => {
    await pointing();
    pointerAt("pointermove", 340, 160);
    const ask = must(sent(win).filter((m) => m.type === "point.at").at(-1));
    say(win, { type: "point.part", seq: ask.seq, part: LIST });
    act(() => { openPart(body); });
    say(win, { type: "point.part", seq: (ask.seq as number) + 1, part: { ...LIST, id: "note-list/items", label: "Notes" } });
    expect(must(q<HTMLElement>('.pt-panel[role="dialog"]')).textContent).toContain("Notes list settings");
    expect(settingsKey()).toBe("settings");
    expect(route.value).toBe(`library/app/${NOTES}`);
  });

  it("closing the panel lets the part go and pointing goes on", async () => {
    await pointing();
    pointerAt("pointermove", 340, 160);
    const ask = must(sent(win).filter((m) => m.type === "point.at").at(-1));
    say(win, { type: "point.part", seq: ask.seq, part: LIST });
    act(() => { openPart(body); });
    expect(heldFramePart.value?.part.id).toBe("note-list");
    act(() => { closePart(); });
    expect(heldFramePart.value).toBeNull();
    expect(pointPhase.value).toBe("pointing");
  });
});

describe("keyboard reach into an app's parts", () => {
  it("asks each frame on screen for its parts and takes only an answer to a question it asked", () => {
    const ctx = { itemId: "p1", appId: NOTES } as never;
    askFrameLists([body, document.body]);
    const ask = must(sent(win).at(-1));
    expect(ask).toEqual({ mini: 1, type: "point.list", seq: expect.any(Number) });
    const n = ask.seq as number;
    takeFrameList(ctx, { type: "point.parts", seq: n, parts: [LIST as never] }, false);
    expect(pointStops([body]).length).toBe(1);
    takeFrameList(ctx, { type: "point.parts", seq: n + 5, parts: [LIST as never] }, true);
    expect(pointStops([body]).length).toBe(1);
    takeFrameList({ itemId: "p2", appId: NOTES } as never, { type: "point.parts", seq: n, parts: [LIST as never] }, true);
    expect(pointStops([body]).length).toBe(1);
    takeFrameList(ctx, { type: "point.parts", seq: n, parts: [ITEMS as never, HEADER as never, LIST as never, { ...ITEMS, id: "gone", rect: { x: 0, y: 900, w: 10, h: 10 } } as never] }, true);
    // After the pane's body, in reading order (outer before inner), placed over the frame; a part outside the frame is left out.
    const stops = pointStops([body]);
    expect(stops.map((x) => x.fp?.part.id ?? "pane")).toEqual(["pane", "note-list", "note-list/header", "note-list/items"]);
    expect(must(stops[3]).fp?.box).toEqual({ x: 300, y: 140, w: 240, h: 460 });
    // An older answer does not replace a newer one.
    takeFrameList(ctx, { type: "point.parts", seq: n - 1, parts: [] }, true);
    expect(pointStops([body]).length).toBe(4);
  });

  it("steps through the stops both ways, wrapping, from wherever the outline is", () => {
    const stops = [{ el: body, fp: null }, { el: body, fp: { part: { id: "a" } } }, { el: body, fp: { part: { id: "b" } } }] as never as ReturnType<typeof pointStops>;
    expect(stepStop(stops, null, null, 1)).toBe(stops[0]);
    expect(stepStop(stops, null, null, -1)).toBe(stops[2]);
    expect(stepStop(stops, body, null, 1)).toBe(stops[1]);
    expect(stepStop(stops, body, "b", 1)).toBe(stops[0]);
    expect(stepStop(stops, body, "a", -1)).toBe(stops[0]);
    // A part the pointer found that the list does not hold: from its pane.
    expect(stepStop(stops, body, "zzz", 1)).toBe(stops[1]);
    expect(stepStop([], body, null, 1)).toBeNull();
  });

  it("Tab and the arrows go into Notes' parts and back out, with the same outline, name and panel as the pointer", async () => {
    route.value = "";
    await pointing();
    const ask = must(sent(win).filter((m) => m.type === "point.list").at(-1));
    expect(ask).toBeTruthy();
    say(win, { type: "point.parts", seq: ask.seq, parts: [ITEMS, HEADER] });
    key("Tab");
    expect(pointTarget.value).toBe(body);
    expect(framePart.value).toBeNull();
    expect(q(".pt-tag")?.textContent).toContain("Pane body");
    key("Tab");
    expect(q(".pt-tag")?.textContent).toContain("Notes list header · Notes");
    expect(q<HTMLElement>(".pt-box")?.style.height).toBe("40px");
    key("ArrowDown");
    expect(q(".pt-tag")?.textContent).toContain("Notes · Notes");
    expect(q<HTMLElement>(".pt-box")?.style.top).toBe("140px");
    // Each step asks again, so the next one has fresh rects.
    expect(sent(win).filter((m) => m.type === "point.list").length).toBeGreaterThan(1);
    // Out again, wrapping to the pane, and back in from the end.
    key("Tab");
    expect(framePart.value).toBeNull();
    expect(pointTarget.value).toBe(body);
    key("Tab", true);
    expect(framePart.value?.part.id).toBe("note-list/items");
    key("ArrowUp");
    expect(framePart.value?.part.id).toBe("note-list/header");

    // Enter opens that part's panel: it names the row from Notes' manifest and opens nothing by itself.
    key("Enter");
    expect(pointPhase.value).toBe("open");
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const panel = must(q<HTMLElement>('.pt-panel[role="dialog"]'));
    expect(panel.getAttribute("data-point-app")).toBe(NOTES);
    expect(panel.textContent).toContain("Notes list header settings");
    expect(panel.textContent).toContain("Sort notes by");
    expect(route.value).toBe("");
    // Escape goes back to pointing on the same part.
    key("Escape");
    expect(pointPhase.value).toBe("pointing");
    key("Escape");
    expect(pointPhase.value).toBe("off");
    expect(sent(win).at(-1)).toEqual({ mini: 1, type: "point.end" });
  });

  it("an app that lists nothing is stepped over as one part, the pane", async () => {
    await pointing();
    key("Tab");
    key("Tab");
    expect(pointTarget.value).toBe(body);
    expect(framePart.value).toBeNull();
    key("Enter");
    expect(must(q<HTMLElement>('.pt-panel[role="dialog"]')).hasAttribute("data-point-app")).toBe(false);
  });

  it("a list that comes after pointing stopped is not kept", async () => {
    await pointing();
    const ask = must(sent(win).filter((m) => m.type === "point.list").at(-1));
    act(() => { resetPointForTests(); });
    say(win, { type: "point.parts", seq: ask.seq, parts: [HEADER] });
    expect(pointStops([body]).length).toBe(1);
  });
});
