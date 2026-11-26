// The sheet's pull-aside (frames/sheet/pull.ts): pinned, peeking and narrow.
import { describe, expect, it } from "vitest";
import { PULL, canPin, pinTitle, sheetPull } from "./pull";

describe("the sheet's pull-aside", () => {
  it("rests with the list folded and the sheet in place", () => {
    expect(sheetPull({ pinned: false, peek: false, narrow: false })).toEqual({ pull: 0, listShown: false, overlay: false });
  });
  it("moves the sheet 268px aside while pinned or peeking", () => {
    expect(PULL).toBe(268);
    expect(sheetPull({ pinned: true, peek: false, narrow: false })).toEqual({ pull: 268, listShown: true, overlay: false });
    expect(sheetPull({ pinned: false, peek: true, narrow: false })).toEqual({ pull: 268, listShown: true, overlay: false });
    expect(sheetPull({ pinned: true, peek: true, narrow: false }).pull).toBe(268);
  });
  it("opens the list as an overlay when narrow, and the sheet does not move", () => {
    expect(sheetPull({ pinned: false, peek: true, narrow: true })).toEqual({ pull: 0, listShown: true, overlay: true });
    expect(sheetPull({ pinned: false, peek: false, narrow: true })).toEqual({ pull: 0, listShown: false, overlay: false });
  });
  it("drops a pin made at a wider width while narrow", () => {
    expect(sheetPull({ pinned: true, peek: false, narrow: true })).toEqual({ pull: 0, listShown: false, overlay: false });
  });
  it("disables the pin key when narrow and says why", () => {
    expect(canPin(true)).toBe(false);
    expect(canPin(false)).toBe(true);
    expect(pinTitle(false, true)).toMatch(/too narrow/);
    expect(pinTitle(false, false)).toBe("Keep the list open");
    expect(pinTitle(true, false)).toBe("Let the list fold away");
  });
});
