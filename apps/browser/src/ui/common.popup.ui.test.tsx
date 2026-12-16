// The Browser's own menu over a live page (CONTRACT § 5, "Pop-ups over native pages"). On macOS 27 the lifted shell takes
// every press in the window, so a press outside the menu lands in this frame's document (on the menu's backdrop), never on
// the native page below the shell: the menu has to close itself on it, and the page must get nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const ui = vi.hoisted(() => ({ occlude: (on: boolean) => window.parent.postMessage({ mini: 1, type: "occlude", on }, "*"), overlayRects: vi.fn(), liveOverlays: vi.fn(() => true) }));
vi.mock("../mini", () => ({ standalone: false, mini: { cap: vi.fn(async () => ({})), ui } }));
const sh = await import("../shell");
const { Popup } = await import("./common");

const posted: { type: string; on?: boolean }[] = [];
const realParent = Object.getOwnPropertyDescriptor(window, "parent");
const local = vi.fn(async (_on: boolean) => {});
const menuBox = { left: 100, top: 60, width: 240, height: 180 };
const wait = (ms = 60) => new Promise<void>((r) => setTimeout(r, ms));
let root: HTMLDivElement;
let rect: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  posted.length = 0; local.mockClear(); ui.overlayRects.mockClear();
  Object.defineProperty(window, "parent", { configurable: true, value: { postMessage: (m: { type: string; on?: boolean }) => posted.push(m) } });
  // No layout in happy-dom: the menu is where it is drawn, and its backdrop covers the frame.
  rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const b = this.classList.contains("mini-menu") ? menuBox : this.classList.contains("mini-menu-backdrop") ? { left: 0, top: 0, width: 800, height: 600 } : { left: 0, top: 0, width: 0, height: 0 };
    return { ...b, right: b.left + b.width, bottom: b.top + b.height, x: b.left, y: b.top, toJSON: () => ({}) } as DOMRect;
  });
  sh.setLocalOcclusion(local);
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  rect.mockRestore();
  sh.setLocalOcclusion(null);
  document.getElementById("mini-overlay-root")?.remove();
  if (realParent) Object.defineProperty(window, "parent", realParent);
});

const press = (target: Element, at: { x: number; y: number }) => {
  const ev = new MouseEvent("pointerdown", { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, button: 0 });
  act(() => { target.dispatchEvent(ev); });
  return ev;
};
const open = async (onClose = vi.fn()) => {
  await act(async () => { render(h(Popup, { onClose, x: menuBox.left, y: menuBox.top, width: menuBox.width, label: "Page actions", children: h("button", { type: "button" }, "Reload") }), root); });
  await act(async () => { await wait(); await sh.occlusionReady(); });
  return onClose;
};

describe("a Popup over a live page", () => {
  it("keeps the page live: the box is reported, occlude is asked for, and the Browser's own page is not put away", async () => {
    await open();
    expect(local).not.toHaveBeenCalled();
    expect(posted.filter((m) => m.type === "occlude")).toEqual([{ mini: 1, type: "occlude", on: true }]);
    const report = ui.overlayRects.mock.calls.at(-1)?.[0] as { rects: { x: number; w: number }[]; modal: boolean };
    expect(report.modal).toBe(true);
    expect(report.rects[0]).toMatchObject({ x: 100, w: 240 });
    expect(sh.occlusionHolders().sort()).toEqual(["Page actions", "menu-backdrop"]);
  });

  it("closes on a press outside the menu, which lands on its backdrop and goes no further", async () => {
    const onClose = await open();
    const backdrop = document.querySelector(".mini-menu-backdrop");
    expect(backdrop).not.toBeNull();
    press(backdrop as Element, { x: 500, y: 400 });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(local).not.toHaveBeenCalled(); // nothing for the page to do with it
  });

  it("closes on a press anywhere else in the frame, too", async () => {
    const onClose = await open();
    press(document.body, { x: 5, y: 5 });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("stays open on a press inside the menu", async () => {
    const onClose = await open();
    press(document.querySelector(".mini-menu button") as Element, { x: 120, y: 80 });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("lets go of the hold and the boxes when it closes", async () => {
    await open();
    act(() => { render(null, root); });
    expect(sh.occlusionHolders()).toEqual([]);
    expect(posted.at(-1)).toEqual({ mini: 1, type: "occlude", on: false });
    expect(ui.overlayRects.mock.calls.at(-1)?.[0]).toBeNull();
    expect(local).not.toHaveBeenCalled();
  });
});
