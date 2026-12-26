// A row that is moved to another day: the cell gets the new day the way its column writes days, and reads as that very day.
import { readFileSync } from "node:fs";
import { newTable, openTable, withChanges, xlsxBytes } from "@mini/tables/file";
import { describe, expect, it } from "vitest";
import { plainDate, writeDate } from "../src/dateText";

const on = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);
const sheet = async (cells: string[], dayFirst = true, other?: string[]) => (await newTable({ columns: ["Due", "Else"], rows: cells.map((c, i) => [c, other?.[i] ?? "x"]) }, { dayFirst })).sheet(0);
/** The cell moved to 3 April 2026 among others of its kind, and read back. */
const moved = async (was: string, others: string[] = [], to = "2026-04-03", dayFirst = true) => {
  const s = await sheet([was, ...others], dayFirst), text = writeDate(s, 0, on(to), 0), back = withChanges(s, { cells: new Map([["0:0", text]]) }).key(0, 0);
  expect(back === null ? null : plainDate(back)).toBe(to);
  return text;
};

describe("a day is written as the cell wrote it", () => {
  it("in figures", async () => {
    expect(await moved("2026-03-28")).toBe("2026-04-03");
    expect(await moved("2026/3/28")).toBe("2026/4/3");
    expect(await moved("28.03.2026")).toBe("03.04.2026");
    expect(await moved("28/3/2026")).toBe("3/4/2026");
    expect(await moved("28/03/2026")).toBe("03/04/2026");
    expect(await moved("28-03-26")).toBe("03-04-26");
  });
  it("with the name of the month", async () => {
    expect(await moved("28 Mar 2026")).toBe("3 Apr 2026");
    expect(await moved("07 Mar 2026")).toBe("03 Apr 2026");
    expect(await moved("28-MAR-26")).toBe("3-APR-26");
    expect(await moved("28 March 2026")).toBe("3 April 2026");
    expect(await moved("Mar 28, 2026")).toBe("Apr 3, 2026");
    expect(await moved("March 28th, 2026")).toBe("April 3rd, 2026");
    expect(await moved("Sat, 28 Mar 2026")).toBe("Fri, 3 Apr 2026");
    expect(await moved("Saturday, March 28, 2026")).toBe("Friday, April 3, 2026");
  });
  it("keeps the time of day, and its zone, letter for letter", async () => {
    expect(await moved("2026-03-28T14:30:00Z")).toBe("2026-04-03T14:30:00Z");
    expect(await moved("28/03/2026 9:05 pm")).toBe("03/04/2026 9:05 pm");
    expect(await moved("Mar 28, 2026, 08:00")).toBe("Apr 3, 2026, 08:00");
  });
  it("asks the rest of the column where the cell does not tell", async () => {
    expect(await moved("28/12/2026", ["3/4/2026", "5/1/2026"])).toBe("3/4/2026");
    expect(await moved("28/12/2026", ["03/04/2026", "05/01/2026"])).toBe("03/04/2026");
    expect(await moved("28 May 2026", ["2 January 2026", "3 March 2026"])).toBe("3 April 2026");
    expect(await moved("28 May 2026", ["2 Jan 2026"])).toBe("3 Apr 2026");
  });
});

describe("which figure is the month", () => {
  it("is what the column settled on, whatever this computer writes", async () => {
    expect(await moved("3/28/2026", ["4/5/2026"], "2026-04-03", true)).toBe("4/3/2026");
    expect(await moved("04/05/2026", ["13/05/2026"], "2026-04-03", false)).toBe("03/04/2026");
    expect(await moved("04/05/2026", ["12/05/2026"], "2026-04-03", false)).toBe("04/03/2026");
    expect(await moved("04/05/2026", ["12/05/2026"], "2026-04-03", true)).toBe("03/04/2026");
  });
});

