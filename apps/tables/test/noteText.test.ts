// An answer as a note: what it says about itself, and what a file's own words may not do in it.
import { describe, expect, it } from "vitest";
import { answer, starters } from "@mini/tables/ask";
import { openTable } from "@mini/tables/file";
import { answerNote } from "../src/noteText";

const WHEN = new Date(2026, 11, 24, 9);
const sheetOf = async (csv: string) => (await openTable(new TextEncoder().encode(csv), "a.csv", { dayFirst: true })).sheet(0);

describe("an answer as a note", () => {
  it("of one figure is a sentence; the sheet and what is wrong with the figure are said", async () => {
    const sheet = await sheetOf("Item,Cost\npear,10\nfig,9\nplum,2\n"), a = answer(sheet, { measure: { of: "highest", column: 1 }, only: [{ column: 1, is: "between", to: 9 }] });
    const { title, text } = answerNote(sheet, a, { file: "Shop.xlsx", sheet: "March", when: WHEN, caveat: "The figures cover only what is open." });
    expect(title).toBe("Shop: Highest Cost");
    expect(text).toMatch(/^Highest Cost, only where Cost is .+: \*\*9\*\* over 2 rows\.\n\nWorked out on 24 Dec 2026 from Shop\.xlsx, March\. The figures cover only what is open\.$/);
  });
  it("lists the first thirty of many, and says how many more there are", async () => {
    const sheet = await sheetOf(`Who,Cost\n${Array.from({ length: 45 }, (_, i) => `n${i},1\nn${i},2`).join("\n")}\n`), lines = answerNote(sheet, answer(sheet, { measure: { of: "sum", column: 1 }, by: { column: 0 }, only: [] }), { file: "a.csv", when: WHEN }).text.split("\n");
    expect(lines.filter((l) => /^\| n\d/.test(l))).toHaveLength(30);
    expect(lines).toContain("| 15 more | |");
    expect(lines).toContain("| All together | 135 |");
  });
  it("a file's words make no link, no heading and no cell of their own", async () => {
    const sheet = await sheetOf('"Who | x",Cost\n"[a](https://evil.example)",1\n"[a](https://evil.example)",2\n"[[Plan]]\nb",3\n"[[Plan]]\nb",4\n');
    const { title, text } = answerNote(sheet, answer(sheet, { measure: { of: "sum", column: 1 }, by: { column: 0 }, only: [] }), { file: "# [x](y).csv", when: WHEN });
    expect(`${title}\n${text}`).not.toMatch(/\]\(|\[\[|^#/m);
    expect(text).toContain("| Who \\| x | Cost added up |");
    expect(text.split("\n").filter((l) => l.startsWith("|")).every((l) => l.split(/(?<!\\)\|/).length === 4)).toBe(true);
  });
  it("works for every question the table itself offers", async () => {
    const sheet = await sheetOf("Day,Shop,Cost\n2026-01-02,A,3\n2026-01-09,B,4\n2026-02-03,A,5\n2026-02-05,B,6\n2026-03-05,B,1\n2026-03-06,A,1\n");
    for (const q of starters(sheet)) expect(answerNote(sheet, answer(sheet, q), { file: "a.csv", when: WHEN }).text).toMatch(/^[A-Z][^*]*: \*\*[^*]+\*\*/);
  });
});
