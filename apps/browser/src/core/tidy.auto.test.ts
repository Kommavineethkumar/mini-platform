// Tidy inactive tabs automatically (the daily gate): which local day it is, and whether today's tidy is still to do. Pure.
import { describe, expect, it } from "vitest";
import { autoTidyDue, localDay } from "./tidy";

const on = { autoTidy: true, tidyAfterDays: 7 };

describe("localDay", () => {
  it("is the person's own calendar day as YYYY-MM-DD, not the UTC one", () => {
    const at = new Date(2026, 11, 5, 23, 59, 30).getTime();
    expect(localDay(at)).toBe("2026-12-05");
    expect(localDay(new Date(2026, 0, 1, 0, 0, 1).getTime())).toBe("2026-01-01");
  });

  it("rolls over at local midnight and over a year end", () => {
    expect(localDay(new Date(2026, 11, 31, 23, 59, 59).getTime())).toBe("2026-12-31");
    expect(localDay(new Date(2027, 0, 1, 0, 0, 0).getTime())).toBe("2027-01-01");
  });
});

describe("autoTidyDue", () => {
  const now = new Date(2026, 5, 10, 9, 0, 0).getTime();
  const today = localDay(now);

  it("is due when it is on, days are set and no day is recorded", () => {
    expect(autoTidyDue(on, null, now)).toBe(true);
  });

  it("is due on a later day, and not twice on the same day", () => {
    expect(autoTidyDue(on, "2026-06-09", now)).toBe(true);
    expect(autoTidyDue(on, today, now)).toBe(false);
  });

  it("treats a recorded day that is not a day (or a day ahead) as not done today", () => {
    for (const bad of ["", "yesterday", "2026-6-9", 5, undefined, {}] as unknown[]) expect(autoTidyDue(on, bad as string | null, now)).toBe(true);
    expect(autoTidyDue(on, "2026-06-11", now)).toBe(true);
  });

  it("is never due while the switch is off or the days row is 0", () => {
    expect(autoTidyDue({ autoTidy: false, tidyAfterDays: 7 }, null, now)).toBe(false);
    expect(autoTidyDue({ autoTidy: true, tidyAfterDays: 0 }, null, now)).toBe(false);
    expect(autoTidyDue({ autoTidy: true, tidyAfterDays: 0.5 }, null, now)).toBe(false);
    expect(autoTidyDue({ autoTidy: true, tidyAfterDays: Number.NaN }, null, now)).toBe(false);
  });
});
