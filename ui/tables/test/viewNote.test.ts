// An answer as words of a note: for every kind of answer the sentence leads with what the screen leads with, never with a total the
// screen does not show; the table under it; and what a file's own words may not do there.
import { describe, expect, it } from "vitest";
import { answer, starters } from "../src/ask";
import { openTable } from "../src/file";
import type { Question, Sheet } from "../src/types";
import { answerNote, answerWords, headline, isAnswerLine } from "../src/view";
import { on } from "./askOn";
import { attendance, bank, budget, orders, staff, survey } from "./askSheet";

const when = new Date(2026, 3, 20, 12), DAY = " Worked out on 20 Apr 2026.", s = budget(), o = on(s), food = [o.any("Category", "Food")];
const words = (q: Question, sheet: Sheet = s) => { const [say = "", table] = answerWords(sheet, answer(sheet, q), { when }).split("\n\n"); expect(say.endsWith(DAY)).toBe(true); return { say: say.slice(0, -DAY.length), table: table?.split("\n") ?? [] }; };
const said = (q: Question, sheet?: Sheet) => words(q, sheet).say, under = (q: Question, sheet?: Sheet) => words(q, sheet).table.slice(2);
const csv = async (text: string) => (await openTable(new TextEncoder().encode(text), "a.csv", { dayFirst: true })).sheet(0);

describe("the sentence", () => {
  it("of one figure has its conditions and the rows it is from, and no table", () => {
    expect(words(o.sum("Amount")())).toEqual({ say: "Amount added up: **$653.49**, from all 12 rows.", table: [] });
    expect(said(o.average("Amount")({ only: food }))).toBe("Average Amount, only where Category is Food: **$33.09**, from 6 of 12 rows.");
    expect([said(o.rows()), said(o.rows({ only: food }))]).toEqual(["Number of rows: **12** in the whole table.", "Number of rows, only where Category is Food: **6** of 12 rows."]);
  });
  it("of a figure for each of something has the one for all of them, and the step of time in words", () => {
    expect(said(o.sum("Amount")({ by: "Category", only: [o.days("Date", "2026-03-01", "2026-03-31")] }))).toBe("Amount added up for each Category, only in Mar 2026: **$288.95** in all, from 4 of 12 rows.");
    expect(said(o.average("Amount")({ by: "Person" }))).toBe("Average Amount for each Person: **$54.46** overall, from all 12 rows.");
    expect(said(o.sum("Amount")({ by: "Date", every: "month" }))).toMatch(/^Amount added up for each month of Date: /);
    expect(said(o.sum("Amount")({ by: "Date", every: "weekday" }))).toMatch(/^Amount added up for each day of the week: /);
  });
  it("of a share is the share", () => {
    expect(said(o.sum("Amount")({ by: "Category", share: true, mark: ["Food"], only: [o.any("Paid", "yes")] }))).toBe("Food, as a share of Amount, only where Paid is yes: **31%**, $187.55 of $608.75.");
    expect(said(o.rows({ by: "Paid", share: true, mark: ["yes"] }))).toBe("Paid is yes, as a share of the rows: **75%**, 9 of 12 rows.");
    expect(said(o.rows({ by: "Person", share: true, mark: ["Zed"] }))).toBe("Zed, as a share of the rows: **0%**, none of the rows.");
    expect(under(o.sum("Amount")({ by: "Category", share: true }))).toContain("| Food | $198.55 | 30% |");
  });
  it("of the few highest names the first of them, and says when there are no more", () => {
    expect(words(o.rows(o.most("Amount", 2)))).toEqual({ say: "The 2 rows with the highest Amount, starting with **Hotel**, $240.00.", table: [
      "| Date | Person | What | Category | Amount | Paid |", "| --- | --- | --- | --- | ---: | --- |", "| 2026-03-20 | Ana | Hotel | Travel | $240.00 | Yes |", "| 2026-04-18 | Ana | Printer | Office | $129.00 | Yes |"] });
    expect(words(o.rows(o.most("Amount")))).toEqual({ say: "The row with the highest Amount: **Hotel**, $240.00 (2026-03-20 · Ana · Travel).", table: [] });
    expect(said(o.rows({ ...o.least("Amount", 5), only: [o.any("Person", "Ana")] }))).toBe("The 3 rows with the lowest Amount among those where Person is Ana, starting with **Paper**, $9.99. Only 3 rows have a figure in Amount and fit the conditions, so there are no more to show.");
    expect(words(o.sum("Amount")(o.most("Amount", 2))).say).toBe("Amount added up, from the 2 rows with the highest Amount: **$369.00**.");
    expect(under(o.sum("Amount")(o.most("Amount", 2)))).toHaveLength(2);
    // Ten columns are no table for a page.
    const w = orders(), p = on(w);
    expect(words(p.rows(p.most("Total", 2)), w).table[0]).toBe("| Customer | Order date | Ship date | Country | Total |");
  });
  it("of a limit is how many are within it", () => {
    expect(said(o.sum("Amount")({ by: "Person", groupsWhere: { from: 130 } }))).toBe("Amount added up for each Person: **2 of 3** people have results of $130 or more.");
    expect(said(o.rows({ by: "Person", groupsWhere: { from: 6 } }))).toBe("Number of rows for each Person: **0 of 3** people have results of 6 or more.");
    expect(under(o.sum("Amount")({ by: "Person", groupsWhere: { from: 130 } }))).toEqual(["| Ana | $378.99 |", "| Lin | $149.95 |"]);
  });
  it("of two months is how far they lie apart, and that one is not over", () => {
    const q = o.sum("Amount")(o.beside("Date", ["2026-03-01", "2026-03-31"], ["2026-04-01", "2026-04-30"]));
    expect(said(q)).toBe("Amount added up: Apr 2026 comes to **$98.60 less** than Mar 2026 (34%). Apr 2026 is not over yet.");
    expect(under(q)).toEqual(["| Mar 2026 | $288.95 |", "| Apr 2026 | $190.35 |", "| Change | -$98.60 |"]);
    expect(answerWords(s, answer(s, q), { when: new Date(2026, 6, 1) })).not.toContain("not over");
    expect(said(o.rows(o.beside("Date", ["2027-01-01", "2027-01-31"], ["2027-02-01", "2027-02-28"])))).toBe("Number of rows: there are no rows in Jan 2027 or Feb 2027.");
  });
  it("of an average over months is that average, and over how many", () => {
    const q = o.sum("Amount")({ by: "Date", every: "month", mean: true, only: food });
    expect(said(q)).toBe("Amount added up, on average for each month, only where Category is Food: **$39.71** over 5 months. Apr 2026 is not over yet.");
    expect(under(q).slice(-2)).toEqual(["| On average | $39.71 |", "| All together | $198.55 |"]);
  });
  it("has the figure of the screen for everything the tables themselves offer, and more", () => {
    for (const sheet of [budget(), orders(), attendance(), survey(), bank(), staff()]) for (const base of starters(sheet)) {
      for (const q of [base, { ...base, share: true }, { ...base, mean: true }, { ...base, top: 2 }, { ...base, groupsWhere: { from: 2 } }]) {
        if (q !== base && !base.by) continue;
        const a = answer(sheet, q), { big } = headline(sheet, a, when.getTime()), text = said(q, sheet);
        expect(/\*\*(.+?)\*\*/.exec(text)?.[1], text).toBe(big);
        expect(text).not.toMatch(/undefined|\bNaN| {2}|\.\.|,,/);
      }
    }
  });
});

