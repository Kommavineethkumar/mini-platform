// What of a selection in the output can be looked for in the files.
import { expect, it } from "vitest";
import { findSend, findable } from "../src/findInFiles";

it("takes a word or one short line", () => {
  expect(findable("  totalCents ")).toBe("totalCents");
  expect(findable("Cannot find name 'totl'.")).toBe("Cannot find name 'totl'.");
  for (const no of ["", " ", "a", "two\nlines", "a\tb", "x".repeat(101)]) expect(findable(no)).toBeNull();
  expect(findSend("price")).toEqual({ intent: "find.text", data: { text: "price" } });
});
