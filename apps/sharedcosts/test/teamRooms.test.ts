// Several people's Minis over one team: what sharing a group does to each one's storage, and what happens when two of them
// change something at once, lose the connection, or lose the group.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { pastRoomName } from "@mini/past";
import manifest from "../manifest.json";
import type { EntryOut, GroupFull, GroupRow } from "../src/answers";
import { LIST_ROOM, roomOf } from "../src/team";
import { type Made, TeamGroups } from "../src/teamRooms";
import worker, { type Actions, type Undo } from "../src/worker";
import { spendingBeside } from "./neighbour";
import { mismatch } from "./schema";
import { later, type Person, Team } from "./teamHarness";

let team: Team;
const going: (() => void)[] = [];
/** One person's Mini: its storage, its worker, and the open app. */
class Mini {
  readonly host: TestHost;
  readonly told: string[] = [];
  /** What the team was told that this person did. */
  readonly did: string[] = [];
  groups!: TeamGroups;
  readonly spending = spendingBeside();
  private active: (on: boolean) => void = () => {};
  constructor(readonly person: Person) {
    this.host = createTestHost({ manifest, actions: this.spending.actions, ...(team.kind === "project" ? { context: { workspace: "local:ws_1", project: "p1" } } : {}) });
    this.again();
  }
  /** The app closed and opened again. */
  again(): TeamGroups {
    this.groups = new TeamGroups({ cap: ((...a: Parameters<TestHost["ctx"]["cap"]>) => this.host.ctx.cap(...a)) as TestHost["ctx"]["cap"], invoke: this.host.ctx.invoke, collab: this.person.collab, changed: () => {}, tell: (t) => this.told.push(t), did: (id, words) => this.did.push(`${id} ${words}`), onActive: (cb) => { this.active = cb; cb(true); return () => {}; } });
    going.push(this.groups.start());
    return this.groups;
  }
  look(on: boolean): void { this.active(on); }
  /** What the Agent, the launcher and a widget reach: the worker alone. */
  async run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> {
    const out = await this.host.run(worker, action, input) as Awaited<Actions[K]["output"]>;
    expect(mismatch(JSON.parse(JSON.stringify(out)), manifest.actions.find((a) => a.id === action)?.output), action).toBeNull();
    return out;
  }
  /** The same action as the open app runs it. */
  here<K extends keyof Actions & string>(action: K, input: Actions[K]["input"], made?: Made): Promise<Actions[K]["output"]> {
    return this.groups.run((ctx) => (worker[action] as (i: unknown, c: unknown) => Promise<Actions[K]["output"]>)(input, ctx), made, input as object);
  }
  undo(u: Undo): Promise<unknown> { return this.here(u.action as keyof Actions, u.input as never, { undo: true }); }
  async rows(): Promise<GroupRow[]> { return (await this.run("sharedcosts.groups.list.v1", { archived: true })).groups; }
  full(group: string): Promise<GroupFull> { return this.run("sharedcosts.costs.list.v1", { group }); }
  async whats(group: string): Promise<string[]> { return (await this.full(group)).entries.map((e) => e.what); }
  async private(name: string, others: string[]): Promise<string> { return (await this.run("sharedcosts.group.add.v1", { name, people: others, currency: "INR" })).group.id; }
}
const mini = (id: string, name: string, role?: string): Mini => new Mini(team.person(id, name, role));
async function until<T>(read: () => Promise<T> | T): Promise<NonNullable<T>> {
  for (let i = 0; i < 400; i++) { const v = await read(); if (v) return v as NonNullable<T>; await later(2); }
  throw new Error(`Never: ${read}`);
}
const said = (p: Promise<unknown>): Promise<string> => p.then(() => "it went through", (e: Error) => e.message);
const only = (g: GroupFull): EntryOut => g.entries[0] as EntryOut;

let asha: Mini, ben: Mini, flat: string;
async function begin(kind: "workspace" | "project" = "workspace"): Promise<void> {
  team = new Team(kind);
  asha = mini("u1", "Asha");
  ben = mini("u2", "Ben");
  flat = await asha.private("Flat", ["Ben", "Cara"]);
  await asha.run("sharedcosts.cost.add.v1", { group: flat, what: "Rent", amount: 900, paidBy: "me" });
  await until(() => asha.groups.has("x").then((h) => h === false));
}
/** Asha has shared the flat, and Ben's Mini has read it. */
async function bothHave(): Promise<void> {
  await asha.groups.share(flat);
  await until(async () => (await ben.rows()).some((g) => g.id === flat && !g.shared?.notRead));
}
beforeEach(() => begin());
afterEach(() => { for (const stop of going.splice(0)) stop(); });

describe("sharing", () => {
  it("reaches a teammate with every cost, and says what is owed only once they said who they are", async () => {
    await asha.private("Secret gift", ["Cara"]);
    await bothHave();
    const [row, ...more] = await ben.rows();
    expect(more).toEqual([]);
    expect(row).toMatchObject({ name: "Flat", people: ["Asha", "Ben", "Cara"], payments: 2, myBalance: 0, mine: "You have not said who you are in this group", shared: { with: "Mini HQ", by: "Asha", mine: false } });
    expect(JSON.stringify([...team.rooms])).not.toContain("Secret");
    await ben.groups.iAm(flat, { id: (await ben.full(flat)).people.find((p) => p.name === "Ben")?.id ?? "" });
    expect((await ben.rows())[0]).toMatchObject({ myBalance: -300, mine: "You owe ₹300" });
    // For Asha nothing changed, and she reads it without the app being open.
    expect((await asha.rows()).find((g) => g.id === flat)).toMatchObject({ myBalance: 600, mine: "You get back ₹600", shared: { mine: true } });
    expect((await asha.run("sharedcosts.summary.v1", { group: flat })).text).toContain("Ben pays Asha ₹300");
  });
  it("adds someone who was not in the group, and lets them say that they are someone else", async () => {
    await bothHave();
    await ben.groups.iAm(flat, "new");
    expect((await ben.full(flat)).people.map((p) => [p.name, p.me])).toEqual([["Asha", false], ["Ben", false], ["Cara", false], ["Ben 2", true]]);
    await ben.groups.iAm(flat, { id: (await ben.full(flat)).people[1]?.id ?? "" });
    expect((await ben.full(flat)).people.map((p) => [p.name, p.me])).toEqual([["Asha", false], ["Ben", true], ["Cara", false], ["Ben 2", false]]);
    const cara = mini("u3", "Cara");
    await until(async () => (await cara.rows())[0]?.people.length === 4);
    expect(await said(cara.groups.iAm(flat, { id: (await ben.full(flat)).people[1]?.id ?? "" }))).toBe("A teammate has just said that Ben is them. Pick someone else.");
  });
  it("leaves the group alone when it does not go through, and can be tried again", async () => {
    team.before = (room) => { if (room === "groups") throw Object.assign(new Error("no"), { collabCode: "collab_offline" }); };
    expect(await said(asha.groups.share(flat))).toBe("This needs a connection to Mini HQ. Nothing was changed. Try again when you are online.");
    expect((await asha.rows())[0]?.shared).toBeUndefined();
    expect(team.room(`group.${flat}`).size).toBe(0);
    team.before = null;
    asha.person.now({ online: false });
    expect(await said(asha.groups.share(flat))).toContain("needs a connection");
    asha.person.now({ online: true });
    // Something is left of an earlier time: it is not part of the group now.
    team.room(`group.${flat}`).set("p.p_old", { id: "p.p_old", value: { v: 1, name: "Old", pos: 0 }, seq: 1, by: "u1", at: 1 });
    await bothHave();
    expect((await ben.rows())[0]?.people).toEqual(["Asha", "Ben", "Cara"]);
  });
  it("is not for who may only look", async () => {
    const vic = mini("u4", "Vic", "viewer"), own = await vic.private("Mine", ["Dan"]);
    await until(() => vic.groups.has("x").then((h) => h === false));
    expect(await said(vic.groups.share(own))).toBe("You can look at what is shared here, not share anything.");
    await bothHave();
    await until(async () => (await vic.rows()).some((g) => g.id === flat && !g.shared?.notRead));
    expect(await said(vic.here("sharedcosts.cost.add.v1", { group: flat, what: "X", amount: 1, paidBy: "Ben" }))).toBe("You can look at “Flat”, not change it.");
    expect(vic.groups.canStop(flat)).toBe(false);
  });
  it("belongs to the project it was shared in", async () => {
    await begin("project");
    await bothHave();
    expect((await ben.rows())[0]?.shared).toMatchObject({ with: "the project Launch" });
    expect(await ben.host.run(worker, "sharedcosts.groups.list.v1", {}, { context: { workspace: "local:ws_1" } })).toMatchObject({ groups: [] });
  });
});

