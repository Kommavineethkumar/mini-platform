import { expect, it } from "vitest";
import { slugify } from "../src/core";

it("slugify drops accents instead of splitting the word at them", () => {
  expect(slugify("Crème brûlée")).toBe("creme-brulee");
  expect(slugify("Café")).toBe("cafe");
  expect(slugify("Weekly review")).toBe("weekly-review");
});
