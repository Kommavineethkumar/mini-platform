// What is asked of a sheet, without a view: one list of conditions, what is kept for another day, the file of an answer, and the
// words said about a question that was not clear.
import type { FileSheet, Filter, Question } from "@mini/tables";
import { describe, expect, it } from "vitest";
import { another, answerCsv, answerName } from "../src/answerFile";
import { chosenAt, handAfter, NOTHING, packAsk, placeOfGroup, together, unpackAsk, type AskPlace } from "../src/asking";
import { readPlace } from "../src/keep";
import { answer, openTable } from "../src/parts";
import { gathered, modelLine, unsure } from "../src/words";
import { strToU8 } from "./bytes";

const sheet = async (csv: string): Promise<FileSheet> => (await openTable(strToU8(csv), "a.csv")).sheet(0);
const CSV = "Item,Category,Cost\npear,Food,$10.00\ntrain,Travel,$30.00\nsoup,Food,$6.50\nbus,Travel,$2.00\n";
const food: Filter = { column: 1, is: "any", values: ["Food"] }, travel: Filter = { column: 1, is: "any", values: ["Travel"] }, dear: Filter = { column: 2, is: "between", from: 5 };
const total: Question = { measure: { of: "sum", column: 2 }, by: { column: 1 }, only: [], order: "most" };

const kept = (raw: unknown) => readPlace(JSON.parse(JSON.stringify({ sort: null, words: "", top: 0, left: 0, ask: raw })))?.ask;

describe("one list of conditions", () => {
  it("asks a new question over the rows narrowed by hand, unless it says otherwise of the same column", () => {
    expect(together([food, dear], total).only).toEqual([food, dear]);
    expect(together([food, dear], { ...total, only: [travel] }).only).toEqual([dear, travel]);
  });
  it("knows a condition set by hand from one that came with a question", () => {
    // Food came with the question; the person adds one, then changes the first: both are theirs now.
    expect(handAfter([], [food], [food, dear])).toEqual([dear]);
    expect(handAfter([dear], [food, dear], [travel, dear])).toEqual([travel, dear]);
  });
});

it("finds the chosen group by its name, wherever it stands after a change", async () => {
  const s = await sheet(CSV), a = answer(s, total), at = placeOfGroup(a, { label: "Food" });
  expect(chosenAt(a, at)).toEqual({ label: "Food" });
  expect(placeOfGroup(answer(s, { ...total, order: "least" }), { label: "Food" })).toBe(1 - at);
  expect(placeOfGroup(a, { label: "Gone" })).toBe(-1);
});

describe("kept for another day", () => {
  const { only: _only, ...asked } = total;
  const place: AskPlace = { only: [food], asked, chosen: { label: "Food" }, was: [], byModel: true };
  it("comes back as it was in the same table", async () => { const s = await sheet(CSV); expect(unpackAsk(s, kept(packAsk(s, place)))).toEqual(place); });
  it("is not asked of a table whose columns moved: it would answer something else", async () => {
    const raw = kept(packAsk(await sheet(CSV), place));
    expect(unpackAsk(await sheet("Item,Cost,Category\npear,$10.00,Food\nfig,$1.00,Food\n"), raw)).toEqual(NOTHING);
    expect(unpackAsk(await sheet(CSV), { ...(raw as object), asked: { measure: { of: "sum", column: 0 } } })).toEqual(NOTHING);
    expect(unpackAsk(await sheet(CSV), { ...(raw as object), names: {} })).toEqual(NOTHING);
    expect(unpackAsk(await sheet(CSV), "junk")).toEqual(NOTHING);
  });
  it("is left out when it is longer than is worth keeping", async () => {
    expect(packAsk(await sheet(CSV), { ...NOTHING, only: [{ column: 0, is: "any", values: Array.from({ length: 900 }, (_, i) => `a rather long value ${i}`) }] })).toBeUndefined();
  });
});

describe("a question about a few rows, or about two months", () => {
  const pick = { measure: { of: "rows" as const }, pick: { column: 1, down: true, top: 2 } }, compare = { measure: { of: "sum" as const, column: 1 }, compare: { column: 0, of: [{ from: 0, to: 9 }, { from: 10, to: 19 }] as [{ from: number; to: number }, { from: number; to: number }] } };
  it("comes back only while the column it goes by is the same one", async () => {
    const s = await sheet("Day,Cost\n2026-01-02,$10.00\n2026-02-02,$1.00\n");
    for (const asked of [pick, compare]) {
      const raw = kept(packAsk(s, { ...NOTHING, asked }));
      expect(unpackAsk(s, raw).asked).toEqual(asked);
      expect(unpackAsk(await sheet("When,Price\n2026-01-02,$10.00\n2026-02-02,$1.00\n"), raw)).toEqual(NOTHING);
    }
  });
});