describe("changes", () => {
  beforeEach(bothHave);
  it("reach the others, with who made them", async () => {
    await ben.here("sharedcosts.cost.add.v1", { group: flat, what: "Internet", amount: 60, paidBy: "Ben" });
    asha.groups.show(flat);
    await until(async () => (await asha.whats(flat)).includes("Internet"));
    expect((await asha.full(flat)).entries.map((e) => [e.what, e.addedBy])).toEqual(expect.arrayContaining([["Internet", "Ben"], ["Rent", undefined]]));
    expect((await asha.rows())[0]?.myBalance).toBe(580);
  });
  it("carry the items of a bill, for each to correct, and back into one's own group", async () => {
    const made = await ben.here("sharedcosts.cost.add.v1", { group: flat, what: "Dinner", amount: 110, paidBy: "Ben", items: [{ what: "Pizza", amount: 60, for: ["Asha", "Ben"] }, { what: "Wine", amount: 40, for: ["Cara"] }] });
    asha.groups.show(flat);
    const seen = async () => (await asha.full(flat)).entries.find((e) => e.what === "Dinner");
    await until(async () => !!(await seen()));
    expect((await seen())?.items).toEqual(made.entry.items);
    await asha.here("sharedcosts.cost.update.v1", { id: made.entry.id, items: [{ what: "Pizza", amount: 60, for: ["Asha", "Ben"] }, { what: "Wine", amount: 40, for: ["Cara", "Asha"] }] });
    ben.groups.show(flat);
    await until(async () => (await ben.full(flat)).entries.some((e) => e.items?.[1]?.for.length === 2));
    expect((await ben.full(flat)).entries.find((e) => e.what === "Dinner")?.shares?.map((s) => [s.person, s.part])).toEqual([["Asha", 55], ["Ben", 33], ["Cara", 22]]);
    await asha.groups.stop(flat);
    expect((await seen())?.items?.map((i) => i.for)).toEqual([["Me", "Ben"], ["Cara", "Me"]]);
  });
  it("are refused outside the open app, with a sentence and nothing changed", async () => {
    const { id } = only(await ben.full(flat)), kept = JSON.stringify([...ben.host.kv]), why = "“Flat” is shared with Mini HQ. Open Shared costs to change it.";
    expect(await said(ben.run("sharedcosts.cost.add.v1", { group: flat, what: "X", amount: 1, paidBy: "Ben" }))).toBe(why);
    expect(await said(ben.run("sharedcosts.entry.delete.v1", { id }))).toBe(why);
    expect(await said(ben.run("sharedcosts.person.save.v1", { group: flat, name: "Dan" }))).toBe(why);
    expect(await said(ben.run("sharedcosts.group.delete.v1", { group: flat }))).toContain("Stop sharing it first.");
    expect(await said(ben.here("sharedcosts.group.delete.v1", { group: flat }))).toBe("“Flat” is shared with Mini HQ. Stop sharing it first.");
    expect(await said(ben.here("sharedcosts.group.update.v1", { group: flat, currency: "EUR" }))).toContain("The currency stays as it is while a group is shared.");
    expect(JSON.stringify([...ben.host.kv])).toBe(kept);
    const screen = await ben.run("sharedcosts.launcher.balances.v1", {});
    expect(JSON.stringify(screen)).not.toContain('"do":"run"');
  });
  it("made in the same moment are both there", async () => {
    await Promise.all([
      asha.here("sharedcosts.cost.add.v1", { group: flat, what: "Milk", amount: 30, paidBy: "Asha" }),
      ben.here("sharedcosts.cost.add.v1", { group: flat, what: "Bread", amount: 30, paidBy: "Ben" }),
    ]);
    for (const m of [asha, ben]) { m.groups.show(flat); await until(async () => (await m.whats(flat)).length === 3); expect((await m.whats(flat)).sort()).toEqual(["Bread", "Milk", "Rent"]); }
  });
  it("can be taken back, unless a teammate changed the same thing since", async () => {
    const added = await ben.here("sharedcosts.cost.add.v1", { group: flat, what: "Taxi", amount: 90, paidBy: "Ben" });
    await ben.undo(added.undo);
    expect(await ben.whats(flat)).toEqual(["Rent"]);
    const again = await ben.here("sharedcosts.cost.add.v1", { group: flat, what: "Taxi", amount: 90, paidBy: "Ben" });
    await asha.here("sharedcosts.cost.update.v1", { id: again.entry.id, amount: 120 });
    expect(await said(ben.undo(again.undo))).toBe("Asha changed this since, so it was not undone.");
    expect(await asha.whats(flat)).toHaveLength(2);
    const gone = await asha.here("sharedcosts.entry.delete.v1", { id: again.entry.id });
    expect(await said(ben.here("sharedcosts.entry.delete.v1", { id: again.entry.id }))).toBe("That entry is not here any more.");
    await asha.undo(gone.undo);
    expect((await asha.full(flat)).entries.find((e) => e.what === "Taxi")).toMatchObject({ amount: 120, addedBy: "Ben" });
  });
  it("in a form that was open meanwhile do not write over a teammate's", async () => {
    const rent = only(await ben.full(flat)).id;
    ben.groups.show(flat);
    const read = only(await ben.full(flat));
    await asha.here("sharedcosts.cost.update.v1", { id: rent, amount: 1000 });
    expect(await said(ben.here("sharedcosts.cost.update.v1", { id: rent, what: "Rent May", amount: 900 }, { read }))).toBe("Asha changed this while you had it open. Close it and look at it again.");
    expect(only(await ben.full(flat))).toMatchObject({ what: "Rent", amount: 1000 });
    // Nor when the room was not open yet and the form shows an older copy.
    const cara = mini("u3", "Cara");
    await until(async () => (await cara.rows()).some((g) => g.id === flat && !g.shared?.notRead));
    const older = only(await cara.full(flat));
    await asha.here("sharedcosts.cost.update.v1", { id: rent, amount: 1100 });
    expect(await said(cara.here("sharedcosts.cost.update.v1", { id: rent, amount: 950 }, { read: older }))).toBe("Asha changed this while you had it open. Close it and look at it again.");
    // What does not change the entry does not stop it.
    const now = only(await cara.full(flat));
    await asha.here("sharedcosts.cost.add.v1", { group: flat, what: "Milk", amount: 30, paidBy: "Asha" });
    expect(await said(cara.here("sharedcosts.cost.update.v1", { id: rent, amount: 950 }, { read: now }))).toBe("it went through");
  });
  it("are not undone when a teammate's went together with them", async () => {
    const rent = only(await ben.full(flat)).id;
    team.before = (room, who) => {
      const row = who === "Ben" ? team.room(room).get(`e.${rent}`) : undefined;
      if (row) { team.before = null; row.value = { ...row.value, note: "By bank" }; }
    };
    const { undo } = await ben.here("sharedcosts.cost.update.v1", { id: rent, what: "Rent May" });
    ben.groups.show(flat);
    await until(async () => only(await ben.full(flat)).note === "By bank");
    expect(await said(ben.undo(undo))).toBe("A teammate changed this at the same moment, so it was not undone.");
    expect(only(await ben.full(flat))).toMatchObject({ what: "Rent May", note: "By bank" });
  });
  it("reach a group that was opened before the list of groups was", async () => {
    await asha.here("sharedcosts.cost.add.v1", { group: flat, what: "Candles", amount: 30, paidBy: "Asha" });
    await until(async () => (await ben.whats(flat)).length === 2);
    for (const stop of going.splice(0)) stop();
    const room = team.room(roomOf(flat)), row = [...room.values()].find((r) => r.value.what === "Candles");
    if (row) room.set(row.id, { ...row, value: { ...row.value, what: "Lamps" }, seq: 1000 });
    const slow = ben.person.collab, first = slow.room;
    slow.room = (async (name: string, o: never) => { if (name === LIST_ROOM) await later(40); return first(name, o); }) as typeof slow.room;
    const again = ben.again();
    again.show(flat);
    await until(async () => (await ben.whats(flat)).includes("Lamps"));
  });
  it("to people, names and the archive are everyone's too", async () => {
    await ben.here("sharedcosts.person.save.v1", { group: flat, name: "Dan" });
    await ben.here("sharedcosts.group.update.v1", { group: flat, name: "Our flat", archived: true });
    asha.groups.show(flat);
    await until(async () => (await asha.rows())[0]?.archived);
    expect((await asha.rows())[0]).toMatchObject({ name: "Our flat", people: ["Asha", "Ben", "Cara", "Dan"] });
    expect(team.room("groups").get(flat)?.value).toMatchObject({ name: "Our flat", archived: true, by: { name: "Asha" } });
  });
  it("to one group are not taken for changes to another", async () => {
    const lake = await asha.private("Lake", ["Ben"]);
    await asha.groups.share(lake);
    const first = await asha.here("sharedcosts.group.update.v1", { group: flat, name: "Our flat" });
    await asha.here("sharedcosts.group.update.v1", { group: lake, name: "The lake" });
    await asha.undo(first.undo);
    expect((await asha.rows()).map((g) => g.name).sort()).toEqual(["Flat", "The lake"]);
  });

  it("to which trip a group is for reach everyone, also who has not read the group yet", async () => {
    const linked = await asha.here("sharedcosts.group.update.v1", { group: flat, trip: "trip1" });
    expect(await until(async () => (await ben.rows()).find((g) => g.trip))).toMatchObject({ id: flat, trip: "trip1" });
    const cara = mini("u3", "Cara");
    expect(await until(async () => (await cara.rows())[0])).toMatchObject({ trip: "trip1" });
    await asha.undo(linked.undo);
    await until(async () => (await ben.rows()).every((g) => !g.trip));
  });
  it("are not taken back by an undo from before a teammate's change, whatever this person did after it", async () => {
    const mine = await asha.here("sharedcosts.group.update.v1", { group: flat, budget: 800 });
    await until(async () => (await ben.rows()).some((g) => g.budget?.amount === 800));
    const theirs = await ben.here("sharedcosts.group.update.v1", { group: flat, budget: 1500 });
    await until(async () => (await asha.rows()).some((g) => g.budget?.amount === 1500));
    const name = await asha.here("sharedcosts.group.update.v1", { group: flat, name: "Our flat" });
    expect(await said(asha.undo(mine.undo as Undo))).toBe("Our flat was changed again since, so it was left as it is.");
    expect((await asha.rows())[0]).toMatchObject({ name: "Our flat", budget: { amount: 1500 } });
    // The last thing they did themselves can still be taken back.
    await asha.undo(name.undo as Undo);
    await until(async () => (await ben.rows()).some((g) => g.name === "Flat"));
    // The group reads as Ben left it, so what he did can be taken back too.
    await ben.undo(theirs.undo as Undo);
    await until(async () => (await asha.rows()).some((g) => g.budget?.amount === 800));
  });
  it("to the budget reach everyone, and what was done names no amount", async () => {
    ben.did.length = 0;
    await ben.here("sharedcosts.group.update.v1", { group: flat, budget: "90,000" });
    expect(await until(async () => (await asha.rows()).find((g) => g.budget))).toMatchObject({ id: flat, budget: { amount: 90_000 } });
    const less = await asha.here("sharedcosts.group.update.v1", { group: flat, budget: 80_000 });
    await until(async () => (await ben.rows()).some((g) => g.budget?.amount === 80_000));
    await asha.undo(less.undo as Undo);
    await until(async () => (await ben.rows()).some((g) => g.budget?.amount === 90_000));
    await ben.here("sharedcosts.group.update.v1", { group: flat, budget: "" });
    await until(async () => (await asha.rows()).every((g) => !g.budget));
    expect(ben.did.map((d) => d.replace(`${flat} `, ""))).toEqual(["set a budget", "took away the budget"]);
  });
  it("to a budget for each person or each month reach everyone too, with a way back, and only the open app makes them", async () => {
    ben.did.length = 0;
    const set = await ben.here("sharedcosts.group.update.v1", { group: flat, budget: 1000, budgetEach: true, budgetFrom: "2026-12-01", budgetTo: "2026-12-05" });
    expect(await until(async () => (await asha.rows()).find((g) => g.budget))).toMatchObject({ budget: { amount: 3000, each: 1000, spent: 900, from: "2026-12-01", to: "2026-12-05" } });
    const monthly = await asha.here("sharedcosts.group.update.v1", { group: flat, budget: 2000, budgetEach: false, budgetMonthly: true });
    await until(async () => (await ben.rows()).some((g) => g.budget?.month && g.budget.amount === 2000 && g.budget.spent === 900));
    expect(await said(ben.undo(set.undo as Undo))).toMatch(/changed again since/);
    await asha.undo(monthly.undo as Undo);
    await until(async () => (await ben.rows()).some((g) => g.budget?.each === 1000 && g.budget.to === "2026-12-05"));
    await ben.undo(set.undo as Undo);
    await until(async () => (await asha.rows()).every((g) => !g.budget));
    expect(ben.did.map((d) => d.replace(`${flat} `, ""))).toEqual(["set a budget", "took a change back"]);
    expect(await said(asha.run("sharedcosts.group.update.v1", { group: flat, budget: 5 }))).toMatch(/is shared with .*Open Shared costs to change it/);
  });
  it("to the day to settle up by reach everyone, and it is in the Schedule of who still owes", async () => {
    const ben_ = (await ben.full(flat)).people.find((p) => p.name === "Ben")?.id ?? "";
    ben.did.length = 0;
    const set = await ben.here("sharedcosts.group.update.v1", { group: flat, settleBy: "2190-03-31" });
    expect(await until(async () => (await asha.rows()).find((g) => g.settleBy))).toMatchObject({ id: flat, settleBy: "2190-03-31" });
    const days = async (m: Mini): Promise<string[]> => (await m.run("sharedcosts.dates.list.v1", { from: "2190-03-01", to: "2190-03-31" })).dates.map((d) => `${d.day} ${d.title}`);
    // Nobody is taken for the one who owes before they said who they are, and who gets money back has nothing to do.
    expect([await days(ben), await days(asha)]).toEqual([[], []]);
    await ben.groups.iAm(flat, { id: ben_ });
    expect([await days(ben), await days(asha)]).toEqual([["2190-03-31 Settle up, Flat"], []]);
    const other = await asha.here("sharedcosts.group.update.v1", { group: flat, settleBy: "2190-03-30" });
    await until(async () => (await days(ben))[0]?.startsWith("2190-03-30"));
    expect(await said(ben.undo(set.undo as Undo))).toContain("since");
    await asha.undo(other.undo as Undo);
    await until(async () => (await days(ben))[0]?.startsWith("2190-03-31"));
    await ben.here("sharedcosts.group.update.v1", { group: flat, settleBy: "" });
    await until(async () => (await asha.rows()).every((g) => !g.settleBy));
    expect(ben.did.map((d) => d.replace(`${flat} `, "")).filter((d) => d.includes("day"))).toEqual(["set a day to settle up by", "took away the day to settle up by"]);
  });

  it("wait without a connection, and go out after it", async () => {
    ben.groups.show(flat);
    await later(10);
    ben.person.now({ online: false });
    await ben.here("sharedcosts.cost.add.v1", { group: flat, what: "Candles", amount: 30, paidBy: "Ben" });
    expect(await ben.whats(flat)).toContain("Candles");
    expect(ben.groups.offline).toBe(true);
    asha.groups.show(flat);
    await later(10);
    expect(await asha.whats(flat)).not.toContain("Candles");
    ben.person.now({ online: true });
    await until(async () => (await asha.whats(flat)).includes("Candles"));
  });
  it("that were refused after a wait are said once", async () => {
    const rent = only(await ben.full(flat)).id;
    ben.groups.show(flat);
    await later(10);
    ben.person.now({ online: false });
    await ben.here("sharedcosts.entry.delete.v1", { id: rent });
    await asha.here("sharedcosts.cost.update.v1", { id: rent, amount: 1000 });
    ben.person.now({ online: true });
    await until(async () => (await ben.whats(flat)).includes("Rent"));
    expect(ben.told).toEqual(["Your change to “Rent” was not kept, because a teammate changed the group first. Look at it again."]);
  });
});

