import { describe, expect, it } from "vitest";
import { asideFrom, boxOf, CORNERS, freeCorner, KEPT_MARGIN as M, moveBy, parseKept, placeAt, placeWords, roomFor, serializeKept, SNAP, STEP, stepAside, type Box, type KeptPlace } from "./keptModel";

const AREA: Box = { x: 240, y: 40, w: 1000, h: 700 };
const CARD = { w: 300, h: 200 };
const BR: KeptPlace = { h: "right", v: "bottom", x: 0, y: 0 };
const inside = (b: Box, a: Box) => b.x >= a.x + M && b.y >= a.y + M && b.x + b.w <= a.x + a.w - M && b.y + b.h <= a.y + a.h - M;

describe("where a kept card stands", () => {
  it("stands a margin in from its corner", () => {
    expect(boxOf(BR, CARD, AREA)).toEqual({ x: 1240 - M - 300, y: 740 - M - 200, w: 300, h: 200 });
    expect(boxOf({ h: "left", v: "top", x: 0, y: 0 }, CARD, AREA)).toEqual({ x: 240 + M, y: 40 + M, w: 300, h: 200 });
  });

  it("keeps its distance from its corner in another window size, and goes back when the window does", () => {
    const p: KeptPlace = { h: "right", v: "bottom", x: 80, y: 60 };
    const b = boxOf(p, CARD, AREA), wide = { ...AREA, w: 1600, h: 900 };
    const c = boxOf(p, CARD, wide);
    expect([wide.x + wide.w - c.x, wide.y + wide.h - c.y]).toEqual([AREA.x + AREA.w - b.x, AREA.y + AREA.h - b.y]);
    expect(inside(boxOf({ ...p, x: 900, y: 900 }, CARD, { ...AREA, w: 420, h: 300 }), { ...AREA, w: 420, h: 300 })).toBe(true);
    expect(boxOf(p, CARD, AREA)).toEqual(b);
  });

  it("starts at the area's own corner when the card is larger than the area", () => {
    expect(boxOf(BR, CARD, { x: 0, y: 0, w: 200, h: 100 })).toMatchObject({ x: M, y: M });
  });
});

describe("letting go", () => {
  it("snaps to each corner and each edge when it is near", () => {
    for (const { place } of CORNERS) {
      const at = boxOf(place, CARD, AREA), d = SNAP - 1;
      const off = { ...at, x: at.x + (place.h === "left" ? d : -d), y: at.y + (place.v === "top" ? d : -d) };
      expect(placeAt(off, AREA)).toEqual(place);
    }
    expect(placeAt({ x: 240 + M + 10, y: 250, ...CARD }, AREA)).toEqual({ h: "left", v: "top", x: 0, y: 250 - 40 - M });
    expect(placeAt({ x: 600, y: 740 - M - 200 - 20, ...CARD }, AREA)).toMatchObject({ v: "bottom", y: 0, x: 1240 - M - 900 });
  });

  it("past the edge is at the edge, and away from every edge it stays where it was put", () => {
    expect(placeAt({ x: 1500, y: 2000, ...CARD }, AREA)).toEqual(BR);
    const at = { x: 500, y: 200, ...CARD };
    expect(boxOf(placeAt(at, AREA), CARD, AREA)).toEqual(at);
  });

  it("moves by a step with the arrow keys and to the edge with Shift, and never leaves the area", () => {
    const from = boxOf(BR, CARD, AREA);
    const left = moveBy("ArrowLeft", false, from, AREA);
    expect(left).toEqual({ ...BR, x: STEP });
    expect(moveBy("ArrowRight", false, from, AREA)).toEqual(BR);
    expect(moveBy("ArrowUp", true, from, AREA)).toEqual({ ...BR, v: "top" });
    expect(moveBy("Enter", false, from, AREA)).toBeNull();
    // A step away from an edge is not undone by the snap of a drag.
    expect(moveBy("ArrowUp", false, boxOf(left ?? BR, CARD, AREA), AREA)).toEqual({ ...BR, x: STEP, y: STEP });
  });

  it("says where it is", () => {
    expect([BR, { ...BR, y: 40 }, { ...BR, x: 40 }, { h: "left", v: "top", x: 90, y: 90 } as const].map(placeWords)).toEqual(["Bottom right", "Right edge", "Bottom edge", "Near the top left"]);
  });
});

