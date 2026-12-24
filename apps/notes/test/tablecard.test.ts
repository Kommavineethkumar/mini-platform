// A table of a note read as rows, and an answer written as words of the note ("Ask a table in a note", labs).
import { describe, expect, it } from "vitest";
import { answer } from "@mini/tables/ask";
import { answerWords } from "@mini/tables/view";
import { cellWords, leftOut, readTable } from "../src/tablecard/sheet";
import { under } from "../src/tablecard/keep";

const HEAD = ["Item", "Who", "Cost"], ROWS = [["Bread", "Theo", "140"], ["**Maps**", "Maya", "60.50"], ["[Leads](https://x.example/a)", "Theo", "48"], ["Cups", "Ines", "32.40"]];
const read = (head: string[], rows: string[][], day = true) => readTable(head, rows, { day });
const when = new Date(2026, 11, 24, 9);

describe("cells", () => {
  it("are read as a person reads them", () => {
    expect(["**Bold** word", "[Leads](https://x.example/a)", "[[Plan|the plan]]", "[[Plan]]", "`a|b`", "~~old~~ new", "_soft_", "snake_case_name", " 5 * 3 * 2 "].map(cellWords))
      .toEqual(["Bold word", "Leads", "the plan", "Plan", "a|b", "old new", "soft", "snake_case_name", "5 * 3 * 2"]);
  });
  it("03/04/2026 is the day this person writes it as, unless the column itself tells", () => {
    const month = (rows: string[], day: boolean) => new Date(read(["When", "N"], rows.map((r) => [r, "1"]), day).sheet.key(0, 0) ?? 0).getUTCMonth() + 1;
    expect(month(["03/04/2026", "05/06/2026"], true)).toBe(4);
    expect(month(["03/04/2026", "05/06/2026"], false)).toBe(3);
    expect(month(["03/04/2026", "25/06/2026"], false)).toBe(4);
    expect(read(["When", "N"], [["03/04/2026", "1"], ["05/06/2026", "2"]], false).sheet.text(0, 0)).toBe("03/04/2026");
  });
});

describe("totals", () => {
  it("stand under columns that add up, written as their cells are", () => {
    expect(read(HEAD, ROWS).sums).toEqual([null, null, "280.90"]);
    expect(read(["Item", "Cost"], [["a", "$1,200"], ["b", "$30"]]).sums).toEqual([null, "$1,230"]);
    expect(read(["A", "B"], [["1.5", "x"], ["2", "y"]]).sums[0]).toBe("3.5");
  });
  it("not under words, dates, percentages, years, ids, averages, balances, or numbers that count the rows", () => {
    const none = (name: string, cells: string[]) => expect(read(["Name", name], cells.map((c, i) => [`n${i}`, c])).sums, name).toEqual([null, null]);
    none("Note", ["x", "y"]); none("When", ["2026-01-02", "2026-02-03"]); none("Share", ["10%", "20%"]); none("Year", ["2025", "2026"]); none("Order no", ["12", "40"]);
    none("Average cost", ["3", "4"]); none("Balance", ["100", "90"]); none("Price per kilo", ["2", "3"]);
    expect(read(["", "Name"], [["1", "a"], ["2", "b"], ["3", "c"]]).sums).toEqual([null, null]);
  });
  it("not for one row, and a column with gaps says how many rows it covers", () => {
    expect(read(["Item", "Cost"], [["a", "3"], ["", ""]]).sums).toEqual([null, null]);
    const t = read(["Item", "Cost"], [["a", "3"], ["b", ""], ["c", "5"]]);
    expect(t.sums[1]).toBe("8");
    expect(leftOut(t.sheet, 1)).toBe("Adds up the 2 of 3 rows that have a number here");
  });
  it("a last line of totals the note already has is left at its place and out of the figures", () => {
    const t = read(["Item", "Cost"], [["a", "3"], ["b", "5"], ["**Total**", "8"]]);
    expect([t.own, t.sheet.rows, t.sums, t.off]).toEqual([[2], 2, [null, null], ""]);
    expect(answer(t.sheet, { measure: { of: "sum", column: 1 }, only: [] }).all.shown).toBe("8");
  });
  it("says so when that line does not add up", () => {
    expect(read(["Item", "Cost"], [["a", "3"], ["b", "5"], ["Total", "9"]]).off).toBe("Cost adds up to 8, not 9.");
  });
  it("knows a line of totals without a name by its figures, and only by them", () => {
    expect(read(["Item", "Cost"], [["a", "3"], ["b", "5"], ["", "8"]]).own).toEqual([2]);
    expect(read(["Item", "Cost"], [["a", "3"], ["b", "5"], ["", "7"]]).own).toEqual([]);
    expect(read(["Item", "Cost"], [["a", "3"], ["b", "5"], ["Total Wine", "8"]]).own).toEqual([]);
  });
});

