// A custom schedule (cron): what is wrong with it is said in words, its next runs are known before it is saved, and with a zone it keeps
// its hour when the clocks change.
import { describe, expect, it } from "vitest";
import { describeSchedule, hostSchedule, nextRuns, scheduleFromArgs, validateSchedule } from "../src/core";
import { readCron } from "../src/cron";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { scheduleWords } from "../src/routineWords";

const NY = "America/New_York", KOLKATA = "Asia/Kolkata";
const cron = (text: string, timeZone?: string) => ({ kind: "cron" as const, cron: text, ...(timeZone ? { timeZone } : {}) });
const iso = (list: number[]) => list.map((t) => new Date(t).toISOString().slice(0, 16));

describe("what is wrong with it", () => {
  it("names the part that can't be used, and what can", () => {
    expect(validateSchedule(cron("99 9 * * *"))).toBe("“99” can’t be used as the minute. Use 0 to 59, or * for every one.");
    expect(validateSchedule(cron("0 24 * * *"))).toContain("as the hour");
    expect(validateSchedule(cron("0 9 0 * *"))).toContain("as the day of the month");
    expect(validateSchedule(cron("0 9 * 13 *"))).toContain("as the month");
    expect(validateSchedule(cron("0 9 * * mon"))).toBe("“mon” can’t be used as the weekday. Use 0 to 7 (0 and 7 are Sunday), or * for every one.");
    expect(validateSchedule(cron("*/0 9 * * *"))).toContain("as the minute");
    expect(validateSchedule(cron("0 9 *"))).toContain("five fields");
    expect(readCron(undefined)).toContain("five fields");
  });
  it("a day that never comes is refused, 29 February is not", () => {
    expect(validateSchedule(cron("0 9 31 2,4 *"))).toBe("No month chosen here has that day, so it would never run.");
    expect(iso(nextRuns(cron("0 9 29 2 *"), 0, Date.UTC(2026, 11, 31), 2))).toEqual(["2028-02-29T09:00", "2032-02-29T09:00"]);
    // With a weekday as well, either is enough.
    expect(validateSchedule(cron("0 9 31 2 1"))).toBeNull();
  });
  it("an agent is told with a code, and which word is missing", () => {
    for (const [args, words] of [[{ cron: "0 25 * * *" }, "as the hour"], [{ weeks: 2 }, "give from"], [{ once: "2027-02-29" }, "a day that exists"], [{ daily: "9am" }, "08:30"]] as const) {
      expect(() => scheduleFromArgs(args)).toThrow(expect.objectContaining({ code: "invalid_input", message: expect.stringContaining(words) }));
    }
  });
});

