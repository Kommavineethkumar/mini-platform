import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import { redactWidgetOutput } from "@mini/types/redaction";
import { KEPT_BLOCKS } from "../src/spentTime";
import { focusWidget, minutesText } from "../src/widget";
import { type DoneBlock, lastDays } from "../src/widgetWeek";

/** Thursday 3 December 2026, 14:00. */
const NOW = new Date(2026, 11, 3, 14).getTime();
const on = (month: number, day: number, minutes: number, hour = 10): DoneBlock => ({ at: new Date(2026, month - 1, day, hour).getTime(), minutes });
const days = (log: DoneBlock[], now = NOW) => lastDays(log, now, minutesText);

describe("the last 7 days of focus", () => {
  it("cross a month, today last", () => {
    expect(days([on(11, 27, 50), on(11, 30, 25), on(11, 30, 25, 16), on(12, 1, 60), on(12, 3, 45), on(11, 26, 500)])).toEqual({ text: "3 h 25 min in 7 days", from: "2026-11-27", bars: [50, 0, 0, 50, 60, 0, 45], values: ["50 min", "0 min", "0 min", "50 min", "1 h", "0 min", "45 min"] });
  });
  it("say what 7 days usually hold, up to this time of the day, once two weeks before are known", () => {
    const week = [on(12, 1, 60), on(12, 3, 60)];
    // One week before, and part of another: not enough to call anything usual.
    expect(days([...week, on(11, 21, 100)])?.text).toBe("2 h in 7 days");
    // Thursday the 26th at 16:00 comes after this time of day, so it is in neither.
    expect(days([...week, on(11, 13, 100), on(11, 26, 200), on(11, 26, 300, 16)])?.text).toBe("2 h in 7 days, usually about 2 h 30 min");
  });
  it("leave a week out that may have lost its oldest blocks", () => {
    const old = Array.from({ length: KEPT_BLOCKS - 2 }, () => on(11, 13, 10, 0)), week = [on(12, 1, 60), on(12, 3, 60)];
    expect(days([...week, ...old])?.text).toContain("usually");
    expect(days([...week, ...old.map((b) => ({ ...b, at: b.at + 60_000 }))])?.text).toBe("2 h in 7 days");
  });
  it("are left out for a new person, until two of the days have some", () => {
    expect([days([]), days([on(12, 3, 45), on(12, 3, 25, 11)]), days([on(12, 3, 45), on(12, 2, Number.NaN)])]).toEqual([undefined, undefined, undefined]);
  });
  it("keep each day whole when the clocks change", () => {
    const zone = process.env.TZ;
    process.env.TZ = "Europe/London";
    try {
      const at = (day: number, hour: number) => ({ at: new Date(2026, 9, day, hour, 30).getTime(), minutes: 10 });
      expect(days([at(24, 23), at(25, 0), at(25, 23), at(26, 0)], new Date(2026, 9, 27, 9).getTime())).toMatchObject({ from: "2026-10-21", bars: [0, 0, 0, 10, 20, 10, 0] });
    } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
  });
  it("show while no block is on, never while one is, and never where others may look", () => {
    const strip = days([on(12, 1, 60), on(12, 3, 60)]), base = { remainingSeconds: 60, plannedMin: 25, presets: [], ...(strip ? { days: strip } : {}) };
    for (const todayMinutes of [0, 60]) {
      const w = focusWidget({ ...base, status: "idle", todayMinutes });
      expect(checkWidgetData(w)).toBeNull();
      expect(w).toMatchObject({ days: { text: "2 h in 7 days" } });
      expect(redactWidgetOutput(w, "private", { presenting: true }).data).not.toHaveProperty("days");
    }
    expect(focusWidget({ ...base, status: "active", todayMinutes: 60 })).not.toHaveProperty("days");
  });
});
