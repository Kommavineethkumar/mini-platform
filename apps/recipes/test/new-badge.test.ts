// A recipe the person made in the last week shows "New" on its card; built-in and older ones do not.
import { describe, expect, it } from "vitest";
import { NEW_FOR_MS, isNewRecipe, lastRunLine } from "../src/ui/fresh";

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

describe("last run line", () => {
  it("names the latest run of any routine of the recipe", () => {
    const rows = [{ history: [{ at: now - 5 * 60_000 }] }, { history: [{ at: now - 3 * 3_600_000 }] }];
    expect(lastRunLine(rows, now)?.text).toBe("Ran 5 min ago");
    expect(lastRunLine([{ history: [{ at: now - 10_000 }] }], now)?.text).toBe("Ran just now");
    expect(lastRunLine([{ history: [{ at: now - 30 * 3_600_000 }] }], now)?.text).toBe("Ran yesterday");
  });
  it("is empty before any run", () => {
    expect(lastRunLine([], now)).toBeNull();
    expect(lastRunLine([{ history: [] }], now)).toBeNull();
  });
});
