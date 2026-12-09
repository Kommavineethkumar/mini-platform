// @vitest-environment happy-dom
// "Change it by pointing" as a gesture over an app (settings.html#point: "Hover any part of Mini and press ⌘,"; round twenty-three).
// Inside an app frame the shell sees no pointer, so an app that named its parts sends, with the ⌘, it forwards, whether its pointer is
// pointing there and the named part under it. ⌘, then opens that part's panel at once ("Notes list · Notes"), as over a shell part;
// with no named part under it, the pane's panel; a frame that says its pointer is not pointing there opens Settings. Without that
// word, with the lab off, or while pointing is already on, ⌘, does what it did. Nothing is changed by opening.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { markReady, registerFrame, type FrameCtx } from "../bridge";
import { apps, contexts, layout, route } from "../../state/store";
import { emptyLayout } from "../../state/layout";
import { labPoint, labPointLive, resetLabsForTest } from "../../state/labs";
import { pointPhase, pointTarget, pointVia, resetPointForTests, startPointing } from "./point";
import { framePart, heldFramePart, resetPointFrameForTests } from "./pointFrame";
import { pointGestureClock, resetPointGestureForTests, settingsKeyFromFrame } from "./pointGesture";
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
  const r = registerFrame({ itemId: "p1", appId: NOTES, win: { postMessage: vi.fn() } as unknown as Window, hostOrigin: "http://127.0.0.1:7410", handler: vi.fn() });
  markReady(r.ctx);
  ctx = r.ctx;
  regs.push(r);
  // The shell's own hover is stale: the pointer went into the frame long ago and has moved about inside it since.
  pointGestureClock.now = () => 10_000_000;
  labPoint.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => { resetPointForTests(); resetPointFrameForTests(); resetPointAppControlsForTests(); resetLabsForTest(); render(null, root); });
  for (const r of regs.splice(0)) r.unregister();
  resetPointGestureForTests();
  root.remove(); shell.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});

/** ⌘, forwarded from the frame, and the layer drawn as the host would draw it. */
async function press(point: Parameters<typeof settingsKeyFromFrame>[1]) {
  let did = "";
  act(() => { did = settingsKeyFromFrame(ctx, point); });
  if (pointPhase.value !== "off") act(() => { render(h(PointOverlay, {}), root); });
  await flush();
  return did;
}

describe("⌘, over an app that names its parts", () => {
  it("opens only the named part's panel, in place, and changes nothing", async () => {
    expect(await press({ here: true, part: LIST })).toBe("part");
    expect(pointPhase.value).toBe("open");
    expect(pointVia.value).toBe("gesture");
    expect(pointTarget.value).toBe(body);
    expect(heldFramePart.value?.part.id).toBe("note-list");
    expect(heldFramePart.value?.box).toEqual({ x: 300, y: 100, w: 240, h: 500 });
    expect(panelName()).toBe("Notes list settings");
    expect([...must(panel()).querySelectorAll("button")].some((b) => b.textContent === "Open in Notes settings")).toBe(true);
    // Only shows: no page opened, nothing saved.
    expect(route.value).toBe("");
    expect(vi.mocked(api.saveSettings)).not.toHaveBeenCalled();
    // One Esc closes the gesture's panel and leaves pointing.
    key("Escape");
    expect(pointPhase.value).toBe("off");
    expect(framePart.value).toBeNull();
  });

  it("⌘, again in that panel opens the app's settings on the part's row", async () => {
    await press({ here: true, part: LIST });
    act(() => { settingsKeyFromFrame(ctx, { here: true, part: LIST }); });
    expect(pointPhase.value).toBe("off");
    expect(route.value).toBe(`library/app/${NOTES}`);
  });

  it("with changing in place on, the part's plain choice is live there, still saved only on a press", async () => {
    labPointLive.value = true;
    await press({ here: true, part: LIST });
    await flush();
    const sel = must(panel()?.querySelector<HTMLSelectElement>('[data-point-setting="sort"] select'));
    expect(sel.value).toBe("recent");
    expect(vi.mocked(api.saveSettings)).not.toHaveBeenCalled();
  });

  it("opens the pane's panel when no named part is under the pointer, or the part is outside the frame", async () => {
    expect(await press({ here: true, part: null })).toBe("part");
    expect(pointTarget.value).toBe(body);
    expect(heldFramePart.value).toBeNull();
    expect(panelName()).not.toContain("Notes list");
    key("Escape");
    expect(await press({ here: true, part: { ...LIST, rect: { x: 900, y: 0, w: 100, h: 100 } } })).toBe("part");
    expect(heldFramePart.value).toBeNull();
  });

  it("opens Settings when the frame says its pointer is not pointing there (resting, pressed, or gone)", async () => {
    expect(await press({ here: false, part: null })).toBe("settings");
    expect(pointPhase.value).toBe("off");
    expect(route.value).toBe("settings");
  });
});

describe("⌘, from a frame as before", () => {
  it("without the frame's word, with the shell's hover stale, opens Settings", async () => {
    expect(await press(undefined)).toBe("settings");
    expect(route.value).toBe("settings");
  });

  it("with the lab off, opens Settings even when the frame names a part", async () => {
    labPoint.value = false;
    expect(await press({ here: true, part: LIST })).toBe("settings");
    expect(pointPhase.value).toBe("off");
    expect(route.value).toBe("settings");
  });

  it("while pointing is already on, the frame's word changes nothing about what ⌘, does", async () => {
    act(() => { expect(startPointing()).toBe(true); pointTarget.value = null; });
    expect(await press({ here: true, part: LIST })).toBe("settings");
    expect(pointPhase.value).toBe("off");
    expect(route.value).toBe("settings");
  });

  it("a frame that is not the pane's running frame cannot open a part", async () => {
    const stray = { ...ctx, itemId: "nope" } as FrameCtx;
    let did = "";
    act(() => { did = settingsKeyFromFrame(stray, { here: true, part: LIST }); });
    expect(did).toBe("settings");
    expect(heldFramePart.value).toBeNull();
  });
});
