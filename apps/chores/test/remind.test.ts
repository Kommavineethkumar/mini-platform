import { createTestHost, type TestCaller } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { keepReminder, readReminder } from "../src/remind";
import worker from "../src/worker";
import { fakeSchedule } from "./schedule";

const SELF = { kind: "app" as const, appId: "dev.mini.chores" };
let host: ReturnType<typeof createTestHost>, restore: () => void, mini: ReturnType<typeof fakeSchedule>;
beforeEach(() => { mini = fakeSchedule(); host = createTestHost({ manifest, now: new Date(2026, 11, 24, 9), caps: mini.caps }); restore = host.clock.install(); });
afterEach(() => { restore(); vi.restoreAllMocks(); });

const fire = (settings: Record<string, unknown> = { remind: true, remindAt: "09:00" }, caller: TestCaller = { actor: SELF }) => host.run<{ sent: boolean }>(worker, "chores.remind.v1", {}, { ...caller, settings });
const add = (name: string, lastDone = "unknown") => host.run(worker, "chores.add.v1", { name, rhythm: "1 month", lastDone });
const at = (day: number, hour: number, minute = 0) => host.clock.set(new Date(2026, 11, day, hour, minute));

describe("the morning reminder", () => {
  it("says how many are due, once a day, and opens Chores", async () => {
    await add("Wash the car"); await add("Check the oil"); await add("Descale the kettle", "today");
    expect(await fire()).toEqual({ sent: true });
    expect(mini.told).toEqual([{ text: "2 chores are due today", action: "Open", view: { viewId: "main" }, deliver: true }]);
    at(24, 9, 1); expect(await fire()).toEqual({ sent: false });
    at(24, 18); expect(await fire({ remind: true, remindAt: "18:00" })).toEqual({ sent: false });
    await host.run(worker, "chores.done.v1", { name: "Wash the car" });
    at(25, 9); expect(await fire()).toEqual({ sent: true });
    expect(mini.told[1]?.text).toBe("1 chore is due today");
  });
  it("sends nothing when nothing is due, or when it is off", async () => {
    await fire(); await add("Descale the kettle", "today"); await fire();
    await add("Wash the car");
    mini.entries.set("morning", { id: "morning", action: "chores.remind.v1", enabled: true, tzOffsetMinutes: 0, spec: { kind: "daily", at: "09:00" } });
    expect(await fire({ remind: false })).toEqual({ sent: false });
    expect(mini.told).toEqual([]);
    expect(mini.entries.size).toBe(0);
  });
  it("waits for its own time when a missed run is caught up in the small hours", async () => {
    await add("Wash the car");
    at(25, 2); expect(await fire()).toEqual({ sent: false });
    at(25, 9); expect(await fire()).toEqual({ sent: true });
    at(26, 14); expect(await fire()).toEqual({ sent: true });
  });
  describe("of the shared chores", () => {
    const AT = "collab/v1/t/w:acc/org/ws/chores";
    let seq = 0;
    const put = (id: string, by: string, value: object) => host.kv.set(`${AT}/e/${id}`, { value, seq: ++seq, by, at: seq });
    const chore = (id: string, log: string[], x: object = {}) => put(`c:${id}`, "u1", { v: 1, name: `Chore ${id}`, every: 1, unit: "week", log, ...x });
    const joins = (id: string, who: string, name: string) => put(`t:${id}:${who}`, who, { name, since: ++seq });
    const said = async () => { await fire(); return mini.told.map((t) => t.text); };
    beforeEach(() => { host.kv.set("me:w:acc/org/ws", { v: 1, id: "u2", on: "2026-12-20" }); host.kv.set(`${AT}/meta`, { head: 1 }); });
    it("says how many wait for me, and opens the shared list when that is all there is", async () => {
      for (const id of ["mine1", "mine2", "mine3"]) { chore(id, ["2026-12-10"]); joins(id, "u2", "Ben"); }
      chore("mine4", ["2026-12-23"]); joins("mine4", "u2", "Ben"); // not due
      chore("asha1", ["2026-12-10"]); joins("asha1", "u1", "Asha"); joins("asha1", "u2", "Ben");
      chore("free1", ["2026-12-10"]); // nobody takes turns on it
      chore("gone1", ["2026-12-10"], { gone: "2026-12-20" }); joins("gone1", "u2", "Ben");
      expect(await said()).toEqual(["It is your turn on 3 shared chores due today"]);
      expect(mini.told[0]).toMatchObject({ view: { viewId: "main", params: { side: "shared" } } });
    });
    it("says it after my own", async () => {
      await add("Wash the car"); chore("mine1", ["2026-12-10"]); joins("mine1", "u2", "Ben");
      expect(await said()).toEqual(["1 chore is due today, and it is your turn on 1 shared chore"]);
      expect(mini.told[0]).toMatchObject({ view: { viewId: "main" } });
      expect(JSON.stringify(mini.told[0])).not.toContain("side");
    });
    it("says nothing of them while I am away, once I left, or when nobody opened them here for a month", async () => {
      chore("mine1", ["2026-12-10"]); joins("mine1", "u2", "Ben"); joins("mine1", "u1", "Asha");
      put("a:u2", "u2", { name: "Ben", times: [{ from: "2026-12-24", until: "2026-12-25" }] });
      expect(await said()).toEqual([]);
      host.kv.set(`${AT}/access-removed`, true); at(25, 9);
      expect(await said()).toEqual([]);
      host.kv.delete(`${AT}/access-removed`); host.kv.set("me:w:acc/org/ws", { v: 1, id: "u2", on: "2026-11-20" }); at(26, 9);
      expect(await said()).toEqual([]);
      host.kv.set("me:w:acc/org/ws", { v: 1, id: "u2", on: "2026-12-24" }); at(27, 9);
      expect(await said()).toEqual(["It is your turn on 1 shared chore due today"]);
    });
  });
  it("answers nobody but Chores", async () => {
    await add("Wash the car");
    for (const actor of [{ kind: "user" as const }, { kind: "app" as const, appId: "dev.mini.agent" }]) await expect(fire(undefined, { actor })).rejects.toThrow("Only the reminder itself does this");
    expect(mini.told).toEqual([]);
  });
});

describe("its place in the schedule", () => {
  const keep = (s: Record<string, unknown>) => keepReminder(host.ctx.cap, readReminder(s));
  it("is set when it is turned on, moved with the time, and taken away", async () => {
    await keep({ remind: true, remindAt: "07:30" });
    expect(mini.entries.get("morning")).toMatchObject({ action: "chores.remind.v1", spec: { at: "07:30" } });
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
      await add("Wash the car");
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
