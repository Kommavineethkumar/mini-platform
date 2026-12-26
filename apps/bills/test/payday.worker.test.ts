// Saying when one is paid through the real actions: set, changed in part, taken back, refused, and what the calendar and widget make of it.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker, { type Actions } from "../src/worker";
import { misfit, type Schema } from "./schema";

let host: TestHost, restore: () => void;
beforeEach(async () => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install(); await run("bills.currency.set.v1", { currency: "INR" }); });
afterEach(() => restore());
async function run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"]) {
  const out = await host.run<Actions[K]["output"]>(worker, action, input);
  if (!action.includes("widget")) expect(misfit(out, (manifest.actions.find((a) => a.id === action)?.output ?? {}) as Schema), action).toBeNull();
  return out;
}
const add = (name: string, amount: number, next: string, x: object = {}) => run("bills.add.v1", { name, amount, howOften: "1 month", next, ...x });
const undo = (u: { action: string; input: Record<string, unknown> } | null) => run(u?.action as "bills.payday.set.v1", u?.input as never);

it("says nothing of it until it is set", async () => {
  await add("Music", 119, "2026-12-27");
  expect(await run("bills.payday.v1", {})).toMatchObject({ set: false });
  expect(await run("bills.payments.v1", { from: "2026-12-01", to: "2026-12-31", byDueDay: true })).not.toHaveProperty("paydays");
  expect(JSON.stringify(await run("bills.widget.upcoming.v1", {}))).not.toContain("payday");
});

it("is set, changed in part and forgotten, each with a way back", async () => {
  await add("Rent", 20000, "2026-12-20", { payMyself: true }); await add("Music", 119, "2026-12-27");
  const set = await run("bills.payday.set.v1", { every: "month", day: 1, workingDayBefore: true });
  expect(set).toMatchObject({ set: true, next: "2027-01-01", message: "You are paid on the 1st of every month, or the working day before, next on Friday 1 January." });
  const r = await run("bills.payday.v1", {});
  expect(r.summary).toContain("₹20,119 in 2 bills before you are paid on Friday 1 January. ₹20,000 of it is late.");
  const aside = await run("bills.payday.set.v1", { setAside: 25000 });
  expect((await run("bills.payday.v1", {})).paid).toEqual({ every: "month", day: 1, workingDayBefore: true, weekend: [6, 7], setAside: 25000 });
  expect((await run("bills.payday.set.v1", { setAside: 25000 })).undo).toBeNull();
  await undo(aside.undo);
  expect((await run("bills.payday.v1", {})).paid).not.toHaveProperty("setAside");
  const gone = await run("bills.payday.set.v1", { remove: true });
  expect(host.kv.has("payday")).toBe(false);
  await undo(gone.undo);
  expect((await run("bills.payday.v1", {})).howOften).toBe("On the 1st of every month, or the working day before");
});

it("does not take back over a later change, and refuses what it can not keep", async () => {
  const set = await run("bills.payday.set.v1", { every: "month", day: 1 });
  await run("bills.payday.set.v1", { day: 5 });
  await expect(undo(set.undo)).rejects.toMatchObject({ code: "conflict" });
  await expect(run("bills.payday.set.v1", { every: "week" })).rejects.toMatchObject({ code: "invalid_input" });
  await expect(run("bills.payday.set.v1", { setAside: -5 })).rejects.toThrow("above 0");
  expect((await run("bills.payday.v1", {})).paid?.day).toBe(5);
});

it("leaves one it can not read as it is, and the bills go on without it", async () => {
  host.kv.set("payday", { v: 2, monthly: [1] });
  await expect(run("bills.payday.set.v1", { every: "month", day: 1 })).rejects.toThrow("When you are paid could not be read");
  await expect(run("bills.payday.v1", {})).rejects.toMatchObject({ code: "conflict" });
  expect(host.kv.get("payday")).toEqual({ v: 2, monthly: [1] });
  await add("Music", 119, "2026-12-27");
  expect(await run("bills.payments.v1", { from: "2026-12-01", to: "2026-12-31", byDueDay: true })).toMatchObject({ payments: [{ name: "Music" }] });
  expect(await run("bills.widget.upcoming.v1", {})).toMatchObject({ footer: { text: "₹119 still to come in December" } });
});

it("marks the paydays from the last one on, and the widget says what is due before the next", async () => {
  await add("Music", 119, "2026-12-27");
  await run("bills.payday.set.v1", { every: "2 weeks", from: "2027-01-08" });
  expect((await run("bills.payments.v1", { from: "2026-12-01", to: "2027-01-31", byDueDay: true })).paydays).toEqual(["2026-12-11", "2026-12-25", "2027-01-08", "2027-01-22"]);
  expect((await run("bills.payments.v1", { from: "2026-11-01", to: "2026-11-30", byDueDay: true })).paydays).toEqual([]);
  expect(await run("bills.widget.upcoming.v1", {})).toMatchObject({ footer: { text: "Nothing more to pay before payday on 25 Dec" } });
});
