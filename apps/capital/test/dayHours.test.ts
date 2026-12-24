import { describe, expect, it } from "vitest";
import { DAY_ROWS, dayHours, dayStart, rowTimes } from "../src/dayHours";

const at = (h: number, m = 0) => dayStart(new Date(2026, 11, 24, h, m));
describe("a day in one go", () => {
  it("starts at the next full hour, in the morning before six, and tomorrow when today is nearly over", () => {
    expect(at(10, 57)).toEqual({ date: "2026-12-24", start: "11:00" });
    expect(at(14)).toEqual({ date: "2026-12-24", start: "14:00" });
    expect(at(3, 10)).toEqual({ date: "2026-12-24", start: "09:00" });
    expect(at(18, 1)).toEqual({ date: "2026-12-25", start: "09:00" });
    expect(dayStart(new Date(2026, 11, 31, 22, 0))).toEqual({ date: "2027-01-01", start: "09:00" });
  });
  it("every row fits at the latest start, and one past midnight has no room", () => {
    const all = DAY_ROWS.map(r => ({ ...r, on: true }));
    expect(rowTimes(all, at(18).start).every(Boolean)).toBe(true);
    expect(rowTimes(all, "21:30")).toEqual(["21:30", "22:30", "23:30", null, null]);
    expect(rowTimes(all, "")).toEqual([null, null, null, null, null]);
  });
  it("adds only ticked rows with words, an hour apart", () => {
    const rows = DAY_ROWS.map((r, i) => ({ ...r, on: i < 3, text: i === 1 ? "  " : ` ${r.text} ` }));
    expect(dayHours(rows, "09:00", "2026-12-25").map(h => [h.startTime, h.intention])).toEqual([["09:00", DAY_ROWS[0]?.text], ["10:00", DAY_ROWS[2]?.text]]);
  });
});
