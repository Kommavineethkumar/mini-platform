import { describe, expect, it } from "vitest";
import type { Row } from "../src/core";
import { addDays, closedAsPlanned, comingUp, dayAfter, dayInWords, dayWord, freeTime, leftOpen } from "../src/planTimes";

const hour = (id: string, date: string, startTime: string, status = "planned"): Row => ({ id, date, startTime, status, intention: id });
const now = new Date(2026, 11, 24, 10, 20);

describe("the next free hour", () => {
  it("is the next full hour today, past the hours already planned", () => {
    expect(freeTime([], "2026-12-24", now)).toBe("11:00");
    expect(freeTime([hour("a", "2026-12-24", "11:00")], "2026-12-24", now)).toBe("12:00");
    // 11:30 runs until 12:30, so neither 11:00 nor 12:00 is free.
    expect(freeTime([hour("a", "2026-12-24", "11:30")], "2026-12-24", now)).toBe("13:00");
    expect(freeTime([], "2026-12-24", new Date(2026, 11, 24, 10, 0))).toBe("10:00");
  });
  it("starts at 09:00 on another day, and leaves the hour being moved out of it", () => {
    const at9 = hour("a", "2026-12-25", "09:00");
    expect(freeTime([], "2026-12-25", now)).toBe("09:00");
    expect(freeTime([at9], "2026-12-25", now)).toBe("10:00");
    expect(freeTime([at9], "2026-12-25", now, { except: "a" })).toBe("09:00");
  });
  it("has none late in the evening or for a date that is not one", () => {
    expect(freeTime([], "2026-12-24", new Date(2026, 11, 24, 23, 10))).toBeNull();
    expect(freeTime([], "", now)).toBeNull();
  });
});

describe("hours of other days", () => {
  const rows = [hour("late", "2026-12-27", "09:00"), hour("soon", "2026-12-25", "15:00"), hour("today", "2026-12-24", "09:00"),
    hour("old", "2026-12-20", "09:00"), hour("done", "2026-12-23", "09:00", "completed"), hour("last", "2026-12-23", "16:00"), { id: "odd" }];
  it("lists what is coming soonest first, and what was left open latest first", () => {
    expect(comingUp(rows, "2026-12-24").map(h => h.id)).toEqual(["soon", "late"]);
    expect(leftOpen(rows, "2026-12-24").map(h => h.id)).toEqual(["last", "old"]);
  });
  it("names days the way people do, also across a month's end", () => {
    expect(dayAfter("2026-12-31")).toBe("2027-01-01");
    expect([dayWord("2026-12-24", "2026-12-24"), dayWord("2026-12-25", "2026-12-24"), dayWord("2026-12-23", "2026-12-24")]).toEqual(["Today", "Tomorrow", "Yesterday"]);
    expect(dayInWords("2026-12-25", "2026-12-24")).toBe("tomorrow");
    expect(dayInWords("2026-12-28", "2026-12-24")).toBe(dayWord("2026-12-28", "2026-12-24"));
  });
  it("steps over a month, a leap day and a clock change", () => {
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
    expect(addDays("2026-03-30", -7)).toBe("2026-03-23");
  });
  it("closes one as it was planned, without an output, and never without an activity", () => {
    expect(closedAsPlanned(hour("a", "2026-12-23", "09:00"), 4)).toEqual({ id: "a", actualActivity: "a", output: "", score: 4, focus: 3, energy: "Medium", interruptions: 0, notes: "", followUp: "" });
    expect(closedAsPlanned({ ...hour("a", "2026-12-23", "09:00"), notes: "Ask Priya" }, 4).notes).toBe("Ask Priya");
    expect(closedAsPlanned({ id: "old" }, 3).actualActivity).toBe("Untitled");
  });
});
