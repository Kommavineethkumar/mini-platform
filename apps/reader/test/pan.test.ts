// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { PdfDocument } from "../src/pdf";
import { PageScroller } from "../src/view/PageScroller";
import { RenderQueue } from "../src/view/renderQueue";
import { DRAG_SLOP, panMove, panStart, shouldPan, TURN_REST_MS, wheelTurn, type WheelTurn } from "../src/view/pan";

/** Feeds `wheelTurn` a run of events and returns what each one did. */
function run(events: { time: number; dir: 1 | -1; atLimit: boolean }[], start: WheelTurn | null = null) {
  let s = start;
  const acts: string[] = [];
  for (const e of events) { const r = wheelTurn(s, e); s = r.state; acts.push(r.act); }
  return { acts, state: s };
}
/** `n` events of one swipe, 16 ms apart from `t0`; `limitFrom` is the event index from which the row is at its limit. */
const swipe = (t0: number, n: number, dir: 1 | -1, limitFrom: number) =>
  Array.from({ length: n }, (_, i) => ({ time: t0 + i * 16, dir, atLimit: i >= limitFrom }));

describe("wheelTurn", () => {
  it("a swipe that starts at the limit turns one row, however long it goes on", () => {
    const { acts } = run(swipe(0, 60, 1, 0)); // ~1 s of events, far past the rest window
    expect(acts[0]).toBe("turn");
    expect(acts.slice(1).every((a) => a === "hold")).toBe(true);
  });
  it("a swipe that starts mid-row scrolls natively and never turns, even once it reaches the end", () => {
    const { acts } = run(swipe(0, 40, 1, 10));
    expect(acts.every((a) => a === "pass")).toBe(true);
  });
  it("after a rest of TURN_REST_MS, a new swipe at the limit turns again", () => {
    const first = run(swipe(0, 10, 1, 5));
    expect(first.acts.includes("turn")).toBe(false);
    const t = 9 * 16 + TURN_REST_MS;
    const second = run(swipe(t, 10, 1, 0), first.state);
    expect(second.acts[0]).toBe("turn");
    expect(second.acts.slice(1).every((a) => a === "hold")).toBe(true);
  });
  it("an event just inside the rest window is still the same swipe", () => {
    const first = run(swipe(0, 3, 1, 3)); // mid-row
    const r = wheelTurn(first.state, { time: 2 * 16 + TURN_REST_MS - 1, dir: 1, atLimit: true });
    expect(r.act).toBe("pass");
  });
  it("a row shorter than the pane is at its limit both ways, so a swipe either way turns at once", () => {
    expect(run(swipe(0, 5, 1, 0)).acts[0]).toBe("turn");
    expect(run(swipe(0, 5, -1, 0)).acts[0]).toBe("turn");
  });
  it("a reversal is a new swipe: back at the limit it turns, from mid-row it scrolls", () => {
    const fwd = run(swipe(0, 5, 1, 0)); // turned on, the new row placed top first
    const back = run(swipe(5 * 16, 5, -1, 0), fwd.state);
    expect(back.acts).toEqual(["turn", "hold", "hold", "hold", "hold"]);
    const fromMid = run(swipe(5 * 16, 5, -1, 99), fwd.state);
    expect(fromMid.acts.every((a) => a === "pass")).toBe(true);
  });
});

describe("panStart / panMove", () => {
  it("a 3 px move is not a drag and keeps the starting scroll", () => {
    const s = panStart({ clientX: 10, clientY: 10 }, { left: 100, top: 200 });
    const r = panMove(s, { clientX: 13, clientY: 10 });
    expect(r.state.dragging).toBe(false);
    expect(r).toMatchObject({ left: 100, top: 200 });
  });
  it("a move of (−50, −20) from scroll (100, 200) scrolls to (150, 220) and is a drag", () => {
    const s = panStart({ clientX: 300, clientY: 300 }, { left: 100, top: 200 });
    const r = panMove(s, { clientX: 250, clientY: 280 });
    expect(r).toMatchObject({ left: 150, top: 220 });
    expect(r.state.dragging).toBe(true);
  });
  it("once a drag, a move back within the slop still pans", () => {
    const s = panStart({ clientX: 0, clientY: 0 }, { left: 0, top: 0 });
    const a = panMove(s, { clientX: -(DRAG_SLOP + 6), clientY: 0 });
    const b = panMove(a.state, { clientX: -1, clientY: 0 });
    expect(b.state.dragging).toBe(true);
    expect(b).toMatchObject({ left: 1, top: 0 });
  });
});

describe("shouldPan", () => {
  it("the primary button pans only with the hand tool", () => {
    expect(shouldPan("select", { button: 0, pointerType: "mouse" })).toBe(false);
    expect(shouldPan("hand", { button: 0, pointerType: "mouse" })).toBe(true);
  });
  it("the middle button pans with either tool", () => {
    expect(shouldPan("select", { button: 1, pointerType: "mouse" })).toBe(true);
    expect(shouldPan("hand", { button: 1, pointerType: "mouse" })).toBe(true);
  });
  it("other buttons never pan", () => {
    expect(shouldPan("hand", { button: 2, pointerType: "mouse" })).toBe(false);
  });
  it("touch never pans", () => {
    expect(shouldPan("hand", { button: 0, pointerType: "touch" })).toBe(false);
    expect(shouldPan("select", { button: 1, pointerType: "touch" })).toBe(false);
  });
});

it.each([{ deltaX: 40, deltaY: 1 }, { deltaY: 40, shiftKey: true }])(
  "lets horizontal wheel gestures pan instead of turning the page at the lower edge", async gesture => {
    const pane = document.createElement("div");
    document.body.append(pane);
    Object.defineProperties(pane, { clientWidth: { value: 400 }, clientHeight: { value: 500 }, scrollHeight: { value: 700 } });
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    const doc = { numPages: 2, getPage: () => new Promise(() => {}) } as unknown as PdfDocument;
    const onPage = vi.fn();
    try {
      await act(() => {
        render(h(PageScroller, { doc, view: { page: 1, pages: 2, fit: "actual", zoom: 1, rotation: 0, scroll: "page", spread: "none", tool: "select", presenting: false },
          labels: null, gen: 1, queue: new RenderQueue(), onPage, onZoom() {}, onShownZoom() {}, onLink() {}, handle() {} }), pane);
      });
      pane.scrollTop = 200;
      onPage.mockClear();
      const wheel = new WheelEvent("wheel", { bubbles: true, cancelable: true, ...gesture });
      // happy-dom does not preserve the modifier in WheelEvent's initializer.
      if (gesture.shiftKey) Object.defineProperty(wheel, "shiftKey", { value: true });
      await act(() => { pane.dispatchEvent(wheel); });
      expect(wheel.defaultPrevented).toBe(false);
      expect(onPage).not.toHaveBeenCalled();
      const vertical = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 40 });
      await act(() => { pane.dispatchEvent(vertical); });
      expect(vertical.defaultPrevented).toBe(true);
      expect(onPage).toHaveBeenCalledWith(2);
    } finally {
      render(null, pane);
      pane.remove();
      vi.unstubAllGlobals();
    }
  },
);
