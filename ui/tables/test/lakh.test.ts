// Amounts written the Indian way: in lakhs and crores, in a CSV and in a workbook.
import { describe, expect, it } from "vitest";
import { answer } from "../src/ask";
import { openTable } from "../src/file/index";
import type { FileSheet } from "../src/types";
import { on } from "./askOn";
import { book, bytesOf, rowsXml, zip } from "./fileKit";

const csv = async (text: string): Promise<FileSheet> => (await openTable(bytesOf(text), "a.csv", { dayFirst: true })).sheet(0);
const amounts = 'Name,Amount\nRavi,"₹1,45,000"\nAsha,"₹72,000"\nOm,"₹12,00,000"\nZoya,"₹4,500"\n';

describe("a column in lakhs", () => {
  it("has its totals and averages written the same way", async () => {
    const s = await csv(amounts), q = on(s);
    expect(answer(s, q.sum("Amount")()).all.shown).toBe("₹14,21,500");
    expect(answer(s, q.average("Amount")()).all.shown).toBe("₹3,55,375");
    const west = await csv('Name,Amount\na,"$1,450,000"\nb,"$72,000"\n');
    expect(answer(west, on(west).sum("Amount")()).all.shown).toBe("$1,522,000");
  });

  it("is known by its format in a workbook", async () => {
    const lakh = "[>=10000000]##\\,##\\,##\\,##0;[>=100000]##\\,##\\,##0;##,##0", rows = [14500000, 145000, 45000].map((n, i) => `<row r="${i + 2}"><c r="A${i + 2}" t="inlineStr"><is><t>r${i}</t></is></c><c r="B${i + 2}" s="1"><v>${n}</v></c></row>`).join("");
    const s = await (await openTable(zip(book(rowsXml([["Name", "Amount"]]) + rows, { formats: [lakh] })), "a.xlsx")).sheet(0);
    expect(s.text(0, 1)).toBe("1,45,00,000");
    expect(answer(s, on(s).sum("Amount")()).all.shown).toBe("1,46,90,000");
  });
});
