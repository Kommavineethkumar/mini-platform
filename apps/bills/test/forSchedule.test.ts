import { ownActs, parseDatesList } from "@mini/sdk/dates";
import { createTestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker, { type Actions } from "../src/worker";

const SCHEDULE = { actor: { kind: "app" as const, appId: "dev.mini.schedule" } };
let host: ReturnType<typeof createTestHost>, restore: () => void;
// Thursday 24 December 2026.
beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install(); });
afterEach(() => restore());
const run = async <K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> => { host.clock.advance(1); return await host.run(worker, action, input) as Awaited<Actions[K]["output"]>; };

const dates = async (from: string, to: string, who: object = SCHEDULE) => {
  const out = await host.run(worker, "bills.dates.list.v1", { from, to }, who) as Actions["bills.dates.list.v1"]["output"];
  // What Schedule reads is all of it: nothing was dropped or cut at the boundary.
  expect(parseDatesList(out)).toEqual(out);
  return out.dates;
};
it("answers only Schedule and the person", async () => {
  for (const who of [{ actor: { kind: "app", appId: "dev.mini.notes" } }, { actor: { kind: "agent", appId: "dev.mini.agent", runId: "r1" } }, { ...SCHEDULE, task: "run_1" }]) await expect(dates("2026-12-01", "2026-12-31", who)).rejects.toThrow("only for the person and their Schedule");
  await expect(dates("2026-12-31", "2026-12-01")).rejects.toThrow("Give from and to");
  expect(manifest.provides).toContainEqual({ id: "dates.items", version: "1.0.0" });
});
it("gives each payment ahead by name, never an amount, and what is late as something for today", async () => {
  await run("bills.currency.set.v1", { currency: "INR" });
  const rent = (await run("bills.add.v1", { name: "Rent", amount: 18_450, howOften: "1 month", next: "2027-01-01" })).bill.id;
  const water = (await run("bills.add.v1", { name: "Water", amount: 731, howOften: "2 months", next: "2026-12-20", payMyself: true })).bill.id;
  const out = await dates("2026-12-01", "2027-02-28");
  expect(out.filter((d) => d.title === "Rent").map((d) => [d.day, d.detail, d.open])).toEqual([["2027-01-01", "Paid by itself", { view: "main", params: { bill: rent } }], ["2027-02-01", "Paid by itself", { view: "main", params: { bill: rent } }]]);
  expect(out.filter((d) => d.title === "Water").map((d) => [d.day, d.detail])).toEqual([["2026-12-24", "To pay, was due 20 Dec"], ["2027-02-20", "To pay"]]);
  expect(JSON.stringify(out)).not.toMatch(/18|731|₹/);
  await run("bills.paid.v1", { id: water });
  expect((await dates("2026-12-01", "2027-01-31")).map((d) => d.title)).toEqual(["Rent"]);
});
it("gives the last day to cancel, until the person keeps it", async () => {
  await run("bills.currency.set.v1", { currency: "INR" });
  const { bill } = await run("bills.add.v1", { name: "Film club", amount: 499, howOften: "1 month", next: "2027-01-10", cancelDaysBefore: 5 });
  const last = async () => (await dates("2026-12-24", "2027-01-31")).filter((d) => d.title.startsWith("Last day"));
  expect(await last()).toEqual([expect.objectContaining({ title: "Last day to cancel Film club", day: "2027-01-05", detail: "Before the payment of 10 Jan" })]);
  await run("bills.keep.v1", { id: bill.id });
  expect(await last()).toEqual([]);
});
it("is marked paid by Schedule when it is due or near and its amount is known, and taken back", async () => {
  await run("bills.currency.set.v1", { currency: "INR" });
  await run("bills.add.v1", { name: "Water", amount: 731, howOften: "1 month", next: "2026-12-20", payMyself: true });
  await run("bills.add.v1", { name: "Power", amount: 900, howOften: "1 month", next: "2026-12-26", payMyself: true, changesEachTime: true });
  await run("bills.add.v1", { name: "Rent", amount: 1, howOften: "1 month", next: "2026-12-26" });
  const all = () => dates("2026-12-01", "2027-01-31"), before = await all(), ready = before.filter((d) => d.done);
  // Not the one weeks away, not one whose amount has to be typed, not one that is paid by itself.
  expect(ready.map((d) => [d.title, d.day])).toEqual([["Water", "2026-12-24"]]);
  const done = ready[0]?.done, { action, input } = done && "action" in done ? done : { action: "", input: undefined };
  expect(ownActs(manifest.actions.map((a) => ({ ...a, appId: manifest.id })), manifest.id).has(action)).toBe(true);
  const { undo } = await host.run<{ undo: { action: string; input: unknown } }>(worker, action, input, SCHEDULE);
  expect((await all()).filter((d) => d.title === "Water").map((d) => d.day)).toEqual(["2027-01-20"]);
  await host.run(worker, undo.action, undo.input, SCHEDULE);
  expect(await all()).toEqual(before);
});
