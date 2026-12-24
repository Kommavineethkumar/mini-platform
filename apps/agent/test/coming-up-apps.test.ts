// The same list from the apps' own workers and storage, not from answers written by hand: what an app says of its days today is
// what core/coming-up.ts reads. An app that changes the shape of its answer fails here.
import { createTestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, expect, it } from "vitest";
import belongingsManifest from "../../belongings/manifest.json";
import belongings from "../../belongings/src/worker";
import billsManifest from "../../bills/manifest.json";
import bills from "../../bills/src/worker";
import choresManifest from "../../chores/manifest.json";
import chores from "../../chores/src/worker";
import cookbookManifest from "../../cookbook/manifest.json";
import cookbook from "../../cookbook/src/worker";
import habitsManifest from "../../habits/manifest.json";
import habits from "../../habits/src/worker";
import peopleManifest from "../../keepintouch/manifest.json";
import people from "../../keepintouch/src/worker";
import costsManifest from "../../sharedcosts/manifest.json";
import costs from "../../sharedcosts/src/worker";
import scheduleManifest from "../../schedule/manifest.json";
import tripsManifest from "../../trips/manifest.json";
import trips from "../../trips/src/worker";
import { listEvents } from "../../schedule/src/agentEvents";
import type { Stored } from "../../schedule/src/model";
import { comingUp } from "../src/core/coming-up";

const APPS = { belongings: [belongingsManifest, belongings], bills: [billsManifest, bills], chores: [choresManifest, chores], cookbook: [cookbookManifest, cookbook], habits: [habitsManifest, habits], keepintouch: [peopleManifest, people], sharedcosts: [costsManifest, costs], trips: [tripsManifest, trips] } as const;
// Thursday 24 December 2026.
const NOW = new Date(2026, 11, 24, 10).getTime();
let hosts: Record<string, ReturnType<typeof createTestHost>>, restore: (() => void)[];
beforeEach(() => {
  hosts = Object.fromEntries(Object.entries(APPS).map(([k, [manifest]]) => [k, createTestHost({ manifest: manifest as never, now: new Date(NOW) })]));
  restore = Object.values(hosts).map((h) => h.clock.install());
});
afterEach(() => { for (const r of restore.reverse()) r(); });
const run = (action: string, input: object, who?: object): Promise<unknown> => {
  const app = action.split(".")[0] as keyof typeof APPS;
  return (hosts[app] as ReturnType<typeof createTestHost>).run(APPS[app][1] as never, action, input as never, who as never);
};

