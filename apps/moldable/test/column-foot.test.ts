import { describe, expect, it } from "vitest";
import { columnFoot as footOf } from "../src/core/columnFoot";
import { str } from "../src/core/views";

const rows = (...values: unknown[]) => values.map((n) => ({ value: { n } }));
/** The rows as the table draws them. */
const columnFoot = (column: string, list: { value: unknown }[]) =>
  footOf(column, list.map(({ value }) => { let cell = ""; try { cell = str((value as Record<string, unknown>)[column]); } catch { /* a cell that won't be read */ } return { cells: [cell], value }; }), 0);

describe("the line under a column of numbers", () => {
  it("says the sum, the average and the ends, in whole numbers", () => {
    expect(columnFoot("n", rows(7, 12))).toBe("n: sum 19 · average 9.5 · smallest 7 · largest 12");
    expect(columnFoot("n", rows(1234567, -2, 1))).toBe("n: sum 1,234,566 · average 411,522 · smallest -2 · largest 1,234,567");
    expect(columnFoot("n", rows(0.1, 0.2, 0.3))).toBe("n: sum 0.6 · average 0.2 · smallest 0.1 · largest 0.3");
    expect(columnFoot("n", rows(1, 1, 3))).toContain("average 1.67");
  });
  it("leaves empty cells out of the average, and says so", () => {
    expect(columnFoot("n", [...rows(4, null, "", 6), { value: {} }])).toBe("n: sum 10 · average 5 · smallest 4 · largest 6 · 3 empty");
  });
  it("is not there when the script words the cells its own way", () => {
    expect(footOf("n", [{ cells: ["2"], value: { n: 1 } }, { cells: ["4"], value: { n: 2 } }], 0)).toBeNull();
  });
  it("is not there for words, ids, one number, or rows that are not records", () => {
    expect(columnFoot("n", rows(1, "two"))).toBeNull();
    expect(columnFoot("n", rows(1, NaN))).toBeNull();
    expect(columnFoot("n", rows(1))).toBeNull();
    expect(columnFoot("n", rows(1, null))).toBeNull();
    expect(columnFoot("orderId", [{ value: { orderId: 1 } }, { value: { orderId: 2 } }])).toBeNull();
    expect(columnFoot("0", [{ value: [1] }, { value: [2] }])).toBeNull();
    expect(columnFoot("n", [{ value: { get n() { throw new Error("no"); } } }, ...rows(1, 2)])).toBeNull();
  });
});
