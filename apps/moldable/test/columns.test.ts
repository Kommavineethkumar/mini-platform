import { describe, expect, it } from "vitest";
import { COLUMNS_FROM, columnRows, commonest, median } from "../src/core/columns";
import { parseCsv } from "../src/core/dataFile";
import { Session } from "../src/core/session";
import { table } from "../src/core/views";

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

  it("says a total in full, to the last digit", () => {
    expect(rowsOf([1_000_000, 234_567.5, 2, 3, 4].map((n) => ({ n })))?.n).toEqual(["Numbers", "All", "2", "4", "1,000,000", "1,234,576.5"]);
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

  it("names a usual value only when one stands out", () => {
    expect(median([1, 2, 3, 10])).toBe(2.5);
    expect(commonest(["a", "b", "a"])).toEqual({ value: "a", n: 2, different: 2 });
    expect(commonest(["a", "b", "a", "b"])).toEqual({ value: null, different: 2 });
    expect(commonest(["a", "b"])).toEqual({ value: null, different: 2 });
    const words = { isWhen: () => false, whenSaid: String, said: String };
    expect(columnRows([{ x: null }, { x: undefined }], words)[0]?.cells).toEqual(["x", "Nothing", "0 of 2", "", "", "", ""]);
  });
});

describe("the columns of a table of records", () => {
  const tableOf = (v: unknown[]) => { const s = table(v); return s.kind === "table" ? { columns: s.columns, last: s.rows.at(-1)?.cells } : null; };

  it("begin with the words when others are named by a year, as the sheet has them", () => {
    const rows = parseCsv("Region,City,2023,2024\nNorth,Oslo,1,2\nSouth,Rome,3,4");
    expect(tableOf(rows)).toEqual({ columns: ["Region", "City", "2023", "2024"], last: ["South", "Rome", "3", "4"] });
    expect(Object.keys(rowsOf([...rows, ...rows, ...rows]) ?? {}).sort()).toEqual(["2023", "2024", "City", "Region"]);
    expect(columnRows(rows, { isWhen: () => false, whenSaid: String, said: String }).map((r) => r.cells[0])).toEqual(["Region", "City", "2023", "2024"]);
  });

  it("are all there: the 25th and later ones, and one that only a late record has", () => {
    const wide = [Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`c${i}`, i]))];
    expect(tableOf(wide)?.columns).toHaveLength(60);
    expect(tableOf([...Array.from({ length: 80 }, (_, n) => ({ n })), { n: 80, refund: 12 }])).toEqual({ columns: ["n", "refund"], last: ["80", "12"] });
  });

  it("leave a cell empty where the record has no such field, whatever the field is called", () => {
    expect(tableOf([{ n: 1, constructor: "Ada" }, { n: 2 }])).toEqual({ columns: ["n", "constructor"], last: ["2", ""] });
    expect(columnRows([{ n: 1, constructor: "Ada" }, { n: 2 }], { isWhen: () => false, whenSaid: String, said: String })[1]?.cells[2]).toBe("1 of 2");
  });
});