describe("the note around it", () => {
  it("names the file, its sheet and what is wrong with the figure, and is known again for an answer", () => {
    const a = answer(s, o.highest("Amount")()), { title, text } = answerNote(s, a, { file: "Shop.xlsx", sheet: "March", when, caveat: "The figures cover only what is open." });
    expect(title).toBe("Shop: Highest Amount");
    expect(text).toBe("Highest Amount: **$240.00**, from all 12 rows. The figures cover only what is open. Worked out on 20 Apr 2026 from Shop.xlsx, March.");
    expect([text, `x.${DAY}`, DAY.trim(), "Worked out on the train.", "We worked out on 20 Apr 2026.", "Rows: **2**. Worked out on Apr 20, 2026 from Shop.xlsx."].map(isAnswerLine)).toEqual([true, true, true, false, false, true]);
  });
  it("lists the first thirty of many, and says how many more there are", async () => {
    const sheet = await csv(`Who,Cost\n${Array.from({ length: 45 }, (_, i) => `n${i},1\nn${i},2`).join("\n")}\n`), lines = under({ measure: { of: "sum", column: 1 }, by: { column: 0 }, only: [] }, sheet);
    expect([lines.length, ...lines.slice(-2)]).toEqual([32, "| 15 more |  |", "| All together | 135 |"]);
  });
  it("lets a file's words make no link, no heading, no bold and no cell of their own", async () => {
    const sheet = await csv('"Who | x",Cost\n"[a](https://evil.example)",1\n"[a](https://evil.example)",2\n"[[Plan]]\nb",3\n"[[Plan]]\nb",4\n"5 ** 6",9\n');
    for (const q of [{ measure: { of: "sum", column: 1 }, by: { column: 0 }, only: [] }, { measure: { of: "rows" }, only: [], pick: { column: 1, down: true, top: 5 } }] satisfies Question[]) {
      const { title, text } = answerNote(sheet, answer(sheet, q), { file: "# [x](y).csv", when });
      expect(`${title}\n${text}`).not.toMatch(/\]\(|\[\[|^#/m);
      expect(text).toContain("| Who \\| x |");
      expect(text.split("\n").filter((l) => l.startsWith("|")).every((l) => l.split(/(?<!\\)\|/).length === 4)).toBe(true);
    }
    expect(answerWords(sheet, answer(sheet, { measure: { of: "rows" }, only: [], pick: { column: 1, down: true, top: 2 } }), { when })).toContain("**5 \\*\\* 6**, 9.");
  });
});