it("reads the real apps, in date order, as an agent would hear them", async () => {
  await run("bills.currency.set.v1", { currency: "INR" });
  await run("bills.add.v1", { name: "Rent", amount: 18_450, howOften: "1 month", next: "2027-01-01" });
  await run("bills.add.v1", { name: "Milk", amount: 60, howOften: "1 week", next: "2026-12-25" });
  await run("bills.add.v1", { name: "Water", amount: 731, howOften: "2 months", next: "2026-12-20", payMyself: true });
  await run("bills.add.v1", { name: "Film club", amount: 499, howOften: "1 month", next: "2027-01-03", cancelDaysBefore: 5 });
  await run("chores.add.v1", { name: "Water the plants", rhythm: "every 3 days", lastDone: "2026-12-23", place: "Balcony" });
  await run("habits.add.v1", { name: "Read" });
  await run("habits.add.v1", { name: "Run", every: "days", days: ["mon", "sat"] });
  await run("habits.add.v1", { name: "Swim", every: "week", times: 3 });
  await run("keepintouch.person.add.v1", { name: "Ravi", birthday: "1986-12-27" });
  await run("cookbook.week.plan.v1", { date: "2026-12-25", text: "Christmas dinner", servings: 6 });
  await run("belongings.add.v1", { name: "Kettle", bought: "2026-12-10", returnUntil: "2026-12-29" });
  await run("belongings.add.v1", { name: "Drill" });
  await run("belongings.lend.v1", { name: "Drill", to: "Mei", since: "2026-12-10", back: "2026-12-22" });
  await run("trips.add.v1", { name: "Goa", from: "2026-12-26", to: "2026-12-28", places: "Panaji" });
  await run("trips.booking.add.v1", { trip: "Goa", type: "flight", title: "Flight to Goa", from: "2026-12-26", fromTime: "07:10", to: "2026-12-26", toTime: "08:40", code: "SECRET1" });
  await run("trips.plan.add.v1", { trip: "Goa", text: "Boat ride", day: "2026-12-27", time: "16:00" });
  await run("trips.todo.add.v1", { trip: "Goa", text: "Print the tickets", day: "2026-12-25" });
  await run("trips.add.v1", { name: "Some day", when: "Some time in May" });

  const agent = { actor: { kind: "agent", appId: "dev.mini.agent", runId: "run_1" }, task: "run_1" };
  const catalog = { actions: Object.values(APPS).flatMap(([m]) => m.actions.map((a) => ({ ...a, appId: m.id, appName: m.name }))) };
  const got = await comingUp({}, { now: NOW, catalog, call: (action, input) => run(action, input, agent) });

  expect(got.couldNotRead).toBeUndefined();
  expect(got.days.map((d) => `${d.weekday} ${d.day}: ${d.items.map((i) => `${i.time ? `${i.time} ` : ""}${i.what} (${i.app})`).join(", ")}`)).toEqual([
    "Thursday 2026-12-24: Read (Habits)",
    "Friday 2026-12-25: Print the tickets (Trips), Milk (Bills), Christmas dinner (Cookbook)",
    "Saturday 2026-12-26: Goa (Trips), Water the plants (Chores), Run (Habits), 07:10 Flight to Goa (Trips)",
    "Sunday 2026-12-27: Ravi's birthday (Keep in touch), 16:00 Boat ride (Trips)",
    "Tuesday 2026-12-29: Last day to cancel Film club (Bills), Last day to return Kettle (Belongings)",
  ]);
  expect(got.late?.map((i) => `${i.day} ${i.what}`)).toEqual(["2026-12-20 Water", "2026-12-22 Get Drill back"]);
  expect(got.anyDay?.map((i) => i.what)).toEqual(["Swim"]);
  // A booking's code is asked for by name or not at all.
  expect(JSON.stringify(got)).not.toContain("SECRET1");
});

it("reads Schedule's own answer: repeats on each day, whole days, and a private event by its time alone", async () => {
  const at = (d: number, h = 0, m = 0) => new Date(2026, 11, d, h, m).getTime(), me = { id: "me", name: "Vee" };
  const stored = (id: string, title: string, start: number, end: number, more: object = {}): Stored =>
    ({ id, private: false, value: { title, start, end, kind: "meeting", host: me, attendees: [me], repeat: "none", ...more }, ...("priv" in more ? { private: true } : {}) }) as unknown as Stored;
  const all = [
    stored("s", "Stand-up", at(21, 9, 30), at(21, 9, 45), { repeat: "daily" }), stored("h", "Holiday", at(25), at(26)),
    stored("p", "Doctor", at(28, 8), at(28, 9), { priv: true }), { ...stored("o", "Their meeting", at(29, 8), at(29, 9)), value: { ...stored("o", "Their meeting", at(29, 8), at(29, 9)).value, host: { id: "mei", name: "Mei" }, attendees: [] } } as Stored,
  ];
  const { id, name, actions } = scheduleManifest, catalog = { actions: actions.map((a) => ({ ...a, appId: id, appName: name })) };
  const got = await comingUp({}, { now: NOW, catalog, call: async (_a, input) => listEvents(all, input, NOW, { includePrivate: false, incomplete: false, me: ["me"] }) });
  expect(got.days.map((d) => `${d.day}: ${d.items.map((i) => `${i.time ? `${i.time} ` : ""}${i.what}`).join(", ")}`)).toEqual([
    // Today's stand-up was over at 09:45.
    "2026-12-25: Holiday, 09:30 Stand-up", "2026-12-26: 09:30 Stand-up", "2026-12-27: 09:30 Stand-up", "2026-12-28: 08:00 A private event, 09:30 Stand-up", "2026-12-29: 09:30 Stand-up", "2026-12-30: 09:30 Stand-up",
  ]);
  expect(got.forOthers).toBe(1);
  expect(JSON.stringify(got)).not.toMatch(/Doctor|Their meeting/);
});

