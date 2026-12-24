import { DATES_INTERFACE, type DateItem, findDatesProviders, parseDatesList } from "@mini/sdk/dates";
import { createTestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { mismatch } from "./schema";

const SCHEDULE = { actor: { kind: "app" as const, appId: "dev.mini.schedule" } };
let host: ReturnType<typeof createTestHost>, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 11, 20, 10) }); restore = host.clock.install(); });
afterEach(() => restore());
const run = <T = { group: { id: string }; entry: { id: string } }>(action: string, input: unknown = {}) => { host.clock.advance(1); return host.run<T>(worker, `sharedcosts.${action}.v1`, input); };
const dates = (from: string, to: string, who: object = SCHEDULE) => host.run<{ dates: DateItem[] }>(worker, "sharedcosts.dates.list.v1", { from, to }, who);
const flat = async (name = "Flat 12") => (await run("group.add", { name, people: ["Ana", "Ben"], currency: "INR" })).group.id;
const days = async (from: string, to: string) => (await dates(from, to)).dates.map((d) => `${d.day} ${d.title}`);

it("gives the days a monthly cost comes next, by its name and group, without an amount or a person", async () => {
  const group = await flat(), { entry } = await run("cost.add", { group, what: "Rent", amount: 48_000, date: "2026-12-05", paidBy: "Ana", note: "Ask Ben about the deposit", monthly: true });
  await run("cost.add", { group, what: "Dinner", amount: 900 });
  await run("payment.add", { group, to: "Ana", amount: 100 });
  const out = await dates("2027-01-01", "2027-02-28"), open = { view: "main", params: { group } };
  expect(out).toEqual({ icon: "users", dates: [
    { id: `${entry.id}-202701`, title: "Rent, Flat 12", day: "2027-01-05", detail: "Comes every month", open },
    { id: `${entry.id}-202702`, title: "Rent, Flat 12", day: "2027-02-05", detail: "Comes every month", open },
  ] });
  expect(parseDatesList(out)).toEqual(out);
  expect(mismatch(out, manifest.actions.find((a) => a.id === "sharedcosts.dates.list.v1")?.output)).toBeNull();
  expect(JSON.stringify(out)).not.toMatch(/\b48\b|Ana|Ben|deposit/);
  // The one of this month is written down already.
  expect(await days("2026-12-01", "2026-12-31")).toEqual([]);
});
it("gives the day a group settles up by until nobody owes anything, and once it is over for today", async () => {
  const group = await flat("Goa"), settle = (settleBy: string) => run("group.update", { group, settleBy });
  await settle("2026-12-31");
  expect((await dates("2026-12-01", "2027-02-28")).dates).toEqual([]);
  await run("cost.add", { group, what: "Dinner", amount: 100, paidBy: "Ana", for: ["Ana", "Ben"], date: "2026-12-18" });
  const out = await dates("2026-12-01", "2027-02-28");
  expect(out.dates).toEqual([{ id: `${group}/settle`, title: "Settle up, Goa", day: "2026-12-31", detail: "There is still something to pay", open: { view: "main", params: { group } } }]);
  expect(parseDatesList(out)?.dates).toHaveLength(1);
  await settle("2026-12-19");
  expect((await dates("2026-12-01", "2027-02-28")).dates).toMatchObject([{ day: "2026-12-20", detail: "Was due 19 December" }]);
  await run("payment.add", { group, from: "Ben", to: "Ana", amount: 50 });
  expect((await dates("2026-12-01", "2027-02-28")).dates).toEqual([]);
});

it("offers one that waits as something for today, until it is added", async () => {
  const group = await flat(), { entry } = await run("cost.add", { group, what: "Rent", amount: 900, date: "2026-10-31", monthly: true });
  expect(await dates("2026-12-01", "2027-02-28")).toMatchObject({ dates: [
    { id: `${entry.id}-202611`, day: "2026-12-20", detail: "To add, was due 30 November" }, { id: `${entry.id}-202612`, day: "2026-12-31", detail: "Comes every month" }, { day: "2027-01-31" }, { day: "2027-02-28" },
  ] });
  await run("cost.again", { id: entry.id });
  expect(await days("2026-12-01", "2026-12-31")).toEqual(["2026-12-31 Rent, Flat 12"]);
  await run("cost.update", { id: `${entry.id}-202611`, monthly: false });
  expect(await days("2026-12-01", "2027-12-31")).toEqual([]);
});
it("leaves out a group that is put away, and keeps the name of the group when there is little room", async () => {
  const [group, old] = [await flat("F".repeat(60)), await flat("Old flat")];
  for (const g of [group, old]) await run("cost.add", { group: g, what: `Rent ${"🏠".repeat(55)}`, amount: 900, monthly: true });
  await run("group.update", { group: old, archived: true });
  const out = await dates("2027-01-01", "2027-01-31");
  expect(out.dates).toHaveLength(1);
  expect(out.dates[0]?.title).toMatch(/^Rent (🏠)+, F{60}$/u);
  expect(parseDatesList(out)).toEqual(out);
});
it("ends with the years a cost can be in, however far ahead it is asked", async () => {
  await run("cost.add", { group: await flat(), what: "Rent", amount: 900, monthly: true });
  expect(await days("2199-12-01", "2200-12-31")).toEqual(["2199-12-20 Rent, Flat 12"]);
  expect(await days("9998-01-01", "9998-12-31")).toEqual([]);
});
it("answers only Schedule and the person", async () => {
  for (const who of [{ actor: { kind: "app", appId: "dev.mini.notes" } }, { actor: { kind: "agent", appId: "dev.mini.agent", runId: "r1" } }, { ...SCHEDULE, task: "run_1" }]) await expect(dates("2027-01-01", "2027-01-31", who)).rejects.toThrow("only for the person and their Schedule");
  await expect(dates("2027-01-01", "2027-01-31", {})).resolves.toMatchObject({ dates: [] });
  await expect(dates("2027-01-31", "2027-01-01")).rejects.toThrow("Give from and to");
});
it("is found by Schedule", () => {
  expect(findDatesProviders(manifest.actions.map((a) => ({ ...a, appId: manifest.id, appName: manifest.name })))).toEqual([{ appId: "dev.mini.sharedcosts", appName: "Shared costs", list: "sharedcosts.dates.list.v1" }]);
  expect(manifest.provides).toContainEqual({ id: DATES_INTERFACE, version: "1.0.0" });
});
