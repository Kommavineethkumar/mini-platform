import { createTestHost, type TestCaller } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { keepReminder, readReminder } from "../src/remind";
import worker from "../src/worker";
import { spendingBeside } from "./neighbour";
import { fakeSchedule } from "./schedule";

const SELF = { kind: "app" as const, appId: "dev.mini.bills" };
let host: ReturnType<typeof createTestHost>, restore: () => void, mini: ReturnType<typeof fakeSchedule>, spending: ReturnType<typeof spendingBeside>;
beforeEach(async () => {
  mini = fakeSchedule(); spending = spendingBeside();
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 9), caps: mini.caps, actions: spending.actions }); restore = host.clock.install();
  await host.run(worker, "bills.currency.set.v1", { currency: "INR" });
});
afterEach(() => { restore(); vi.restoreAllMocks(); });

const fire = (settings: Record<string, unknown> = { remind: true, remindAt: "09:00" }, caller: TestCaller = { actor: SELF }) => host.run<{ sent: boolean }>(worker, "bills.remind.v1", {}, { ...caller, settings });
const add = (name: string, next: string, x: Record<string, unknown> = {}) => host.run(worker, "bills.add.v1", { name, amount: 499, howOften: "1 month", next, ...x });
const at = (day: number, hour: number, minute = 0) => host.clock.set(new Date(2026, 11, day, hour, minute));

describe("the morning reminder", () => {
  it("says how many are to pay, once a day, and opens Bills", async () => {
    await add("Rent", "2026-12-20", { payMyself: true }); await add("Water", "2026-12-24", { payMyself: true }); await add("Music", "2026-12-24");
    expect(await fire()).toEqual({ sent: true });
    expect(mini.told).toEqual([{ text: "2 bills to pay", action: "Open", view: { viewId: "main" }, deliver: true }]);
    at(24, 9, 1); expect(await fire()).toEqual({ sent: false });
    await host.run(worker, "bills.paid.v1", { name: "Rent" });
    at(25, 9); expect(await fire()).toEqual({ sent: true });
    expect(mini.told[1]?.text).toBe("1 bill to pay");
  });
  it.each([
    [[["Video", "2026-12-27", { freeTrial: true }]], "1 free trial ends soon"],
    [[["Video", "2026-12-29", { freeTrial: true }]], undefined],
    [[["Gym", "2027-01-05", { cancelDaysBefore: 9 }], ["Club", "2027-01-20", { cancelDaysBefore: 9 }]], "1 bill to keep or cancel soon"],
    [[["Rent", "2026-12-24", { payMyself: true }], ["Gym", "2026-12-31", { cancelDaysBefore: 7 }], ["Video", "2026-12-26", { freeTrial: true }], ["News", "2026-12-25", { freeTrial: true }]], "1 bill to pay, 2 free trials end soon and 1 to keep or cancel soon"],
    [[["Music", "2026-12-24", {}], ["Rent", "2026-12-25", { payMyself: true }]], undefined],
  ] as const)("has one short sentence without names or amounts: %j", async (list, text) => {
    for (const [name, next, x] of list) await add(name, next, x);
    await fire();
    expect(mini.told.map((t) => t.text)).toEqual(text ? [text] : []);
  });
  it("leaves out what the person decided to keep", async () => {
    await add("Gym", "2026-12-31", { cancelDaysBefore: 7 });
    await host.run(worker, "bills.keep.v1", { name: "Gym" });
    expect(await fire()).toEqual({ sent: false });
  });
  it("sends nothing when it is off, and answers nobody but Bills", async () => {
    await add("Rent", "2026-12-20", { payMyself: true });
    expect(await fire({ remind: false })).toEqual({ sent: false });
    for (const actor of [{ kind: "user" as const }, { kind: "app" as const, appId: "dev.mini.agent" }]) await expect(fire(undefined, { actor })).rejects.toThrow("Only the reminder itself does this");
    expect(mini.told).toEqual([]);
  });
  describe("of the team's subscriptions", () => {
    const AT = "collab/v1/t/w:acc/org/ws/subscriptions", asha = { id: "u1", name: "Asha" }, ben = { id: "u2", name: "Ben" };
    const sub = (id: string, x: object) => host.kv.set(`${AT}/e/s:${id}`, { value: { kind: "sub", name: "Figma", amount: 9900, currency: "EUR", every: 1, unit: "year", start: "2025-12-28", cancelDays: 2, owner: ben, ...x }, seq: 1, by: "u1", at: 1 });
    const said = async () => { await fire(); return mini.told.map((t) => t.text); };
    beforeEach(() => { host.kv.set("me:w:acc/org/ws", { v: 1, id: "u2", on: "2026-12-20" }); host.kv.set(`${AT}/meta`, { head: 1 }); });
    it("says how many I look after wait for a decision soon", async () => {
      sub("1", {}); sub("2", { start: "2026-01-15" }); sub("3", { owner: asha }); sub("4", { plan: { say: "keep", for: "2026-12-28", name: "Ben" } }); sub("5", { over: "2026-12-01" });
      sub("6", { plan: { say: "cancel", for: "2026-12-28", name: "Asha" } });
      sub("7", { start: "2025-12-20", plan: { say: "cancel", for: "2026-12-20", name: "Asha" } });
      expect(await said()).toEqual(["2 team subscriptions to keep or cancel soon"]);
    });
    it("says it after my own bills, and one that is both only once", async () => {
      await add("Rent", "2026-12-24", { payMyself: true }); await add("Gym", "2026-12-31", { cancelDaysBefore: 7 });
      const gym = (await host.run<{ bills: { id: string; name: string }[] }>(worker, "bills.list.v1", {})).bills.find((b) => b.name === "Gym")?.id ?? "";
      sub(gym, {}); sub("1", {});
      expect(await said()).toEqual(["1 bill to pay, 1 to keep or cancel soon and 1 team subscription to keep or cancel soon"]);
    });
    it("says nothing of a list I may no longer see", async () => {
      sub("1", {}); host.kv.set(`${AT}/access-removed`, true);
      expect(await said()).toEqual([]);
    });
  });
  it("writes what is due into Spending on the way, and still speaks when Spending does not answer", async () => {
    await add("Music", "2026-12-24", { intoSpending: true }); await add("Rent", "2026-12-20", { payMyself: true });
    spending.app.failAfter = 0;
    expect(await fire()).toEqual({ sent: true });
    expect(await spending.rows()).toEqual([]);
    spending.app.failAfter = Infinity;
    at(25, 9); await fire(); at(26, 9); await fire();
    expect(await spending.rows()).toEqual(["2026-12-24 Music 499 Bills"]);
  });
});

