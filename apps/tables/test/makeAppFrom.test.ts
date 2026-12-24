// What Builder is handed of a table: read from real CSV files, and taken by the SDK as it is.
import { makeAppRequest, SEED_LIMITS } from "@mini/sdk";
import { openTable } from "@mini/tables/file";
import { describe, expect, it } from "vitest";
import { TAKES, tableSeed } from "../src/makeAppFrom";
import { strToU8 } from "./bytes";

const read = async (csv: string) => (await openTable(strToU8(csv), "a.csv", { dayFirst: true })).sheet(0);
const all = (n: number) => Array.from({ length: n }, (_, i) => i);
const seed = async (csv: string, more: Partial<Parameters<typeof tableSeed>[0]> = {}) => {
  const shown = await read(csv);
  return tableSeed({ name: "Orders 2026.csv", path: "money/Orders 2026.csv", sheets: ["Sheet 1"], sheet: 0, shown, rows: all(shown.rows), ...more });
};
/** The type of one column of these cells, beside a column of numbers. */
const typed = async (cells: string[]) => { const { name: _, ...rest } = (await seed(`What,N\n${cells.map((c, i) => `${c},${i}`).join("\n")}\n`)).table?.columns[0] ?? { name: "" }; return rest; };

describe("tableSeed", () => {
  it("hands over the headings with what they hold, the rows as shown, the count, and the way back", async () => {
    const rows = ["Lin,lin@a.com,$1200.50,10%,2026-03-01,yes,Paid", "Bo,bo@a.com,$3,20%,2026-03-02,no,Open", "Ida,ida@a.com,$4,30%,2026-03-03,yes,Open", "Sam,sam@a.com,$5,40%,2026-03-04,no,Open", "Eve,eve@a.com,$6,50%,2026-03-05,yes,Paid", "Kit,kit@a.com,$7,60%,2026-03-06,no,Late"];
    const out = await seed(`Name,Mail,Cost,Share,Day,Sent,State\n${rows.join("\n")}\n`);
    expect(out).toEqual({
      kind: "table", title: "Orders 2026", back: { view: "main", params: { path: "money/Orders 2026.csv" } },
      table: {
        columns: [{ name: "Name", type: "text" }, { name: "Mail", type: "email" }, { name: "Cost", type: "number" }, { name: "Share", type: "number" }, { name: "Day", type: "date" }, { name: "Sent", type: "yesno" }, { name: "State", type: "choice", choices: ["Open", "Paid", "Late"] }],
        rows: rows.map((r) => r.split(",")), count: 6,
      },
    });
    const { data } = makeAppRequest(out);
    expect([data.table?.rows.length, data.sheet?.rows]).toEqual([5, out.table?.rows]);
  });

  it("calls words a choice only when a few of them come up again, whatever their case", async () => {
    expect(await typed(["Open", "open ", "Done"])).toEqual({ type: "choice", choices: ["Open", "Done"] });
    expect(await typed(["Lin", "Bo", "Ida", "Lin"])).toEqual({ type: "text" });
    expect(await typed(["same", "same", "same"])).toEqual({ type: "text" });
    const nine = "abcdefghi".split("");
    expect(await typed([...nine, ...nine])).toEqual({ type: "text" });
    expect((await typed([...nine.slice(1), ...nine.slice(1)])).choices).toHaveLength(8);
    const long = "a sentence that is far too long to be a choice";
    expect(await typed([long, long, "short", "short"])).toEqual({ type: "text" });
  });

  it("knows addresses, with a stray note among them, before it looks for choices", async () => {
    const pages = Array.from({ length: 10 }, (_, i) => `https://a.com/${i % 3}`);
    expect(await typed([...pages, "ask Lin"])).toEqual({ type: "link" });
    expect(await typed(["a@b.co", "a@b.co", "c@d.co", "c@d.co"])).toEqual({ type: "email" });
    expect(await typed(["https://a.com", "ask Lin", "none yet"])).toEqual({ type: "text" });
  });

  it("follows the order on screen, and hands over the whole table when only some rows are shown", async () => {
    const csv = "Item,Cost\npear,10\nfig,9\napple,100\n", first = async (rows: number[]) => { const t = (await seed(csv, { rows })).table; return [t?.rows.map((r) => r[0]), t?.count]; };
    expect(await first([2, 1, 0])).toEqual([["apple", "fig", "pear"], 3]);
    expect(await first([2])).toEqual([["pear", "fig", "apple"], 3]);
    expect(await first([])).toEqual([["pear", "fig", "apple"], 3]);
  });

  it("names the sheet of a workbook with several, and gives no way back to a file of this computer", async () => {
    expect((await seed("a,b\n1,2\n", { name: "Budget.xlsx", sheets: ["March", "April"], sheet: 1 })).title).toBe("Budget, April");
    expect(await seed("a,b\n1,2\n", { path: "" })).not.toHaveProperty("back");
  });

  it("takes no more than Builder does", () => {
    const { choices, choice } = SEED_LIMITS;
    expect(TAKES).toEqual({ choices, choice });
  });
});
