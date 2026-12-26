// @vitest-environment happy-dom
// A request for approval over an app's message box rests above it (frame/toastLift.ts), one or several waiting, and goes back to
// its corner when the box is gone. The test DOM lays nothing out, so the sizes a browser would measure are given here.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { h, render } from "preact";
import { applyMotion } from "@mini/kit";
import { act } from "preact/test-utils";
import type { ApprovalRequest } from "@mini/types";
import { Toasts } from "./Overlays";
import { placeFan } from "./toastLift";
import { setKeepClear } from "../state/keepClear";
import { dismissedRequests, pendingRequests, toast, toasts } from "../state/store";

const TOAST_H = 118, REST = 804;
let root: HTMLElement;
const lift = () => Number.parseFloat(root.querySelector<HTMLElement>(".toasts")?.style.getPropertyValue("--toast-lift") || "0");
const request = (id: string): ApprovalRequest => ({ id, status: "pending", kind: "action", risk: "low", summary: `Create a note ${id}`, createdAt: Date.now(), expiresAt: Date.now() + 600_000, actor: { kind: "app", id: "dev.mini.agent" } }) as unknown as ApprovalRequest;
/** The Agent's message box: `top` to the bottom of its pane. */
const messageBox = (top: number, x = 396, w = 760) => setKeepClear("chat", { rects: [{ x: x - 274, y: top, w, h: 802 - top }], frame: document.createElement("iframe"), shown: () => true, box: () => ({ left: 274, top: 0, width: 1006, height: 818, scale: 1 }) });

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(TOAST_H);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(420);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const bottom = REST - lift();
    return (this.classList.contains("mini-toasts") ? { left: 844, right: 1264, width: 420, height: 0, top: bottom, bottom, x: 844, y: bottom } : { left: 0, right: 0, width: 0, height: 0, top: 0, bottom: 0, x: 0, y: 0 }) as DOMRect;
  });
  toasts.value = []; dismissedRequests.value = new Set(); pendingRequests.value = [];
  root = document.createElement("div"); document.body.append(root);
  act(() => { render(h(Toasts, {}), root); });
});
afterEach(() => { act(() => render(null, root)); root.remove(); setKeepClear("chat", null); pendingRequests.value = []; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("one request rests above the box, follows a draft that grows, and returns to its corner when the box is gone", () => {
  act(() => { messageBox(712); pendingRequests.value = [request("a")]; });
  expect(root.querySelectorAll(".mini-toast")).toHaveLength(1);
  expect(REST - lift()).toBeLessThan(712);
  const first = lift();
  act(() => messageBox(560));
  expect(REST - lift()).toBeLessThan(560);
  expect(lift() - first).toBe(712 - 560);
  act(() => setKeepClear("chat", null));
  expect(lift()).toBe(0);
});
it("with several waiting, the cards behind stay off a box above them too, and all can still be answered", () => {
  act(() => { setKeepClear("chat", { rects: [{ x: 0, y: 540, w: 900, h: 100 }, { x: 0, y: 780, w: 900, h: 22 }], frame: document.createElement("iframe"), shown: () => true, box: () => ({ left: 274, top: 0, width: 1006, height: 818, scale: 1 }) }); pendingRequests.value = [request("a")]; });
  expect(REST - lift()).toBe(780 - 8); // one fits between the two boxes
  act(() => { pendingRequests.value = [request("a"), request("b"), request("c")]; });
  expect(REST - lift()).toBe(540 - 8); // three do not: their edges would touch the upper one
  expect(root.querySelectorAll(".mini-toast")).toHaveLength(3);
});
it("leaves a request in its corner beside a box it does not touch", () => {
  act(() => { messageBox(712, 290, 480); pendingRequests.value = [request("a")]; });
  expect(lift()).toBe(0);
});
it("rests above the row the keyboard is on, moves on with it, and comes down when nothing is in its way", async () => {
  const at = (top: number) => { const b = document.createElement("button"); b.getBoundingClientRect = () => ({ left: 700, right: 1000, width: 300, height: 40, top, bottom: top + 40, x: 700, y: top }) as DOMRect; document.body.append(b); return b; };
  const low = at(750), high = at(100);
  const go = (b: HTMLElement) => act(async () => { b.focus(); await new Promise((r) => requestAnimationFrame(r)); });
  low.focus();
  act(() => { pendingRequests.value = [request("a")]; });
  expect(REST - lift()).toBe(750 - 8);
  await go(high);
  expect(lift()).toBe(0);
  await go(low);
  expect(REST - lift()).toBe(750 - 8);
  low.remove(); high.remove();
});
it("at phone widths the commands button leaves a message box its Send, and the notices stand above the button", () => {
  const fan = document.createElement("div"); fan.className = "phone-fan";
  const btn = document.createElement("button"); btn.className = "pf-button"; fan.append(btn); document.body.append(fan);
  Object.defineProperty(btn, "offsetWidth", { value: 52 });
  const up = () => Number.parseFloat(fan.style.getPropertyValue("--fan-lift") || "0");
  btn.getBoundingClientRect = () => ({ left: 1200, right: 1252, width: 52, height: 52, top: 750 - up(), bottom: 802 - up(), x: 1200, y: 750 - up() }) as DOMRect;
  expect(placeFan()).toEqual([]);
  act(() => { messageBox(712, 396, 868); pendingRequests.value = [request("a")]; });
  expect(802 - up()).toBe(712 - 8);
  expect(REST - lift()).toBe(712 - 8 - 52 - 8);
  act(() => setKeepClear("chat", null));
  expect(up()).toBe(0);
  fan.remove();
});
it("the shell's sheet moves the stack by that much, over the kit's own place", () => {
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "styles.css"), "utf8");
  expect(css).toContain(".toasts .mini-toasts { bottom: calc(var(--toast-bottom, 16px) + var(--toast-lift, 0px)); }");
});

it("a notice on screen is seen to make way and to come back down; a request, a first notice and reduced motion do not glide", () => {
  const glides: string[] = [];
  const proto = HTMLElement.prototype as { animate?: unknown }, had = proto.animate;
  proto.animate = function (this: HTMLElement, frames: { translate?: string }[]) { if (this.classList.contains("mini-toasts")) glides.push(frames[0]?.translate ?? ""); return { onfinish: null, oncancel: null, cancel() {}, finish() {} }; };
  applyMotion("full");
  try {
    act(() => { messageBox(712); toast("Moved to Friday"); });
    expect([lift() > 0, glides]).toEqual([true, []]);
    const first = lift();
    act(() => setKeepClear("chat", null));
    expect(glides).toEqual([`0 ${-first}px`]);
    act(() => messageBox(712));
    expect(glides.at(-1)).toBe(`0 ${first}px`);
    glides.length = 0;
    applyMotion("reduced");
    act(() => setKeepClear("chat", null));
    applyMotion("full");
    act(() => { pendingRequests.value = [request("a")]; });
    glides.length = 0;
    act(() => messageBox(712));
    expect([lift() > 0, glides]).toEqual([true, []]);
  } finally { if (had) proto.animate = had; else delete proto.animate; applyMotion("system"); }
});
