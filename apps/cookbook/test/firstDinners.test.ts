import { describe, expect, it } from "vitest";
import { aboutPick, dinnerDays, PICKS, TICKED } from "../src/firstDinners";

describe("the first week of dinners", () => {
  it("ticks five dishes without meat or fish, and offers the rest", () => {
    expect([...TICKED]).toEqual(["Red lentil soup with lemon", "Paneer and peas", "Egg fried rice", "Tomato pasta with basil", "Black bean tacos"]);
    expect(PICKS.length).toBeGreaterThan(TICKED.size);
  });
  it("puts a dinner on each day from today, or from tomorrow once it is late", () => {
    expect(dinnerDays("2026-12-30", 10, 3)).toEqual(["2026-12-30", "2026-12-31", "2027-01-01"]);
    expect(dinnerDays("2026-12-30", 18, 2)).toEqual(["2026-12-31", "2027-01-01"]);
  });
  it("never leaves the seven days that the week shows", () => {
    for (const hour of [9, 20]) for (let n = 1; n <= PICKS.length; n++) for (const d of dinnerDays("2026-12-01", hour, n)) expect(d >= "2026-12-01" && d <= "2026-12-07").toBe(true);
    expect(dinnerDays("2026-12-01", 20, 8)[7]).toBe("2026-12-01");
  });
  it("says what a dish is like", () => { expect(aboutPick(PICKS[0] as (typeof PICKS)[number])).toBe("35 min, soup, vegetarian"); });
});
