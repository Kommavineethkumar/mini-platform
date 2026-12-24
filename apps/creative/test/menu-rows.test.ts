import { describe, expect, it } from "vitest";
import { foldRows, MENU_ROWS } from "../src/menuRows";

const rows = (...ranks: number[]) => ranks.map((rank, id) => ({ id, rank }));
const ids = (r: readonly { id: number }[]) => r.map((x) => x.id);

describe("a long menu", () => {
  it("shows every row while they fit", () => {
    expect(foldRows(rows(1, 3, 2, 3, 3, 3, 3, 3, 3, 3))).toMatchObject({ rest: [] });
    expect(foldRows([])).toEqual({ front: [], rest: [] });
  });
  it("keeps the rows used most, in the order they came in, and one place for the row that opens the rest", () => {
    const { front, rest } = foldRows(rows(3, 1, 2, 3, 1, 2, 1), 5);
    expect(ids(front)).toEqual([1, 2, 4, 6]);
    expect(ids(rest)).toEqual([0, 3, 5]);
  });
  it("never shows more than ten, however many matter, and loses none", () => {
    for (let n = 11; n < 40; n++) {
      const { front, rest } = foldRows(rows(...Array.from({ length: n }, (_, i) => (i % 3) + 1)));
      expect(front.length + 1).toBe(MENU_ROWS);
      expect(rest.length).toBeGreaterThan(1);
      expect(ids([...front, ...rest]).sort((a, b) => a - b)).toEqual(Array.from({ length: n }, (_, i) => i));
    }
  });
});