describe("a payment", () => {
  it("that two people write down at the same moment is there once", async () => {
    await bothHave();
    const owed = { group: flat, from: "Ben", to: "Asha", amount: 300, owed: true };
    const both = await Promise.all([asha, ben].map((m) => said(m.here("sharedcosts.payment.add.v1", owed))));
    expect(both.sort()).toEqual(["That is not owed any more, so nothing was written down. Look at who pays whom again.", "it went through"]);
    asha.groups.show(flat);
    await until(async () => (await asha.full(flat)).entries.length === 2);
    const { undo } = await asha.here("sharedcosts.payment.add.v1", { ...owed, from: "Cara" });
    await asha.undo(undo);
    expect(await said(asha.here("sharedcosts.payment.add.v1", { ...owed, from: "Cara" }))).toBe("it went through");
  });
});

describe("a payment that a teammate got", () => {
  const link = async (m: Mini, name: string): Promise<void> => m.groups.iAm(flat, { id: (await m.full(flat)).people.find((p) => p.name === name)?.id ?? "" });
  const paid = async (m: Mini, from: string, to: string, amount: number): Promise<EntryOut> => (await m.here("sharedcosts.payment.add.v1", { group: flat, from, to, amount })).entry;
  const at = async (m: Mini, id: string): Promise<EntryOut | undefined> => (await m.full(flat)).entries.find((e) => e.id === id);
  const asked = async (m: Mini): Promise<number> => (await m.rows()).find((g) => g.id === flat)?.toConfirm ?? 0;
  beforeEach(async () => { await bothHave(); for (const m of [asha, ben]) m.groups.show(flat); await link(ben, "Ben"); await until(async () => (await asha.full(flat)).people.find((p) => p.name === "Ben")?.linked); });

  it("is confirmed by them alone, counts either way, and everyone reads it", async () => {
    const { id } = await paid(ben, "Me", "Asha", 300);
    expect(await at(ben, id)).toMatchObject({ confirmed: false, about: "Payment, not confirmed by Asha yet" });
    await until(async () => (await asked(asha)) === 1);
    expect((await asha.rows())[0]).toMatchObject({ myBalance: 300 });
    expect(JSON.stringify(await asha.run("sharedcosts.widget.balances.v1", {}))).toContain("You get back ₹300. 1 payment to confirm");
    expect(await said(ben.here("sharedcosts.payment.confirm.v1", { id }))).toBe("Only whoever got a payment can confirm it.");
    expect(await said(asha.run("sharedcosts.payment.confirm.v1", { id }))).toBe("“Flat” is shared with Mini HQ. Open Shared costs to change it.");
    const { undo } = await asha.here("sharedcosts.payment.confirm.v1", { id });
    await until(async () => (await at(ben, id))?.about === "Payment, confirmed by Asha");
    expect(await asked(asha)).toBe(0);
    expect((await asha.rows())[0]).toMatchObject({ myBalance: 300 });
    await asha.undo(undo);
    await until(async () => (await at(ben, id))?.confirmed === false);
  });
  it("needs no word when they wrote it down, or when nobody knows them as a teammate", async () => {
    expect(await paid(asha, "Cara", "Me", 300)).toMatchObject({ confirmed: true });
    expect((await paid(ben, "Me", "Cara", 10)).confirmed).toBeUndefined();
    expect(await asked(asha)).toBe(0);
  });
  it("is asked about again once someone else changes the money, not the note", async () => {
    const { id } = await paid(ben, "Me", "Asha", 300);
    await until(async () => (await asked(asha)) === 1);
    await asha.here("sharedcosts.payment.confirm.v1", { id });
    await until(async () => (await at(ben, id))?.confirmed);
    await ben.here("sharedcosts.payment.update.v1", { id, note: "By bank" });
    expect(await at(ben, id)).toMatchObject({ confirmed: true, note: "By bank" });
    await ben.here("sharedcosts.payment.update.v1", { id, amount: 200 });
    expect(await at(ben, id)).toMatchObject({ confirmed: false });
    await until(async () => (await asked(asha)) === 1);
  });
  it("is not taken for confirmed when the word is someone else's", async () => {
    const { id } = await paid(ben, "Me", "Asha", 300), room = team.room(`group.${flat}`), row = room.get(`e.${id}`);
    if (!row) throw new Error("No payment in the room");
    room.set(row.id, { ...row, seq: 999, value: { ...row.value, payment: [{ ...(row.value.payment as object[])[0], got: "u2" }] } });
    team.tell(`group.${flat}`);
    await later(20);
    expect(await at(ben, id)).toMatchObject({ confirmed: false });
  });
  it("was there before the group was shared: what the person got, they wrote down themselves", async () => {
    const own = await asha.private("Trip", ["Ben"]);
    await asha.run("sharedcosts.payment.add.v1", { group: own, from: "Ben", to: "Me", amount: 5 });
    expect(await said(asha.run("sharedcosts.payment.confirm.v1", { id: only(await asha.full(own)).id }))).toBe("Only you keep this group, so there is nobody to confirm it to.");
    await asha.groups.share(own);
    expect(only(await asha.full(own))).toMatchObject({ confirmed: true });
    await asha.groups.stop(own);
    const kept = only(await asha.full(own));
    expect(kept.about).toBe("Payment");
    expect(kept.confirmed).toBeUndefined();
  });
});

