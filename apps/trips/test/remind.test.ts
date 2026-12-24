import { createTestHost, type TestCaller } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { keepReminder, readReminder } from "../src/remind";
import worker from "../src/worker";
import { fakeSchedule } from "./schedule";

const SELF = { kind: "app" as const, appId: "dev.mini.trips" };
let host: ReturnType<typeof createTestHost>, restore: () => void, mini: ReturnType<typeof fakeSchedule>;
beforeEach(() => { mini = fakeSchedule(); host = createTestHost({ manifest, now: new Date(2027, 4, 13, 9), caps: mini.caps }); restore = host.clock.install(); });
afterEach(() => { restore(); vi.restoreAllMocks(); });

const fire = (settings: Record<string, unknown> = { remind: true, remindAt: "09:00" }, caller: TestCaller = { actor: SELF }) => host.run<{ sent: boolean }>(worker, "trips.remind.v1", {}, { ...caller, settings });
const add = async (name: string, from: string, to: string) => (await host.run<{ trip: { id: string } }>(worker, "trips.add.v1", { name, from, to })).trip.id;
const into = (trip: string, action: string, x: object) => { host.clock.advance(1); return host.run(worker, `trips.${action}.v1`, { trip, ...x }); };
const at = (day: number, hour: number, minute = 0) => host.clock.set(new Date(2027, 4, day, hour, minute));

describe("the morning reminder", () => {
  it("says the day before what is not packed yet, once, and opens Trips", async () => {
    const id = await add("Tuscany", "2027-05-14", "2027-05-16");
    await into(id, "packing.add", { items: ["Passport", "Socks", "Charger"] }); await into(id, "packing.tick", { item: "Socks" });
    expect(await fire()).toEqual({ sent: true });
    expect(mini.told).toEqual([{ text: "Your trip starts tomorrow, 2 things are not packed yet", action: "Open", view: { viewId: "main" }, deliver: true }]);
    at(13, 18); expect(await fire({ remind: true, remindAt: "18:00" })).toEqual({ sent: false });
  });
  it("says the day before what is not booked yet too", async () => {
    const id = await add("Tuscany", "2027-05-14", "2027-05-16");
    await into(id, "packing.add", { items: ["Passport", "Socks"] });
    await into(id, "booking.add", { title: "Hotel in Pisa", bookedBy: "" }); await into(id, "booking.add", { title: "Hotel Giotto" });
    await fire();
    expect(mini.told.map((t) => t.text)).toEqual(["Your trip starts tomorrow, 2 things are not packed yet and 1 thing is not booked yet"]);
  });
  it("says the day before what is not done yet too", async () => {
    const id = await add("Tuscany", "2027-05-14", "2027-05-16");
    for (const text of ["Get a visa", "Change money", "Tell the neighbour"]) await into(id, "todo.add", { text });
    await into(id, "todo.update", { item: "visa", done: true });
    await fire();
    expect(mini.told.map((t) => t.text)).toEqual(["Your trip starts tomorrow, 2 things are not done yet"]);
  });
  it("says on the days of the trip how much is planned, and nothing on an empty one or any other day", async () => {
    const id = await add("Tuscany", "2027-05-14", "2027-05-16");
    await into(id, "plan.add", { text: "10:00 Uffizi", day: "2027-05-15" }); await into(id, "plan.add", { text: "Dinner", day: "2027-05-15" });
    await into(id, "booking.add", { title: "Hotel Giotto", type: "stay", from: "2027-05-14", to: "2027-05-15" });
    at(12, 9); expect(await fire()).toEqual({ sent: false });
    at(14, 9); await fire(); at(15, 9); await fire(); at(16, 9); await fire(); at(17, 9); await fire();
    expect(mini.told.map((t) => t.text)).toEqual(["1 thing on your trip's plan today", "3 things on your trip's plan today"]);
  });
  it("says the day before and on the day that something is due, once more the day after, and then no more", async () => {
    const id = await add("Tuscany", "2027-05-28", "2027-05-30");
    await into(id, "todo.add", { text: "Get a visa", day: "2027-05-15" });
    for (const day of [13, 14, 15, 16, 17, 18]) { at(day, 9); await fire(); at(day, 10); expect(await fire()).toEqual({ sent: false }); }
    expect(mini.told.map((t) => t.text)).toEqual(["1 thing to do before you go is due tomorrow", "1 thing to do before you go is due today", "1 thing to do before you go was due yesterday"]);
  });
  it("says nothing of what is done, of a trip that is on, over or deleted, or without a day", async () => {
    const id = await add("Tuscany", "2027-05-28", "2027-05-30"), on = await add("Pisa", "2027-05-12", "2027-05-20"), over = await add("Rome", "2027-05-01", "2027-05-12"), gone = await add("Bari", "2027-06-01", "2027-06-02");
    for (const trip of [id, on, over, gone]) await into(trip, "todo.add", { text: "Get a visa", day: "2027-05-13" });
    await into(id, "todo.update", { item: "visa", done: true }); await into(id, "todo.add", { text: "Change money" });
    await into(gone, "delete", {});
    expect(await fire()).toEqual({ sent: false });
  });
  it("is one notice for all trips, also one without dates, beside what it says already", async () => {
    const id = await add("Tuscany", "2027-05-14", "2027-05-16"), now = await add("Pisa", "2027-05-12", "2027-05-13"), open = (await host.run<{ trip: { id: string } }>(worker, "trips.add.v1", { name: "Japan" })).trip.id;
    await into(now, "plan.add", { text: "Dinner", day: "2027-05-13" });
    await into(id, "todo.add", { text: "Get a visa", day: "2027-05-13" }); await into(open, "todo.add", { text: "Renew my passport", day: "2027-05-12" });
    await fire();
    expect(mini.told.map((t) => t.text)).toEqual(["1 thing on your trip's plan today. Your trip starts tomorrow, 1 thing is not done yet. 1 thing to do before you go was due yesterday. 1 more is due today"]);
  });
  it("sends nothing without a trip or when it is off, and waits for its own time after a missed run", async () => {
    expect(await fire()).toEqual({ sent: false });
    await add("Tuscany", "2027-05-14", "2027-05-16");
    expect(await fire({ remind: false })).toEqual({ sent: false });
    at(13, 2); expect(await fire()).toEqual({ sent: false });
    at(13, 14); expect(await fire()).toEqual({ sent: true });
    expect(mini.told.map((t) => t.text)).toEqual(["Your trip starts tomorrow"]);
  });
  it("answers nobody but Trips", async () => {
    for (const actor of [{ kind: "user" as const }, { kind: "app" as const, appId: "dev.mini.agent" }]) await expect(fire(undefined, { actor })).rejects.toThrow("Only the reminder itself does this");
  });
});

