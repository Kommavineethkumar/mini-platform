import { createTestHost, type TestCaller } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { reminderText } from "../src/core";
import { keepReminder, readReminder } from "../src/remind";
import worker from "../src/worker";
import { fakeSchedule } from "./schedule";

const SELF = { kind: "app" as const, appId: "dev.mini.keepintouch" };
let host: ReturnType<typeof createTestHost>, restore: () => void, mini: ReturnType<typeof fakeSchedule>;
beforeEach(() => { mini = fakeSchedule(); host = createTestHost({ manifest, now: new Date(2026, 11, 24, 9), caps: mini.caps }); restore = host.clock.install(); });
afterEach(() => { restore(); vi.restoreAllMocks(); });

const fire = (settings: Record<string, unknown> = { remind: true, remindAt: "09:00" }, caller: TestCaller = { actor: SELF }) => host.run<{ sent: boolean }>(worker, "keepintouch.remind.v1", {}, { ...caller, settings });
const add = (name: string, x: Record<string, unknown> = {}) => host.run(worker, "keepintouch.person.add.v1", { name, ...x });
const at = (day: number, hour: number, minute = 0) => host.clock.set(new Date(2026, 11, day, hour, minute));

describe("the morning reminder", () => {
  it("says that a date is near, without a name, once a day, and opens the app", async () => {
    await add("Ravi", { birthday: "1987-12-25" }); await add("Mina", { birthday: "03-02" });
    expect(await fire()).toEqual({ sent: true });
    expect(mini.told).toEqual([{ text: "A birthday tomorrow", action: "Open", view: { viewId: "main" }, deliver: true }]);
    at(24, 18); expect(await fire({ remind: true, remindAt: "18:00" })).toEqual({ sent: false });
    at(25, 9); expect(await fire()).toEqual({ sent: true });
    expect(mini.told[1]?.text).toBe("A birthday today");
    at(26, 9); expect(await fire()).toEqual({ sent: false });
  });
  it("says hello to people only on a Monday, and only when that is asked for", async () => {
    await add("Ravi", { every: "month", lastTalked: "2026-11-01" }); await add("Mina", { every: "week", lastTalked: "2026-11-01" });
    const mondays = { remind: true, remindAt: "09:00", remindHello: true };
    at(27, 9); expect(await fire(mondays)).toEqual({ sent: false });
    at(28, 9); expect(await fire()).toEqual({ sent: false });
    expect(await fire(mondays)).toEqual({ sent: true });
    expect(mini.told.map((t) => t.text)).toEqual(["2 people to say hello to"]);
  });
  it("says that a promise is for today or tomorrow, not whose or what", async () => {
    await add("Ravi", { birthday: "1987-12-25" });
    await host.run(worker, "keepintouch.promise.add.v1", { name: "Ravi", text: "Lend the tent", by: "2026-12-25" }); await host.run(worker, "keepintouch.promise.add.v1", { name: "Ravi", text: "No day" });
    expect(await fire()).toEqual({ sent: true });
    expect(mini.told[0]?.text).toBe("A birthday and a promise tomorrow");
  });
  it("sends nothing when it is off, and takes itself out of the schedule", async () => {
    await add("Ravi", { birthday: "12-24" });
    mini.entries.set("morning", { id: "morning", action: "keepintouch.remind.v1", enabled: true, tzOffsetMinutes: 0, spec: { kind: "daily", at: "09:00" } });
    expect(await fire({ remind: false })).toEqual({ sent: false });
    expect([mini.told.length, mini.entries.size]).toEqual([0, 0]);
  });
  it("waits for its own time when a missed run is caught up in the small hours", async () => {
    await add("Ravi", { birthday: "12-25" });
    at(25, 2); expect(await fire()).toEqual({ sent: false });
    at(25, 11); expect(await fire()).toEqual({ sent: true });
  });
  it("answers nobody but Keep in touch", async () => {
    for (const actor of [{ kind: "user" as const }, { kind: "app" as const, appId: "dev.mini.agent" }]) await expect(fire(undefined, { actor })).rejects.toThrow("Only the reminder itself does this");
  });
  it("puts it in one short line", () => {
    const c = (days: number, kind: "birthday" | "date") => ({ days, kind });
    expect(reminderText([c(0, "birthday"), c(0, "birthday"), c(0, "date"), c(1, "date"), c(1, "date")], 1)).toBe("2 birthdays and a date to remember today, 2 dates to remember tomorrow, 1 person to say hello to");
    expect(reminderText([], 0)).toBeNull();
  });
});

describe("its place in the schedule", () => {
  const keep = (s: Record<string, unknown>) => keepReminder(host.ctx.cap, readReminder(s));
  it("is set when it is turned on, moved with the time, and taken away", async () => {
    await keep({ remind: true, remindAt: "07:30" });
    expect(mini.entries.get("morning")).toMatchObject({ action: "keepintouch.remind.v1", spec: { at: "07:30" } });
    await keep({ remind: true, remindAt: "07:30" });
    expect(mini.sets).toBe(1);
    await keep({ remind: true, remindAt: "08:00" });
    expect(mini.entries.get("morning")?.spec.at).toBe("08:00");
    await keep({ remind: false, remindAt: "08:00" }); await keep({});
    expect(mini.entries.size).toBe(0);
  });
  it("is set again after a clock change, by the view or by the reminder itself", async () => {
    const offset = vi.spyOn(Date.prototype, "getTimezoneOffset").mockReturnValue(-60);
    await keep({ remind: true });
    expect(mini.entries.get("morning")?.tzOffsetMinutes).toBe(60);
    offset.mockReturnValue(-120);
    await add("Ravi", { birthday: "12-24" });
    at(24, 8); await fire(); // the old entry fires an hour early
    expect(mini.entries.get("morning")?.tzOffsetMinutes).toBe(120);
    expect(mini.told).toEqual([]);
  });
  it("rings at its time on the very day the clocks change", async () => {
    const zone = process.env.TZ;
    process.env.TZ = "America/New_York";
    try {
      await add("Ravi", { birthday: "03-14" }); await add("Mina", { birthday: "11-07" });
      const seen: string[] = [];
      for (const [y, m, d] of [[2027, 2, 13], [2027, 10, 6]] as const) {
        host.clock.set(new Date(y, m, d, 9)); await fire(); // the Saturday before
        for (let i = 0; i < 2; i++) {
          // When the host rings next, by the fixed distance it was given.
          const now = Date.now(), off = (mini.entries.get("morning")?.tzOffsetMinutes ?? 0) * 60_000, first = Math.floor((now + off) / 86_400_000) * 86_400_000 + 9 * 3_600_000 - off;
          host.clock.set(new Date(first > now ? first : first + 86_400_000));
          if ((await fire()).sent) seen.push(`${new Date().getDate()} at ${new Date().getHours()}`);
        }
      }
      expect(seen).toEqual(["14 at 9", "7 at 9"]);
    } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
  });
  it("reads a time that is none as nine o'clock", () => {
    expect([undefined, "9", "25:00", 9].map((remindAt) => readReminder({ remind: true, remindAt }).at)).toEqual(Array(4).fill("09:00"));
    expect(readReminder({ remind: "yes" }).on).toBe(false);
  });
});