describe("my shares in Spending", () => {
  const iAmBen = async (): Promise<void> => ben.groups.iAm(flat, { id: (await ben.full(flat)).people.find((p) => p.name === "Ben")?.id ?? "" });
  const on = (m: Mini, intoSpending = true) => m.here("sharedcosts.group.update.v1", { group: flat, intoSpending });
  /** What the open app does once the group's changes pause. */
  const write = (m: Mini) => m.run("sharedcosts.spending.write.v1", { group: flat });
  const inTeam = (): string => JSON.stringify([...team.rooms].map(([k, v]) => [k, [...v]]));

  it("stay with the person when the group is shared, and when it is theirs again", async () => {
    await asha.run("sharedcosts.group.update.v1", { group: flat, intoSpending: true });
    await asha.run("sharedcosts.cost.add.v1", { group: flat, what: "Milk", amount: 30, paidBy: "me" });
    await bothHave();
    expect(await asha.full(flat)).toMatchObject({ intoSpending: expect.any(String), entries: expect.arrayContaining([expect.objectContaining({ what: "Milk", inSpending: true })]) });
    expect(inTeam()).not.toMatch(/spen[dt]/i);
    expect((await ben.rows())[0]?.intoSpending).toBeUndefined();
    expect((await asha.rows())[0]?.intoSpending).toBeTruthy();
    // It is changed by both here, and followed.
    await asha.here("sharedcosts.cost.update.v1", { id: (await asha.full(flat)).entries.find((e) => e.what === "Milk")?.id ?? "", amount: 60 });
    expect((await asha.spending.rows()).map((r) => r.slice(11))).toEqual(["Milk 20"]);
    await asha.groups.stop(flat);
    expect((await asha.full(flat)).entries.find((e) => e.what === "Milk")).toMatchObject({ inSpending: true });
    expect([...asha.host.kv.keys()].filter((k) => k.startsWith("mine:"))).toEqual([]);
    await asha.run("sharedcosts.cost.add.v1", { group: flat, what: "Soap", amount: 3, paidBy: "me" });
    expect((await asha.spending.rows()).map((r) => r.slice(11))).toEqual(["Milk 20", "Soap 1"]);
  });
  it("follow what a teammate adds, changes and deletes", async () => {
    await bothHave();
    await iAmBen();
    await on(ben);
    expect(inTeam()).not.toMatch(/spen[dt]/i);
    ben.groups.show(flat);
    expect(await write(ben)).toMatchObject({ written: 1, message: "1 share written into Spending." });
    const { entry } = await asha.here("sharedcosts.cost.add.v1", { group: flat, what: "Taxi", amount: 90, paidBy: "Asha" });
    await until(async () => (await ben.whats(flat)).includes("Taxi"));
    expect(await write(ben)).toMatchObject({ written: 1, message: "1 share written into Spending." });
    await asha.here("sharedcosts.cost.update.v1", { id: entry.id, amount: 120 });
    await until(async () => (await ben.full(flat)).entries.some((e) => e.amount === 120));
    await write(ben);
    expect((await ben.spending.rows()).map((r) => r.slice(11))).toEqual(["Rent 300", "Taxi 40"]);
    await asha.here("sharedcosts.entry.delete.v1", { id: entry.id });
    await until(async () => !(await ben.whats(flat)).includes("Taxi"));
    expect(await write(ben)).toMatchObject({ written: 0, more: false });
    expect((await ben.spending.rows()).map((r) => r.slice(11))).toEqual(["Rent 300"]);
    expect(JSON.stringify([...ben.host.kv])).not.toContain("Taxi");
    // Nothing of it was Asha's.
    expect(await asha.spending.rows()).toEqual([]);
  });
  it("wait while nobody has said who the person is, and are theirs alone to add, take out and bring back", async () => {
    await bothHave();
    await iAmBen();
    const rent = only(await ben.full(flat)).id, added = await ben.run("sharedcosts.spending.set.v1", { id: rent });
    expect((await ben.spending.rows()).map((r) => r.slice(11))).toEqual(["Rent 300"]);
    await ben.groups.iAm(flat, null);
    await write(ben);
    expect(await ben.spending.rows()).toHaveLength(1);
    await iAmBen();
    const gone = await ben.here("sharedcosts.entry.delete.v1", { id: rent });
    expect(gone.spending).toBe("Your share is taken out of Spending too.");
    await ben.undo(gone.undo);
    expect((await ben.spending.rows()).map((r) => r.slice(11))).toEqual(["Rent 300"]);
    expect(only(await ben.full(flat)).inSpending).toBe(true);
    await ben.run("sharedcosts.spending.set.v1", (added.undo as Undo).input as { id: string });
    expect(await ben.spending.rows()).toEqual([]);
    expect(inTeam()).not.toMatch(/spen[dt]/i);
  });
  it("take nothing a teammate wrote for them, and go with the group", async () => {
    await bothHave();
    await iAmBen();
    const room = team.room(`group.${flat}`), [key, row] = [...room].find(([k]) => k.startsWith("e.")) ?? [], [cost] = (row?.value.cost ?? []) as object[];
    expect(cost).toMatchObject({ amount: 90000 });
    const trap = { amount: 1, date: "2026-01-01", what: "Trap" };
    room.set(key ?? "", { ...row, value: { ...row?.value, spent: trap, cost: [{ ...cost, spent: trap }] } } as never);
    ben.groups.show(flat);
    team.tell(`group.${flat}`);
    await later(20);
    expect(only(await ben.full(flat)).inSpending).toBeUndefined();
    await on(ben);
    await asha.groups.stop(flat);
    await until(async () => !(await ben.rows()).length);
    expect([...ben.host.kv.keys()].filter((k) => k.includes(flat))).toEqual([]);
  });
});

