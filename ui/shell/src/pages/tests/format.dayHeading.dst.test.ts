// `dayHeading` says "Yesterday" for the calendar day before today, also in the hour after midnight that follows a
// 23-hour day (clocks going forward): 24 hours before 00:30 is then 23:30 two days back, not yesterday.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dayHeading } from "../common/format";

const TZ_WAS = process.env.TZ;
beforeAll(() => { process.env.TZ = "America/New_York"; });
afterAll(() => { if (TZ_WAS === undefined) delete process.env.TZ; else process.env.TZ = TZ_WAS; });

describe("dayHeading across a clock change", () => {
  // Clocks in New York went forward on Sunday 8 March 2026, so that day was 23 hours long.
  const now = Date.UTC(2026, 2, 9, 4, 30); // Monday 9 March, 00:30 in New York
  const sundayNoon = Date.UTC(2026, 2, 8, 16, 0); // Sunday 8 March, 12:00
  const saturdayNoon = Date.UTC(2026, 2, 7, 17, 0); // Saturday 7 March, 12:00

  it("reads the test's times in New York", () => {
    expect(new Date(now).getHours()).toBe(0);
    expect(new Date(now).getDate()).toBe(9);
    expect(new Date(sundayNoon).getDate()).toBe(8);
  });

  it("calls the day before today Yesterday just after midnight", () => {
    expect(dayHeading(sundayNoon, now)).toBe("Yesterday");
  });

  it("does not call two days ago Yesterday", () => {
    expect(dayHeading(saturdayNoon, now)).not.toBe("Yesterday");
  });

  it("keeps Today and an ordinary Yesterday", () => {
    expect(dayHeading(now + 3_600_000, now)).toBe("Today");
    const noon = Date.UTC(2026, 5, 10, 16, 0);
    expect(dayHeading(noon - 86_400_000, noon)).toBe("Yesterday");
    expect(dayHeading(noon - 2 * 86_400_000, noon)).not.toBe("Yesterday");
  });
});
