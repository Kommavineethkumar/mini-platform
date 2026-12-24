import { describe, expect, it } from "vitest";
import type { Row } from "../src/core";
import { addDays, clock, clockOf, clockRange, dayHours, freeGaps, freeWords, hourAt, nextFree, nextStart, takenStarts, timeline, toMinutes, toTime } from "../src/dayTime";

const day = "2026-12-24";
const hour = (id: string, startTime: string, extra: Partial<Row> = {}): Row => ({ id, date: day, startTime, intention: `Hour ${id}`, status: "planned", ...extra });
const m = (t: string) => toMinutes(t) as number;

describe("times", () => {
  it("reads and writes a start time, and refuses anything else", () => {
    expect(toMinutes("09:30")).toBe(570);
    expect(toTime(570)).toBe("09:30");
    for (const bad of ["24:00", "9:30", "", undefined, 930]) expect(toMinutes(bad)).toBeNull();
  });
  it("writes a time and a stretch as the person reads them, with ordinary spaces", () => {
    expect(clock(m("15:00"))).toBe("3:00 PM");
    expect(clockRange(m("13:00"), m("15:00"))).toBe("1:00 – 3:00 PM");
    expect(clockRange(m("11:00"), m("13:00"))).toBe("11:00 AM – 1:00 PM");
    expect(clockRange(m("23:00"), 1440)).toBe("11:00 PM – 12:00 AM");
    expect(clockOf("later")).toBe("later");
  });
  it("steps over a month, a leap day and a clock change", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
    expect(addDays("2026-03-30", -7)).toBe("2026-03-23");
  });
});

describe("nextFree", () => {
  it("is the next full hour after now, not the one that has begun", () => {
    expect(nextFree([], m("15:07"))).toBe(m("16:00"));
    expect(nextFree([], m("15:00"))).toBe(m("15:00"));
  });
  it("steps over hours already planned, closed ones too", () => {
    expect(nextFree([m("16:00"), m("17:00")], m("15:07"))).toBe(m("18:00"));
    expect(nextFree([m("16:00"), m("18:00")], m("15:07"))).toBe(m("17:00"));
  });
  it("goes on from the end of an hour that starts at half past", () => {
    expect(nextFree([m("15:30")], m("15:07"))).toBe(m("16:30"));
    expect(nextFree([m("15:30"), m("17:00")], m("15:07"))).toBe(m("18:00"));
  });
  it("has nothing left when the day is over or full", () => {
    expect(nextFree([], m("23:01"))).toBeNull();
    expect(nextFree([], m("23:00"))).toBe(m("23:00"));
    expect(nextFree([m("23:00")], m("22:30"))).toBeNull();
  });
});

describe("hourAt", () => {
  const hours = [hour("a", "14:00"), hour("b", "15:30"), hour("other", "14:00", { date: "2026-12-25" })];
  it("names the hour a time lies on, exactly or in part", () => {
    expect(hourAt(hours, day, "14:00")?.id).toBe("a");
    expect(hourAt(hours, day, "15:00")?.id).toBe("b");
    expect(hourAt(hours, day, "13:15")?.id).toBe("a");
    expect(hourAt(hours, day, "14:45")?.id).toBe("a");
  });
  it("says nothing for a free time, the hour's own, or no time", () => {
    expect(hourAt(hours, day, "13:00")).toBeNull();
    expect(hourAt(hours, day, "16:30")).toBeNull();
    expect(hourAt(hours, day, "14:00", "a")).toBeNull();
    expect(hourAt(hours, day, "")).toBeNull();
  });
});

