// @vitest-environment happy-dom
// Passing paper, reading a view-only lend (frame/LentScroll.tsx, frame/paperScroll.ts): a pane lent view only takes no input, but
// the holder's wheel, scroll keys and touch drag over it scroll it, and only scroll it: an app pane is asked with `view.scroll`
// (the point in the view and how far), a core page is scrolled in place, and nothing outside the pane moves. An app that answers
// `not_found` (an older SDK) gets one notice and no more asks. Drawn only with the lab on and the pane locked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import { markReady, registerFrame } from "./bridge";
import { LentScroll } from "./LentScroll";
import { keyDelta, wheelDelta } from "./paperScroll";
import { apps, toasts } from "../state/store";
import { labPaper } from "../state/labs";
import { setLockedPanes } from "../state/paneLocks";
import type { ViewItem } from "../state/layout";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const NOTES = "dev.mini.notes";
const item = { id: "n1", appId: NOTES, viewId: "main", slot: "pane", params: { noteId: "n_1" } } as ViewItem;
const core = { id: "c1", appId: "core", viewId: "settings", slot: "pane" } as ViewItem;
type Posted = { type: string; name?: string; id?: string; args?: Record<string, number> };
const settle = async () => { await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); }); };
const rect = (l: number, t: number, w: number, hgt: number) => () => ({ left: l, top: t, right: l + w, bottom: t + hgt, width: w, height: hgt, x: l, y: t, toJSON() {} }) as DOMRect;

const regs: { unregister(): void }[] = [];
let pane: HTMLElement;
/** A frame for pane n1 that answers each `view.scroll` with `answer`, and the commands it was sent. */
function frame(answer: (m: Posted) => Record<string, unknown>) {
  const win = { postMessage: vi.fn() } as unknown as Window & { postMessage: ReturnType<typeof vi.fn> };
  win.postMessage.mockImplementation((m: Posted) => {
    if (m.type !== "command") return;
    const reply = answer(m);
    queueMicrotask(() => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, type: "commandResult", re: m.id, ...reply }, source: win as unknown as MessageEventSource, origin: "null" })));
  });
  const r = registerFrame({ itemId: "n1", appId: NOTES, win, hostOrigin: "http://127.0.0.1:7410", handler: vi.fn() });
  markReady(r.ctx);
  regs.push(r);
  return { sent: () => win.postMessage.mock.calls.map(([m]) => m as Posted).filter((m) => m.type === "command") };
}
function mount(it: ViewItem, inside?: () => ComponentChild) {
  act(() => {
    render([h("div", { class: "pbody", inert: true }, inside ? inside() : h("div", { "data-frame-slot": it.id })), h(LentScroll, { item: it })], pane);
  });
  const slot = pane.querySelector<HTMLElement>("[data-frame-slot]");
  if (slot) slot.getBoundingClientRect = rect(100, 50, 400, 300);
}
const shield = () => pane.querySelector<HTMLElement>("[data-pp-scroll]");
const wheel = (dy: number, x = 150, y = 120) => {
  const e = new WheelEvent("wheel", { deltaY: dy, clientX: x, clientY: y, bubbles: true, cancelable: true });
  // happy-dom's WheelEvent leaves out the mouse fields.
  Object.defineProperties(e, { clientX: { value: x }, clientY: { value: y }, shiftKey: { value: false } });
  act(() => { must(shield(), "lent scroll layer").dispatchEvent(e); });
  return e;
};
const key = (k: string) => {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true });
  act(() => { must(shield(), "lent scroll layer").dispatchEvent(e); });
  return e;
};

beforeEach(() => {
  apps.value = [{ id: NOTES, manifest: { name: "Notes", category: "tool", views: [{ id: "main", title: "Notes", slots: ["pane", "dock"] }] } } as never];
  pane = document.createElement("section");
  pane.className = "pane";
  document.body.append(pane);
  labPaper.value = true;
  setLockedPanes(new Set(["n1", "c1"]));
});
afterEach(() => {
  act(() => { render(null, pane); });
  pane.remove();
  for (const r of regs.splice(0)) r.unregister();
  labPaper.value = false; apps.value = []; toasts.value = [];
  setLockedPanes(new Set());
});

