// @vitest-environment happy-dom
// "Change this…" (round forty-four; settings.html#point, Trade-offs: "a palette command 'Change this…'"): the keyboard's way to a
// part's panel. It opens the panel of the part the keyboard is in, as the gesture over it would: a shell part around the focused
// element, or, with focus in an app frame, the part the app says holds focus ("Notes list settings"), else the pane's. A frame that
// does not answer in time is the pane. With focus on nothing, pointing starts with every part outlined. It only opens a panel.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { markReady, registerFrame, type FrameCtx } from "../bridge";
import { PALETTE_COMMANDS, runCommand } from "../commands";
import { apps, contexts, layout, paletteOpen, route } from "../../state/store";
import { emptyLayout } from "../../state/layout";
import { parseAppMessage } from "../../state/bridgeMsg";
import { labPoint, labPointLive, resetLabsForTest } from "../../state/labs";
import { pointPhase, pointTarget, pointVia, resetPointForTests, startPointing } from "./point";
import { heldFramePart, resetPointFrameForTests } from "./pointFrame";
import { changeThis, FOCUS_ANSWER_MS, partOfFocus, resetPointFocusForTests, takeFocusedPart } from "./pointFocus";
import { POINT_THIS_COMMAND } from "./pointCommands";
import { resetPointGestureForTests } from "./pointGesture";
import { resetPointAppControlsForTests } from "./pointAppControls";
import PointOverlay from "./PointOverlay";


vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return {
    ...m,
    api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})), settings: vi.fn(async () => ({ sort: "recent" })), saveSettings: vi.fn() },
  };
});

const NOTES = "dev.mini.notes";
const LIST = { id: "note-list", label: "Notes list", section: "settings" as const, row: "sort", rect: { x: 0, y: 0, w: 240, h: 500 } };
const box = (el: Element, x: number, y: number, w: number, hh: number) => { el.getBoundingClientRect = () => ({ x, y, left: x, top: y, width: w, height: hh, right: x + w, bottom: y + hh, toJSON() {} }) as DOMRect; };
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
const q = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s);
const flush = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); });
const panel = () => q<HTMLElement>('.pt-panel[role="dialog"]');
const panelName = () => { const id = panel()?.getAttribute("aria-labelledby"); return id ? document.getElementById(id)?.textContent ?? "" : ""; };
const key = (k: string) => act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });

const regs: { unregister(): void }[] = [];
let shell: HTMLElement;
let root: HTMLElement;
let body: HTMLElement;
let iframe: HTMLIFrameElement;
let listBtn: HTMLButtonElement;
let ctx: FrameCtx;
let sent: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  layout.value = emptyLayout();
  route.value = "";
  contexts.value = { local: [{ id: "w1", name: "Personal" }], accounts: [], active: { workspace: "w1" } } as never;
  apps.value = [{ id: NOTES, enabled: true, manifest: { name: "Notes", views: [], settings: [{ key: "sort", type: "enum", title: "Sort notes by", options: ["recent", "title"], default: "recent" }] } } as never];
  const quiet = console.error;
  vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => { if (!String(a[0]).includes("Iframe page loading is disabled")) quiet(...a); });
  // The sidebar's list at the left, and a pane with an app frame over its body at (300, 100), 800 by 600.
  shell = document.createElement("div"); shell.className = "shell";
  shell.innerHTML = '<aside data-mini-region="shell.sidebar"><div data-mini-region="shell.sidebar.list"><button id="row">Weekly plan</button></div></aside>'
    + '<div class="pane" data-pane="p1"><div class="pbody" data-mini-region="shell.pane-body" data-mini-region-label="Pane body"></div></div><iframe data-item="p1" tabindex="0"></iframe>';
  document.body.appendChild(shell);
  box(must(q('[data-mini-region="shell.sidebar"]')), 0, 0, 280, 800);
  box(must(q('[data-mini-region="shell.sidebar.list"]')), 0, 100, 280, 500);
  body = must(q<HTMLElement>('[data-mini-region="shell.pane-body"]'));
  box(body, 300, 100, 800, 600);
  iframe = must(q<HTMLIFrameElement>("iframe"));
  box(iframe, 300, 100, 800, 600);
  listBtn = must(q<HTMLButtonElement>("#row"));
  sent = vi.fn();
  const r = registerFrame({ itemId: "p1", appId: NOTES, win: { postMessage: sent } as unknown as Window, hostOrigin: "http://127.0.0.1:7410", handler: vi.fn() });
  markReady(r.ctx);
  ctx = r.ctx;
  regs.push(r);
  labPoint.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  vi.useRealTimers();
  act(() => { resetPointFocusForTests(); resetPointForTests(); resetPointFrameForTests(); resetPointAppControlsForTests(); resetLabsForTest(); render(null, root); });
  for (const r of regs.splice(0)) r.unregister();
  resetPointGestureForTests();
  paletteOpen.value = false;
  root.remove(); shell.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});

