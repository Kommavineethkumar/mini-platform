// The name that was meant, under a script that stopped for a slip of the finger.
import { expect, it } from "vitest";
import { didYouMean, nearest, slips, withWord } from "../src/core/didYouMean";

it("counts wrong, missing, extra and swapped letters", () => {
  expect(slips("mapp", "map")).toBe(1);
  expect(slips("fitler", "filter")).toBe(1);
  expect(slips("abc", "xyz")).toBeGreaterThan(2);
});

it("finds the call or the name that was meant", () => {
  expect(didYouMean("a.mapp is not a function", [])).toBe("map");
  expect(didYouMean("rows.fitler is not a function", [])).toBe("filter");
  expect(didYouMean("name.tolowercase is not a function", [])).toBe("toLowerCase");
  expect(didYouMean("rowss is not defined", ["rows", "total"])).toBe("rows");
  expect(didYouMean("Consol is not defined", [])).toBe("console");
});

it("says nothing without one good guess", () => {
  expect(didYouMean("a.price is not a function", [])).toBeNull();
  expect(didYouMean("x is not defined", ["y"])).toBeNull();
  expect(didYouMean("total.map is not a function", [])).toBeNull(); // the name is right, the value is no list
  expect(nearest("rowa", ["rows", "rowb"])).toBeNull();
  expect(didYouMean("Cannot read properties of undefined (reading 'x')", ["a"])).toBeNull();
});

it("changes the word on its line, and only when it is there once", () => {
  expect(withWord("const a = [];\na.mapp(x => x)", 2, "mapp", "map")).toBe("const a = [];\na.map(x => x)");
  expect(withWord("a.mapp(a.mapp)", 1, "mapp", "map")).toBeNull();
  expect(withWord("a.mapped()", 1, "mapp", "map")).toBeNull();
  expect(withWord("a", 9, "a", "b")).toBeNull();
});
