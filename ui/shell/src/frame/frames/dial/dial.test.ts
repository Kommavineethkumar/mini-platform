import { describe, expect, it } from "vitest";
import { actionSpots, appSpots, arcAngles, arcKey, arcRoom, ARCS_NARROW, ARCS_WIDE, MAX_TICKS, reduceDial, ringTicks } from "./dial";

const list = (n: number, on: number[] = []) => Array.from({ length: n }, (_, i) => ({ i, on: on.includes(i) }));

describe("ringTicks", () => {
  it("keeps every entry up to the cap, in order", () => {
    expect(ringTicks(list(0))).toEqual([]);
    expect(ringTicks(list(1)).map((e) => e.i)).toEqual([0]);
    expect(ringTicks(list(MAX_TICKS)).length).toBe(MAX_TICKS);
  });

  it("past the cap picks evenly across the whole list, first and last included", () => {
    const got = ringTicks(list(100)).map((e) => e.i);
    expect(got.length).toBe(MAX_TICKS);
    expect(got[0]).toBe(0);
    expect(got.at(-1)).toBe(99);
    expect([...got].sort((a, b) => a - b)).toEqual(got);
  });

  it("always keeps the current ones, even past the cap", () => {
    const got = ringTicks(list(100, [37, 98, 51])).map((e) => e.i);
    expect(got.length).toBe(MAX_TICKS);
    for (const i of [37, 51, 98]) expect(got).toContain(i);
  });

  it("keeps the count when every entry is current", () => {
    expect(ringTicks(list(40, Array.from({ length: 40 }, (_, i) => i))).length).toBe(MAX_TICKS);
  });
});

describe("arcs", () => {
  it("spreads angles evenly from lo to hi, one alone at lo, as the mock does", () => {
    expect(arcAngles(1, 3, 87)).toEqual([3]);
    expect(arcAngles(3, 3, 87)).toEqual([3, 45, 87]);
    expect(arcAngles(0, 3, 87)).toEqual([]);
  });

  it("mirrors about the vertical for the bottom-right corner", () => {
    expect(arcAngles(3, 3, 87, true)).toEqual([177, 135, 93]);
  });

  it("puts apps on the inner arc while they fit, never closer than the button size", () => {
    for (const size of [ARCS_WIDE, ARCS_NARROW]) {
      const room = arcRoom(size.inner, size.button);
      const spots = appSpots(room, size);
      expect(spots.every((s) => s.radius === size.inner)).toBe(true);
      const [a, b] = spots.map((s) => s.angle);
      const step = ((((b ?? 0) - (a ?? 0)) * Math.PI) / 180) * size.inner;
      expect(step).toBeGreaterThanOrEqual(size.button);
    }
  });

  it("fits as many apps on the inner arc at the narrow size as at the wide one, so one placement holds at both", () => {
    expect(arcRoom(ARCS_NARROW.inner, ARCS_NARROW.button)).toBe(arcRoom(ARCS_WIDE.inner, ARCS_WIDE.button));
  });

  it("moves the apps past the inner arc's room to a third arc beyond the outer one", () => {
    const room = arcRoom(ARCS_WIDE.inner, ARCS_WIDE.button);
    const spots = appSpots(room + 3, ARCS_WIDE);
    expect(spots.filter((s) => s.radius === ARCS_WIDE.inner).length).toBe(room);
    expect(spots.filter((s) => s.radius === ARCS_WIDE.third).length).toBe(3);
    expect(ARCS_WIDE.third).toBeGreaterThan(ARCS_WIDE.outer);
  });

  it("goes on to a fourth and a fifth arc before two apps overlap", () => {
    for (const size of [ARCS_WIDE, ARCS_NARROW]) {
      const spots = appSpots(38, size);
      expect(spots.length).toBe(38);
      for (const ring of ["inner", "third", "fourth", "fifth"] as const) {
        const on = spots.filter((s) => s.ring === ring);
        expect(on.length).toBeGreaterThan(0);
        expect(on.length).toBeLessThanOrEqual(arcRoom(size[ring], size.button));
      }
    }
  });

  it("puts the actions on the outer arc from 8 to 82 degrees", () => {
    expect(actionSpots(4, ARCS_WIDE).map((s) => s.angle)).toEqual(arcAngles(4, 8, 82));
    expect(actionSpots(4, ARCS_WIDE).every((s) => s.radius === ARCS_WIDE.outer)).toBe(true);
  });
});

describe("reduceDial", () => {
  it("toggles on the hub and closes on a pick, a stage press, or focus leaving", () => {
    expect(reduceDial(false, { type: "toggle" })).toBe(true);
    expect(reduceDial(true, { type: "toggle" })).toBe(false);
    expect(reduceDial(true, { type: "pick" })).toBe(false);
    expect(reduceDial(true, { type: "stage" })).toBe(false);
    expect(reduceDial(true, { type: "focusout", inside: false })).toBe(false);
    expect(reduceDial(true, { type: "focusout", inside: true })).toBe(true);
  });

  it("stays open when a tab is closed from the card", () => {
    expect(reduceDial(true, { type: "close-tab" })).toBe(true);
  });

  it("leaves Escape to a menu that took it first", () => {
    expect(reduceDial(true, { type: "escape", handled: true })).toBe(true);
    expect(reduceDial(true, { type: "escape", handled: false })).toBe(false);
  });
});

describe("arcKey", () => {
  it("moves along one arc and stops at its ends", () => {
    expect(arcKey("ArrowRight", 0, 3)).toBe(1);
    expect(arcKey("ArrowUp", 2, 3)).toBe(2);
    expect(arcKey("ArrowLeft", 0, 3)).toBe(0);
    expect(arcKey("ArrowDown", 2, 3)).toBe(1);
    expect(arcKey("Home", 2, 3)).toBe(0);
    expect(arcKey("End", 0, 3)).toBe(2);
    expect(arcKey("Tab", 0, 3)).toBeNull();
    expect(arcKey("ArrowRight", 0, 0)).toBeNull();
  });
});