/** The layer drawn as the host would draw it, once pointing is on. */
async function draw() {
  if (pointPhase.value !== "off") act(() => { render(h(PointOverlay, {}), root); });
  await flush();
}
/** The `point.focus` questions the frame was sent. */
const asked = () => sent.mock.calls.map((c) => c[0] as { type: string; seq?: number }).filter((m) => m.type === "point.focus");

describe("Change this… with focus in the shell", () => {
  it("opens only the focused part's panel, at once, and gives focus back on Esc", async () => {
    listBtn.focus();
    expect(partOfFocus()).toBe(q('[data-mini-region="shell.sidebar.list"]'));
    let did = "";
    act(() => { did = changeThis(); });
    expect(did).toBe("part");
    await draw();
    expect(pointPhase.value).toBe("open");
    expect(pointVia.value).toBe("gesture");
    expect(panelName()).toBe("Sidebar list settings");
    expect(asked()).toEqual([]);
    // Only shows: no page opened.
    expect(route.value).toBe("");
    key("Escape");
    expect(pointPhase.value).toBe("off");
    expect(document.activeElement).toBe(listBtn);
  });

  it("with focus on nothing and no pane in front, starts pointing with every part outlined; nothing opens", async () => {
    let did = "";
    act(() => { did = changeThis(null); });
    expect(did).toBe("pointing");
    expect(pointPhase.value).toBe("pointing");
    expect(pointTarget.value).toBeNull();
    await draw();
    expect(panel()).toBeNull();
    expect(q(".pt-map")).not.toBeNull();
  });
});

