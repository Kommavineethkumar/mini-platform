// What is said about two tables held side by side, read as a person reads it.
import { describe, expect, it } from "vitest";
import { compareTables, matchRows } from "../src/match";
import { changedWhere, compareNotes, foundWords, matchNotes } from "../src/view/matchWords";
import { sheetOf } from "./viewSheet";

const ids = (...list: string[]) => sheetOf([["Id", "text"]], list.map((x) => [x]));
describe("the words about a match", () => {
  it("name every rule that was used, with an example", async () => {
    const mine = ids("a", "B ", "", "007", "zz"), theirs = ids("A", "b", "b", "7"), m = await matchRows(mine, theirs, { mine: 0, theirs: 0 });
    expect([foundWords(m, 5), ...matchNotes(mine, theirs, m, "Shops.csv")]).toEqual([
      "2 of 5 rows found a match.", "1 row has nothing in Id.", "1 row fits more than one row of Shops.csv, such as “B”. The first one is used.",
      "2 matches are written differently, such as “a” and “A”, and count as the same.", "1 row differs only by zeros in front, such as “007” and “7”. It is not matched.",
    ]);
  });
  it("say it when all of them matched, or none, and need no note then but what to do", async () => {
    const all = await matchRows(ids("a", "b"), ids("b", "a"), { mine: 0, theirs: 0 }), none = await matchRows(ids("a"), ids("x"), { mine: 0, theirs: 0 });
    expect([foundWords(all, 2), matchNotes(ids("a", "b"), ids("b", "a"), all, "x"), foundWords(none, 1), matchNotes(ids("a"), ids("x"), none, "x")]).toEqual(["All 2 rows found a match.", [], "No row found a match.", ["Choose other columns to match by."]]);
  });
  it("say that part of a long table was looked at", async () => {
    const long = { ...ids("a"), notes: ["Only the first 200,000 rows are open."] }, m = await matchRows(ids("a"), long, { mine: 0, theirs: 0 });
    expect(matchNotes(ids("a"), long, m, "Long.csv")).toEqual(["Only the first 200,000 rows of Long.csv were looked at."]);
  });
});
describe("the words about a comparison", () => {
  const a = sheetOf([["Id", "text"], ["City", "text"], ["Fee", "number"], ["Phone", "text"]], [["1", "Oslo", "5", "x"], ["2", "Lyon", "6", "x"]]), b = sheetOf([["Id", "text"], ["City", "text"], ["Fee", "number"]], [["1", "Bonn", "5"], ["2", "Pune", "7"]]), names = { mine: "July.csv", theirs: "June.csv" };
  it("say which columns changed most, and which are in one table only", async () => {
    const c = await compareTables(a, b, { mine: 0, theirs: 0 });
    expect([changedWhere(a, c), compareNotes(a, b, c, names)]).toEqual(["City 2, Fee 1", ["The column Phone is only in July.csv."]]);
  });
  it("say what comparing whole rows means", async () => {
    expect(compareNotes(a, b, await compareTables(a, b, null), names)[0]).toBe("Whole rows are compared, so a row where anything changed counts as one gone and one new.");
  });
});
