import { describe, expect, it } from "vitest";
import { digestText, spent } from "../src/digestText";

const day = (date: string, focusedMinutes: number, completed = focusedMinutes ? 1 : 0) => ({ date, completed, focusedMinutes });
describe("the focus digest in words", () => {
  it("gives the total, then the days that had focus", () => {
    expect(digestText({ rangeDays: 7, days: [day("2026-12-22", 0), day("2026-12-23", 60), day("2026-12-24", 200, 4)], totals: { completed: 5, focusedMinutes: 260 } }))
      .toBe("4 h 20 min of focus in the last 7 days, in 5 blocks.\n\n- Wed 23 Dec: 1 h\n- Thu 24 Dec: 3 h 20 min");
  });
  it("keeps one day and no focus short", () => {
    expect(digestText({ rangeDays: 1, days: [day("2026-12-24", 25)], totals: { completed: 1, focusedMinutes: 25 } })).toBe("25 min of focus today, in 1 block.");
    expect(digestText({ rangeDays: 7, days: [], totals: { completed: 0, focusedMinutes: 0 } })).toBe("No focus blocks finished in the last 7 days.");
    expect(spent(0)).toBe("0 min");
  });
});
