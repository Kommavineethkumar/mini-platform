import { describe, expect, it } from "vitest";
import { COLUMNS_FROM, columnRows, commonest, median } from "../src/core/columns";
import { Session } from "../src/core/session";
import { overTime } from "../src/core/views";

const ORDERS = [
  { id: 8, day: "2026-03-02", city: "Oslo", total: 108, paid: true, tags: ["a"] },
  { id: 9, day: "2026-03-01", city: "Oslo", total: 162, paid: true, tags: [] },
  { id: 10, day: "2026-03-05", city: "Rome", total: 1216.5, paid: false, tags: [] },
  { id: 11, day: "2026-03-04", city: "", total: 32, paid: true, tags: [] },
  { id: 12, day: "2026-03-03", city: "Oslo", total: null, paid: true, tags: [] },
];
const view = (v: unknown) => new Session().views.viewsFor(v).find((d) => d.title === "Columns");
const rowsOf = (v: unknown) => { const spec = view(v)?.build(v); return spec && "kind" in spec && spec.kind === "table" ? Object.fromEntries(spec.rows.map((r) => [r.cells[0], r.cells.slice(1)])) : null; };

describe("the Columns view", () => {
  it("says what each column holds, how full it is, its range, its usual value and its total", () => {
    expect(rowsOf(ORDERS)).toEqual({
      id: ["Ids", "All", "8", "", "12", ""],
      day: ["Dates", "All", "2026-03-01", "", "2026-03-05", ""],
      city: ["Words, 2 different", "4 of 5", "", "Oslo (3)", "", ""],
      total: ["Numbers", "4 of 5", "32", "135", "1,216.5", "1,518.5"],
      paid: ["Yes or no", "All", "", "true (4)", "", ""],
      tags: ["Lists or records", "All", "", "", "", ""],
    });
  });

  it("says a total of millions whole", () => {
    expect(rowsOf(Array.from({ length: 5 }, () => ({ pay: 1_234_567 })))?.pay).toEqual(["Numbers", "All", "1,234,567", "1,234,567", "1,234,567", "6,172,835"]);
  });

  it("is offered beside the table for a list worth summing up, and for nothing shorter or of another kind", () => {
    const titles = new Session().views.viewsFor(ORDERS).map((d) => d.title);
    expect(titles[0]).toBe("Table");
    expect(titles.indexOf("Columns")).toBeLessThan(titles.indexOf("Items"));
    expect(view(ORDERS.slice(0, COLUMNS_FROM - 1))).toBeUndefined();
    expect(view([1, 2, 3, 4, 5, 6])).toBeUndefined();
  });

  it("opens a column as its own list, without the gaps", () => {
    const spec = view(ORDERS)?.build(ORDERS);
    const total = spec && "kind" in spec && spec.kind === "table" ? spec.rows.find((r) => r.cells[0] === "total") : undefined;
    expect(total?.value).toEqual([108, 162, 1216.5, 32]);
  });

  it("says a day a script made as that day, also ahead of London, and takes a financial year for words", () => {
    const rows = Array.from({ length: 6 }, (_, i) => ({ on: new Date(2026, 0, 10 - i), year: i % 2 ? "2024-25" : "2025-26" }));
    expect(rowsOf(rows)).toEqual({ on: ["Dates", "All", "2026-01-05", "", "2026-01-10", ""], year: ["Words, 2 different", "All", "", "", "", ""] });
    // Two times of one day are two points, each with its time.
    const line = overTime([9, 18, 12].map((h) => ({ at: new Date(2026, 0, 5, h), load: h })));
    expect(line?.points.map((p) => p.label)).toEqual(["2026-01-05 09:00", "2026-01-05 12:00", "2026-01-05 18:00"]);
  });

  it("names a usual value only when one stands out", () => {
    expect(median([1, 2, 3, 10])).toBe(2.5);
    expect(commonest(["a", "b", "a"])).toEqual({ value: "a", n: 2, different: 2 });
    expect(commonest(["a", "b", "a", "b"])).toEqual({ value: null, different: 2 });
    expect(commonest(["a", "b"])).toEqual({ value: null, different: 2 });
    const words = { isWhen: () => false, whenKey: String, whenSaid: String, said: String };
    expect(columnRows([{ x: null }, { x: undefined }], words)[0]?.cells).toEqual(["x", "Nothing", "0 of 2", "", "", "", ""]);
  });
});
