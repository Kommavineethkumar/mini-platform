// Labs: Compare sources. A quote is backed only when its words stand in the source (core/quoteCheck.ts).
import { describe, expect, it } from "vitest";
import { quoteFinder } from "../src/core/quoteCheck";

const finds = (text: string, quote: string) => quoteFinder(text)(quote) !== null;

describe("looking for a quote in a source", () => {
  it("finds the same words set another way", () => {
    expect(finds("The plan costs\n  $12   a month.", "The plan costs $12 a month.")).toBe(true);
    expect(finds("It’s “free” for teams", "It's \"free\" for teams")).toBe(true);
    expect(finds("open Monday – Friday", "open Monday-Friday")).toBe(true);
    expect(finds("inter\u00adnational ship\u200bping", "international shipping")).toBe(true);
    expect(finds("a ﬁrst oﬀer\u00a0today", "a first offer today")).toBe(true);
    expect(finds("The **new** plan is [cheaper](https://a.example/x) now", "The new plan is cheaper now")).toBe(true);
  });
  it("mends a word broken over two lines, and keeps a real hyphen", () => {
    expect(finds("the infor-\nmation is kept", "the information is kept")).toBe(true);
    expect(finds("a well-\nknown harbour", "a well-known harbour")).toBe(true);
  });
  it("lets go of the marks and dots a model puts around a quote", () => {
    expect(finds("Support is included for one year after that", "“Support is included for one year…”")).toBe(true);
    expect(finds("Support is included for one year after that", "Support is included for one year.")).toBe(true);
  });
  it("does not find changed, shortened or joined words", () => {
    const text = "Refunds are possible within 14 days. Shipping is not refunded.";
    expect(finds(text, "Refunds are possible within 30 days.")).toBe(false);
    expect(finds(text, "Refunds are possible. Shipping is not refunded.")).toBe(false);
    expect(finds(text, "Refunds are possible ... Shipping is not refunded.")).toBe(false);
    expect(finds(text, "Refunds are not possible")).toBe(false);
  });
  it("does not find part of a word or of a number", () => {
    expect(finds("a party of 1423 people", "art")).toBe(false);
    expect(finds("a party of 1423 people", "42")).toBe(false);
    expect(finds("a party of 1423 people", "1423 people")).toBe(true);
    // A later place where it is a whole word counts.
    expect(finds("the party liked the art", "art")).toBe(true);
  });
  it("finds words in a script without spaces", () => {
    expect(finds("本製品の保証期間は一年です。", "保証期間は一年")).toBe(true);
  });
  it("finds nothing for an empty or wordless quote", () => {
    for (const q of ["", "  ", "…", "\"\"", "-", "a"]) expect(finds("a - b … c", q)).toBe(false);
  });
  it("says which page of a PDF the words start on, over a page's end too", () => {
    const find = quoteFinder("[Page 1]\nThe tide is high\n\n[Page 2 (ii)]\nin March and low\n\n[Page 4]\nin June", true);
    expect(find("tide is high")).toEqual({ page: 1 });
    expect(find("low in June")).toEqual({ page: 2 });
    expect(find("in June")).toEqual({ page: 4 });
    expect(find("Page 2")).toBeNull();
  });
});