describe("its next runs", () => {
  it("over the year's end, on the 31st, and with a date and a weekday either one", () => {
    const from = Date.UTC(2026, 11, 31, 18, 35); // 00:05 on 1 January in Kolkata
    expect(iso(nextRuns(cron("30 7 31 * *", KOLKATA), 0, from, 3))).toEqual(["2027-01-31T02:00", "2027-03-31T02:00", "2027-05-31T02:00"]);
    expect(iso(nextRuns(cron("0 9 1 * 1"), 0, from, 3))).toEqual(["2027-01-01T09:00", "2027-01-04T09:00", "2027-01-11T09:00"]);
    expect(iso(nextRuns(cron("0,30 9-10 * * 7"), 0, from, 3))).toEqual(["2027-01-03T09:00", "2027-01-03T09:30", "2027-01-03T10:00"]);
    expect(iso(nextRuns(cron("*/20 * * * *"), 330, from, 2))).toEqual(["2026-12-31T18:50", "2026-12-31T19:10"]);
  });
  it("09:00 in New York stays 09:00 when the clocks change, for the host too", () => {
    const from = Date.UTC(2027, 2, 12, 20); // Friday; the clocks go forward on Sunday 14 March
    expect(iso(nextRuns(cron("0 9 * * 1-5", NY), -300, from, 2))).toEqual(["2027-03-15T13:00", "2027-03-16T13:00"]);
    const host = hostSchedule(cron("0 9 * * 1-5", NY), -300, from);
    expect(host).toMatchObject({ zoned: true, tzOffsetMinutes: -240, args: { cron: "0 9 15 3 *", calendarFallbackCron: "0 9 * * 1-5" } });
    expect(iso(host.args.calendarSlots as number[]).slice(0, 2)).toEqual(["2027-03-15T13:00", "2027-03-16T13:00"]);
  });
  it("minutes in the hour that is left out are one run, and one that repeats through the day stays the host's own", () => {
    expect(iso(nextRuns(cron("0,30 2 * * *", NY), -300, Date.UTC(2027, 2, 14), 3))).toEqual(["2027-03-14T07:00", "2027-03-15T06:00", "2027-03-15T06:30"]);
    expect(hostSchedule(cron("*/5 9-17 * * *", NY), -300, Date.UTC(2027, 6, 1))).toEqual({ args: { cron: "*/5 9-17 * * *" }, tzOffsetMinutes: -240, zoned: false });
    expect(hostSchedule(cron("0 9 * * *"), 330, 0)).toEqual({ args: { cron: "0 9 * * *" }, tzOffsetMinutes: 330, zoned: false });
  });
});

it("is said in plain words where it has some", () => {
  const said = (text: string) => [describeSchedule(cron(text)), scheduleWords(cron(text))];
  expect(said("0 9 * * 1-5")).toEqual(["Weekdays 09:00", "Every weekday at 09:00"]);
  expect(said("0 9,13,18 * * *")).toEqual(["Daily 09:00, 13:00 and 18:00", "Every day at 09:00, 13:00 and 18:00"]);
  expect(said("30 7 * * 0,6")).toEqual(["Sun, Sat 07:30", "Every Saturday and Sunday at 07:30"]);
  expect(said("5 8 1 * *")).toEqual(["On the 1st of each month at 08:05", "On the 1st of each month at 08:05"]);
  expect(said("*/15 * * * *")).toEqual(["Every 15 minutes", "Every 15 minutes"]);
  expect(said("0 * * * *")).toEqual(["Every hour", "Every hour"]);
  // What no such words fit, or would promise more than it does.
  for (const text of ["0 9 31 * *", "0 9 * 6 *", "0 9 1 * 1", "*/7 * * * *", "*/10 9-17 * * *", "nonsense"]) expect(said(text), text).toEqual(["Custom schedule", "On its own schedule"]);
});

it("one kept by the offset of the day it was made gets the device's zone, unless it was made by another clock", async () => {
  const c = fakeCtx();
  c.store.set("device", { tzOffsetMinutes: -300, timeZone: NY });
  const at = Date.UTC(2026, 6, 1), row = (id: string, tzOffsetMinutes: number) => ({ id, kind: "heartbeat", recipeId: "", heartbeat: { conversationId: "c", prompt: "p" }, label: id, inputs: {}, schedule: cron("0 9 * * *"), tzOffsetMinutes, notify: "none", allow: [], enabled: true, createdAt: at, updatedAt: at });
  c.store.set("routine:rt_here", row("rt_here", -240)); // New York in July
  c.store.set("routine:rt_far", row("rt_far", 330));
  const out = await worker["recipes.routines.list.v1"]({} as never, c.ctx) as { routines: { id: string; schedule: { timeZone?: string } }[] };
  expect(Object.fromEntries(out.routines.map((r) => [r.id, r.schedule.timeZone]))).toEqual({ rt_here: NY, rt_far: undefined });
  expect(c.store.get("routine:rt_here")).toMatchObject({ schedule: { timeZone: NY }, updatedAt: at });
  expect(c.store.get("routine:rt_here")).not.toHaveProperty("history");
});
