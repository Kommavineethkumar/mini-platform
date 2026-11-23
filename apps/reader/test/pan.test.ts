import { describe, expect, it } from "vitest";
import { DRAG_SLOP, panMove, panStart, shouldPan } from "../src/view/pan";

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
