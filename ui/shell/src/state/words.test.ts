import { describe, expect, it } from "vitest";
import { findKindly, fold, hasWords, meantWord, slips, slipsAllowed, variantsOf } from "./words";

describe("spelling", () => {
  it("takes accents off and straightens an apostrophe", () => {
    expect(fold("Crème Brûlée")).toBe("creme brulee");
    expect(fold("What\u2019s next")).toBe("what's next");
  });
  it.each([
    ["colour", "color"], ["color", "colour"], ["organization", "organisation"], ["organisations", "organizations"], ["centre", "center"], ["cancelled", "canceled"], ["licence", "license"], ["grey", "gray"], ["catalog", "catalogue"],
    ["notes", "note"], ["categories", "category"], ["category", "categories"], ["boxes", "box"], ["check-in", "checkin"],
  ])("%s may be written %s", (a, b) => { expect(variantsOf(a)).toContain(b); });
  it("leaves short words, numbers and words that only look like several alone", () => {
    for (const w of ["as", "bus", "glass", "2026s", "this"]) expect(variantsOf(w)).toEqual([]);
  });
  it("finds a word in any of the fields, however it is written", () => {
    expect(hasWords("cafe menus", ["Café", "menu.pdf"])).toBe(true);
    expect(hasWords("organization", ["Our organisation"])).toBe(true);
    expect(hasWords("cafe bill", ["Café", undefined, 3])).toBe(false);
  });
});

describe("slips", () => {
  it("counts a missing, added, wrong or swapped letter as one", () => {
    expect(slips("setings", "settings", 2)).toBe(1);
    expect(slips("browserr", "browser", 2)).toBe(1);
    expect(slips("calender", "calendar", 2)).toBe(1);
    expect(slips("broswer", "browser", 2)).toBe(1);
    expect(slips("abcdef", "uvwxyz", 2)).toBe(3);
    expect(slips("broswe", "browser", 1, true)).toBe(1);
  });
  it("allows none in a short word, one in a longer one and two from eight letters", () => {
    expect([3, 4, 7, 8].map(slipsAllowed)).toEqual([0, 1, 1, 2]);
  });
  const known = new Map([["settings", 3], ["savings", 1], ["browser", 4], ["terminal", 4], ["launch", 0.5], ["calendar", 2]]);
  it("picks the word that is fewest slips away", () => {
    expect(meantWord("setings", known)).toBe("settings");
    expect(meantWord("trmnal", known)).toBeNull();
    expect(meantWord("trmnalll", known)).toBeNull();
    expect(meantWord("rbowser", known)).toBe("browser");
    expect(meantWord("rowser", known)).toBe("browser");
    expect(meantWord("mettings", known)).toBeNull();
    expect(meantWord("settng5", known)).toBeNull();
  });
  it("reads the slip while the word is still being typed", () => { expect(meantWord("broswe", known)).toBe("browser"); });
  it("does not turn a short word into something nobody has by that name", () => { expect(meantWord("lunch", known)).toBeNull(); });
});

describe("findKindly", () => {
  const list = [{ t: "Budget 2027" }, { t: "Bucket list" }, { t: "Café menu" }];
  const find = (q: string) => findKindly(list, q, (x) => [x.t], (x) => x.t);
  it("gives those that have the words, and no guesses beside them", () => {
    expect(find("budget")).toEqual([{ x: list[0] }]);
    expect(find("cafe menus")).toEqual([{ x: list[2] }]);
  });
  it("forgives a slip only when none has them, and says what was found", () => {
    expect(find("budgte")).toEqual([{ x: list[0], close: "budget" }]);
    expect(find("budgte 2027")).toEqual([{ x: list[0], close: "budget 2027" }]);
    expect(find("budgte 1999")).toEqual([]);
  });
});