describe("a group that goes", () => {
  beforeEach(bothHave);
  it("comes back whole to whoever stops sharing it, and leaves the others", async () => {
    await ben.here("sharedcosts.cost.add.v1", { group: flat, what: "Internet", amount: 60, paidBy: "Ben" });
    const own = await ben.private("Bens own", ["Zoe"]);
    expect(ben.groups.canStop(flat)).toBe(false);
    expect(await said(ben.groups.stop(flat))).toContain("Only whoever shared this group");
    await asha.groups.stop(flat);
    await until(async () => (await ben.rows()).length === 1);
    expect((await ben.rows())[0]?.id).toBe(own);
    expect([...ben.host.kv.keys()].filter((k) => k.includes(flat))).toEqual([]);
    const [row] = await asha.rows();
    expect(row).toMatchObject({ id: flat, people: ["Me", "Ben", "Cara"], myBalance: 580 });
    expect(row?.shared).toBeUndefined();
    expect((await asha.whats(flat)).sort()).toEqual(["Internet", "Rent"]);
    expect([...team.rooms.values()].map((r) => r.size)).toEqual([0, 0, 0]);
    // It is hers to change without the team, and to share again.
    await asha.run("sharedcosts.cost.add.v1", { group: flat, what: "Soap", amount: 3, paidBy: "me" });
    await asha.groups.share(flat);
    await until(async () => (await ben.whats(flat).catch(() => [])).length === 3);
  });
  it("takes along what a teammate writes while it is being saved", async () => {
    // Ben changes the rent as the group leaves the list, and once more each time that Asha’s computer saves her copy.
    const room = team.room(roomOf(flat)), { cap } = asha.host.ctx, amounts = [950, 975];
    const writes = (what: string): void => { const [row, e] = [...room].find(([k]) => k.startsWith("e.")) ?? []; if (!row || !e) throw new Error("The rent went before Ben wrote it."); room.set(row, { ...e, seq: e.seq + 1000, value: { ...e.value, what } }); team.tell(roomOf(flat)); };
    let ending = false;
    team.before = (name, who) => { if (!ending && name === LIST_ROOM && who === "Asha") { ending = true; writes("Rent 900"); } };
    asha.host.ctx.cap = (async (capability: string, op: string, args: Record<string, unknown>) => {
      const amount = ending && op === "compareExchangeMany" ? amounts.shift() : undefined;
      if (amount) writes(`Rent ${amount}`);
      return cap(capability, op, args);
    }) as typeof cap;
    await asha.groups.stop(flat);
    expect(amounts).toEqual([]);
    expect(await asha.whats(flat)).toEqual(["Rent 975"]);
    expect(room.size).toBe(0);
  });
  it("goes to an admin who stops it, and stays shared when the team did not hear of it", async () => {
    const boss = mini("u5", "Bo", "admin");
    await until(async () => (await boss.rows()).some((g) => !g.shared?.notRead));
    expect(boss.groups.canStop(flat)).toBe(true);
    team.before = (room) => { if (room === "groups") throw Object.assign(new Error("no"), { collabCode: "collab_forbidden" }); };
    expect(await said(boss.groups.stop(flat))).toBe("You can look at what is shared with Mini HQ, not change it.");
    expect((await boss.rows())[0]?.shared).toMatchObject({ by: "Asha" });
    team.before = null;
    await boss.groups.stop(flat);
    expect((await boss.rows())[0]).toMatchObject({ people: ["Me", "Asha", "Ben", "Cara"], myBalance: 0 });
    await until(async () => (await asha.rows()).length === 0);
  });
  it("stays through a lost connection, and goes with the access", async () => {
    ben.person.now({ online: false });
    await later(10);
    expect(await ben.rows()).toHaveLength(1);
    expect(await ben.groups.has("g_unknown")).toBeNull();
    ben.person.now({ online: true, allowed: false });
    await until(async () => (await ben.rows()).length === 0);
  });
  it("never takes a group of the person's own with it", async () => {
    // A teammate's entry in the list under the id of a group that is Ben's alone.
    const own = await ben.private("Bens own", ["Zoe"]), list = team.room("groups");
    list.set(own, { id: own, value: { v: 1, name: "Trap", currency: "INR", by: { id: "u1", name: "Asha" }, at: 1 }, seq: 99, by: "u1", at: 1 });
    team.tell("groups");
    await later(20);
    list.delete(own);
    team.tell("groups");
    await later(20);
    expect((await ben.rows()).find((g) => g.id === own)).toMatchObject({ name: "Bens own", people: ["Me", "Zoe"] });
  });
});