describe("Change this… with focus in an app frame", () => {
  it("asks the frame which part has focus and opens that part's panel", async () => {
    let did = "";
    act(() => { did = changeThis(iframe); });
    expect(did).toBe("asking");
    expect(pointPhase.value).toBe("off");
    const [ask] = asked();
    expect(ask).toEqual({ mini: 1, type: "point.focus", seq: expect.any(Number) });
    act(() => { takeFocusedPart(ctx, { type: "point.focused", seq: must(ask?.seq), part: LIST }); });
    await draw();
    expect(pointPhase.value).toBe("open");
    expect(pointTarget.value).toBe(body);
    expect(heldFramePart.value?.part.id).toBe("note-list");
    expect(panelName()).toBe("Notes list settings");
    expect([...must(panel()).querySelectorAll("button")].some((b) => b.textContent === "Open in Notes settings")).toBe(true);
    // Only shows: nothing saved, no page opened.
    expect(vi.mocked(api.saveSettings)).not.toHaveBeenCalled();
    expect(route.value).toBe("");
  });

  it("opens the pane's panel when the frame names no part, or does not answer in time", async () => {
    act(() => { changeThis(iframe); });
    act(() => { takeFocusedPart(ctx, { type: "point.focused", seq: must(asked()[0]?.seq), part: null }); });
    await draw();
    expect(pointTarget.value).toBe(body);
    expect(heldFramePart.value).toBeNull();
    expect(panelName()).not.toContain("Notes list");
    key("Escape");
    expect(pointPhase.value).toBe("off");

    vi.useFakeTimers();
    act(() => { changeThis(iframe); });
    expect(pointPhase.value).toBe("off");
    act(() => { vi.advanceTimersByTime(FOCUS_ANSWER_MS + 1); });
    expect(pointPhase.value).toBe("open");
    expect(pointTarget.value).toBe(body);
    expect(heldFramePart.value).toBeNull();
  });

  it("drops an answer for another question, from another frame, or late", async () => {
    vi.useFakeTimers();
    act(() => { changeThis(iframe); });
    const n = must(asked()[0]?.seq);
    act(() => { takeFocusedPart(ctx, { type: "point.focused", seq: n + 1, part: LIST }); });
    act(() => { takeFocusedPart({ ...ctx, itemId: "nope" } as FrameCtx, { type: "point.focused", seq: n, part: LIST }); });
    expect(pointPhase.value).toBe("off");
    act(() => { vi.advanceTimersByTime(FOCUS_ANSWER_MS + 1); });
    expect(heldFramePart.value).toBeNull();
    // An answer after the wait ended swaps nothing.
    act(() => { takeFocusedPart(ctx, { type: "point.focused", seq: n, part: LIST }); });
    expect(heldFramePart.value).toBeNull();
  });

  it("opens nothing when pointing started while the frame was asked", async () => {
    act(() => { changeThis(iframe); });
    act(() => { expect(startPointing()).toBe(true); });
    act(() => { takeFocusedPart(ctx, { type: "point.focused", seq: must(asked()[0]?.seq), part: LIST }); });
    expect(pointPhase.value).toBe("pointing");
    expect(heldFramePart.value).toBeNull();
  });

  it("with changing in place on, the part's plain choice is live there, saved only on a press", async () => {
    labPointLive.value = true;
    act(() => { changeThis(iframe); });
    act(() => { takeFocusedPart(ctx, { type: "point.focused", seq: must(asked()[0]?.seq), part: LIST }); });
    await draw();
    await flush();
    const sel = must(panel()?.querySelector<HTMLSelectElement>('[data-point-setting="sort"] select'));
    expect(sel.value).toBe("recent");
    expect(vi.mocked(api.saveSettings)).not.toHaveBeenCalled();
  });

  it("reaches the shell checked, through the frame's message", () => {
    const ev = (data: unknown) => ({ data, source: ctx.win, origin: "null" });
    expect(parseAppMessage(ev({ mini: 1, type: "point.focused", seq: 3, part: LIST }), ctx.win)).toEqual({ type: "point.focused", seq: 3, part: LIST });
    expect(parseAppMessage(ev({ mini: 1, type: "point.focused", seq: 3, part: null }), ctx.win)).toEqual({ type: "point.focused", seq: 3, part: null });
    expect(parseAppMessage(ev({ mini: 1, type: "point.focused", seq: 3, part: { ...LIST, label: "" } }), ctx.win)).toBeNull();
  });
});

describe("the palette command", () => {
  it("is listed with the lab on and nothing pointing; run, it closes the palette and opens the part the keyboard was in", async () => {
    const cmd = must(PALETTE_COMMANDS.find((c) => c.name === POINT_THIS_COMMAND));
    expect(cmd.title).toBe("Change this…");
    expect(cmd.available()).toBe(true);
    listBtn.focus();
    paletteOpen.value = true;
    act(() => { runCommand(POINT_THIS_COMMAND); });
    expect(paletteOpen.value).toBe(false);
    await act(async () => { await new Promise((r) => setTimeout(r, 40)); });
    await draw();
    expect(panelName()).toBe("Sidebar list settings");
    // Not offered while pointing is on.
    expect(cmd.available()).toBe(false);
  });

  it("with the lab off: not listed, and run by name it does nothing", async () => {
    labPoint.value = false;
    const cmd = must(PALETTE_COMMANDS.find((c) => c.name === POINT_THIS_COMMAND));
    expect(cmd.available()).toBe(false);
    listBtn.focus();
    act(() => { runCommand(POINT_THIS_COMMAND); });
    await act(async () => { await new Promise((r) => setTimeout(r, 40)); });
    expect(pointPhase.value).toBe("off");
    expect(changeThis(listBtn)).toBe("none");
  });
});
