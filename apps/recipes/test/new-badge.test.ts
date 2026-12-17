// A recipe the person made in the last week shows "New" on its card; built-in and older ones do not.
import { describe, expect, it } from "vitest";
import { NEW_FOR_MS, isNewRecipe } from "../src/ui/fresh";

const now = 1_800_000_000_000;
describe("New badge", () => {
  it("marks own recipes made in the last week", () => {
    expect(isNewRecipe({ builtin: false, createdAt: now - 60_000 }, now)).toBe(true);
    expect(isNewRecipe({ builtin: false, createdAt: now - NEW_FOR_MS - 1 }, now)).toBe(false);
  });
  it("never marks built-in recipes, undated ones or ones dated in the future", () => {
    expect(isNewRecipe({ builtin: true, createdAt: now }, now)).toBe(false);
    expect(isNewRecipe({ builtin: false }, now)).toBe(false);
    expect(isNewRecipe({ builtin: false, createdAt: now + 60_000 }, now)).toBe(false);
  });
});
