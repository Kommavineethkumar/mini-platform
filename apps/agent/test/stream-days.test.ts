// Stream's days: local calendar days, oldest first, headed Today, Yesterday, a weekday this week, else the date.
import { describe, expect, it } from "vitest";
import { dayKey, dayLabel, groupByDay, timeLabel } from "../src/core/stream/days";

const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime();

describe("stream days", () => {
  const now = at(2026, 12, 9, 15);

  it("keys a time by its local day", () => {
    expect(dayKey(at(2026, 3, 4, 0, 5))).toBe("2026-03-04");
    expect(dayKey(at(2026, 3, 4, 23, 59))).toBe("2026-03-04");
  });

  it("heads recent days in words and older ones with the date", () => {
    expect(dayLabel(at(2026, 12, 9, 0, 1), now)).toBe("Today");
    expect(dayLabel(at(2026, 12, 8, 23, 59), now)).toBe("Yesterday");
    expect(dayLabel(at(2026, 12, 5), now, "en-US")).toBe("Saturday");
    expect(dayLabel(at(2026, 11, 20), now, "en-US")).toBe("Fri, November 20");
    expect(dayLabel(at(2025, 11, 20), now, "en-US")).toBe("Thu, November 20, 2025");
  });

  it("writes the time in the locale's own clock", () => {
    expect(timeLabel(at(2026, 12, 9, 15, 7), "en-US")).toBe("3:07 PM");
    expect(timeLabel(at(2026, 12, 9, 15, 7), "en-GB")).toBe("15:07");
  });

  it("groups entries by day, oldest day first, keeping order within a day", () => {
    const entries = [
      { id: "a", createdAt: at(2026, 12, 8, 9) },
      { id: "b", createdAt: at(2026, 12, 9, 8) },
      { id: "c", createdAt: at(2026, 12, 9, 10) },
      { id: "d", createdAt: at(2026, 12, 1, 10) },
    ];
    const days = groupByDay(entries, now, "en-US");
    expect(days.map((d) => [d.key, d.label, d.entries.map((e) => e.id)])).toEqual([
      ["2026-12-01", "Tue, December 1", ["d"]],
      ["2026-12-08", "Yesterday", ["a"]],
      ["2026-12-09", "Today", ["b", "c"]],
    ]);
    expect(groupByDay([], now)).toEqual([]);
  });
});
