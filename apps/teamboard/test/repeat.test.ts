// Repeating tasks: the date rules. Days are calendar days; nothing here reads a clock or a time zone.
import { describe, expect, it } from "vitest";
import { daysInMonth, nextDue, repeatOf, repeatSaid } from "../src/repeat";

const on = (every: "daily" | "weekly" | "monthly" | "yearly", anchor: string) => ({ every, anchor });

describe("the next due date of a repeating task", () => {
  it("daily, weekly, monthly and yearly step one period from the due date when finished on time", () => {
    expect(nextDue(on("daily", "2026-12-16"), "2026-12-16", "2026-12-16")).toBe("2026-12-17");
    expect(nextDue(on("weekly", "2026-12-16"), "2026-12-16", "2026-12-16")).toBe("2026-12-23");
    expect(nextDue(on("monthly", "2026-12-16"), "2026-12-16", "2026-12-16")).toBe("2027-01-16");
    expect(nextDue(on("yearly", "2026-12-16"), "2026-12-16", "2026-12-16")).toBe("2027-12-16");
  });

  it("finished early, the next one still follows the due date, not the day it was finished", () => {
    expect(nextDue(on("weekly", "2026-12-20"), "2026-12-20", "2026-12-16")).toBe("2026-12-27");
    expect(nextDue(on("daily", "2026-12-20"), "2026-12-20", "2026-12-16")).toBe("2026-12-21");
  });

  it("monthly on the 31st is due on the last day of a shorter month, and on the 31st again after it", () => {
    const r = on("monthly", "2027-01-31");
    expect(nextDue(r, "2027-01-31", "2027-01-31")).toBe("2027-02-28");
    expect(nextDue(r, "2027-02-28", "2027-02-28")).toBe("2027-03-31");
    expect(nextDue(r, "2027-03-31", "2027-03-31")).toBe("2027-04-30");
    expect(nextDue(r, "2027-04-30", "2027-04-30")).toBe("2027-05-31");
    // a leap year's February has a 29th
    expect(nextDue(on("monthly", "2028-01-31"), "2028-01-31", "2028-01-31")).toBe("2028-02-29");
    // the 30th too
    expect(nextDue(on("monthly", "2027-01-30"), "2027-01-30", "2027-01-30")).toBe("2027-02-28");
  });

  it("monthly crosses the year end", () => {
    expect(nextDue(on("monthly", "2026-12-31"), "2026-12-31", "2026-12-31")).toBe("2027-01-31");
  });

  it("yearly on 29 February is due on 28 February outside leap years, and on the 29th in the next leap year", () => {
    const r = on("yearly", "2028-02-29");
    expect(nextDue(r, "2028-02-29", "2028-02-29")).toBe("2029-02-28");
    expect(nextDue(r, "2029-02-28", "2029-02-28")).toBe("2030-02-28");
    expect(nextDue(r, "2031-02-28", "2031-02-28")).toBe("2032-02-29");
  });

  it("finished late, the next one is never already past: the series skips to today or later", () => {
    expect(nextDue(on("daily", "2026-12-01"), "2026-12-01", "2026-12-16")).toBe("2026-12-16");
    // due on a Tuesday, finished two Wednesdays later: the next Tuesday
    expect(nextDue(on("weekly", "2026-12-01"), "2026-12-01", "2026-12-16")).toBe("2026-12-22");
    // exactly a week late: today
    expect(nextDue(on("weekly", "2026-12-09"), "2026-12-09", "2026-12-16")).toBe("2026-12-16");
    expect(nextDue(on("monthly", "2026-08-31"), "2026-08-31", "2026-12-16")).toBe("2026-12-31");
    expect(nextDue(on("yearly", "2020-06-01"), "2020-06-01", "2026-12-16")).toBe("2027-06-01");
  });

  it("a very old series is worked out at once, without stepping through every day", () => {
    const t0 = Date.now();
    expect(nextDue(on("daily", "1970-01-01"), "1970-01-01", "2026-12-16")).toBe("2026-12-16");
    expect(nextDue(on("monthly", "1970-01-31"), "1970-01-31", "2026-12-16")).toBe("2026-12-31");
    expect(Date.now() - t0).toBeLessThan(200);
  });

  it("the turn of a day belongs to the caller: the same due date gives the same next date whatever today is before it", () => {
    for (const today of ["2026-12-30", "2026-12-31"]) expect(nextDue(on("daily", "2026-12-31"), "2026-12-31", today)).toBe("2027-01-01");
    // one day past midnight, yesterday's daily task is next due today
    expect(nextDue(on("daily", "2026-12-31"), "2026-12-31", "2027-01-01")).toBe("2027-01-01");
  });

  it("gives nothing for a date that is not a day", () => {
    expect(nextDue(on("daily", "2026-12-16"), "soon", "2026-12-16")).toBeNull();
    expect(nextDue(on("daily", "2026-12-16"), "2026-12-16", "")).toBeNull();
  });
});

describe("reading a stored repeat", () => {
  it("accepts a known rule with a real anchor and nothing else", () => {
    expect(repeatOf({ repeat: { every: "weekly", anchor: "2026-12-16" } })).toEqual({ every: "weekly", anchor: "2026-12-16" });
    expect(repeatOf({ repeat: { every: "hourly", anchor: "2026-12-16" } })).toBeNull();
    expect(repeatOf({ repeat: { every: "weekly" } })).toBeNull();
    expect(repeatOf({ repeat: "weekly" })).toBeNull();
    expect(repeatOf({})).toBeNull();
  });
  it("says it in words", () => {
    expect(repeatSaid({ repeat: { every: "monthly", anchor: "2026-12-16" } })).toBe("Every month");
    expect(repeatSaid({})).toBe("");
  });
  it("knows month lengths", () => {
    expect([daysInMonth(2027, 2), daysInMonth(2028, 2), daysInMonth(2027, 4), daysInMonth(2027, 12)]).toEqual([28, 29, 30, 31]);
  });
});
