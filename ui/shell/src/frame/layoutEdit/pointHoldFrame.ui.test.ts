// @vitest-environment happy-dom
// "Change it by pointing" on touch, over an app (settings.html#point: "Touch uses a two-finger long press"; round thirty-one). Touches
// inside an app frame never reach the shell, so the frame's SDK tells it `point.hold` with the named part between the fingers. The
// shell then opens that part's panel ("Notes list · Notes"), or the pane's, as ⌘, over it would, and answers `point.held` so the frame
// keeps the lifting fingers from pressing anything. With the lab off, pointing already on, or a frame that is not a pane's, nothing
// opens and nothing is answered. Opening changes nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { markReady, registerFrame, type FrameCtx } from "../bridge";
import { apps, contexts, layout, route } from "../../state/store";
import { emptyLayout } from "../../state/layout";
import { labPoint, labPointLive, resetLabsForTest } from "../../state/labs";
import { phase as layoutEditPhase } from "../../state/layoutEdit";
import { parseAppMessage } from "../../state/bridgeMsg";
import { pointPhase, pointTarget, pointVia, resetPointForTests, startPointing } from "./point";
import { framePart, heldFramePart, resetPointFrameForTests } from "./pointFrame";
import { holdFromFrame, resetPointGestureForTests } from "./pointGesture";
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
let ctx: FrameCtx;
let toFrame: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  layout.value = emptyLayout();
  route.value = "";
  contexts.value = { local: [{ id: "w1", name: "Personal" }], accounts: [], active: { workspace: "w1" } } as never;
  apps.value = [{ id: NOTES, enabled: true, manifest: { name: "Notes", views: [], settings: [{ key: "sort", type: "enum", title: "Sort notes by", options: ["recent", "title"], default: "recent" }] } } as never];
  const quiet = console.error;
  vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => { if (!String(a[0]).includes("Iframe page loading is disabled")) quiet(...a); });
  // A pane with an app frame over its body at (300, 100), 800 by 600.
  shell = document.createElement("div"); shell.className = "shell";
  shell.innerHTML = '<div class="pane" data-pane="p1"><div class="pbody" data-mini-region="shell.pane-body" data-mini-region-label="Pane body"></div></div><iframe data-item="p1"></iframe>';
  document.body.appendChild(shell);
  body = must(q<HTMLElement>('[data-mini-region="shell.pane-body"]'));
  box(body, 300, 100, 800, 600);
  box(must(q("iframe")), 300, 100, 800, 600);
  toFrame = vi.fn();
  const r = registerFrame({ itemId: "p1", appId: NOTES, win: { postMessage: toFrame } as unknown as Window, hostOrigin: "http://127.0.0.1:7410", handler: vi.fn() });
  markReady(r.ctx);
  ctx = r.ctx;
  regs.push(r);
  labPoint.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => { resetPointForTests(); resetPointFrameForTests(); resetPointAppControlsForTests(); resetLabsForTest(); render(null, root); });
  layoutEditPhase.value = "off";
  for (const r of regs.splice(0)) r.unregister();
  resetPointGestureForTests();
  root.remove(); shell.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});

const answered = () => toFrame.mock.calls.map((c) => c[0] as { type: string; seq?: number }).filter((m) => m.type === "point.held");

/** A hold told by the frame, and the layer drawn as the host would draw it. */
async function hold(part: typeof LIST | null, seq = 1, from: FrameCtx = ctx) {
  let did = "";
  act(() => { did = holdFromFrame(from, { type: "point.hold", seq, part }); });
  if (pointPhase.value !== "off") act(() => { render(h(PointOverlay, {}), root); });
  await flush();
  return did;
}

