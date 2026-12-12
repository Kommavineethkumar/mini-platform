import { expect, it, vi } from "vitest";
import { workedWhen } from "./sections/NetworkPanel";

it.each([
  ["spring clock change", "2026-03-09T04:15:00Z", "2026-03-09T03:50:00Z", 9, 8],
  ["autumn clock change", "2026-11-02T04:30:00Z", "2026-11-01T03:30:00Z", 1, 31],
] as const)("uses the previous local calendar day on the %s", (_label, now, last, today, yesterday) => {
  const prior = process.env.TZ;
  process.env.TZ = "America/New_York";
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse(now));
  try {
    const current = new Date(now), worked = new Date(last);
    expect(current.getDate()).toBe(today);
    expect(worked.getDate()).toBe(yesterday);
    expect(workedWhen(worked.getTime(), current.getTime())).toBe("Last worked yesterday");
  } finally {
    clock.mockRestore();
    if (prior === undefined) delete process.env.TZ;
    else process.env.TZ = prior;
  }
});

it("uses the supplied clock even for activity older than yesterday", () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-01T12:00:00Z"));
  try {
    expect(workedWhen(Date.parse("2026-03-04T12:00:00Z"), Date.parse("2026-03-07T12:00:00Z")))
      .toBe("Last worked 3 days ago");
  } finally { clock.mockRestore(); }
});