describe("its place in the schedule", () => {
  const keep = (s: Record<string, unknown>) => keepReminder(host.ctx.cap, readReminder(s));
  it("is set when it is turned on, moved with the time, and taken away", async () => {
    await keep({ remind: true, remindAt: "07:30" });
    expect(mini.entries.get("morning")).toMatchObject({ action: "trips.remind.v1", spec: { at: "07:30" } });
    await keep({ remind: true, remindAt: "07:30" });
    expect(mini.sets).toBe(1);
    await keep({ remind: true, remindAt: "08:00" });
    expect(mini.entries.get("morning")?.spec.at).toBe("08:00");
    await keep({ remind: false, remindAt: "08:00" }); await keep({});
    expect(mini.entries.size).toBe(0);
  });
  it("rings at its time on the very day the clocks change", async () => {
    const zone = process.env.TZ;
    process.env.TZ = "America/New_York";
    try {
      await add("Tuscany", "2027-03-15", "2027-03-16"); await add("Pisa", "2027-11-08", "2027-11-09");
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
  it("is set again after a clock change, by the view or by the reminder itself", async () => {
    const offset = vi.spyOn(Date.prototype, "getTimezoneOffset").mockReturnValue(-60);
    await keep({ remind: true });
    expect(mini.entries.get("morning")?.tzOffsetMinutes).toBe(60);
    offset.mockReturnValue(-120);
    await add("Tuscany", "2027-05-14", "2027-05-16");
    at(13, 8); await fire(); // the old entry fires an hour early
    expect(mini.entries.get("morning")?.tzOffsetMinutes).toBe(120);
    expect(mini.told).toEqual([]);
  });
  it("reads a time that is none as nine o'clock", () => {
    expect([undefined, "9", "25:00", 9].map((remindAt) => readReminder({ remind: true, remindAt }).at)).toEqual(Array(4).fill("09:00"));
    expect(readReminder({ remind: "yes" }).on).toBe(false);
  });
});
