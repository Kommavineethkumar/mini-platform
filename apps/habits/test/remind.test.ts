import { createTestHost, type TestCaller } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { keepReminder, readReminder } from "../src/remind";
import worker from "../src/worker";
import { fakeSchedule } from "./schedule";

const SELF = { kind: "app" as const, appId: "dev.mini.habits" };
let host: ReturnType<typeof createTestHost>, restore: () => void, mini: ReturnType<typeof fakeSchedule>;
beforeEach(() => { mini = fakeSchedule(); host = createTestHost({ manifest, now: new Date(2026, 11, 24, 20), caps: mini.caps }); restore = host.clock.install(); });
afterEach(() => { restore(); vi.restoreAllMocks(); });

const fire = (settings: Record<string, unknown> = { remind: true, remindAt: "20:00" }, caller: TestCaller = { actor: SELF }) => host.run<{ sent: boolean }>(worker, "habits.remind.v1", {}, { ...caller, settings });
const act = (action: string, name: string, x: Record<string, unknown> = {}) => host.run(worker, `habits.${action}.v1`, { name, ...x });
const at = (day: number, hour: number, minute = 0) => host.clock.set(new Date(2026, 11, day, hour, minute));

describe("the evening reminder", () => {
  it("says how many are left, once a day, and opens Habits", async () => {
    await act("add", "Read"); await act("add", "Walk"); await act("add", "Drink water", { amount: 8 }); await act("add", "Piano", { days: ["mon"] });
    await act("tick", "Read"); await act("tick", "Drink water", { add: 3 });
    expect(await fire()).toEqual({ sent: true });
    expect(mini.told).toEqual([{ text: "2 habits left today", action: "Open", view: { viewId: "main" }, deliver: true }]);
    at(24, 21); expect(await fire()).toEqual({ sent: false });
    await act("add", "Stretch"); expect(await fire()).toEqual({ sent: false });
  });
  it("says nothing when all are done or skipped, or when it is off", async () => {
    expect(await fire()).toEqual({ sent: false });
    await act("add", "Read"); await act("add", "Walk"); await act("tick", "Read"); await act("skip", "Walk");
    expect(await fire()).toEqual({ sent: false });
    await act("add", "Stretch");
    mini.entries.set("evening", { id: "evening", action: "habits.remind.v1", enabled: true, tzOffsetMinutes: 0, spec: { kind: "daily", at: "20:00" } });
    expect(await fire({ remind: false })).toEqual({ sent: false });
    expect([mini.told.length, mini.entries.size]).toEqual([0, 0]);
    expect(await fire()).toEqual({ sent: true });
    expect(mini.told[0]?.text).toBe("1 habit left today");
  });
  it("does not say last evening's words the next morning, and still comes late the same evening", async () => {
    await act("add", "Read");
    at(25, 8); expect(await fire()).toEqual({ sent: false });
    at(25, 23); expect(await fire()).toEqual({ sent: true });
  });
  it("answers nobody but Habits", async () => {
    await act("add", "Read");
    for (const actor of [{ kind: "user" as const }, { kind: "app" as const, appId: "dev.mini.agent" }]) await expect(fire(undefined, { actor })).rejects.toThrow("Only the reminder itself does this");
    expect(mini.told).toEqual([]);
  });
});

describe("its place in the schedule", () => {
  const keep = (s: Record<string, unknown>) => keepReminder(host.ctx.cap, readReminder(s));
  it("is set when it is turned on, moved with the time, and taken away", async () => {
    await keep({ remind: true, remindAt: "07:30" });
    expect(mini.entries.get("evening")).toMatchObject({ action: "habits.remind.v1", spec: { at: "07:30" } });
    await keep({ remind: true, remindAt: "07:30" });
    expect(mini.sets).toBe(1);
    await keep({ remind: true, remindAt: "08:00" });
    expect(mini.entries.get("evening")?.spec.at).toBe("08:00");
    await keep({ remind: false, remindAt: "08:00" }); await keep({});
    expect(mini.entries.size).toBe(0);
  });
  it("is set again after a clock change, by the view or by the reminder itself", async () => {
    const offset = vi.spyOn(Date.prototype, "getTimezoneOffset").mockReturnValue(-60);
    await keep({ remind: true });
    expect(mini.entries.get("evening")?.tzOffsetMinutes).toBe(60);
    offset.mockReturnValue(-120);
    await act("add", "Read");
    at(24, 19); await fire(); // the old entry fires an hour early
    expect(mini.entries.get("evening")?.tzOffsetMinutes).toBe(120);
    expect(mini.told).toEqual([]);
  });
  it("reads a time that is none as eight in the evening", () => {
    expect([undefined, "9", "25:00", 9].map((remindAt) => readReminder({ remind: true, remindAt }).at)).toEqual(Array(4).fill("20:00"));
    expect(readReminder({ remind: "yes" }).on).toBe(false);
  });
  it("rings at its time on the very day the clocks change", async () => {
    const zone = process.env.TZ;
    process.env.TZ = "America/New_York";
    try {
      await act("add", "Read");
      const seen: string[] = [], ring = async () => { if ((await fire()).sent) seen.push(`${new Date().getDate()} at ${new Date().getHours()}`); };
      for (const [y, m, d] of [[2027, 2, 13], [2027, 10, 6]] as const) {
        host.clock.set(new Date(y, m, d, 20)); await ring(); // the Saturday before
        for (let i = 0; i < 2 && new Date().getDate() <= d + 1; i++) {
          // When the host rings next, by the fixed distance it was given.
          const now = Date.now(), off = (mini.entries.get("evening")?.tzOffsetMinutes ?? 0) * 60_000, first = Math.floor((now + off) / 86_400_000) * 86_400_000 + 20 * 3_600_000 - off;
          host.clock.set(new Date(first > now ? first : first + 86_400_000));
          if (new Date().getDate() <= d + 1) await ring();
        }
      }
      expect(seen).toEqual(["13 at 20", "14 at 20", "6 at 20", "7 at 20"]);
    } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
  });
});