describe("a cost that was deleted", () => {
  beforeEach(async () => { await bothHave(); });
  const gone = async (who: Mini) => { const past = who.groups.past(flat); await past?.open(); return past?.deleted((of) => who.groups.inRoom(flat, of)) ?? []; };
  const rent = async (who: Mini): Promise<EntryOut> => (await who.full(flat)).entries.find((e) => e.what === "Rent") as EntryOut;

  it("is kept with who deleted it, and comes back for everyone as it was", async () => {
    asha.groups.show(flat); ben.groups.show(flat);
    const was = await rent(asha);
    await ben.here("sharedcosts.entry.delete.v1", { id: was.id });
    await until(async () => !(await asha.whats(flat)).length);
    const [it] = await gone(asha);
    expect(it).toMatchObject({ of: `e.${was.id}`, by: { name: "Ben" }, mine: false });
    if (!it) return;
    expect(asha.groups.goneOut(flat, it.of, it.value)).toEqual(was);
    await asha.groups.bringBack(flat, it);
    await until(async () => (await ben.whats(flat)).length === 1);
    expect(await rent(asha)).toEqual(was);
    expect(asha.did.at(-1)).toBe(`${flat} brought back a cost`);
    expect(await gone(ben)).toEqual([]);
  });
  it("comes back once when two people press at the same moment, and with somebody who was taken out since", async () => {
    asha.groups.show(flat); ben.groups.show(flat);
    await asha.here("sharedcosts.cost.add.v1", { group: flat, what: "Gas", amount: 60, paidBy: "Cara", splitBetween: ["Ben", "Cara"] } as never);
    const gas = (await asha.full(flat)).entries.find((e) => e.what === "Gas") as EntryOut;
    await asha.here("sharedcosts.entry.delete.v1", { id: gas.id });
    await asha.here("sharedcosts.entry.delete.v1", { id: (await rent(asha)).id });
    await asha.here("sharedcosts.person.remove.v1", { group: flat, person: "Cara" });
    await until(async () => (await ben.full(flat)).people.length === 2);
    const [a, b] = await Promise.all([gone(asha), gone(ben)]), of = `e.${gas.id}`;
    expect(a).toHaveLength(2);
    await Promise.all([asha.groups.bringBack(flat, a.find((g) => g.of === of) as never), ben.groups.bringBack(flat, b.find((g) => g.of === of) as never)]);
    await until(async () => (await asha.whats(flat)).length === 1 && (await ben.whats(flat)).length === 1);
    expect((await ben.full(flat)).people.map((p) => p.name)).toContain("Cara");
    expect(ben.told).toEqual([]);
  });
  it("is not kept when it was only taken back, and no longer once the deletion is undone", async () => {
    asha.groups.show(flat);
    const added = await asha.here("sharedcosts.cost.add.v1", { group: flat, what: "Gas", amount: 60, paidBy: "Cara" });
    await asha.undo(added.undo);
    expect(await gone(asha)).toEqual([]);
    const deleted = await asha.here("sharedcosts.entry.delete.v1", { id: (await rent(asha)).id });
    expect(await gone(asha)).toHaveLength(1);
    await asha.undo(deleted.undo);
    expect(await gone(asha)).toEqual([]);
    expect(await asha.whats(flat)).toEqual(["Rent"]);
  });
  it("does not wait for a connection to be deleted, and who may only look reads what was deleted", async () => {
    const vic = mini("u4", "Vic", "viewer");
    asha.groups.show(flat); ben.groups.show(flat);
    await until(async () => (await vic.rows()).some((g) => !g.shared?.notRead));
    await until(() => ben.groups.inRoom(flat, "g"));
    ben.person.now({ online: false });
    await ben.here("sharedcosts.entry.delete.v1", { id: (await rent(ben)).id });
    expect(await ben.whats(flat)).toEqual([]);
    ben.person.now({ online: true });
    await until(async () => !(await vic.whats(flat)).length);
    vic.groups.show(flat);
    await until(() => vic.groups.inRoom(flat, "g"));
    const [it] = await until(async () => { const all = await gone(vic); return all.length ? all : null; });
    expect(vic.groups.past(flat)?.canWrite).toBe(false);
    expect(await said(vic.groups.bringBack(flat, it as never))).toContain("not change it");
    expect(await gone(asha)).toHaveLength(1);
  });
});

it("does not show what was deleted in an earlier sharing, which an older Shared costs left behind", async () => {
  await bothHave();
  asha.groups.show(flat);
  await asha.here("sharedcosts.entry.delete.v1", { id: String((await asha.full(flat)).entries.find((e) => e.what === "Rent")?.id) });
  await asha.groups.past(flat)?.open();
  const kept = team.room(pastRoomName(roomOf(flat))), left = await until(() => (kept.size ? new Map(kept) : null));
  await asha.groups.stop(flat);
  expect(kept.size).toBe(0);
  for (const [id, e] of left) kept.set(id, e);
  await asha.groups.share(flat);
  expect(kept.size).toBe(0);
  await until(async () => (await ben.rows()).length === 1);
});

describe("while the app is open", () => {
  beforeEach(bothHave);
  it("keeps two rooms open at most, and none when it is out of sight", async () => {
    ben.groups.show(flat);
    await until(() => team.openFor("Ben").length === 2);
    ben.look(false);
    await later();
    expect(team.openFor("Ben")).toEqual([]);
    ben.look(true);
    await until(() => team.openFor("Ben").includes("groups"));
  });
  it("opens nothing in someone's personal Mini", async () => {
    ben.person.go("personal");
    await until(() => team.openFor("Ben").length === 0);
    expect(ben.groups.personal).toBe(true);
    ben.person.go("team");
    await until(() => team.openFor("Ben").includes("groups"));
  });
  it("says that a group was not read yet, not that everyone is even", async () => {
    const cara = createTestHost({ manifest, kv: { [`group:${flat}`]: { v: 1, id: flat, name: "Flat", currency: "INR", people: [], months: [], changed: 1, team: { scope: "w:1", project: "", place: "Mini HQ", by: { id: "u1", name: "Asha" }, self: "u3", unread: true } } } });
    expect(await cara.run(worker, "sharedcosts.groups.list.v1", {})).toMatchObject({ groups: [{ state: "Not read yet", mine: "Not read yet" }] });
    for (const a of ["explain", "insights", "summary", "export"]) expect(await said(cara.run(worker, `sharedcosts.${a}.v1`, { group: flat }))).toContain("has not been read on this computer yet");
    expect(JSON.stringify(await cara.run(worker, "sharedcosts.widget.balances.v1", {}))).toContain("Not read yet");
    expect(JSON.stringify(await cara.run(worker, "sharedcosts.launcher.balances.v1", {}))).not.toContain("Everyone is even");
  });
});