describe("a cell with no day in it", () => {
  it("gets the way of most of the column", async () => {
    const s = await sheet(["", "28 Mar 2026", "2 Apr 2026", "2026-01-01", "TBC", ...Array.from({ length: 30 }, () => "9 May 2026")]);
    expect([writeDate(s, 0, on("2026-04-03"), 0), writeDate(s, 0, on("2026-04-03"), 4), writeDate(s, 0, on("2026-04-03"))]).toEqual(["3 Apr 2026", "3 Apr 2026", "3 Apr 2026"]);
    expect(writeDate(await sheet(["", "03/28/2026", "04/02/2026"]), 0, on("2026-04-03"), 0)).toBe("04/03/2026");
    expect(writeDate(await sheet(["28/03/2026 14:00", "", "27/03/2026 10:00"]), 0, on("2026-04-03"), 1)).toBe("03/04/2026");
  });
  it("gets that of another column of days, or the plain one", async () => {
    expect(writeDate(await sheet(["", ""], true, ["28 Mar 2026", "1 Mar 2026"]), 0, on("2026-04-03"), 0)).toBe("3 Apr 2026");
    expect(writeDate(await sheet(["", ""]), 0, on("2026-04-03"), 0)).toBe("2026-04-03");
  });
});

it("two figures for a year are kept only while they mean that year", async () => {
  expect(await moved("28/03/26", ["27/03/26"], "2029-12-31")).toBe("31/12/29");
  expect(await moved("28/03/26", ["27/03/26"], "2031-01-02")).toBe("02/01/2031");
});

it("a day of a workbook stays a day: its look, its number and a time that is not shown", async () => {
  const made = await newTable({ columns: ["Task", "Due"], rows: [["a", "2026-03-28"], ["b", "2026-03-29"], ["c", ""]] }), bytes = await xlsxBytes(await made.sheet(0), "Plan"), file = await openTable(bytes, "plan.xlsx"), s = await file.sheet(0);
  expect(typeof s.raw?.(0, 1)).toBe("number");
  const cells = [0, 2].map((row) => ({ row, col: 1, text: writeDate(s, 1, on("2026-04-03"), row) }));
  const back = await (await openTable(await file.save([{ sheet: 0, cells }]), "plan.xlsx")).sheet(0);
  expect([back.key(0, 1), back.key(2, 1), back.key(1, 1)]).toEqual([on("2026-04-03"), on("2026-04-03"), on("2026-03-29")]);
  expect(typeof back.raw?.(0, 1)).toBe("number");
  expect(typeof back.raw?.(2, 1)).toBe("number");
  // Behind "28 Mar 2026" there can be 18:00, which nobody sees and which is kept.
  const hidden = { ...bare(s), text: (r: number, c: number) => s.text(r, c), key: (r: number, c: number) => (r === 0 && c === 1 ? on("2026-03-28") + 18 * 3_600_000 : s.key(r, c)), raw: (r: number, c: number) => s.raw?.(r, c) };
  expect(writeDate(hidden, 1, on("2026-04-03"), 0)).toBe("2026-04-03 18:00");
});
const bare = (s: { columns: unknown; rows: number }) => ({ columns: s.columns, rows: s.rows }) as { columns: never; rows: number };

it("a real workbook, whose days have a look of their own, takes the new day in it", async () => {
  const bytes = new Uint8Array(readFileSync(new URL("../../../ui/tables/test/fixtures/orders.xlsx", import.meta.url))), file = await openTable(bytes, "orders.xlsx"), s = await file.sheet(0), col = s.columns.findIndex((c) => c.kind === "date");
  const back = await (await openTable(await file.save([{ sheet: 0, cells: [{ row: 0, col, text: writeDate(s, col, on("2026-04-03"), 0) }] }]), "orders.xlsx")).sheet(0);
  expect([back.key(0, col), typeof back.raw?.(0, col), back.text(0, col).length]).toEqual([on("2026-04-03"), "number", s.text(0, col).length]);
});