describe("its place in the schedule", () => {
  const keep = (s: Record<string, unknown>) => keepReminder(host.ctx.cap, readReminder(s));
  it("is set when it is turned on, moved with the time, and taken away", async () => {
    await keep({ remind: true, remindAt: "07:30" });
    expect(mini.entries.get("morning")).toMatchObject({ action: "bills.remind.v1", spec: { at: "07:30" } });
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
    at(24, 8); await fire(); // the old entry fires an hour early
    expect(mini.entries.get("morning")?.tzOffsetMinutes).toBe(120);
    expect(mini.told).toEqual([]);
  });
  it("reads a time that is none as nine o'clock", () => {
    expect([undefined, "9", "25:00", 9].map((remindAt) => readReminder({ remind: true, remindAt }).at)).toEqual(Array(4).fill("09:00"));
    expect(readReminder({ remind: "yes" }).on).toBe(false);
  });
  it("rings at its time on the very day the clocks change", async () => {
    const zone = process.env.TZ;
    process.env.TZ = "America/New_York";
    try {
      await add("Rent", "2027-03-13", { payMyself: true });
      const seen: string[] = [], ring = async () => { if ((await fire()).sent) seen.push(`${new Date().getDate()} at ${new Date().getHours()}`); };
      for (const [y, m, d] of [[2027, 2, 13], [2027, 10, 6]] as const) {
        host.clock.set(new Date(y, m, d, 9)); await ring(); // the Saturday before
        for (let i = 0; i < 2 && new Date().getDate() <= d + 1; i++) {
          // When the host rings next, by the fixed distance it was given.
          const now = Date.now(), off = (mini.entries.get("morning")?.tzOffsetMinutes ?? 0) * 60_000, first = Math.floor((now + off) / 86_400_000) * 86_400_000 + 9 * 3_600_000 - off;
          host.clock.set(new Date(first > now ? first : first + 86_400_000));
          if (new Date().getDate() <= d + 1) await ring();
        }
      }
      expect(seen).toEqual(["13 at 9", "14 at 9", "6 at 9", "7 at 9"]);
    } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
  });
});