describe("a cost that a teammate asks about", () => {
  const link = async (m: Mini, name: string): Promise<void> => m.groups.iAm(flat, { id: (await m.full(flat)).people.find((p) => p.name === name)?.id ?? "" });
  const at = async (m: Mini, id: string): Promise<EntryOut | undefined> => (await m.full(flat)).entries.find((e) => e.id === id);
  const toCheck = async (m: Mini): Promise<number> => (await m.rows()).find((g) => g.id === flat)?.toCheck ?? 0;
  let rent: string;
  beforeEach(async () => { await bothHave(); for (const m of [asha, ben]) m.groups.show(flat); await link(ben, "Ben"); await until(async () => (await asha.full(flat)).people.find((p) => p.name === "Ben")?.linked); rent = only(await asha.full(flat)).id; ben.did.length = 0; });

  it("waits for whoever wrote it down, counts as it is, and is answered with one word that can be taken back", async () => {
    const { undo } = await ben.here("sharedcosts.cost.question.v1", { id: rent, text: "  I was\nnot there " });
    expect(await at(ben, rent)).toMatchObject({ value: 900, question: { by: "Ben", mine: true, toMe: false, text: "I was not there" } });
    await until(async () => (await toCheck(asha)) === 1);
    expect(await toCheck(ben)).toBe(0);
    expect(await at(asha, rent)).toMatchObject({ question: { by: "Ben", mine: false, toMe: true } });
    expect((await asha.rows())[0]).toMatchObject({ myBalance: 600 });
    expect(JSON.stringify(await asha.run("sharedcosts.widget.balances.v1", {}))).toContain("You get back ₹600. 1 cost to check");
    expect(await said(ben.here("sharedcosts.cost.answer.v1", { id: rent }))).toBe("Only whoever wrote the cost down or paid it can say that it is right.");
    expect(await said(asha.here("sharedcosts.cost.question.v1", { id: rent, open: false }))).toBe("Only whoever asked can take a question back.");
    expect(await said(asha.run("sharedcosts.cost.answer.v1", { id: rent }))).toBe("“Flat” is shared with Mini HQ. Open Shared costs to change it.");
    asha.did.length = 0;
    const answer = await asha.here("sharedcosts.cost.answer.v1", { id: rent });
    await until(async () => (await at(ben, rent))?.question?.kept === "Asha");
    expect(await toCheck(asha)).toBe(0);
    await asha.undo(answer.undo);
    await until(async () => { const q = (await at(ben, rent))?.question; return q && !q.kept; });
    expect(asha.did.map((d) => d.replace(`${flat} `, ""))).toEqual(["answered a question about a cost", "took a change back"]);
    await until(async () => (await toCheck(asha)) === 1);
    await ben.undo(undo);
    await until(async () => !(await at(asha, rent))?.question);
    expect(ben.did.map((d) => d.replace(`${flat} `, ""))).toEqual(["asked about a cost", "took a change back"]);
  });
  it("is there again when the change that answered it is taken back", async () => {
    await ben.here("sharedcosts.cost.question.v1", { id: rent, text: "It was 800" });
    await until(async () => (await at(asha, rent))?.question);
    const { undo } = await asha.here("sharedcosts.cost.update.v1", { id: rent, amount: 800 });
    await until(async () => (await at(ben, rent))?.amount === 800);
    expect((await at(ben, rent))?.question).toBeUndefined();
    await asha.undo(undo);
    await until(async () => (await at(ben, rent))?.amount === 900);
    expect(await at(ben, rent)).toMatchObject({ question: { by: "Ben", text: "It was 800", mine: true } });
  });
  it("is answered by a change to it, and can be asked about again after a word that it is right", async () => {
    await ben.here("sharedcosts.cost.question.v1", { id: rent });
    await until(async () => (await toCheck(asha)) === 1);
    await asha.here("sharedcosts.cost.answer.v1", { id: rent });
    await until(async () => (await at(ben, rent))?.question?.kept);
    await ben.here("sharedcosts.cost.question.v1", { id: rent, text: "It was 800" });
    await until(async () => (await toCheck(asha)) === 1);
    await asha.here("sharedcosts.cost.update.v1", { id: rent, amount: 800 });
    await until(async () => (await at(ben, rent))?.amount === 800);
    expect((await at(ben, rent))?.question).toBeUndefined();
    expect(await toCheck(asha)).toBe(0);
  });
  it("is asked by one person at a time, who is in the group and did not write it down", async () => {
    expect(await said(asha.here("sharedcosts.cost.question.v1", { id: rent }))).toBe("You wrote this down yourself, so change it instead.");
    const cara = mini("u3", "Cara");
    await until(async () => (await cara.rows()).some((g) => g.id === flat && !g.shared?.notRead));
    cara.groups.show(flat);
    expect(await said(cara.here("sharedcosts.cost.question.v1", { id: rent }))).toBe("Say first who you are in this group.");
    await ben.here("sharedcosts.cost.question.v1", { id: rent });
    await link(cara, "Cara");
    await until(async () => (await at(cara, rent))?.question);
    expect(await at(cara, rent)).toMatchObject({ question: { by: "Ben", mine: false, toMe: false } });
    expect(await said(cara.here("sharedcosts.cost.question.v1", { id: rent }))).toBe("A teammate asks about this cost already.");
    expect(await said(ben.here("sharedcosts.cost.question.v1", { id: rent, text: "x".repeat(201) }))).toBe("A question can be up to 200 characters.");
    const { entry } = await ben.here("sharedcosts.payment.add.v1", { group: flat, from: "Me", to: "Asha", amount: 5 });
    expect(await said(ben.here("sharedcosts.cost.question.v1", { id: entry.id }))).toBe("That is a payment. A question is about a cost.");
  });
  it("is for who paid it too, and is gone once the group is one person's own", async () => {
    const { entry } = await ben.here("sharedcosts.cost.add.v1", { group: flat, what: "Taxi", amount: 30, paidBy: "Asha" });
    await until(async () => at(asha, entry.id));
    const cara = mini("u3", "Cara");
    await until(async () => (await cara.rows()).some((g) => g.id === flat && !g.shared?.notRead));
    cara.groups.show(flat);
    await link(cara, "Cara");
    await until(async () => at(cara, entry.id));
    await cara.here("sharedcosts.cost.question.v1", { id: entry.id });
    for (const m of [asha, ben]) await until(async () => (await toCheck(m)) === 1);
    await asha.groups.stop(flat);
    for (const e of (await asha.full(flat)).entries) expect(e.question).toBeUndefined();
    expect(await toCheck(asha)).toBe(0);
    expect(await said(asha.run("sharedcosts.cost.question.v1", { id: entry.id }))).toBe("Only you keep this group, so there is nobody to ask.");
  });
});

