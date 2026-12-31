// "Tell me ahead": the morning reminder says once that a payment is coming.
import { createTestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { spendingBeside } from "./neighbour";
import { fakeSchedule } from "./schedule";

const SELF = { kind: "app" as const, appId: "dev.mini.bills" };
let host: ReturnType<typeof createTestHost>, restore: () => void, mini: ReturnType<typeof fakeSchedule>;
const start = async () => {
  mini = fakeSchedule(); host = createTestHost({ manifest, now: new Date(2026, 11, 24, 9), caps: mini.caps, actions: spendingBeside().actions }); restore = host.clock.install();
  await host.run(worker, "bills.currency.set.v1", { currency: "INR" });
};
beforeEach(start);
afterEach(() => restore());
type One = { bill: { id: string; tellAhead?: number; toldAhead?: number }; undo: { action: string; input: Record<string, unknown> } };
const run = <T = One>(action: string, input: unknown) => host.run<T>(worker, action, input);
const add = (name: string, howOften: string, next: string, x: Record<string, unknown> = {}) => run("bills.add.v1", { name, amount: 499, howOften, next, ...x });
/** What each of these mornings says. */
async function mornings(from: number, to: number): Promise<(string | null)[]> {
  const out: (string | null)[] = [];
  for (let d = from; d <= to; d++) {
    host.clock.set(new Date(2026, 11, d, 9));
    const before = mini.told.length;
    await host.run(worker, "bills.remind.v1", {}, { actor: SELF, settings: { remind: true, remindAt: "09:00" } });
    out.push(mini.told.length > before ? mini.told[mini.told.length - 1]?.text ?? "" : null);
  }
  return out;
}

describe("without a choice", () => {
  it("tells a yearly bill that pays itself a week ahead, once, and opens it", async () => {
    const { bill } = await add("Insurance", "1 year", "2027-01-02");
    expect(bill).toMatchObject({ toldAhead: 7 });
    expect(bill).not.toHaveProperty("tellAhead");
    expect(await mornings(24, 34)).toEqual([null, null, "1 payment coming up", ...Array(8).fill(null)]);
    expect(mini.told[0]).toMatchObject({ view: { params: { bill: bill.id } } });
    // The next one is told again, in its own week.
    expect(await mornings(24 + 365, 26 + 365)).toEqual([null, null, "1 payment coming up"]);
  });
  it("still tells it when Mini was closed on that morning", async () => {
    await add("Insurance", "6 months", "2026-12-26");
    expect(await mornings(24, 26)).toEqual(["1 payment coming up", null, null]);
  });
  it("leaves alone what is told another way: often, by hand, with a last day to cancel, on trial, or once", async () => {
    await add("Music", "1 month", "2026-12-28"); await add("Tax", "1 year", "2026-12-28", { payMyself: true }); await add("Water", "3 months", "2026-12-28"); await add("Fee", "once", "2026-12-28");
    await add("Gym", "1 year", "2026-12-28", { cancelDaysBefore: 1 }); await add("Video", "1 year", "2026-12-28", { freeTrial: true });
const all = await mornings(24, 28);
    expect(all.filter(Boolean)).toHaveLength(5);
    for (const said of all) expect(said).not.toContain("coming up");
  });
});

describe("a choice", () => {
  it("is told that many days ahead, also for a monthly one, and 0 is never", async () => {
    expect((await add("Rent", "1 month", "2026-12-28", { tellAhead: 3 })).bill).toMatchObject({ tellAhead: 3, toldAhead: 3 });
    expect((await add("Insurance", "1 year", "2026-12-28", { tellAhead: 0 })).bill).not.toHaveProperty("toldAhead");
    expect(await mornings(24, 28)).toEqual([null, "1 payment coming up", null, null, null]);
  });
  it("joins what else the morning says, and does not say one bill twice", async () => {
    await add("Rent", "1 month", "2026-12-24", { payMyself: true }); await add("Phone", "1 month", "2026-12-31", { tellAhead: 7 });
    await add("Gym", "1 year", "2026-12-31", { cancelDaysBefore: 7, tellAhead: 14 });
    expect(await mornings(24, 25)).toEqual(["1 bill to pay, 1 to keep or cancel soon and 1 payment coming up", "1 bill to pay"]);
    expect(mini.told[0]).not.toHaveProperty("view.params");
  });
  it("waits while an earlier payment of the bill is still to pay, and comes once that is marked paid", async () => {
    const { bill: { id } } = await add("Rent", "1 month", "2026-12-20", { payMyself: true, tellAhead: 30 });
    expect(await mornings(24, 25)).toEqual(["1 bill to pay", "1 bill to pay"]);
    await run("bills.paid.v1", { id });
    expect(await mornings(26, 27)).toEqual(["1 payment coming up", null]);
  });
  it("is told beside a last day to cancel that is about the payment after it", async () => {
    await add("Gym", "1 month", "2026-12-26", { cancelDaysBefore: 30, tellAhead: 1 });
    expect((await mornings(25, 25))[0]).toBe("1 bill to keep or cancel soon and 1 payment coming up");
  });
  it("is changed, taken away for the usual, and put back by Undo", async () => {
    const { bill: { id } } = await add("Insurance", "1 year", "2027-02-01"), stored = () => host.kv.get(`bill:${id}`);
    expect(stored()).not.toHaveProperty("tell");
    const changed = await run("bills.update.v1", { id, tellAhead: 30 });
    expect(changed.bill).toMatchObject({ tellAhead: 30, toldAhead: 30 }); expect(stored()).toHaveProperty("tell", 30);
    await run(changed.undo.action, changed.undo.input);
    expect(stored()).not.toHaveProperty("tell");
    await run("bills.update.v1", { id, tellAhead: 1 });
    expect((await run("bills.update.v1", { id, tellAhead: null })).bill).toMatchObject({ toldAhead: 7 });
    for (const tellAhead of [-1, 91, 1.5, "7"]) await expect(run("bills.update.v1", { id, tellAhead })).rejects.toMatchObject({ code: "invalid_input", message: expect.stringContaining("tellAhead is from 0 to 90") });
  });
  it("goes into the file and comes back", async () => {
    await add("Insurance", "1 year", "2027-02-01", { tellAhead: 30 }); await add("Domain", "1 year", "2027-03-01", { tellAhead: 0 }); await add("Phone", "1 month", "2027-01-05");
    const { text } = await run<{ text: string }>("bills.export.v1", {}), list = async () => (await run<{ bills: { name: string; tellAhead?: number }[] }>("bills.list.v1", {})).bills.map((b) => [b.name, b.tellAhead]);
    const was = await list();
    restore(); await start();
    await run("bills.import.v1", { text });
    expect(await list()).toEqual(was);
    expect(was).toEqual([["Phone", undefined], ["Insurance", 30], ["Domain", 0]]);
  });
});

it("opens a bill kept until now as it was, and leaves it so", async () => {
  const stored = { v: 1, id: "old", name: "Hosting", kind: "Other", scale: 2, terms: [{ from: "2026-02-01", start: "2026-02-01", every: 1, unit: "year", amount: 49900 }], log: {}, cancelDays: 14, rev: 1 };
  host.kv.set("bill:old", structuredClone(stored));
  expect((await run("bills.bill.v1", { id: "old" })).bill).not.toHaveProperty("toldAhead");
  await run("bills.update.v1", { id: "old", note: "x" });
  expect(host.kv.get("bill:old")).toEqual({ ...stored, note: "x", rev: 2 });
});
