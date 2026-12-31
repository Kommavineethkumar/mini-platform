import { describe, expect, it } from "vitest";
import { ago } from "./components";
import { wgAgo } from "./widgets";

// Local-time dates, so the test reads the same in every time zone.
const at = (day: number, h: number, m = 0, s = 0) => new Date(2026, 5, day, h, m, s).getTime();

describe("wgAgo", () => {
  it("keeps the small steps", () => {
    const now = at(10, 12);
    expect(wgAgo(now - 10_000, now)).toBe("Just now");
    expect(wgAgo(now - 50_000, now)).toBe("1 min ago");
    expect(wgAgo(now - 5 * 60_000, now)).toBe("5 min ago");
    expect(wgAgo(now - 3 * 3_600_000, now)).toBe("3 h ago");
  });

  it("never says 60 minutes or 24 hours: the next unit takes over", () => {
    const now = at(10, 12);
    expect(wgAgo(now - (59 * 60 + 40) * 1000, now)).toBe("1 h ago");
    expect(wgAgo(now - (23 * 3600 + 40 * 60) * 1000, now)).toBe("Yesterday");
  });

  it("says Yesterday only for the calendar day before today", () => {
    const now = at(10, 2); // 2 AM on the 10th
    expect(wgAgo(at(9, 1), now)).toBe("Yesterday"); // 25 hours ago, the 9th
    const twoDaysBack = at(8, 20); // 30 hours ago, but the 8th
    expect(wgAgo(twoDaysBack, now)).toBe(new Date(twoDaysBack).toLocaleDateString(undefined, { month: "short", day: "numeric" }));
    expect(wgAgo(twoDaysBack, now)).not.toBe("Yesterday");
  });

  it("means the same day everywhere: the words outside widgets go by the calendar too", () => {
    const now = at(10, 9), monday = at(8, 20); // Wednesday morning, and 37 hours before it
    expect(ago(monday, now)).toBe(wgAgo(monday, now));
    expect(ago(monday, now)).not.toBe("Yesterday");
    expect(ago(at(9, 1), at(10, 2))).toBe("Yesterday");
    expect(ago(now - (59 * 60 + 40) * 1000, now)).toBe("1 h ago");
  });

  it("gives the year of a day that could be taken for a newer one", () => {
    const now = new Date(2026, 11, 25, 12).getTime(), lastYear = new Date(2025, 11, 28, 12).getTime(), spring = new Date(2026, 0, 5, 12).getTime();
    for (const say of [ago, wgAgo]) {
      expect(say(lastYear, now)).toBe(new Date(lastYear).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }));
      expect(say(spring, now)).not.toContain("2026"); // this year needs no year
      expect(say(lastYear, new Date(2026, 0, 3, 12).getTime())).not.toContain("2025"); // six days ago, over New Year
    }
  });
});
