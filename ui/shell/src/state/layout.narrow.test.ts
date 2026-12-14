import { describe, expect, it } from "vitest";
import { MIN_PANE, PANE_GAP, columnsFit, shownColumn, type ViewItem } from "./layout";

const v = (id: string): ViewItem => ({ id, appId: "a", viewId: "main", slot: "pane" }) as ViewItem;

describe("a stage too narrow for its columns", () => {
  it("fits n columns only when each gets MIN_PANE", () => {
    expect(columnsFit(390, 1)).toBe(true);
    expect(columnsFit(2 * MIN_PANE + PANE_GAP, 2)).toBe(true);
    expect(columnsFit(2 * MIN_PANE + PANE_GAP - 1, 2)).toBe(false);
    expect(columnsFit(700, 3)).toBe(false);
    expect(columnsFit(3 * MIN_PANE + 2 * PANE_GAP, 3)).toBe(true);
    expect(columnsFit(0, 3)).toBe(true); // not measured yet
  });

  it("shows the focused view, else the first view, never an empty slot", () => {
    const a = v("a"), b = v("b");
    expect(shownColumn([a, b, null], "b")).toBe(b);
    expect(shownColumn([null, a, b], "dock")).toBe(a);
    expect(shownColumn([null, null], null)).toBe(null);
  });
});

import { pixelTracks } from "./layout";
describe("pane tracks on whole pixels", () => {
  it("rounds every column but the last, which takes the remainder", () => {
    expect(pixelTracks([1, 1, 1], 1000)).toBe("333px 1px 333px 1px minmax(280px, 1fr)");
    expect(pixelTracks([2, 1], 1188.5)).toBe("791px 1px minmax(280px, 1fr)");
    expect(pixelTracks([1], 1000)).toBe(null);
    expect(pixelTracks([1, 1], 0)).toBe(null);
  });
  it("never gives a column less than MIN_PANE", () => {
    expect(pixelTracks([9, 1], 700)).toBe(`${699 - MIN_PANE}px 1px minmax(280px, 1fr)`);
    expect(pixelTracks([1, 9], 700)).toBe(`${MIN_PANE}px 1px minmax(280px, 1fr)`);
  });
});

import { SIDE_COLUMN_W } from "./layout";
describe("the Agent panel as a side column", () => {
  it("keeps its own narrow width while the page takes the rest of a wide stage", () => {
    expect(pixelTracks([1, 1], 1400, MIN_PANE, PANE_GAP, SIDE_COLUMN_W)).toBe(`minmax(280px, 1fr) 1px ${SIDE_COLUMN_W}px`);
    expect(pixelTracks([1, 1], 2000, MIN_PANE, PANE_GAP, SIDE_COLUMN_W)).toBe(`minmax(280px, 1fr) 1px ${SIDE_COLUMN_W}px`);
  });
  it("keeps a dragged width, and the other columns still share what it leaves", () => {
    expect(pixelTracks([1, 1, 1], 1201, MIN_PANE, PANE_GAP, 420)).toBe("390px 1px minmax(280px, 1fr) 1px 420px");
  });
  it("never takes another column's minimum or drops under its own", () => {
    expect(pixelTracks([1, 1], 700, MIN_PANE, PANE_GAP, 600)).toBe(`minmax(280px, 1fr) 1px ${699 - MIN_PANE}px`);
    expect(pixelTracks([1, 1], 1400, MIN_PANE, PANE_GAP, 100)).toBe(`minmax(280px, 1fr) 1px ${MIN_PANE}px`);
  });
});