describe("a cost that comes every month", () => {
  const months = async (m: Mini): Promise<(string | undefined)[][]> => (await m.full(flat)).entries.filter((e) => e.what === "Net").map((e) => [e.date, e.next]);
  let net: string;
  beforeEach(async () => {
    await bothHave();
    for (const m of [asha, ben]) m.groups.show(flat);
    net = (await asha.here("sharedcosts.cost.add.v1", { group: flat, what: "Net", amount: 60, date: "2026-10-31", paidBy: "Asha", monthly: true })).entry.id;
    await until(async () => (await months(ben)).length === 1);
  });

  it("can be added by anyone in the group, and is written down as theirs", async () => {
    expect(await months(ben)).toEqual([["2026-10-31", "2026-11-30"]]);
    ben.did.length = 0;
    const { entry, undo } = await ben.here("sharedcosts.cost.again.v1", { id: net });
    await until(async () => (await months(asha)).length === 2);
    expect(await months(asha)).toEqual([["2026-11-30", "2026-12-31"], ["2026-10-31", undefined]]);
    expect((await asha.full(flat)).entries.find((e) => e.id === entry.id)).toMatchObject({ addedBy: "Ben", paid: [{ person: "Asha", amount: 60 }] });
    expect(ben.did.map((d) => d.replace(`${flat} `, ""))).toEqual(["added a cost"]);
    await ben.undo(undo);
    await until(async () => (await months(asha)).length === 1);
  });
  it("is there once when two people add it at the same moment", async () => {
    const both = await Promise.all([asha, ben].map((m) => said(m.here("sharedcosts.cost.again.v1", { id: net }).then(() => {}))));
    expect(both.filter((x) => x === "it went through")).toHaveLength(1);
    for (const m of [asha, ben]) await until(async () => (await months(m)).length === 2);
    expect((await asha.full(flat)).entries).toHaveLength(3);
  });
  it("has its days in the Schedule of everyone it is for, once they have said who they are", async () => {
    expect((await ben.run("sharedcosts.dates.list.v1", { from: "2190-03-01", to: "2190-03-31" })).dates).toEqual([]);
    await ben.groups.iAm(flat, { id: (await ben.full(flat)).people.find((p) => p.name === "Ben")?.id ?? "" });
    await asha.here("sharedcosts.cost.add.v1", { group: flat, what: "Lessons", amount: 20, date: "2026-11-30", for: ["me"], monthly: true });
    expect((await asha.run("sharedcosts.dates.list.v1", { from: "2190-03-01", to: "2190-03-31" })).dates).toHaveLength(2);
    await until(async () => (await ben.full(flat)).entries.length === (await asha.full(flat)).entries.length);
    for (const m of [asha, ben]) expect((await m.run("sharedcosts.dates.list.v1", { from: "2190-03-01", to: "2190-03-31" })).dates.map((d) => [d.day, d.title, d.open.params]).filter(([, title]) => m === ben || title !== "Lessons, Flat")).toEqual([["2190-03-31", "Net, Flat", { group: flat }]]);
  });
  it("goes on coming when the group is no longer shared", async () => {
    await asha.groups.stop(flat);
    expect(await months(asha)).toEqual([["2026-10-31", "2026-11-30"]]);
    await asha.run("sharedcosts.cost.again.v1", { id: net });
    expect(await months(asha)).toEqual([["2026-11-30", "2026-12-31"], ["2026-10-31", undefined]]);
  });
});

describe("the list of groups", () => {
  it("has a teammate's change to a group that is not on screen, right away", async () => {
    await bothHave();
    await ben.groups.iAm(flat, { id: (await ben.full(flat)).people.find((p) => p.name === "Ben")?.id ?? "" });
    asha.groups.show(flat);
    for (const [amount, owes] of [[90, -330], [30, -340], [60, -360]] as const) {
      await asha.here("sharedcosts.cost.add.v1", { group: flat, what: "Milk", amount, paidBy: "me" });
      await until(async () => (await ben.rows())[0]?.myBalance === owes);
    }
    // What stands in the list for everyone says that something changed, not what.
    expect(JSON.stringify([...team.room("groups").values()])).not.toContain("Milk");
  });
});

describe("what the team is told of a change", () => {
  const did = (m: Mini): string[] => m.did.splice(0).map((d) => d.replace(`${flat} `, ""));
  beforeEach(async () => { await bothHave(); expect(did(asha)).toEqual(["shared it"]); asha.groups.show(flat); ben.groups.show(flat); });
  it("says what was done, with no amount and nobody's name, and says it only of the person's own changes", async () => {
    const ben_ = (await ben.full(flat)).people.find((p) => p.name === "Ben");
    await ben.groups.iAm(flat, { id: ben_?.id ?? "" });
    const { entry, undo } = await ben.here("sharedcosts.cost.add.v1", { group: flat, what: "Gift for Cara", amount: 40 });
    await ben.here("sharedcosts.cost.update.v1", { id: entry.id, amount: 45 });
    const paid = await ben.here("sharedcosts.payment.add.v1", { group: flat, from: "Asha", to: "Cara", amount: 10 });
    await ben.here("sharedcosts.payment.update.v1", { id: paid.entry.id, amount: 12 });
    await ben.here("sharedcosts.entry.delete.v1", { id: paid.entry.id });
    await ben.here("sharedcosts.person.save.v1", { group: flat, name: "Zoe" });
    const named = await ben.here("sharedcosts.group.update.v1", { group: flat, name: "The flat" });
    await ben.undo(named.undo as Undo);
    const away = await ben.here("sharedcosts.group.update.v1", { group: flat, archived: true });
    expect(away.group.archived).toBe(true);
    await ben.here("sharedcosts.group.update.v1", { group: flat, archived: false });
    expect(did(ben)).toEqual(["added a cost", "changed a cost", "wrote down a payment", "changed a payment", "deleted a payment", "changed who is in the group", "changed the group’s details", "took a change back", "archived the group", "brought the group back into use"]);
    expect(undo).toBeTruthy();
    expect(did(asha)).toEqual([]);
  });
  it("says that a payment was confirmed", async () => {
    await ben.groups.iAm(flat, { id: (await ben.full(flat)).people.find((p) => p.name === "Ben")?.id ?? "" });
    const { entry } = await asha.here("sharedcosts.payment.add.v1", { group: flat, from: "Me", to: "Ben", amount: 10 });
    await until(async () => (await ben.full(flat)).entries.length === 2);
    await ben.here("sharedcosts.payment.confirm.v1", { id: entry.id });
    expect(did(ben)).toEqual(["confirmed a payment"]);
  });
  it("says there is no room left when the shared group is full, and that something is too long only when it is", async () => {
    await ben.groups.iAm(flat, { id: (await ben.full(flat)).people.find((p) => p.name === "Ben")?.id ?? "" });
    const refuse = (detail?: object) => { team.before = () => { throw Object.assign(new Error("no"), { collabCode: "collab_too_large", ...(detail ? { detail } : {}) }); }; };
    refuse({ entries: 2000, bytes: 90_000, maxEntries: 2000, maxRoomBytes: 4_194_304 });
    expect(await said(ben.here("sharedcosts.cost.add.v1", { group: flat, what: "Milk", amount: 2 }))).toBe("There is no room left for this. Take something out first, then try again.");
    refuse();
    expect(await said(ben.here("sharedcosts.cost.add.v1", { group: flat, what: "Milk", amount: 2 }))).toContain("too long to be shared");
    team.before = null;
  });
  it("tells nothing of a change that was refused, that is the person's own, or that waits for a connection", async () => {
    await ben.groups.iAm(flat, { id: (await ben.full(flat)).people.find((p) => p.name === "Ben")?.id ?? "" });
    team.before = () => { throw Object.assign(new Error("no"), { collabCode: "collab_forbidden" }); };
    expect(await said(ben.here("sharedcosts.cost.add.v1", { group: flat, what: "Milk", amount: 2 }))).toContain("not change it");
    team.before = null;
    await ben.here("sharedcosts.group.update.v1", { group: flat, intoSpending: true });
    ben.person.now({ online: false });
    await later(5);
    expect(await said(ben.here("sharedcosts.cost.add.v1", { group: flat, what: "Tea", amount: 3 }))).toBe("it went through");
    expect(did(ben)).toEqual([]);
  });
});