describe("reading a pane lent view only", () => {
  it("is drawn only with the lab on and the pane locked", () => {
    setLockedPanes(new Set());
    mount(item);
    expect(shield()).toBeNull();
    act(() => { setLockedPanes(new Set(["n1"])); });
    expect(shield()).not.toBeNull();
    expect(shield()?.getAttribute("aria-label")).toContain("lent view only");
    act(() => { labPaper.value = false; });
    expect(shield()).toBeNull();
  });

  it("turns the wheel into view.scroll at the point in the view, one at a time, adding up what comes meanwhile", async () => {
    const f = frame(() => ({ output: { scrolled: true } }));
    mount(item);
    const e = wheel(30);
    expect(e.defaultPrevented).toBe(true);
    wheel(20); wheel(10); // while the first is out
    await settle();
    expect(f.sent().map((m) => [m.name, m.args])).toEqual([
      ["view.scroll", { x: 50, y: 70, dx: 0, dy: 30 }],
      ["view.scroll", { x: 50, y: 70, dx: 0, dy: 30 }],
    ]);
  });

  it("scrolls with the scroll keys from the middle of the view, and lets every other key pass", async () => {
    const f = frame(() => ({ output: { scrolled: true } }));
    mount(item);
    must(shield(), "lent scroll layer").getBoundingClientRect = rect(100, 50, 400, 300);
    expect(key("ArrowDown").defaultPrevented).toBe(true);
    await settle();
    expect(key("End").defaultPrevented).toBe(true);
    await settle();
    expect(key("Tab").defaultPrevented).toBe(false);
    expect(key("Enter").defaultPrevented).toBe(false);
    await settle();
    expect(f.sent().map((m) => m.args)).toEqual([{ x: 200, y: 150, dx: 0, dy: 40 }, { x: 200, y: 150, dx: 0, dy: 100_000 }]);
  });

  it("says nothing when the lab is turned off while the app is still answering", async () => {
    const f = frame(() => ({ error: { code: "not_found", message: "no" } }));
    mount(item);
    wheel(40);
    act(() => { labPaper.value = false; });
    expect(shield()).toBeNull();
    await settle();
    expect(f.sent()).toHaveLength(1);
    expect(toasts.value).toEqual([]);
  });

  it("says once that an app on an older SDK cannot be scrolled, and stops asking", async () => {
    const f = frame(() => ({ error: { code: "not_found", message: "no" } }));
    mount(item);
    wheel(40);
    await settle();
    wheel(40);
    await settle();
    expect(f.sent()).toHaveLength(1);
    expect(toasts.value.map((t) => t.text)).toEqual([`Notes can't be scrolled while it's lent view only. Ask its owner for "Can edit" to read further.`]);
  });

  it("scrolls a core page in place, and nothing outside the pane", async () => {
    const outside = document.createElement("div");
    outside.style.overflowY = "auto";
    Object.defineProperty(outside, "clientHeight", { value: 100 });
    Object.defineProperty(outside, "scrollHeight", { value: 900 });
    outside.append(pane);
    document.body.append(outside);
    mount(core, () => h("div", { id: "page", style: { overflowY: "auto" } }, h("p", {}, "Settings")));
    const page = must(pane.querySelector<HTMLElement>("#page"), "#page");
    Object.defineProperty(page, "clientHeight", { value: 100 });
    Object.defineProperty(page, "scrollHeight", { value: 160 });
    page.getBoundingClientRect = rect(0, 0, 400, 100);
    wheel(40, 10, 10);
    await settle();
    expect(page.scrollTop).toBe(40);
    page.scrollTop = 60; // at its end: the box around the pane is not scrolled instead
    wheel(400, 10, 10);
    await settle();
    expect([page.scrollTop, outside.scrollTop]).toEqual([60, 0]);
    outside.remove();
  });
});

describe("how far a wheel or key scrolls", () => {
  it("reads lines and pages, and Shift turns a wheel sideways", () => {
    expect(wheelDelta({ deltaX: 0, deltaY: 3, deltaMode: 1, shiftKey: false }, 500)).toEqual({ dx: 0, dy: 48 });
    expect(wheelDelta({ deltaX: 0, deltaY: 1, deltaMode: 2, shiftKey: false }, 500)).toEqual({ dx: 0, dy: 500 });
    expect(wheelDelta({ deltaX: 0, deltaY: 10, deltaMode: 0, shiftKey: true }, 500)).toEqual({ dx: 10, dy: 0 });
  });
  it("knows the scroll keys and nothing else", () => {
    const k = (key: string, more: Partial<KeyboardEvent> = {}) => keyDelta({ key, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, ...more }, 500);
    expect(k("PageDown")).toEqual({ dx: 0, dy: 450 });
    expect(k(" ", { shiftKey: true })).toEqual({ dx: 0, dy: -450 });
    expect(k("ArrowLeft")).toEqual({ dx: -40, dy: 0 });
    expect(k("ArrowDown", { metaKey: true })).toBeNull();
    expect(k("a")).toBeNull();
  });
});
