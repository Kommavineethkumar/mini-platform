import { describe, expect, it } from "vitest";
import { dayKept, nextMoment, repeatSaid, wallAt } from "@mini/types/reminderDays";

const at = (iso: string) => Date.parse(iso), said = (t: number) => new Date(t).toISOString().slice(0, 16);
describe("a reminder that comes every month or year", () => {
  it("comes on the same day at the same time on the clock, when the clocks change too", () => {
    // Berlin is an hour ahead of UTC in March and two in April.
    expect(said(nextMoment(at("2026-03-05T08:00Z"), "month", "Europe/Berlin", at("2026-03-05T08:00Z")))).toBe("2026-04-05T07:00");
    expect(said(nextMoment(at("2026-03-05T08:00Z"), "year", "Europe/Berlin", at("2026-03-05T08:00Z")))).toBe("2027-03-05T08:00");
    expect(said(nextMoment(at("2026-12-31T18:45Z"), "month", 330, at("2026-12-31T18:45Z")))).toBe("2027-01-31T18:45");
  });
  it("shows the 31st on the last day of a shorter month, and comes back to the 31st", () => {
    const feb = nextMoment(at("2026-01-31T09:00Z"), "month", "UTC", at("2026-01-31T09:00Z"), 31);
    expect(said(feb)).toBe("2026-02-28T09:00");
    expect(said(nextMoment(feb, "month", "UTC", feb, 31))).toBe("2026-03-31T09:00");
    expect(said(nextMoment(at("2028-02-29T09:00Z"), "year", "UTC", at("2028-02-29T09:00Z"), 29))).toBe("2029-02-28T09:00");
  });
  it("passes over the months that went by", () => {
    expect(said(nextMoment(at("2026-01-05T09:00Z"), "month", "UTC", at("2026-06-20T00:00Z")))).toBe("2026-07-05T09:00");
  });
  it("keeps a day said only where the month was too short for it", () => {
    expect(dayKept(wallAt(at("2026-02-28T09:00Z"), "UTC"), 31)).toBe(31);
    expect(dayKept(wallAt(at("2026-02-27T09:00Z"), "UTC"), 31)).toBe(27);
    expect(dayKept(wallAt(at("2026-03-05T20:00Z"), "Asia/Kolkata"))).toBe(6);
  });
  it("says so in words", () => {
    const t = new Date(2026, 2, 3, 9).getTime(), clock = () => "9:00 AM";
    expect(repeatSaid({ repeats: "month", day: 1 }, t, clock)).toBe("Every month on the 1st at 9:00 AM");
    expect([2, 3, 11, 22, 30].map((day) => repeatSaid({ repeats: "month", day }, t, clock)?.split(" ")[4])).toEqual(["2nd", "3rd", "11th", "22nd", "30th"]);
    expect(repeatSaid({ repeats: "month", day: 31 }, t, clock)).toBe("Every month on the last day at 9:00 AM");
    expect(repeatSaid({ repeats: "year" }, t, clock)).toMatch(/^Every year on (March 3|3 March) at 9:00 AM$/);
    expect(repeatSaid({ daily: "09:00", days: [4] }, t, clock)).toBe("Every Thursday at 9:00 AM");
    expect(repeatSaid({}, t, clock)).toBeNull();
  });
});