describe("a two-finger hold over an app", () => {
  it("opens only the named part's panel, in place, answers the frame and changes nothing", async () => {
    expect(await hold(LIST, 4)).toBe("part");
    expect(pointPhase.value).toBe("open");
    expect(pointVia.value).toBe("gesture");
    expect(pointTarget.value).toBe(body);
    expect(heldFramePart.value?.part.id).toBe("note-list");
    expect(heldFramePart.value?.box).toEqual({ x: 300, y: 100, w: 240, h: 500 });
    expect(panelName()).toBe("Notes list settings");
    expect([...must(panel()).querySelectorAll("button")].some((b) => b.textContent === "Open in Notes settings")).toBe(true);
    // The frame is told, so the lifting fingers press nothing there.
    expect(answered()).toEqual([{ mini: 1, type: "point.held", seq: 4 }]);
    // Only shows: no page opened, nothing saved.
    expect(route.value).toBe("");
    expect(vi.mocked(api.saveSettings)).not.toHaveBeenCalled();
    key("Escape");
    expect(pointPhase.value).toBe("off");
    expect(framePart.value).toBeNull();
  });

  it("opens the pane's panel when no named part is between the fingers, or the part is outside the frame", async () => {
    expect(await hold(null)).toBe("part");
    expect(pointTarget.value).toBe(body);
    expect(heldFramePart.value).toBeNull();
    expect(panelName()).not.toContain("Notes list");
    key("Escape");
    expect(await hold({ ...LIST, rect: { x: 900, y: 0, w: 100, h: 100 } }, 2)).toBe("part");
    expect(heldFramePart.value).toBeNull();
    expect(answered().map((m) => m.seq)).toEqual([1, 2]);
  });

  it("with changing in place on, the part's plain choice is live there, still saved only on a press", async () => {
    labPointLive.value = true;
    await hold(LIST);
    await flush();
    const sel = must(panel()?.querySelector<HTMLSelectElement>('[data-point-setting="sort"] select'));
    expect(sel.value).toBe("recent");
    expect(vi.mocked(api.saveSettings)).not.toHaveBeenCalled();
  });

  it("reaches the shell checked, through the frame's message", () => {
    const ev = (data: unknown) => ({ data, source: ctx.win, origin: "null" });
    expect(parseAppMessage(ev({ mini: 1, type: "point.hold", seq: 3, part: LIST }), ctx.win)).toEqual({ type: "point.hold", seq: 3, part: LIST });
    expect(parseAppMessage(ev({ mini: 1, type: "point.hold", seq: 3, part: null }), ctx.win)).toEqual({ type: "point.hold", seq: 3, part: null });
    expect(parseAppMessage(ev({ mini: 1, type: "point.hold", seq: 3, part: { ...LIST, label: "" } }), ctx.win)).toBeNull();
    expect(parseAppMessage(ev({ mini: 1, type: "point.hold", part: null }), ctx.win)).toBeNull();
  });
});

describe("when a hold opens nothing, the frame is not answered", () => {
  it("with the lab off", async () => {
    labPoint.value = false;
    expect(await hold(LIST)).toBe("none");
    expect(pointPhase.value).toBe("off");
    expect(answered()).toEqual([]);
  });

  it("while pointing is already on, or a panel is open", async () => {
    act(() => { expect(startPointing()).toBe(true); });
    expect(await hold(LIST)).toBe("none");
    expect(pointPhase.value).toBe("pointing");
    act(() => { resetPointForTests(); });
    await hold(LIST, 1);
    expect(await hold(null, 2)).toBe("none");
    expect(heldFramePart.value?.part.id).toBe("note-list");
    expect(answered().map((m) => m.seq)).toEqual([1]);
  });

  it("under the layout editor", async () => {
    layoutEditPhase.value = "editing";
    expect(await hold(LIST)).toBe("none");
    expect(answered()).toEqual([]);
  });

  it("from a frame that is not a pane's running frame", async () => {
    const stray = { ...ctx, itemId: "nope" } as FrameCtx;
    expect(await hold(LIST, 1, stray)).toBe("none");
    expect(pointPhase.value).toBe("off");
    expect(heldFramePart.value).toBeNull();
    expect(answered()).toEqual([]);
  });
});