describe("an answer in the note", () => {
  const t = read(HEAD, ROWS), sum = { of: "sum" as const, column: 2 };
  it("writes its figures with the cents that the cells have", () => {
    expect(answerWords(t.sheet, answer(t.sheet, { measure: sum, by: { column: 1 }, only: [] }), { when })).toBe([
      "Cost added up for each Who: **280.90** in all, from all 4 rows. Worked out on 24 Dec 2026.", "",
      "| Who | Cost added up |", "| --- | ---: |", "| Theo | 188.00 |", "| Maya | 60.50 |", "| Ines | 32.40 |", "| All together | 280.90 |"].join("\n"));
  });
  it("read again, it is known for an answer: nothing is added up twice, and what stands under it stays there", () => {
    const again = (question: Parameters<typeof answer>[1], by = t.sheet) => {
      const [above, , ...lines] = answerWords(by, answer(by, question), { when }).split("\n"), cells = lines.map((l) => l.split("|").slice(1, -1).map((c) => c.trim()));
      const { kept, own, sums, sheet } = readTable(cells[0] ?? [], cells.slice(2), { above });
      return [kept, own, sums.every((s) => s === null), sheet.rows];
    };
    const dated = read(["When", "Cost"], [["2026-01-02", "3"], ["2026-02-03", "5"], ["2026-02-09", "4"]]).sheet, cost = { of: "sum" as const, column: 1 };
    const month = (m: number) => ({ from: Date.UTC(2026, m), to: Date.UTC(2026, m + 1) - 1 });
    expect(again({ measure: sum, by: { column: 1 }, only: [] })).toEqual([true, [3], true, 3]);
    expect(again({ measure: cost, by: { column: 0, every: "month" }, only: [], mean: true }, dated)).toEqual([true, [2, 3], true, 2]);
    expect(again({ measure: cost, only: [], compare: { column: 0, of: [month(0), month(1)] } }, dated)).toEqual([true, [2], true, 2]);
    expect(again({ measure: { of: "rows" }, only: [], pick: { column: 2, down: true, top: 3 } })).toEqual([true, [], true, 3]);
    // Copied out of Tables, without the sentence.
    const copied = read(["Who", "Cost added up"], [["Theo", "188"], ["Maya", "60.50"], ["All together", "248.50"]]);
    expect([copied.kept, copied.own, copied.sums, copied.off]).toEqual([true, [2], [null, null], ""]);
  });
  it("goes under the table with an empty line on both sides", () => {
    const put = (text: string, last: number) => { const e = under(text, last, "NEW"); return text.slice(0, e.from) + e.insert + text.slice(e.to); };
    expect(put("a\n|t|\n\nafter", 1)).toBe("a\n|t|\n\nNEW\n\nafter");
    expect(put("a\n|t|\nafter", 1)).toBe("a\n|t|\n\nNEW\n\nafter");
    expect(put("a\n|t|", 1)).toBe("a\n|t|\n\nNEW");
    expect(put("|t|\n", 0)).toBe("|t|\n\nNEW\n");
  });
});
