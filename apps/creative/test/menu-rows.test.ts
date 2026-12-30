import { describe, expect, it } from "vitest";
import { foldRows, MENU_ROWS, type MenuRow, restGroups } from "../src/menuRows";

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
  it("puts the rows that wait under names once they are more than ten, and loses none", () => {
    const names = [{ id: "run", label: "Together", icon: "play" }, { id: "none", label: "Empty", icon: "play" }, { id: "find", label: "Find", icon: "search" }];
    const rest = (n: number): MenuRow[] => Array.from({ length: n }, (_, i) => ({ key: `r${i}`, rank: 3, row: null, group: i % 5 === 4 ? undefined : i % 2 ? "find" : "run" }));
    expect(restGroups(rest(MENU_ROWS - 1), names)).toBeNull();
    const by = restGroups(rest(MENU_ROWS + 5), names);
    expect(by?.groups.map((g) => g.name.id)).toEqual(["run", "find"]);
    expect([...(by?.groups.flatMap((g) => g.rows) ?? []), ...(by?.loose ?? [])].map((r) => r.key).sort()).toEqual(rest(MENU_ROWS + 5).map((r) => r.key).sort());
    // One name for everything says nothing: the plain list is better.
    expect(restGroups(rest(MENU_ROWS + 5).map((r) => ({ ...r, group: "run" })), names)).toBeNull();
  });
});