it("reads what a team shares from Chores and Bills themselves, as the person in that workspace, and Shared costs", async () => {
  const scope = "w:acc/org/ws", here = { context: { account: "acc", org: "org", workspace: "ws" } }, agent = { ...here, actor: { kind: "agent", appId: "dev.mini.agent", runId: "run_1" }, task: "run_1" };
  const fill = (app: string, room: string, entries: Record<string, unknown>) => {
    const kv = (hosts[app] as ReturnType<typeof createTestHost>).kvFor("ws"), at = `collab/v1/t/${scope}/${room}`;
    kv.set(`me:${scope}`, { v: 1, id: "u2", on: "2026-12-24", in: "Studio" }); kv.set(`${at}/meta`, { head: 1 });
    for (const [id, value] of Object.entries(entries)) kv.set(`${at}/e/${id}`, { value, seq: 1, by: id.includes("u2") ? "u2" : "u1", at: NOW - 3_600_000 });
  };
  const chore = (name: string) => ({ v: 1, name, every: 1, unit: "week", log: [] }), asha = { id: "u1", name: "Asha" }, ben = { id: "u2", name: "Ben" };
  fill("chores", "chores", {
    // Ben is next on the plants, Asha on the bins and Ben a week after her. Nobody takes turns on the fridge.
    "c:plants": chore("Water the plants"), "d:plants:2026-12-18:u1": { name: "Asha" }, "t:plants:u1": { name: "Asha", since: 1 }, "t:plants:u2": { name: "Ben", since: 2 },
    "c:bins": chore("Take out the bins"), "d:bins:2026-12-22:u2": { name: "Ben" }, "t:bins:u1": { name: "Asha", since: 1 }, "t:bins:u2": { name: "Ben", since: 2 },
    "c:fridge": chore("Clean the fridge"), "d:fridge:2026-12-20:u1": { name: "Asha" },
  });
  const sub = (name: string, more: object) => ({ kind: "sub", name, amount: 9900, currency: "EUR", every: 1, unit: "year", start: "2025-12-28", cancelDays: 2, owner: ben, ...more });
  fill("bills", "subscriptions", { "s:1": sub("Figma", {}), "s:2": sub("Hosting", { owner: asha }) });
  const { group } = (await run("sharedcosts.group.add.v1", { name: "Flat 12", people: ["Ana"], currency: "INR" }, here)) as { group: { id: string } };
  await run("sharedcosts.cost.add.v1", { group: group.id, what: "Rent", amount: 900, date: "2026-11-27", monthly: true }, here);

  const catalog = { actions: Object.values(APPS).flatMap(([m]) => m.actions.map((a) => ({ ...a, appId: m.id, appName: m.name }))) };
  const look = (who: object) => comingUp({}, { now: NOW, catalog, call: (action, input) => run(action, input, who) });
  const got = await look(agent);
  expect(got.couldNotRead ?? got.teamListNotOpened).toBeUndefined();
  expect(got.days.map((d) => `${d.day}: ${d.items.map((i) => i.what).join(", ")}`)).toEqual([
    "2026-12-25: Water the plants", "2026-12-26: Last day to cancel Figma", "2026-12-27: Rent, Flat 12, Clean the fridge", "2026-12-28: Figma",
  ]);
  // Asha's bins and her hosting.
  expect(got.forOthers).toBe(2);
  // In a personal workspace nothing of the team is there, and nothing is said of it.
  const alone = await look({ ...agent, context: { workspace: "ws" } });
  expect(JSON.stringify(alone)).not.toMatch(/Studio|Figma|plants|teamListNotOpened/);
});