describe("stepping aside", () => {
  const at = boxOf(BR, CARD, AREA);
  const touches = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

  it("goes just above a notice, and stays where it is with nothing in the way", () => {
    expect(stepAside(at, [{ x: 300, y: 60, w: 50, h: 50 }], AREA)).toEqual({ box: at, clear: true });
    const notice = { x: 800, y: 660, w: 420, h: 64 };
    expect(stepAside(at, [notice], AREA)).toEqual({ box: { ...at, y: 660 - M - 200 }, clear: true });
  });

  it("clears several at once, the other card among them, and stays inside", () => {
    const others = [{ x: 800, y: 660, w: 420, h: 64 }, boxOf(BR, { w: 300, h: 320 }, AREA), { x: 240, y: 40, w: 90, h: 40 }];
    const { box, clear } = stepAside(at, others, AREA);
    expect(clear).toBe(true);
    expect(inside(box, AREA)).toBe(true);
    expect(others.some((o) => touches(box, o))).toBe(false);
  });

  it("says so where nothing is free, and keeps its place", () => {
    expect(stepAside(at, [AREA], AREA)).toEqual({ box: at, clear: false });
  });

  it("stays where it went while that is clear, so a line that moves on under it does not move it at every step", () => {
    const line = (y: number): Box => ({ x: 500, y, w: 700, h: 40 });
    const first = asideFrom(at, null, [line(600)], AREA).box;
    expect(first).toEqual(stepAside(at, [line(600)], AREA).box);
    expect(asideFrom(at, first, [line(640)], AREA).box).toEqual(first);
    // In its way again, it goes on; with nothing in the way it goes back.
    expect(asideFrom(at, first, [line(first.y + 20)], AREA).box).not.toEqual(first);
    expect(asideFrom(at, first, [], AREA).box).toEqual(at);
  });

  it("leaves room between two cards side by side in a narrow window", () => {
    const narrow = { x: 0, y: 0, w: 900, h: 800 };
    expect([roomFor(CARD, narrow, 0, 0), roomFor(CARD, narrow, 0, 300), roomFor(CARD, { ...narrow, w: 1000 }, 0, 300)]).toEqual([true, false, true]);
  });

  it("asks for the pill where the card would take most of the stage", () => {
    expect(roomFor(CARD, AREA)).toBe(true);
    expect(roomFor(CARD, { x: 0, y: 0, w: 310, h: 800 })).toBe(false);
    expect(roomFor({ w: 420, h: 400 }, { x: 0, y: 0, w: 500, h: 500 })).toBe(false);
    // Two that would each fit may be too much together.
    const small = { x: 0, y: 0, w: 684, h: 470 };
    expect([roomFor(CARD, small), roomFor(CARD, small, 300 * 200)]).toEqual([true, false]);
  });
});

describe("the stored list", () => {
  it("reads back what was written, with what the widget shows, and nothing else", () => {
    const list = parseKept({ items: [{ id: "a", app: "dev.mini.cookbook", widget: "shopping", input: { list: "x" }, size: "l", folded: true, place: { h: "left", v: "top", x: 12.4, y: -3 } }] });
    expect(list).toEqual([{ id: "a", app: "dev.mini.cookbook", widget: "shopping", input: { list: "x" }, size: "l", folded: true, place: { h: "left", v: "top", x: 12, y: 0 } }]);
    expect(parseKept(JSON.parse(JSON.stringify(serializeKept(list))))).toEqual(list);
  });

  it("drops what is not a widget, holds two at most and gives each its own corner", () => {
    const w = (id: string) => ({ id, app: "a", widget: id, place: "nowhere" });
    const list = parseKept({ items: [null, { app: 4 }, w("one"), w("one"), w("two"), w("three")] });
    expect(list.map((x) => [x.id, x.size, placeWords(x.place)])).toEqual([["one", "m", "Bottom right"], ["two", "m", "Bottom left"]]);
    expect(freeCorner(list)).toMatchObject({ h: "right", v: "top" });
    for (const bad of [undefined, null, 3, [], { items: "x" }]) expect(parseKept(bad)).toEqual([]);
  });
});
