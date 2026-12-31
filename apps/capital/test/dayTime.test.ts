import { describe, expect, it } from "vitest";
import type { Row } from "../src/core";
import { dayHours, freeGaps, freeWords, hourAt, rangeWords, takenStarts, timeline, toMinutes, toTime, workOn, COMMON_WORK } from "../src/dayTime";

const day = "2026-12-24";
const hour = (id: string, startTime: string, extra: Partial<Row> = {}): Row => ({ id, date: day, startTime, intention: `Hour ${id}`, status: "planned", ...extra });
const m = (t: string) => toMinutes(t) as number;

describe("times", () => {
  it("reads and writes a start time, and refuses anything else", () => {
    expect(toMinutes("09:30")).toBe(570);
    expect(toTime(570)).toBe("09:30");
    for (const bad of ["24:00", "9:30", "", undefined, 930]) expect(toMinutes(bad)).toBeNull();
  });
});

describe("hourAt", () => {
  it("counts an hour that goes on past midnight, on either side of it", () => {
    const eve = [{ id: "late", date: "2026-12-31", startTime: "23:30", status: "planned" }];
    expect(hourAt(eve, "2027-01-01", "00:00")?.id).toBe("late");
    expect(hourAt(eve, "2027-01-01", "00:30")).toBeNull();
    expect(hourAt(eve, "2027-01-01", "00:00", "late")).toBeNull();
    expect(hourAt([{ id: "early", date: "2027-01-01", startTime: "00:00", status: "planned" }], "2026-12-31", "23:30")?.id).toBe("early");
    expect(hourAt([{ id: "early", date: "2027-01-01", startTime: "00:00", status: "planned" }], "2026-12-31", "23:00")).toBeNull();
  });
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
  const words = (hours: Row[], now: string) => timeline(hours, day, m(now)).map(r => r.kind === "hour" ? `${r.hour.id}${r.now ? "*" : ""}` : r.kind === "gap" ? rangeWords(r.gap).replace(/\u00a0/g, " ") : "now");
  it("puts the hours in clock order with what is still free between them", () => {
    expect(words([hour("c", "15:00"), hour("a", "09:00", { status: "completed" }), hour("b", "11:00")], "10:13")).toEqual(["a", "now", "b", "12:00 PM – 3:00 PM", "c", "4:00 PM – 6:00 PM"]);
  });
  it("marks the hour running now instead of drawing a line, and starts free time where it ends", () => {
    expect(words([hour("a", "10:30"), hour("b", "14:00")], "11:05")).toEqual(["a*", "11:30 AM – 2:00 PM", "b", "3:00 PM – 6:00 PM"]);
  });
  it("draws the line when the hour of now is already closed", () => {
    expect(words([hour("a", "10:00", { status: "completed" })], "10:40")).toEqual(["a", "now", "11:00 AM – 6:00 PM"]);
  });
  it("offers no free time that has passed, and follows hours outside working hours", () => {
    expect(words([hour("a", "06:00"), hour("z", "21:00")], "19:20")).toEqual(["a", "now", "8:00 PM – 9:00 PM", "z"]);
    expect(words([hour("a", "09:00")], "17:40")).toEqual(["a"]);
    expect(words([], "10:00")).toEqual([]);
  });
  it("keeps an hour with no readable time, last", () => {
    expect(words([{ id: "x", date: day, intention: "Imported" }, hour("a", "09:00")], "08:10")).toEqual(["a", "10:00 AM – 6:00 PM", "x"]);
    expect(dayHours([hour("b", "10:00"), hour("a", "09:00")], day).map(h => h.id)).toEqual(["a", "b"]);
    expect(takenStarts([hour("b", "10:00"), hour("a", "09:00")], day)).toEqual([m("09:00"), m("10:00")]);
  });
});

describe("the person's own working hours", () => {
  const known = new Map([[day, { off: false, parts: [{ from: 600, to: 780 }, { from: 840, to: 1140 }] }], ["2026-12-25", { off: true, parts: [] }]]);
  const gaps = (rows: ReturnType<typeof timeline>) => rows.flatMap(r => (r.kind === "gap" ? [`${toTime(r.gap.start)}-${toTime(r.gap.end)}`] : []));
  it("are the day's own, none on a day off, and the common ones when nothing is known", () => {
    expect(workOn(known, day)).toEqual([{ start: 600, end: 780 }, { start: 840, end: 1140 }]);
    expect(workOn(known, "2026-12-25")).toEqual([]);
    expect(workOn(new Map(), day)).toBe(COMMON_WORK);
  });
  it("leave lunch out of the free time, and reach to an hour planned outside them", () => {
    const work = workOn(known, day);
    expect(gaps(timeline([hour("a", "11:00")], day, m("08:20"), [], false, work))).toEqual(["10:00-11:00", "12:00-13:00", "14:00-19:00"]);
    expect(gaps(timeline([hour("a", "08:00"), hour("b", "21:00")], day, m("07:20"), [], false, work))).toEqual(["09:00-13:00", "14:00-21:00"]);
    expect(gaps(timeline([hour("a", "11:00")], day, m("08:20")))).toEqual(["09:00-11:00", "12:00-18:00"]);
  });
  it("offer nothing on a day off but the time between hours planned all the same", () => {
    expect(gaps(timeline([hour("a", "11:00")], day, m("08:20"), [], false, []))).toEqual([]);
    expect(gaps(timeline([hour("a", "09:00"), hour("b", "12:00")], day, m("08:20"), [], false, []))).toEqual(["10:00-12:00"]);
  });
});
