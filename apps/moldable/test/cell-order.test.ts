// The order a press on a column's name puts the rows in.
import { describe, expect, it } from "vitest";
import { compareCells, dayOf, inOrder } from "../src/core/molds";

const up = (cells: string[]) => inOrder(cells, (c) => c, 1);

describe("the order of cells", () => {
  it("goes by the words and their numbers when they are no dates", () => {
    expect(up(["Item 45", "Item 100", "Item 2", "Item 12"])).toEqual(["Item 2", "Item 12", "Item 45", "Item 100"]);
    expect(up(["100%", "12%", "5%"])).toEqual(["5%", "12%", "100%"]);
    expect(up(["Room 3", "Hall 5", "A-40", "A-1"])).toEqual(["A-1", "A-40", "Hall 5", "Room 3"]);
    expect(["Item 45", "12%", "Marathon 5", "$12", "Step 1"].map(dayOf)).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });
  it("goes by the time of day for moments of one day", () => {
    const moments = ["2026-01-05T18:30:00.000Z", "2026-01-05T07:00:00Z", "2026-01-06T01:00:00Z", "2026-01-05T09:00:00Z"];
    expect(up(moments)).toEqual([1, 3, 0, 2].map((i) => moments[i]));
    expect(inOrder(moments, (c) => c, -1)).toEqual([2, 0, 3, 1].map((i) => moments[i]));
  });
  it("still knows a date written in words or with strokes, and a number however it is written", () => {
    expect(up(["Mar 2, 2026", "January 5, 2026", "3 Feb 2026"])).toEqual(["January 5, 2026", "3 Feb 2026", "Mar 2, 2026"]);
    expect(up(["12/31/2025", "01/02/2026", "2025/06/01"])).toEqual(["2025/06/01", "12/31/2025", "01/02/2026"]);
    expect(up(["$1,200", "-5", "950", "1200.5"])).toEqual(["-5", "950", "$1,200", "1200.5"]);
    expect(compareCells("2026-01-05", "2026-01-05")).toBe(0);
  });
});
