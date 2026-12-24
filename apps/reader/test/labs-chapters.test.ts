// "Chapter 11" in a thesis is its eleventh part; in a contract it is the bankruptcy code's, and never clause 11.
import { describe, expect, it } from "vitest";
import { chapterOfLaw } from "../src/labs/chapters";
import { findReferences, indexReferences } from "../src/labs/references";
import { modelOf } from "./labs-kit";

const LONG = "This paragraph is long enough to be read as running text and not as anything else.";
/** Parts `from` to 12, headed with a number alone. */
const parts = (titles: string[], from = 1) => titles.flatMap((t, i) => [`# ${from + i} ${t}`, LONG]);
const CLAUSES = parts(["Definitions", "Term", "Fees", "Payment", "Duties", "Records", "Privacy", "Notices", "Assignment", "Default", "Remedies", "Law"]);
const THESIS = parts(["Introduction", "Background", "Theory", "Methods", "Design", "Data", "Results", "Discussion", "Limits", "Future work", "Closing", "Summary"]);
const uses = async (text: string, ...pages: string[][]) => {
  const index = indexReferences(await findReferences(modelOf(...pages, [text])));
  return index.uses(text).map((u) => [text.slice(u.start, u.end), u.term.definitions[0]?.long]);
};

describe("a chapter of the bankruptcy code", () => {
  it.each([
    ["the ", "11", " case"], ["the ", "7", " trustee"], ["", "11", " plan of reorganization"], ["the ", "13", " debtor"], ["", "11", " filing"], ["", "15", " proceedings"], ["", "11", " petition"], ["", "11", " bankruptcy"],
    ["relief under ", "11", "."], ["commences a ", "11", ", or"], ["files for ", "7", " and"], ["", "7", " or Chapter 11 case"], ["", "7", ", 11 or 13 petition"], ["the ", "11", " Cases"],
  ])("%sChapter %s%s", (before, n, after) => { expect(chapterOfLaw(before, n, after)).toBe(true); });
  it.each([
    ["in ", "7", " we show"], ["see ", "11", ""], ["the ", "7", " case study"], ["under ", "3", " above"], ["a ", "4", " case"], ["as ", "11", " explains, the plan"], ["", "7", " or Chapter 11, which"],
  ])("but not %sChapter %s%s", (before, n, after) => { expect(chapterOfLaw(before, n, after)).toBe(false); });
});

describe("in a contract", () => {
  it("never shows clause 11 for Chapter 11, whatever stands round it", async () => {
    const pages = [["This Agreement is made between the two parties named below."], CLAUSES];
    for (const t of ["if a Chapter 11 case is commenced", "relief under Chapter 11 is sought", "the Chapter 11 trustee", "It emerged from Chapter 11 in May.", "Chapter 7 or Chapter 11 applies"]) expect(await uses(t, ...pages), t).toEqual([]);
    expect(await uses("under clause 11 and Section 4", ...pages)).toEqual([["clause 11", "11 Remedies"], ["Section 4", "4 Payment"]]);
  });
  it("tells one by its title in capitals", async () => {
    expect(await uses("It emerged from Chapter 11 in May.", ["THIS LOAN AGREEMENT is dated 1 May."], CLAUSES)).toEqual([]);
  });
  it("tells one by its clauses and whole-number sections alone", async () => {
    expect(await uses("It emerged from Chapter 11 in May.", [...CLAUSES, "The sums in clause 3 are due monthly."])).toEqual([]);
    expect(await uses("It emerged from Chapter 11 in May.", [...CLAUSES, "The sums in Section 3 are due monthly."])).toEqual([]);
  });
  it("shows nothing for a Chapter 11 case even with no other sign of clauses", async () => {
    expect(await uses("The Chapter 11 case was closed.", CLAUSES)).toEqual([]);
    expect(await uses("A company under Chapter 11 may trade.", CLAUSES)).toEqual([]);
  });
});

describe("in a thesis", () => {
  it("keeps a plain number as a chapter, with Section 4.2 and case studies beside it", async () => {
    const pages = [THESIS, ["Section 4.2 gives the method in full, and later parts return to it."]];
    expect(await uses("As Chapter 4 explains, and Chapter 11 sums up.", ...pages)).toEqual([["Chapter 4", "4 Methods"], ["Chapter 11", "11 Closing"]]);
    expect(await uses("The Chapter 7 case study and the plan under Chapter 3.", ...pages)).toEqual([["Chapter 7", "7 Results"], ["Chapter 3", "3 Theory"]]);
  });
  it("keeps them when it quotes a contract, as long as it speaks of its own chapters", async () => {
    const quotes = ["The lease said that this Agreement ends in May, and clause 4 was struck out.", "Chapter 2 gives the background and Chapter 5 the design."];
    expect(await uses("Chapter 11 sums up.", THESIS, quotes)).toEqual([["Chapter 11", "11 Closing"]]);
    expect(await uses("Chapter 11 sums up.", THESIS, quotes.slice(0, 1))).toEqual([]);
  });
  it("leaves a heading that says Chapter 11 itself alone", async () => {
    expect(await uses("The Chapter 11 case is worked through again.", ["# Chapter 11 A worked case", LONG, "This Agreement is quoted in full."])).toEqual([["Chapter 11", "Chapter 11 A worked case"]]);
  });
});
