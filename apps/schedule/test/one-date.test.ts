import { describe, expect, it, vi } from "vitest";
import type { ScheduleEvent } from "../src/model";
import { oneOf, shiftDate, splitDate } from "../src/oneDate";

const at = (day: number, hour: number) => new Date(2024, 1, day, hour).getTime();
const series: ScheduleEvent = { title: "Standup", kind: "meeting", start: at(5, 9), end: at(5, 10), host: { id: "u1", name: "Rico" }, attendees: [], notes: "Bring news", repeat: "weekly", every: 2, count: 9, until: "2024-08-01", skipped: ["2024-02-19"] };
const split = { id: "s", seq: 4, series, day: "2024-03-04", value: oneOf(series, { start: at(33, 14), end: at(33, 15) }), newId: "new" };

describe("one date of a series", () => {
  it("is a single event with everything but the repeating", () => {
    expect(split.value).toEqual({ title: "Standup", kind: "meeting", start: at(33, 14), end: at(33, 15), host: series.host, attendees: [], notes: "Bring news" });
  });

  it("leaves the series, then is written under its own id", async () => {
    const update = vi.fn(async (id: string) => ({ seq: id === "s" ? 5 : 6 }));
    expect(await splitDate({ update }, split)).toEqual({ seq: 5, made: 6, queued: false });
    expect(update.mock.calls).toEqual([
      ["s", { ...series, skipped: ["2024-02-19", "2024-03-04"] }, { ifSeq: 4 }],
      ["new", split.value, { ifSeq: 0 }],
    ]);
  });

  it("makes nothing when the series was changed by someone else", async () => {
    const update = vi.fn(async () => { throw new Error("conflict"); });
    await expect(splitDate({ update }, split)).rejects.toThrow("conflict");
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("puts the date back when it cannot be saved by itself, and says so when even that fails", async () => {
    const update = vi.fn(async (id: string) => { if (id === "new") throw new Error("too large"); return { seq: 5 }; });
    await expect(splitDate({ update }, split)).rejects.toThrow("too large");
    expect(update).toHaveBeenLastCalledWith("s", series, { ifSeq: 5 });
    const broken = vi.fn(async () => { if (broken.mock.calls.length > 1) throw new Error("offline"); return { seq: 5 }; });
    await expect(splitDate({ update: broken }, split)).rejects.toThrow(/could not be saved by itself. Add it again/);
  });

  it("refuses when the series has no room for another date", async () => {
    const update = vi.fn();
    const skipped = Array.from({ length: 400 }, (_, i) => `2030-01-${i}`);
    await expect(splitDate({ update }, { ...split, series: { ...series, skipped } })).rejects.toThrow(/Too many dates/);
    expect(update).not.toHaveBeenCalled();
  });
});

it("moves a day along with the choice, across a month and a day the clocks change", () => {
  expect(shiftDate("2024-02-06", "2024-02-05", "2024-04-01")).toBe("2024-04-02");
  expect(shiftDate("", "2024-02-05", "2024-04-01")).toBe("");
});
