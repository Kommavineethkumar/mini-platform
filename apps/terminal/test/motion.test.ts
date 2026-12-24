import { describe, expect, it } from "vitest";
import { paneChange, type Laid } from "../src/motion";

const whole = { x: 0, y: 0, w: 1, h: 1 }, left = { x: 0, y: 0, w: .5, h: 1 }, right = { x: .5, y: 0, w: .5, h: 1 };
const laid = (tab: string | null, where: Record<string, typeof whole>): Laid => ({ tab, where: new Map(Object.entries(where)) });

describe("what a new arrangement of panes moves", () => {
  it("another tab swaps, and the first one is not a change", () => {
    expect(paneChange(laid("t1", { a: whole }), laid("t2", { b: whole }))).toEqual({ swap: true, came: [] });
    expect(paneChange(laid(null, {}), laid("t1", { a: whole }))).toEqual({ swap: false, came: [] });
  });
  it("a split brings one pane; the one that made room stays still", () => {
    expect(paneChange(laid("t1", { a: whole }), laid("t1", { a: left, b: right }))).toEqual({ swap: false, came: ["b"] });
  });
  it("a closed pane moves nothing: the others are drawn anew in its room", () => {
    expect(paneChange(laid("t1", { a: left, b: right }), laid("t1", { a: whole }))).toEqual({ swap: false, came: [] });
  });
  it("a divider, a focus change or a restart in place moves nothing", () => {
    expect(paneChange(laid("t1", { a: left, b: right }), laid("t1", { a: { ...left, w: .7 }, b: { ...right, x: .7, w: .3 } }))).toEqual({ swap: false, came: [] });
    expect(paneChange(laid("t1", { a: whole }), laid("t1", { a: whole }))).toEqual({ swap: false, came: [] });
  });
});