describe("freeGaps", () => {
  it("gives the stretches between hours, and none shorter than an hour", () => {
    expect(freeGaps([m("09:00"), m("10:30"), m("15:00")], m("08:00"), m("18:00"))).toEqual([
      { start: m("08:00"), end: m("09:00") }, { start: m("11:30"), end: m("15:00") }, { start: m("16:00"), end: m("18:00") },
    ]);
  });
  it("is not confused by hours on top of each other or outside the window", () => {
    expect(freeGaps([m("09:00"), m("09:15"), m("20:00")], m("09:00"), m("12:00"))).toEqual([{ start: m("10:15"), end: m("12:00") }]);
    expect(freeGaps([], m("17:30"), m("18:00"))).toEqual([]);
  });
  it("counts whole hours in words, with a half when there is one", () => {
    expect(freeWords({ start: 0, end: 60 })).toBe("1 free hour");
    expect(freeWords({ start: 0, end: 120 })).toBe("2 free hours");
    expect(freeWords({ start: 0, end: 135 })).toBe("2 free hours");
    expect(freeWords({ start: 0, end: 90 })).toBe("1½ free hours");
  });
});

describe("timeline", () => {
  const words = (hours: Row[], now: string) => timeline(hours, day, m(now)).map(r => r.kind === "hour" ? `${r.hour.id}${r.now ? "*" : ""}` : r.kind === "gap" ? clockRange(r.gap.start, r.gap.end) : "now");
  it("puts the hours in clock order with what is still free between them", () => {
    expect(words([hour("c", "15:00"), hour("a", "09:00", { status: "completed" }), hour("b", "11:00")], "10:13")).toEqual(["a", "now", "b", "12:00 – 3:00 PM", "c", "4:00 – 6:00 PM"]);
  });
  it("marks the hour running now instead of drawing a line, and starts free time where it ends", () => {
    expect(words([hour("a", "10:30"), hour("b", "14:00")], "11:05")).toEqual(["a*", "11:30 AM – 2:00 PM", "b", "3:00 – 6:00 PM"]);
  });
  it("draws the line when the hour of now is already closed", () => {
    expect(words([hour("a", "10:00", { status: "completed" })], "10:40")).toEqual(["a", "now", "11:00 AM – 6:00 PM"]);
  });
  it("offers no free time that has passed, and follows hours outside working hours", () => {
    expect(words([hour("a", "06:00"), hour("z", "21:00")], "19:20")).toEqual(["a", "now", "8:00 – 9:00 PM", "z"]);
    expect(words([hour("a", "09:00")], "17:40")).toEqual(["a", "now"]);
    expect(words([], "10:00")).toEqual([]);
  });
  it("keeps an hour with no readable time, last", () => {
    expect(words([{ id: "x", date: day, intention: "Imported" }, hour("a", "09:00")], "08:10")).toEqual(["now", "a", "10:00 AM – 6:00 PM", "x"]);
    expect(dayHours([hour("b", "10:00"), hour("a", "09:00")], day).map(h => h.id)).toEqual(["a", "b"]);
    expect(takenStarts([hour("b", "10:00"), hour("a", "09:00")], day, "a")).toEqual([m("10:00")]);
  });
});

describe("nextStart", () => {
  const now = new Date(2026, 11, 24, 15, 7);
  it("offers today's next free hour, then goes on from the one just planned", () => {
    expect(nextStart([], null, now, null)).toEqual({ date: day, time: "16:00" });
    const evening = [hour("a", "19:00")];
    expect(nextStart(evening, null, now, { date: day, end: m("20:00") })).toEqual({ date: day, time: "20:00" });
    // That hour was undone or moved: its end means nothing any more.
    expect(nextStart([], null, now, { date: day, end: m("20:00") })).toEqual({ date: day, time: "16:00" });
  });
  it("starts another day with its first free working hour", () => {
    expect(nextStart([hour("a", "08:00", { date: "2026-12-25" })], "2026-12-25", now, null)).toEqual({ date: "2026-12-25", time: "09:00" });
  });
  it("goes to tomorrow when today has no hour left, unless today was chosen", () => {
    const late = new Date(2026, 11, 24, 23, 20);
    expect(nextStart([], null, late, null)).toEqual({ date: "2026-12-25", time: "08:00" });
    expect(nextStart([], day, late, null)).toEqual({ date: day, time: "23:00" });
  });
});
