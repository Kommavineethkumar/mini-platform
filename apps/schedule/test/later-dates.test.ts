import { describe, expect, it, vi } from "vitest";
import { endBefore, fromDate } from "../src/laterDates";
import { eventProblem, expandEvents, type ScheduleEvent } from "../src/model";
import { splitDate } from "../src/oneDate";

const at = (y: number, m: number, d: number, h: number, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const base: ScheduleEvent = { title: "Class", kind: "meeting", start: at(2024, 1, 10, 18), end: at(2024, 1, 10, 19), host: { id: "u1", name: "Rico" }, attendees: [], notes: "Mat", repeat: "weekly" };
const days = (e: ScheduleEvent) => expandEvents([{ id: "x", value: e, private: false, readOnly: false }], { start: at(2024, 1, 1, 0), end: at(2025, 1, 1, 0) }).map((o) => o.day);
const span = (m: number, d: number) => ({ start: at(2024, m, d, 18), end: at(2024, m, d, 19) });

describe("a date and every later one", () => {
  it("cuts a series in two with every date in one half, whatever ends it", () => {
    const cases: [string, ScheduleEvent, number, number][] = [
      ["for ever", base, 2, 7], ["until", { ...base, until: "2024-03-20" }, 2, 7], ["count", { ...base, count: 9 }, 2, 7],
      ["skipped", { ...base, count: 9, skipped: ["2024-01-24", "2024-02-14"] }, 2, 7],
      ["every other week", { ...base, every: 2 }, 2, 7], ["daily", { ...base, repeat: "daily" as const, count: 40 }, 2, 7],
      ["monthly", { ...base, repeat: "monthly" as const }, 4, 10],
    ];
    for (const [what, e, m, d] of cases) {
      const [before, after] = [endBefore(e, `2024-0${m}-${String(d).padStart(2, "0")}`), fromDate(e, span(m, d))];
      if (!before || !after) throw new Error(what);
      expect([eventProblem(before), eventProblem(after)], what).toEqual([null, null]);
      expect([...days(before), ...days(after)], what).toEqual(days(e));
      expect(days(after)[0], what).toBe(`2024-0${m}-${String(d).padStart(2, "0")}`);
      expect(after.notes).toBe("Mat");
    }
  });

  it("is every time when nothing is left before it", () => {
    expect(endBefore(base, "2024-01-10")).toBeNull();
    expect(endBefore({ ...base, skipped: ["2024-01-10"] }, "2024-01-17")).toBeNull();
    expect(endBefore(base, "2024-01-18")).toBeNull();
  });

  it("does not start a monthly series on a short month's last day, which would move every later date", () => {
    const monthly = { ...base, repeat: "monthly" as const, start: at(2024, 1, 31, 18), end: at(2024, 1, 31, 19) };
    expect(fromDate(monthly, span(2, 29))).toBeNull();
    expect(fromDate(monthly, span(3, 31))?.repeat).toBe("monthly");
  });

  it("puts the series back whole when the later half cannot be saved, and says so when even that fails", async () => {
    const split = { id: "s", seq: 4, series: base, rest: endBefore(base, "2024-02-07") as ScheduleEvent, day: "2024-02-07", value: base, newId: "new" };
    const update = vi.fn(async (id: string) => { if (id === "new") throw new Error("too large"); return { seq: 5 }; });
    await expect(splitDate({ update }, split)).rejects.toThrow("too large");
    expect(update.mock.calls[0]).toEqual(["s", split.rest, { ifSeq: 4 }]);
    expect(update).toHaveBeenLastCalledWith("s", base, { ifSeq: 5 });
    const broken = vi.fn(async () => { if (broken.mock.calls.length > 1) throw new Error("offline"); return { seq: 5 }; });
    await expect(splitDate({ update: broken }, split)).rejects.toThrow(/dates from here on could not be saved/);
  });
});