describe("an answer as a file", () => {
  it("holds both months and the change, or the very rows that were picked", async () => {
    const s = await sheet("Day,Cost\n2026-01-02,$10.00\n2026-02-02,$1.00\n2026-02-03,$2.00\n"), at = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
    const two = answer(s, { measure: { of: "sum", column: 1 }, only: [], compare: { column: 0, of: [{ from: at("2026-01-01"), to: at("2026-02-01") - 1 }, { from: at("2026-02-01"), to: at("2026-03-01") - 1 }] } });
    expect(answerCsv(s, two)).toBe("\ufeffDay,Cost added up\r\nJan 2026,$10.00\r\nFeb 2026,$3.00\r\nChange,-$7.00\r\n");
    expect(answerName("Trip.csv", "", s, two)).toBe("Trip, Cost added up, Jan 2026 and Feb 2026.csv");
    const top = answer(s, { measure: { of: "rows" }, only: [], pick: { column: 1, down: true, top: 2 } });
    expect(answerCsv(s, top)).toBe("\ufeffDay,Cost\r\n2026-01-02,$10.00\r\n2026-02-03,$2.00\r\n");
    expect(answerName("Trip.csv", "", s, top)).toBe("Trip, the 2 rows with the highest Cost.csv");
  });
  it("holds the groups and not the total, written so a spreadsheet reads it back", async () => {
    const s = await sheet('Who,Cost\n"Lin, A.","$1,204.50"\n=HYPERLINK(1),$2.00\nLin; B.,-$3.00\n'), csv = answerCsv(s, answer(s, { measure: { of: "sum", column: 1 }, by: { column: 0 }, only: [], order: "most" }));
    expect(csv).toBe("\ufeffWho,Cost added up\r\n\"Lin, A.\",\"$1,204.50\"\r\n'=HYPERLINK(1),$2.00\r\n\"Lin; B.\",-$3.00\r\n");
    const again = await (await openTable(strToU8(csv), "b.csv")).sheet(0);
    expect([again.rows, again.columns[1]?.kind, again.key(0, 1), again.key(2, 1)]).toEqual([3, "number", 1204.5, -3]);
  });
  it("is named after the table and the question, in a name every system takes", async () => {
    const s = await sheet("A/B: which?,Cost\nx,1\ny,2\n"), a = answer(s, { measure: { of: "sum", column: 1 }, by: { column: 0 }, only: [] });
    expect(answerName("Trip budget.xlsx", "March", s, a)).toBe("Trip budget March, Cost added up for each A B which.csv");
    expect(another("x.csv", 3)).toBe("x 3.csv");
    expect(answerName(".hidden.csv", "", s, a).startsWith(".")).toBe(false);
  });
});

describe("what is said", () => {
  it("names what was not understood and what to do", () => {
    expect(unsure(["refunds"], "unasked", true, [])).toBe("Not sure what “refunds” means here. Press a word to change it.");
    expect(unsure(["refunds", "vat"], "slow", true, [])).toBe("Your model took too long. Not sure what “refunds” or “vat” mean here. Press a word to change it.");
    expect(unsure([], "failed", true, [])).toBe("Your model could not be reached. This is the closest reading of your words. Press a word to change it.");
    expect(unsure(["hello"], "unsure", false, ["Category", "Cost"])).toBe("Not sure what “hello” means here. Try words from the headings, such as “Category” or “Cost”. Your model was asked too. It saw the column names and a few of their values, not your rows.");
  });
  it("says what a model saw, whether or not its reading was used", () => {
    expect(modelLine(true)).toBe("Worked out from your words by your model. It saw the column names and a few of their values, not your rows. The figures are counted from the table.");
    expect(modelLine(false)).toContain("not your rows");
  });
  it("says what the gathered rows are, for each way of working out", () => {
    const say = (of: string, rows: number, shown: string, empty = 0, dated = false) => { const t = gathered(of, dated, rows, shown, empty, "Cost"); return [t.before, t.figure].filter(Boolean).join(" ") + (t.after.startsWith(" different") ? t.after : t.after && `.${t.after}`); };
    expect(say("sum", 12, "$1,240.00")).toBe("12 rows make up $1,240.00");
    expect(say("sum", 1, "$3.00")).toBe("1 row makes up $3.00");
    expect(say("sum", 12, "$1,240.00", 1)).toBe("12 rows make up $1,240.00. 1 of them has no figure in Cost.");
    expect(say("average", 1204, "3.2")).toBe("1,204 rows, on average 3.2");
    expect(say("highest", 4, "2 May 2026", 0, true)).toBe("The latest of 4 rows is 2 May 2026");
    expect(say("different", 4, "3")).toBe("4 rows with 3 different values of Cost");
    expect(say("rows", 4, "4")).toBe("4 rows");
  });
});
