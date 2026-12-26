// Several people's Minis over one team: what sharing a trip does to each one's storage, and what happens when two of them change
// something at once, lose the connection, or lose the trip.
import { giveUpSeats, handOver, takeBack, takeSeats } from "../src/leaving";
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { type Invoke, putOn } from "../src/alongside";
import { addBring, giveBring, tickBring, updateBring } from "../src/bring";
import type { TripRow } from "../src/core";
import { goneWords } from "../src/DeletedThings";
import { bestOf, suggestDates, type DatesOut } from "../src/dates";
import { addDays, localDay } from "../src/days";
import { shownOf } from "../src/team";
import { type Made, TeamTrips } from "../src/teamRooms";
import worker, { type Actions, type TripOut, type Undo } from "../src/worker";
import { fakeSchedule } from "./schedule";
import { schedule } from "./neighbourApps";
import { misfit, type Schema } from "./schema";
import { later, type Person, Team } from "./teamHarness";

let team: Team;
const going: (() => void)[] = [];
/** One person's Mini: its storage, its worker, and the open app. */
class Mini {
  readonly host: TestHost;
  readonly told: string[] = [];
  /** What the team was told that this person did. */
  readonly did: string[] = [];
  readonly trips: TeamTrips;
  /** Their own Schedule. */
  readonly calendar = schedule();
  readonly invoke: Invoke = (action, input) => (this.calendar.actions[action as keyof Mini["calendar"]["actions"]] as (i: unknown) => Promise<never>)(input);
  private active: (on: boolean) => void = () => {};
  constructor(readonly person: Person) {
    this.host = createTestHost({ manifest, ...(team.kind === "project" ? { context: { workspace: "local:ws_1", project: "p1" } } : {}) });
    this.trips = new TeamTrips({ cap: this.host.ctx.cap, collab: person.collab, invoke: this.invoke, changed: () => {}, tell: (t) => this.told.push(t), did: (id, words) => this.did.push(`${id} ${words}`), onActive: (cb) => { this.active = cb; cb(true); return () => {}; } });
    going.push(this.trips.start());
  }
  look(on: boolean): void { this.active(on); }
  /** What the Agent, the launcher, a widget and the reminder reach: the worker alone. */
  async run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> {
    const out = await this.host.run(worker, action, input) as Awaited<Actions[K]["output"]>;
    if (!/widget|launcher/.test(action)) expect(misfit(JSON.parse(JSON.stringify(out)), (manifest.actions.find((a) => a.id === action)?.output ?? {}) as Schema), action).toBeNull();
    return out;
  }
  /** The same action as the open app runs it. */
  here<K extends keyof Actions & string>(action: K, input: Actions[K]["input"], made?: Made): Promise<Actions[K]["output"]> {
    return this.trips.run((ctx) => (worker[action] as (i: unknown, c: unknown) => Promise<Actions[K]["output"]>)(input, ctx), made, input as object);
  }
  undo(u: Undo): Promise<unknown> { return this.here(u.action as keyof Actions, u.input as never, { undo: true }); }
  async rows(): Promise<TripRow[]> { return (await this.run("trips.list.v1", {})).trips; }
  full(trip: string): Promise<TripOut> { return this.run("trips.get.v1", { trip, bookings: true }); }
  async ideas(trip: string): Promise<string[]> { return (await this.full(trip)).ideas.map((e) => e.text); }
}
const mini = (id: string, name: string, role?: string): Mini => new Mini(team.person(id, name, role));
async function until<T>(read: () => Promise<T> | T): Promise<NonNullable<T>> {
  for (let i = 0; i < 400; i++) { const v = await read(); if (v) return v as NonNullable<T>; await later(2); }
  throw new Error(`Never: ${read}`);
}
const said = (p: Promise<unknown>): Promise<string> => p.then(() => "it went through", (e: Error) => e.message);
const idOf = (t: TripOut, title: string): string => t.bookings.find((b) => b.title === title)?.id ?? t.ideas.find((e) => e.text === title)?.id ?? "";

let asha: Mini, ben: Mini, lisbon: string;
async function begin(kind: "workspace" | "project" = "workspace"): Promise<void> {
  team = new Team(kind);
  asha = mini("u1", "Asha");
  ben = mini("u2", "Ben");
  lisbon = (await asha.run("trips.add.v1", { name: "Lisbon", from: "2030-09-12", to: "2030-09-15" })).trip.id;
  await asha.run("trips.plan.add.v1", { trip: lisbon, text: "Tram 28" });
  await asha.run("trips.booking.add.v1", { trip: lisbon, type: "stay", title: "Hotel Alma", code: "HX7K2P", phone: "+351 1" });
  await asha.run("trips.packing.add.v1", { trip: lisbon, item: "Diary" });
  await until(() => asha.trips.has("x").then((h) => h === false));
}
/** Asha has shared the trip, and Ben's Mini has read it. */
async function bothHave(codes = false): Promise<void> {
  await asha.trips.share(lisbon, codes);
  await until(async () => (await ben.rows()).some((t) => t.id === lisbon && !t.shared?.unread));
}
beforeEach(() => begin());
afterEach(() => { for (const stop of going.splice(0)) stop(); });

it("tells each of them who has no way there yet", async () => {
  await bothHave();
  await ben.trips.going(lisbon, true);
  await asha.here("trips.booking.add.v1", { trip: lisbon, type: "flight", title: "TP 551", from: "2030-09-12", toTime: "10:05", for: ["me"] });
  for (const who of [asha, ben]) {
    await who.trips.writer().fresh(lisbon);
    expect((await who.full(lisbon)).coming).toMatchObject({ way: "there", none: ["u2"], ways: [{ title: "TP 551", text: "Arrives Thu 12 Sep, 10:05", who: ["u1"] }] });
  }
});

describe("wanting an idea", () => {
  const wanted = async (who: Mini) => (await who.full(lisbon)).ideas.map((e) => [e.text, !!e.iWant, e.wants ?? []]);
  let tram: string, fado: string;
  beforeEach(async () => {
    await bothHave();
    await ben.here("trips.plan.add.v1", { trip: lisbon, text: "Fado" });
    await asha.trips.writer().fresh(lisbon);
    const all = await asha.full(lisbon);
    tram = idOf(all, "Tram 28"); fado = idOf(all, "Fado");
  });
  const fresh = async (): Promise<void> => { for (const who of [asha, ben]) await who.trips.writer().fresh(lisbon); };

  it("is said by each person for themselves, seen by the others, and taken back", async () => {
    await Promise.all([asha.trips.want(lisbon, fado, true), ben.trips.want(lisbon, fado, true)]);
    await fresh();
    expect(await wanted(asha)).toEqual([["Fado", true, ["Ben"]], ["Tram 28", false, []]]);
    expect(await wanted(ben)).toEqual([["Fado", true, ["Asha"]], ["Tram 28", false, []]]);
    await ben.trips.want(lisbon, tram, true);
    await ben.trips.want(lisbon, fado, false);
    await fresh();
    expect(await wanted(asha)).toEqual([["Tram 28", false, ["Ben"]], ["Fado", true, []]]);
  });
  it("is kept when two presses of one person cross, on one computer or two", async () => {
    const other = mini("u2", "Ben");
    await until(async () => (await other.rows()).some((t) => t.id === lisbon && !t.shared?.unread));
    await Promise.all([ben.trips.want(lisbon, tram, true), other.trips.want(lisbon, fado, true)]);
    await fresh();
    expect(await wanted(asha)).toEqual([["Tram 28", false, ["Ben"]], ["Fado", false, ["Ben"]]]);
  });
  it("comes back with an idea whose deletion is undone, and is nobody's change to it", async () => {
    await ben.trips.want(lisbon, tram, true);
    await asha.trips.writer().fresh(lisbon);
    const gone = await asha.here("trips.remove.v1", { trip: lisbon, items: [tram] });
    await fresh();
    expect(await said(ben.trips.want(lisbon, tram, true))).toBe("A teammate deleted this idea.");
    await asha.undo(gone.undo);
    await fresh();
    expect(await wanted(asha)).toContainEqual(["Tram 28", false, ["Ben"]]);
    // A copy of the trip is one's own: nobody wants anything there.
    const copy = await asha.run("trips.duplicate.v1", { trip: lisbon, name: "Again" });
    expect((await asha.full(copy.trip.id)).ideas.every((e) => !e.iWant && !e.wants)).toBe(true);
  });
  it("waits for the connection, and is not for who may only look", async () => {
    ben.trips.show(lisbon);
    await ben.trips.writer().fresh(lisbon);
    ben.person.now({ online: false });
    await ben.trips.want(lisbon, tram, true);
    expect(await wanted(ben)).toContainEqual(["Tram 28", true, []]);
    ben.person.now({ online: true });
    await until(async () => { await fresh(); return (await wanted(asha)).some(([t, , w]) => t === "Tram 28" && (w as string[]).includes("Ben")); });
    const vic = mini("u3", "Vic", "viewer");
    await until(async () => (await vic.rows()).some((t) => t.id === lisbon && !t.shared?.unread));
    expect(await said(vic.trips.want(lisbon, tram, true))).toBe("You can look at “Lisbon”, not change it.");
    expect((await vic.full(lisbon)).ideas[0]).toMatchObject({ text: "Tram 28", wants: ["Ben"] });
  });
});

describe("sitting something out", () => {
  const DAY = "2030-09-13", fresh = async (...all: Mini[]): Promise<void> => { for (const who of all.length ? all : [asha, ben]) await who.trips.writer().fresh(lisbon); };
  /** Everything on a day, with who sits it out as this person reads it. */
  const plan = async (who: Mini) => { const { days, outside } = await who.full(lisbon); return [...days.flatMap((d) => d.entries), ...outside].map((e) => [e.text, !!e.iSitOut, e.sitOut ?? []]); };
  const next = async (who: Mini) => (await who.run("trips.list.v1", {})).next?.plan.map((e) => e.text);
  let boat: string, tram: string;
  beforeEach(async () => {
    await bothHave();
    boat = (await asha.here("trips.plan.add.v1", { trip: lisbon, text: "Boat trip", day: DAY })).item.id;
    tram = idOf(await asha.full(lisbon), "Tram 28");
    await asha.here("trips.plan.update.v1", { trip: lisbon, item: tram, day: DAY, time: "18:00" });
    await ben.trips.going(lisbon, true);
    await fresh();
  });

  it("is kept from both when two press at once, seen by the others, and taken back", async () => {
    await Promise.all([asha.trips.sitOut(lisbon, boat, true), ben.trips.sitOut(lisbon, boat, true)]);
    await fresh();
    expect(await plan(asha)).toEqual([["Tram 28", false, []], ["Boat trip", true, ["Ben"]]]);
    expect(await plan(ben)).toEqual([["Tram 28", false, []], ["Boat trip", true, ["Asha"]]]);
    expect([await next(asha), await next(ben)]).toEqual([["Tram 28"], ["Tram 28"]]);
    await ben.trips.sitOut(lisbon, boat, false);
    await fresh();
    expect(await plan(ben)).toEqual([["Tram 28", false, []], ["Boat trip", false, ["Asha"]]]);
    expect([await next(asha), await next(ben)]).toEqual([["Tram 28"], ["Tram 28", "Boat trip"]]);
  });
  it("is kept when two presses of one person cross, and beside a teammate's change to the thing", async () => {
    const other = mini("u2", "Ben");
    await until(async () => (await other.rows()).some((t) => t.id === lisbon && !t.shared?.unread));
    await Promise.all([ben.trips.sitOut(lisbon, boat, true), other.trips.sitOut(lisbon, tram, true), asha.here("trips.plan.update.v1", { trip: lisbon, item: boat, note: "Bring a hat" })]);
    await fresh();
    expect(await plan(asha)).toEqual([["Tram 28", false, ["Ben"]], ["Boat trip", false, ["Ben"]]]);
    expect(JSON.stringify(await asha.full(lisbon))).toContain("Bring a hat");
  });
  it("goes along to another day, waits while the thing is an idea, and ends when the person wants it after all", async () => {
    await ben.trips.sitOut(lisbon, boat, true);
    const to = async (day: string) => { await asha.here("trips.plan.update.v1", { trip: lisbon, item: boat, day }); await fresh(); };
    await to("2030-09-15");
    expect(await plan(ben)).toContainEqual(["Boat trip", true, []]);
    await to("");
    expect((await ben.full(lisbon)).ideas).toMatchObject([{ text: "Boat trip" }]);
    expect((await ben.full(lisbon)).ideas[0]).not.toHaveProperty("iSitOut");
    expect(await said(ben.trips.sitOut(lisbon, boat, true))).toBe("This is an idea without a day now, so there is nothing to sit out.");
    await to(DAY);
    expect(await plan(ben)).toContainEqual(["Boat trip", true, []]);
    await to("");
    await ben.trips.want(lisbon, boat, true);
    await to(DAY);
    expect(await plan(ben)).toContainEqual(["Boat trip", false, []]);
  });
  it("comes back with a thing whose deletion is undone, and is not in a copy of the trip", async () => {
    await ben.trips.sitOut(lisbon, boat, true);
    await fresh();
    const gone = await asha.here("trips.remove.v1", { trip: lisbon, items: [boat] });
    await fresh();
    expect(await said(ben.trips.sitOut(lisbon, boat, true))).toBe("A teammate deleted this.");
    await asha.undo(gone.undo);
    await fresh();
    expect(await plan(asha)).toContainEqual(["Boat trip", false, ["Ben"]]);
    const copy = await ben.run("trips.duplicate.v1", { trip: lisbon, name: "Again", from: "2031-09-12" });
    expect(JSON.stringify(await ben.full(copy.trip.id))).not.toMatch(/sitOut/i);
  });
  it("comes back also when the person said it of something else in between", async () => {
    await ben.trips.sitOut(lisbon, boat, true);
    await fresh();
    const gone = await asha.here("trips.remove.v1", { trip: lisbon, items: [boat] });
    await fresh();
    await ben.trips.sitOut(lisbon, tram, true);
    await fresh();
    await asha.undo(gone.undo);
    await fresh();
    expect(await plan(asha)).toEqual([["Tram 28", false, ["Ben"]], ["Boat trip", false, ["Ben"]]]);
  });
  it("is not said of who does not go any more, and only who goes can say it", async () => {
    await ben.trips.sitOut(lisbon, boat, true);
    await ben.trips.going(lisbon, false);
    await fresh();
    expect(await plan(asha)).toContainEqual(["Boat trip", false, []]);
    expect(await said(ben.trips.sitOut(lisbon, tram, true))).toBe("Say that you are going first.");
    await ben.trips.going(lisbon, true);
    await fresh();
    expect(await plan(asha)).toContainEqual(["Boat trip", false, ["Ben"]]);
  });
  it("waits for the connection, and is not for who may only look", async () => {
    ben.trips.show(lisbon);
    await fresh(ben);
    ben.person.now({ online: false });
    await ben.trips.sitOut(lisbon, boat, true);
    expect(await plan(ben)).toContainEqual(["Boat trip", true, []]);
    ben.person.now({ online: true });
    await until(async () => { await fresh(); return JSON.stringify(await plan(asha)).includes('"Boat trip",false,["Ben"]'); });
    const vic = mini("u3", "Vic", "viewer");
    await until(async () => (await vic.rows()).some((t) => t.id === lisbon && !t.shared?.unread));
    expect(await said(vic.trips.sitOut(lisbon, boat, true))).toBe("You can look at “Lisbon”, not change it.");
    expect(await plan(vic)).toContainEqual(["Boat trip", false, ["Ben"]]);
  });
  it("is gone once the trip is one's own again, and does not come back when it is shared once more", async () => {
    await asha.trips.sitOut(lisbon, boat, true);
    await asha.trips.stop(lisbon);
    expect(JSON.stringify(await asha.full(lisbon))).not.toMatch(/sitOut/i);
    expect(await next(asha)).toContain("Boat trip");
    await asha.trips.share(lisbon, false);
    await fresh(asha);
    expect(await plan(asha)).toContainEqual(["Boat trip", false, []]);
  });
});

describe("finding dates that suit", () => {
  const suited = async (who: Mini) => ((await who.full(lisbon)).dates ?? []).map((d) => [d.text, d.iCan, d.can, d.addedBy]);
  const fresh = async (): Promise<void> => { for (const who of [asha, ben]) await who.trips.writer().fresh(lisbon); };
  const suggest = (who: Mini, from: string, to: string) => suggestDates(who.trips.ctx(), lisbon, from, to);
  beforeEach(async () => { await asha.run("trips.update.v1", { trip: lisbon, from: "", to: "", when: "Some time in May" }); await bothHave(); ben.trips.show(lisbon); });

  it("goes from two suggestions to the trip's own dates, and Undo opens the question again", async () => {
    const [late, early] = [await suggest(asha, "2030-05-21", "2030-05-28"), await suggest(ben, "2030-05-14", "2030-05-21")];
    await fresh();
    await Promise.all([asha.trips.can(lisbon, late.id, true), ben.trips.can(lisbon, late.id, true), ben.trips.can(lisbon, early.id, true)]);
    await fresh();
    expect(await suited(asha)).toEqual([["14 to 21 May 2030", false, ["Ben"], "Ben"], ["21 to 28 May 2030", true, ["Ben"], undefined]]);
    expect(bestOf((await ben.full(lisbon)).dates ?? [])?.id).toBe(late.id);
    const set = await ben.here("trips.update.v1", { trip: lisbon, from: "2030-05-21", to: "2030-05-28" });
    await fresh();
    expect((await asha.full(lisbon)).trip.dates).toBe("21 to 28 May 2030");
    expect((await asha.full(lisbon)).dates).toBeUndefined();
    expect(await said(suggest(asha, "2030-06-01", "2030-06-02"))).toBe("“Lisbon” has its dates by now.");
    await ben.undo(set.undo);
    await fresh();
    expect((await asha.full(lisbon)).trip.when).toBe("Some time in May");
    expect((await suited(asha)).length).toBe(2);
    expect(ben.did.map((d) => d.replace(`${lisbon} `, ""))).toEqual(["suggested dates", "said which dates suit them", "said which dates suit them", "set the dates", "took a change back"]);
  });
  it("reaches whoever does not have the trip on screen", async () => {
    const vic = mini("u3", "Vic", "viewer");
    await until(async () => (await vic.rows()).some((t) => t.id === lisbon && !t.shared?.unread));
    await ben.here("trips.update.v1", { trip: lisbon, from: "2030-05-21", to: "2030-05-28" });
    await until(async () => (await vic.rows()).find((t) => t.id === lisbon)?.dates === "21 to 28 May 2030");
  });
  it("takes a suggestion away and brings it back with whom it suits, and nobody can say so meanwhile", async () => {
    const { id } = await suggest(asha, "2030-05-14", "2030-05-21");
    await fresh();
    await ben.trips.can(lisbon, id, true);
    const gone = await asha.here("trips.remove.v1", { trip: lisbon, items: [id] });
    expect(gone.removed).toEqual(["14 to 21 May 2030"]);
    await fresh();
    expect(await suited(ben)).toEqual([]);
    expect(await said(ben.trips.can(lisbon, id, true))).toBe("A teammate deleted these dates.");
    await asha.undo(gone.undo);
    await fresh();
    expect(await suited(asha)).toEqual([["14 to 21 May 2030", false, ["Ben"], undefined]]);
  });
  it("refuses what makes no sense, and is only for a trip that is shared", async () => {
    await suggest(asha, "2030-05-14", "2030-05-21");
    await fresh();
    expect(await said(suggest(ben, "2030-05-14", "2030-05-21"))).toBe("14 to 21 May 2030 is suggested already.");
    expect(await said(suggest(ben, "", ""))).toBe("Give the first day.");
    expect(await said(suggest(ben, "2030-05-14", "2030-05-13"))).toBe("The last day is before the first one. Change one of them.");
    expect(await said(suggest(ben, "2020-05-14", "2020-05-21"))).toBe("These days are over already. Pick later ones.");
    const own = (await asha.run("trips.add.v1", { name: "Porto" })).trip.id;
    expect(await said(suggestDates(asha.trips.ctx(), own, "2030-05-14", "2030-05-21"))).toBe("“Porto” is not shared any more.");
    for (let i = 1; i < 12; i++) await suggest(asha, addDays("2030-06-01", i), addDays("2030-06-05", i));
    expect(await said(suggest(asha, "2030-07-20", "2030-07-21"))).toBe("There can be at most 12 suggested dates. Delete some first.");
  });
  it("names the best only when more people can than on any other", () => {
    const d = (id: string, iCan: boolean, ...can: string[]): DatesOut => ({ id, from: "2030-05-14", to: "2030-05-21", text: id, days: 8, iCan, can });
    expect(bestOf([])).toBeNull();
    expect(bestOf([d("a", true)])).toBeNull();
    expect(bestOf([d("a", true, "Ben"), d("b", false, "Ben", "Vic")])).toBeNull();
    expect(bestOf([d("a", true), d("b", false, "Ben", "Vic")])?.id).toBe("b");
  });
});

describe("sharing", () => {
  it("reaches a teammate with the plan and the bookings, and never with the packing list, a kept code or another trip", async () => {
    await asha.run("trips.add.v1", { name: "Surprise for Ben" });
    await bothHave();
    const [row, ...more] = await ben.rows();
    expect(more).toEqual([]);
    expect(row).toMatchObject({ name: "Lisbon", shared: { with: "Mini HQ", by: "Asha", mine: false, iGo: false, going: ["Asha"] } });
    const there = await ben.full(lisbon);
    expect(there.ideas).toMatchObject([{ text: "Tram 28", addedBy: "Asha" }]);
    expect(there.bookings).toMatchObject([{ title: "Hotel Alma", addedBy: "Asha", codeWith: "Asha", hasCode: false }]);
    expect(there.packing.groups).toEqual([]);
    expect(JSON.stringify([...team.rooms].map(([n, r]) => [n, [...r]]))).not.toMatch(/Surprise|Diary|HX7K2P|\+351/);
    // For Asha nothing is gone.
    const mine = await asha.full(lisbon);
    expect(mine.bookings).toMatchObject([{ code: "HX7K2P", phone: "+351 1", onlyYou: true }]);
    expect(mine.ideas[0]).not.toHaveProperty("addedBy");
    expect(mine.packing.groups[0]?.items).toMatchObject([{ name: "Diary" }]);
  });
  it("takes the codes along when the person says so", async () => {
    await bothHave(true);
    expect((await ben.full(lisbon)).bookings).toMatchObject([{ code: "HX7K2P", phone: "+351 1", hasCode: true }]);
  });
  it("is not a teammate's next trip until they say that they go", async () => {
    await bothHave();
    expect((await ben.run("trips.list.v1", {})).next).toBeUndefined();
    expect(JSON.stringify(await ben.run("trips.widget.next.v1", {}))).not.toContain("Lisbon");
    expect(await said(ben.run("trips.packing.add.v1", { item: "Socks" }))).not.toBe("it went through");
    await ben.trips.going(lisbon, true);
    expect((await ben.run("trips.list.v1", {})).next?.id).toBe(lisbon);
    expect(JSON.stringify(await ben.run("trips.widget.next.v1", {}))).toContain("Lisbon");
    await until(async () => { await asha.trips.writer().fresh(lisbon); return (await asha.rows())[0]?.shared?.going.join() === "Ben"; });
    await ben.trips.going(lisbon, false);
    expect((await ben.rows())[0]?.shared).toMatchObject({ iGo: false, going: ["Asha"] });
  });
  it("is not given to other apps as a teammate's next trip or among their dates until they say that they go", async () => {
    await bothHave();
    const dates = async () => (await ben.host.run<{ dates: { title: string }[] }>(worker, "trips.dates.list.v1", { from: "2030-09-12", to: "2030-09-12" }, { actor: { kind: "app", appId: "dev.mini.schedule" } })).dates.map((d) => d.title);
    expect([(await ben.run("trips.next.v1", {})).count, await dates()]).toEqual([0, []]);
    await ben.trips.going(lisbon, true);
    expect([(await ben.run("trips.next.v1", {})).trip?.id, await dates()]).toEqual([lisbon, ["Lisbon"]]);
  });
  it("leaves the trip alone when it does not go through, and can be tried again", async () => {
    team.before = (room) => { if (room === "trips") throw Object.assign(new Error("no"), { collabCode: "collab_offline" }); };
    expect(await said(asha.trips.share(lisbon, false))).toBe("This needs a connection to Mini HQ. Nothing was changed. Try again when you are online.");
    expect((await asha.rows())[0]?.shared).toBeUndefined();
    expect(team.room(`trip.${lisbon}`).size).toBe(0);
    team.before = null;
    asha.person.now({ online: false });
    expect(await said(asha.trips.share(lisbon, false))).toContain("needs a connection");
    asha.person.now({ online: true });
    // Something is left of an earlier time: it is not part of the trip now.
    team.room(`trip.${lisbon}`).set("p.old0000001", { id: "p.old0000001", value: { v: 1, text: "Old" }, seq: 1, by: "u1", at: 1 });
    await bothHave();
    expect(await ben.ideas(lisbon)).toEqual(["Tram 28"]);
  });
  it("is not for who may only look, and they are offered no change", async () => {
    const vic = mini("u4", "Vic", "viewer"), own = (await vic.run("trips.add.v1", { name: "Mine" })).trip.id;
    await until(() => vic.trips.has("x").then((h) => h === false));
    expect(await said(vic.trips.share(own, false))).toBe("You can look at what is shared here, not share anything.");
    await bothHave();
    await until(async () => (await vic.rows()).some((t) => t.id === lisbon && !t.shared?.unread));
    expect(vic.trips.canWrite).toBe(false);
    expect(await said(vic.here("trips.plan.add.v1", { trip: lisbon, text: "X" }))).toContain("not change it");
    // Their packing list is still theirs.
    await vic.run("trips.packing.add.v1", { trip: lisbon, item: "Hat" });
    expect((await vic.full(lisbon)).packing.total).toBe(1);
  });
  it("stays in its project", async () => {
    for (const stop of going.splice(0)) stop();
    await begin("project");
    await bothHave();
    expect((await ben.rows())[0]?.shared?.with).toBe("the project Launch");
    const outside = createTestHost({ manifest });
    for (const { key, value } of (await ben.host.ctx.cap<{ entries: { key: string; value: unknown }[] }>("storage.kv", "getPrefix", { prefix: "", limit: 100 })).entries) await outside.ctx.cap("storage.kv", "set", { key, value });
    expect((await outside.run<{ trips: unknown[] }>(worker, "trips.list.v1", {})).trips).toEqual([]);
  });
});

describe("what to do before going", () => {
  const fresh = async (...all: Mini[]): Promise<void> => { for (const who of all.length ? all : [asha, ben]) await who.trips.writer().fresh(lisbon); };
  const todo = async (who: Mini, trip = lisbon) => (await who.full(trip)).todo ?? [];
  const one = async (who: Mini, text: string) => { const t = (await todo(who)).find((x) => x.text === text); if (!t) throw new Error(`No ${text}`); return t; };
  const add = async (who: Mini, text: string, more: object = {}) => (await who.here("trips.todo.add.v1", { trip: lisbon, text, ...more })).item.id;
  const change = (who: Mini, item: string, more: object, made?: Made) => who.here("trips.todo.update.v1", { trip: lisbon, item, ...more }, made);
  const room = () => team.room(`trip.${lisbon}`);
  let visa: string, money: string;
  beforeEach(async () => {
    await bothHave();
    await ben.trips.going(lisbon, true);
    visa = await add(asha, "Get a visa", { who: "everyone" });
    money = await add(asha, "Change money");
    await fresh();
  });

  it("cannot be taken from somebody who has done it since", async () => {
    const id = await add(asha, "Change money", { who: "me" });
    const was = await until(async () => { await ben.trips.writer().fresh(lisbon); return (await ben.full(lisbon)).todo?.find((x) => x.id === id); });
    await asha.here("trips.todo.update.v1", { trip: lisbon, item: id, done: true });
    const made: Made = { read: { id: `j.${id}`, was: shownOf(`j.${id}`, was) } };
    expect(await said((async () => worker["trips.todo.update.v1"]({ trip: lisbon, item: id, who: "me", instead: true }, ben.trips.ctx(made)))())).toContain("Asha changed this");
    expect((await ben.full(lisbon)).todo?.find((x) => x.id === id)).toMatchObject({ who: "u1", done: true });
  });
  it("is told in the morning to each who still has to do it, and to who does not go only what they took on", async () => {
    const day = localDay(Date.now()), vic = mini("u3", "Vic"), notice = fakeSchedule();
    await until(async () => (await vic.rows()).some((t) => t.id === lisbon && !t.shared?.unread));
    const morning = async (who: Mini): Promise<string | undefined> => {
      const host = createTestHost({ manifest, caps: { ...notice.caps, "storage.kv": (op: string, a: unknown) => (op === "get" && (a as { key: string }).key === "reminded" ? { value: null } : who.host.ctx.cap("storage.kv", op, a)) } });
      notice.told.length = 0;
      await host.run(worker, "trips.remind.v1", {}, { actor: { kind: "app", appId: "dev.mini.trips" }, settings: { remind: true, remindAt: "00:00" } });
      return notice.told[0]?.text;
    };
    const all = async () => { await fresh(asha, ben, vic); return [await morning(asha), await morning(ben), await morning(vic)]; };
    await change(asha, visa, { day });
    expect(await all()).toEqual(["1 thing to do before you go is due today", "1 thing to do before you go is due today", undefined]);
    await ben.trips.finish(lisbon, visa, true);
    expect(await all()).toEqual(["1 thing to do before you go is due today", undefined, undefined]);
    await asha.trips.finish(lisbon, visa, true);
    await change(asha, money, { day });
    const nobody = "1 thing to do before you go is due today and nobody does it yet";
    expect(await all()).toEqual([nobody, nobody, undefined]);
    await change(vic, money, { who: "me" });
    expect(await all()).toEqual([undefined, undefined, "1 thing to do before you go is due today"]);
    // Nor does a trip of others stand on Vic's widget.
    expect((await vic.run("trips.widget.next.v1", {})).kind).toBe("empty");
  });
  it("is ticked by each for themselves, also when both press at once, and by one person's two windows", async () => {
    await Promise.all([asha.trips.finish(lisbon, visa, true), ben.trips.finish(lisbon, visa, true)]);
    await fresh();
    for (const who of [asha, ben]) { const t = await one(who, "Get a visa"); expect([t.done, t.everyone?.left, [...(t.everyone?.did ?? [])].sort()]).toEqual([true, [], ["u1", "u2"]]); }
    await ben.trips.finish(lisbon, visa, false);
    const keys = await add(asha, "Pack early", { who: "everyone" }), other = mini("u2", "Ben");
    await until(async () => (await other.rows()).some((t) => t.id === lisbon && !t.shared?.unread));
    await fresh(asha, ben, other);
    await Promise.all([ben.trips.finish(lisbon, visa, true), other.trips.finish(lisbon, keys, true)]);
    await fresh();
    expect((await todo(asha)).map((t) => [t.text, t.everyone?.did.includes("u2")])).toEqual([["Get a visa", true], ["Change money", undefined], ["Pack early", true]]);
    // A tick is a row of that person's own; the thing's own row is as Asha made it.
    expect(room().get(`j.${visa}`)?.by).toBe("u1");
    expect(room().get("e.u2")?.value).toMatchObject({ name: "Ben" });
  });
  it("goes to one of two people who say at once that they do it, and the other is told", async () => {
    const both = await Promise.all([said(change(asha, money, { who: "me" })), said(change(ben, money, { who: "me" }))]);
    await fresh();
    const { who } = await one(asha, "Change money"), won = who === "u1" ? 0 : 1;
    expect(both[won]).toBe("it went through");
    expect(both[1 - won]).not.toBe("it went through");
    expect(await one(ben, "Change money")).toMatchObject({ who, done: false });
    const loser = won ? asha : ben;
    expect(await said(change(loser, money, { who: "me" }))).toBe(`${won ? "Ben" : "Asha"} does it already.`);
    await change(loser, money, { who: "me", instead: true });
    await fresh();
    expect(await one(asha, "Change money")).toMatchObject({ who: won ? "u1" : "u2" });
  });
  it("keeps what two people change at the same moment, in one thing or in two", async () => {
    await Promise.all([change(asha, money, { day: "2030-09-01" }), change(ben, money, { text: "Get euros" }), change(ben, visa, { day: "2030-08-01" })]);
    await fresh();
    expect(await one(asha, "Get euros")).toMatchObject({ day: "2030-09-01" });
    expect(await one(asha, "Get a visa")).toMatchObject({ day: "2030-08-01", everyone: { did: [] } });
  });
  it("tells a form that a teammate has changed what it shows", async () => {
    const was = await one(asha, "Change money"), reading: Made = { read: { id: `j.${money}`, was: shownOf(`j.${money}`, was) } };
    await change(ben, money, { text: "Get euros" });
    await fresh();
    expect(await said(change(asha, money, { text: "Change money today" }, reading))).toContain("changed");
    expect((await one(asha, "Get euros")).id).toBe(money);
  });
  it("tells a form that a teammate has done it meanwhile", async () => {
    const was = await one(asha, "Change money"), reading: Made = { read: { id: `j.${money}`, was: shownOf(`j.${money}`, was) } };
    await change(ben, money, { done: true });
    await fresh();
    expect(await said(change(asha, money, { text: "Get euros", who: "me", instead: true }, reading))).toContain("while you had it open");
    expect(await one(asha, "Change money")).toMatchObject({ done: true, who: "u2" });
  });
  it("keeps what the person did after a change that they undo", async () => {
    const { undo } = await change(asha, money, { text: "Get euros" });
    await change(asha, money, { day: "2030-09-01" });
    await change(asha, money, { done: true });
    if (undo) await asha.undo(undo);
    expect(await one(asha, "Change money")).toMatchObject({ day: "2030-09-01", done: true, who: "u1" });
  });
  it("is not taken back by an undo from before a teammate's change, whatever this person did after it", async () => {
    const mine = await change(asha, money, { day: "2030-09-01" });
    await fresh();
    await change(ben, money, { day: "2030-08-20" });
    await fresh();
    const last = await change(asha, money, { text: "Get euros" });
    if (mine.undo) expect(await said(asha.undo(mine.undo))).toMatch(/ changed this since, so it was not undone\.$/);
    expect(await one(asha, "Get euros")).toMatchObject({ day: "2030-08-20" });
    if (last.undo) await asha.undo(last.undo);
    expect(await one(asha, "Change money")).toMatchObject({ day: "2030-08-20" });
  });
  it("can be left to the others, but not what a teammate took over meanwhile", async () => {
    await change(ben, money, { who: "me" });
    await fresh();
    const pack = await add(ben, "Pack early", { who: "me" });
    await fresh();
    await change(asha, money, { who: "me", instead: true });
    await fresh();
    const leave = () => ben.trips.run((ctx) => handOver(ctx, lisbon, [money, pack]));
    const r = await leave();
    expect(r?.left).toBe(1);
    await fresh();
    expect(await one(asha, "Change money")).toMatchObject({ who: "u1" });
    expect((await one(asha, "Pack early")).who).toBeUndefined();
    expect(await leave()).toBeNull();
    if (r) expect(await ben.trips.run((ctx) => takeBack(ctx, lisbon, r.key))).toBeUndefined();
    await fresh();
    expect(await one(asha, "Pack early")).toMatchObject({ who: "u2" });
    expect(await one(asha, "Change money")).toMatchObject({ who: "u1" });
  });
  describe("left to the others", () => {
    const TEXTS = ["Change money", "Pack early", "Buy tickets"];
    let ids: string[];
    beforeEach(async () => {
      await change(ben, money, { who: "me" });
      ids = [money, await add(ben, "Pack early", { who: "me" }), await add(ben, "Buy tickets", { who: "me" })];
      await fresh();
    });
    /** Asha takes one just before the team hears of Ben's change to it. */
    const ashaTakesFirst = (item: string): void => {
      let writes = 0;
      team.before = (name) => {
        if (name !== `trip.${lisbon}` || ++writes !== ids.indexOf(item) + 1) return;
        const row = room().get(`j.${item}`);
        if (row) room().set(row.id, { ...row, value: { ...row.value, doing: ["by", { id: "u1", name: "Asha" }, false] }, seq: row.seq + 0.5, by: "u1" });
      };
    };
    const leave = () => ben.trips.run((ctx) => handOver(ctx, lisbon, ids)), whose = async () => { await fresh(); return Promise.all(TEXTS.map(async (t) => (await one(asha, t)).who)); };
    const back = (key = "") => ben.trips.run((ctx) => takeBack(ctx, lisbon, key));

    it("goes on when a teammate takes one at the same moment, and Undo brings back all the others", async () => {
      ashaTakesFirst(ids[1] ?? "");
      const r = await leave();
      expect(r?.left).toBe(2);
      expect(await whose()).toEqual([undefined, "u1", undefined]);
      expect(await back(r?.key)).toBeUndefined();
      expect(await whose()).toEqual(["u2", "u1", "u2"]);
    });
    it("comes back but for what a teammate took since, and says so", async () => {
      const r = await leave();
      await fresh();
      await change(asha, money, { who: "me" });
      await change(asha, ids[2] ?? "", { text: "Buy train tickets" });
      await fresh();
      expect(await back(r?.key)).toBe("“Change money” was taken or changed since, so it was left as it is.");
      await fresh();
      expect((await todo(asha)).filter((t) => ids.includes(t.id)).map((t) => [t.text, t.who])).toEqual([["Change money", "u1"], ["Pack early", "u2"], ["Buy train tickets", "u2"]]);
    });
    it("does not bring back what a teammate deleted, or takes at that very moment", async () => {
      const r = await leave();
      await asha.here("trips.remove.v1", { trip: lisbon, items: [money] });
      await fresh();
      ids = ids.slice(1);
      ashaTakesFirst(ids[1] ?? "");
      expect(await back(r?.key)).toBe("“Change money” and “Buy tickets” were taken or changed since, so they were left as they are.");
      await fresh();
      expect((await todo(asha)).filter((t) => t.id !== visa).map((t) => [t.text, t.who])).toEqual([["Pack early", "u2"], ["Buy tickets", "u1"]]);
    });
  });
  it("leaves alone what a newer Trips wrote and this one does not know", async () => {
    const put = (id: string, more: object): void => { const r = room().get(id); if (r) r.value = { ...r.value, ...more }; };
    await ben.trips.finish(lisbon, visa, true);
    put(`j.${money}`, { link: "x", v: 2 }); put(`j.${visa}`, { link: "y" }); put("e.u2", { at: { [visa]: 5 } });
    room().set("z.later", { id: "z.later", value: { a: 1 }, seq: 900, by: "u1", at: 0 });
    team.tell(`trip.${lisbon}`);
    await fresh();
    const taken = await change(ben, money, { who: "me" });
    await change(asha, visa, { text: "Get the visa" });
    await ben.trips.finish(lisbon, visa, false);
    await fresh();
    if (taken.undo) await ben.undo(taken.undo);
    expect([room().get(`j.${money}`)?.value, room().get(`j.${visa}`)?.value, room().get("e.u2")?.value]).toMatchObject([{ link: "x", doing: [] }, { link: "y", text: "Get the visa" }, { at: { [visa]: 5 }, ids: [] }]);
    expect(room().get("z.later")?.value).toEqual({ a: 1 });
  });
  it("is not touched by a change to anything else, as an older Trips makes it", async () => {
    const before = JSON.stringify([room().get(`j.${visa}`), room().get(`j.${money}`)]);
    await ben.here("trips.plan.add.v1", { trip: lisbon, text: "Fado" });
    await ben.here("trips.update.v1", { trip: lisbon, note: "Hi" });
    expect(JSON.stringify([room().get(`j.${visa}`), room().get(`j.${money}`)])).toBe(before);
  });
  it("is only to look at for a viewer", async () => {
    const vic = mini("u3", "Vic", "viewer");
    await until(async () => (await vic.rows()).some((t) => t.id === lisbon && !t.shared?.unread));
    expect((await todo(vic)).map((t) => t.text)).toEqual(["Get a visa", "Change money"]);
    const before = JSON.stringify([...room()]);
    for (const p of [() => vic.trips.finish(lisbon, visa, true), () => change(vic, money, { who: "me" }), () => change(vic, money, { done: true }), () => add(vic, "X"), () => vic.here("trips.remove.v1", { trip: lisbon, items: [money] })]) expect(await said(p())).not.toBe("it went through");
    expect(JSON.stringify([...room()])).toBe(before);
  });
  it("is taken back unless a teammate went on with it", async () => {
    const took = await change(ben, money, { who: "me" });
    await fresh();
    await change(asha, money, { who: "me", instead: true });
    await fresh();
    if (took.undo) expect(await said(ben.undo(took.undo))).not.toBe("it went through");
    expect(await one(asha, "Change money")).toMatchObject({ who: "u1" });
    await ben.trips.finish(lisbon, visa, true);
    await fresh();
    const gone = await asha.here("trips.remove.v1", { trip: lisbon, items: [visa] });
    await fresh();
    expect(await said(ben.trips.finish(lisbon, visa, true))).toBe("A teammate deleted this.");
    await asha.undo(gone.undo);
    await fresh();
    expect((await one(asha, "Get a visa")).everyone).toEqual({ did: ["u2"], left: ["u1"] });
  });
  it("counts who goes, and is ticked by nobody else", async () => {
    await ben.trips.going(lisbon, false);
    await fresh();
    expect((await one(asha, "Get a visa")).everyone).toEqual({ did: [], left: ["u1"] });
    expect(await said(ben.trips.finish(lisbon, visa, true))).toBe("Say that you are going first.");
    await change(asha, visa, { who: "me" });
    await ben.trips.going(lisbon, true);
    await fresh();
    expect(await said(ben.trips.finish(lisbon, visa, true))).toBe("A teammate changed who does this. Look at it again.");
  });
  it("waits for the connection", async () => {
    ben.trips.show(lisbon);
    await fresh(ben);
    ben.person.now({ online: false });
    await ben.trips.finish(lisbon, visa, true);
    await fresh();
    expect((await one(asha, "Get a visa")).everyone?.did).toEqual([]);
    ben.person.now({ online: true });
    await until(async () => { await fresh(asha); return (await one(asha, "Get a visa")).everyone?.did.includes("u2"); });
  });
  it("is not changed from outside the app, which says where to", async () => {
    expect(await said(ben.run("trips.todo.update.v1", { trip: lisbon, item: money, done: true }))).toBe("“Lisbon” is shared with Mini HQ. Open Trips to change it.");
    expect(await said(ben.run("trips.todo.update.v1", { trip: lisbon, item: visa, done: true }))).toMatch(/Open Trips to (change it|tick your own)\.$/);
  });
  it("is in Schedule for whoever does it, for as long as they have not, without a tick there", async () => {
    const dates = async (who: Mini) => (await who.run("trips.dates.list.v1", { from: "2030-08-01", to: "2030-09-11" })).dates;
    await change(asha, visa, { day: "2030-08-01" });
    await change(asha, money, { day: "2030-08-02" });
    await fresh();
    for (const who of [asha, ben]) expect((await dates(who)).map((d) => d.title)).toEqual(["Get a visa"]);
    await change(ben, money, { who: "me" });
    await ben.trips.finish(lisbon, visa, true);
    await fresh();
    expect((await dates(asha)).map((d) => d.title)).toEqual(["Get a visa"]);
    expect(await dates(ben)).toMatchObject([{ title: "Change money", detail: "To do before Lisbon" }]);
    expect((await dates(ben))[0]).not.toHaveProperty("done");
  });
  it("is told to the team without what it is or who does it", async () => {
    await change(ben, money, { who: "me" });
    await change(ben, money, { done: true });
    await ben.trips.finish(lisbon, visa, true);
    await ben.trips.finish(lisbon, visa, false);
    expect(ben.did.map((d) => d.replace(`${lisbon} `, ""))).toEqual(["is going", "changed who does what", "finished something to do", "finished something to do"]);
    expect([...asha.did, ...ben.did].join()).not.toMatch(/visa|money|Asha|Ben/i);
  });
  it("stays whole with who shared it when the sharing stops, and the others keep what they do", async () => {
    await change(ben, money, { who: "me" });
    await add(asha, "Tell the neighbour", { who: "me" });
    await asha.trips.finish(lisbon, visa, true);
    await fresh();
    await asha.trips.stop(lisbon);
    expect((await todo(asha)).map((t) => [t.text, t.done, t.who ?? null, t.everyone ?? null])).toEqual([["Get a visa", true, null, null], ["Change money", false, null, null], ["Tell the neighbour", false, null, null]]);
    const left = await until(async () => { const r = await ben.rows(); return r.length === 1 && r[0]?.id !== lisbon ? r[0] : null; });
    expect((await todo(ben, left.id)).map((t) => t.text)).toEqual(["Change money"]);
  });
});

describe("a change", () => {
  beforeEach(() => bothHave());
  const seen = (who: Mini) => who.trips.writer().fresh(lisbon);
  it("by one is there for the other, with their name, and an answer outside the app says where to change it", async () => {
    expect(await said(ben.run("trips.plan.add.v1", { trip: lisbon, text: "Fado" }))).toBe("“Lisbon” is shared with Mini HQ. Open Trips to change it.");
    await ben.here("trips.plan.add.v1", { trip: lisbon, text: "Fado" });
    await seen(asha);
    expect((await asha.full(lisbon)).ideas).toMatchObject([{ text: "Tram 28" }, { text: "Fado", addedBy: "Ben" }]);
    await asha.here("trips.update.v1", { trip: lisbon, name: "Lisbon and Porto" });
    await seen(ben);
    expect((await ben.rows())[0]?.name).toBe("Lisbon and Porto");
    expect(JSON.stringify([...team.room("trips").values()])).toContain("Lisbon and Porto");
  });
  it("of the dates takes the plan along for both, and Undo brings it back", async () => {
    const { from } = (await asha.full(lisbon)).trip as { from: string }, daysOf = async (who: Mini) => (await who.full(lisbon)).days.filter((d) => d.entries.length).map((d) => d.day);
    await asha.here("trips.plan.add.v1", { trip: lisbon, text: "Castle", day: from });
    const next = addDays(from, 7);
    const { undo } = await asha.here("trips.update.v1", { trip: lisbon, from: next, to: addDays(next, 3), movePlan: true });
    await seen(ben);
    expect([await daysOf(asha), await daysOf(ben)].map((d) => d.includes(next) && !d.includes(from))).toEqual([true, true]);
    await asha.here(undo.action as "trips.update.v1", undo.input as never);
    await seen(ben);
    expect(await daysOf(ben)).toContain(from);
  });
  it("by two at the same moment keeps both, also in one entry", async () => {
    const item = idOf(await asha.full(lisbon), "Tram 28");
    await Promise.all([asha.here("trips.plan.add.v1", { trip: lisbon, text: "A" }), ben.here("trips.plan.add.v1", { trip: lisbon, text: "B" })]);
    await Promise.all([seen(asha), seen(ben)]);
    expect((await asha.ideas(lisbon)).sort()).toEqual(["A", "B", "Tram 28"]);
    expect((await ben.ideas(lisbon)).sort()).toEqual(["A", "B", "Tram 28"]);
    await asha.here("trips.plan.update.v1", { trip: lisbon, item, note: "Buy tickets" });
    await ben.here("trips.plan.update.v1", { trip: lisbon, item, text: "Tram 28 early" });
    await seen(asha);
    expect((await asha.full(lisbon)).ideas[0]).toMatchObject({ text: "Tram 28 early", note: "Buy tickets" });
  });
  it("is undone, unless a teammate changed the same thing since", async () => {
    const item = idOf(await asha.full(lisbon), "Tram 28");
    const one = await asha.here("trips.plan.update.v1", { trip: lisbon, item, text: "Tram 12" });
    await asha.undo(one.undo);
    expect(await asha.ideas(lisbon)).toEqual(["Tram 28"]);
    const two = await asha.here("trips.plan.update.v1", { trip: lisbon, item, text: "Tram 15" });
    await ben.trips.going(lisbon, true);
    await ben.here("trips.plan.update.v1", { trip: lisbon, item, text: "Tram 24" });
    expect(await said(asha.undo(two.undo))).toBe("Ben changed this since, so it was not undone.");
    const gone = await asha.here("trips.remove.v1", { trip: lisbon, items: [item] });
    await seen(ben);
    expect(await ben.ideas(lisbon)).toEqual([]);
    await asha.undo(gone.undo);
    await seen(ben);
    expect(await ben.ideas(lisbon)).toEqual(["Tram 24"]);
  });
  it("from before the sharing is not undone over what a teammate changed since", async () => {
    const own = (await asha.run("trips.add.v1", { name: "Porto" })).trip.id, item = (await asha.run("trips.plan.add.v1", { trip: own, text: "Tram 28" })).item.id;
    const old = await asha.run("trips.plan.update.v1", { trip: own, item, text: "Tram 24" });
    await asha.trips.share(own, false);
    await until(async () => (await ben.rows()).some((t) => t.id === own && !t.shared?.unread));
    await ben.trips.going(own, true);
    await ben.here("trips.plan.update.v1", { trip: own, item, text: "Walk" });
    expect(await said(asha.undo(old.undo))).toBe("Ben changed this since, so it was not undone.");
    expect(await ben.ideas(own)).toEqual(["Walk"]);
  });
  it("from a form gives way to what a teammate did while it was open", async () => {
    const all = await asha.full(lisbon), item = idOf(all, "Tram 28"), hotel = all.bookings[0], { trip } = all;
    if (!hotel || !all.ideas[0]) throw new Error("Nothing to edit");
    const reading = (id: string, thing: object): Made => ({ read: { id, was: shownOf(id, thing) } });
    const plan = reading(`p.${item}`, all.ideas[0]), booking = reading(`b.${hotel.id}`, hotel), head = reading("t", trip);
    // What was typed into a form that shows how it still is goes through, the kept code included.
    await asha.here("trips.plan.update.v1", { trip: lisbon, item, note: "Early" }, plan);
    await asha.here("trips.booking.update.v1", { trip: lisbon, item: hotel.id, note: "Late" }, booking);
    await asha.here("trips.update.v1", { trip: lisbon, places: "Alfama" }, head);
    await ben.here("trips.plan.update.v1", { trip: lisbon, item, text: "Tram 24" });
    await ben.here("trips.booking.update.v1", { trip: lisbon, item: hotel.id, title: "Hotel Alba" });
    await ben.here("trips.update.v1", { trip: lisbon, name: "Lisbon and Porto" });
    // Her copy has his change by then, and the form does not.
    await seen(asha);
    const refused = "changed this while you had it open. Close it and look at it again.";
    expect(await said(asha.here("trips.plan.update.v1", { trip: lisbon, item, text: "Tram 28 late", note: "Early" }, reading(`p.${item}`, { ...all.ideas[0], note: "Early" })))).toContain(refused);
    expect(await said(asha.here("trips.booking.update.v1", { trip: lisbon, item: hotel.id, title: "Hotel Alma" }, reading(`b.${hotel.id}`, { ...hotel, note: "Late" })))).toContain(refused);
    expect(await said(asha.here("trips.update.v1", { trip: lisbon, name: "Lisbon" }, reading("t", { ...trip, places: "Alfama" })))).toContain(refused);
    expect(await ben.ideas(lisbon)).toEqual(["Tram 24"]);
  });
  it("keeps a code with whoever has it: the other can change the booking, and give one to everyone", async () => {
    const item = idOf(await ben.full(lisbon), "Hotel Alma");
    await ben.here("trips.booking.update.v1", { trip: lisbon, item, note: "Late arrival" });
    await seen(asha);
    expect((await asha.full(lisbon)).bookings[0]).toMatchObject({ code: "HX7K2P", note: "Late arrival", onlyYou: true });
    expect((await ben.full(lisbon)).bookings[0]).toMatchObject({ codeWith: "Asha", hasCode: false });
    // Another computer of hers does not have the code. A change there does not say that nobody has it.
    const desktop = mini("u1", "Asha");
    await until(async () => (await desktop.rows()).some((t) => t.id === lisbon && !t.shared?.unread));
    await desktop.here("trips.booking.update.v1", { trip: lisbon, item, note: "Late arrival, after 11" });
    await seen(ben);
    expect((await ben.full(lisbon)).bookings[0]).toMatchObject({ note: "Late arrival, after 11", codeWith: "Asha", hasCode: false });
    await seen(asha);
    expect((await asha.full(lisbon)).bookings[0]).toMatchObject({ note: "Late arrival, after 11", code: "HX7K2P", onlyYou: true });
    // Asha changes the code, still for herself; then gives it to everyone.
    await asha.here("trips.booking.update.v1", { trip: lisbon, item, code: "NEW22" });
    expect(JSON.stringify([...team.room(`trip.${lisbon}`).values()])).not.toContain("NEW22");
    expect((await asha.full(lisbon)).bookings[0]?.code).toBe("NEW22");
    await asha.here("trips.booking.update.v1", { trip: lisbon, item, onlyMe: false });
    await seen(ben);
    expect((await ben.full(lisbon)).bookings[0]).toMatchObject({ code: "NEW22", hasCode: true });
    expect((await asha.full(lisbon)).bookings[0]).not.toHaveProperty("onlyYou");
  });
  it("keeps a code with whoever has it when a teammate deletes the booking and brings it back", async () => {
    const { undo } = await ben.here("trips.remove.v1", { trip: lisbon, items: [idOf(await ben.full(lisbon), "Hotel Alma")] });
    await seen(asha);
    expect((await asha.full(lisbon)).bookings).toEqual([]);
    await ben.undo(undo);
    await seen(asha);
    expect((await asha.full(lisbon)).bookings[0]).toMatchObject({ code: "HX7K2P", phone: "+351 1", onlyYou: true });
  });
  it("keeps a code with whoever has it when a teammate gives everyone the phone number", async () => {
    const item = idOf(await ben.full(lisbon), "Hotel Alma"), hotel = async (who: Mini) => { await seen(who); return (await who.full(lisbon)).bookings[0]; };
    await ben.here("trips.booking.update.v1", { trip: lisbon, item, phone: "+351 9", onlyMe: false });
    expect(await hotel(asha)).toMatchObject({ code: "HX7K2P", phone: "+351 9", onlyYou: true, onlyYours: "code" });
    // Her next change keeps the code to herself and the phone number with everyone.
    await asha.here("trips.booking.update.v1", { trip: lisbon, item, title: "Hotel Alba", onlyMe: true });
    expect(await hotel(ben)).toMatchObject({ title: "Hotel Alba", phone: "+351 9", hasCode: false, codeWith: "Asha" });
    expect(await hotel(asha)).toMatchObject({ code: "HX7K2P", phone: "+351 9", onlyYours: "code" });
    expect(JSON.stringify([...team.room(`trip.${lisbon}`).values()])).not.toContain("HX7K2P");
    // A number she types herself with the box ticked is hers, and a code she empties is gone.
    await asha.here("trips.booking.update.v1", { trip: lisbon, item, phone: "+351 7", onlyMe: true });
    expect(await hotel(ben)).not.toHaveProperty("phone");
    await asha.here("trips.booking.update.v1", { trip: lisbon, item, code: "" });
    expect(await hotel(asha)).toMatchObject({ phone: "+351 7", hasCode: false, onlyYou: true });
  });
  it("by one person twice at the same moment keeps both ways back, and the code", async () => {
    const all = await asha.full(lisbon), gone = (title: string) => asha.here("trips.remove.v1", { trip: lisbon, items: [idOf(all, title)] });
    const [hotel, tram] = await Promise.all([gone("Hotel Alma"), gone("Tram 28")]);
    await asha.undo(hotel.undo);
    await asha.undo(tram.undo);
    const { bookings, ideas } = await asha.full(lisbon), item = bookings[0]?.id ?? "";
    expect([bookings[0]?.code, ideas.map((e) => e.text)]).toEqual(["HX7K2P", ["Tram 28"]]);
    await Promise.all([asha.here("trips.booking.update.v1", { trip: lisbon, item, title: "Hotel Alba", code: "NEW22" }), asha.here("trips.plan.add.v1", { trip: lisbon, text: "Fado" })]);
    expect((await asha.full(lisbon)).bookings[0]).toMatchObject({ title: "Hotel Alba", code: "NEW22" });
  });
  it("is not undone over what a teammate changed in the same thing at the same moment", async () => {
    const item = idOf(await asha.full(lisbon), "Tram 28");
    const [, { undo }] = await Promise.all([ben.here("trips.plan.update.v1", { trip: lisbon, item, text: "Tram 24" }), asha.here("trips.plan.update.v1", { trip: lisbon, item, note: "Early" })]);
    expect((await asha.full(lisbon)).ideas[0]).toMatchObject({ text: "Tram 24", note: "Early" });
    expect(await said(asha.undo(undo))).toBe("A teammate changed this at the same moment, so it was not undone.");
    await seen(ben);
    expect((await ben.full(lisbon)).ideas[0]).toMatchObject({ text: "Tram 24", note: "Early" });
  });
  it("of the dates is undone without moving what a teammate added since", async () => {
    await asha.here("trips.plan.add.v1", { trip: lisbon, text: "Castle", day: "2030-09-12" });
    const { undo } = await asha.here("trips.update.v1", { trip: lisbon, from: "2030-09-19", to: "2030-09-22", movePlan: true });
    await seen(ben);
    await ben.here("trips.plan.add.v1", { trip: lisbon, text: "Fado", day: "2030-09-20" });
    await seen(asha);
    await asha.undo(undo);
    const { days, outside } = await asha.full(lisbon);
    expect([...days.flatMap((d) => d.entries), ...outside].map((e) => [e.text, e.day])).toEqual([["Castle", "2030-09-12"], ["Fado", "2030-09-20"]]);
  });
  it("made without a connection goes out later, and the packing list needs none", async () => {
    asha.trips.show(lisbon);
    await asha.trips.writer().fresh(lisbon);
    asha.person.now({ online: false });
    await asha.here("trips.plan.add.v1", { trip: lisbon, text: "Beach" });
    await asha.run("trips.packing.tick.v1", { trip: lisbon, item: "Diary" });
    expect(await asha.ideas(lisbon)).toContain("Beach");
    expect((await asha.full(lisbon)).packing.packed).toBe(1);
    await seen(ben);
    expect(await ben.ideas(lisbon)).not.toContain("Beach");
    asha.person.now({ online: true });
    await until(async () => { await seen(ben); return (await ben.ideas(lisbon)).includes("Beach"); });
  });
});

describe("who booked it", () => {
  beforeEach(() => bothHave());
  it("is whoever added it, until somebody says otherwise", async () => {
    const item = idOf(await ben.full(lisbon), "Hotel Alma"), there = async (who: Mini) => { await who.trips.writer().fresh(lisbon); return (await who.full(lisbon)).bookings[0]; };
    expect((await ben.full(lisbon)).people).toEqual([{ id: "u2", name: "Ben", you: true }, { id: "u1", name: "Asha" }]);
    expect(await there(ben)).toMatchObject({ who: "u1", addedBy: "Asha" });
    await asha.here("trips.booking.update.v1", { trip: lisbon, item, bookedBy: "" });
    expect(await there(ben)).toMatchObject({ open: true });
    expect(await there(ben)).not.toHaveProperty("who");
    expect(JSON.stringify((await ben.full(lisbon)))).not.toContain("Booked by");
    const { undo } = await ben.here("trips.booking.update.v1", { trip: lisbon, item, bookedBy: "me", code: "BEN7" });
    expect(await there(asha)).toMatchObject({ who: "u2", codeWith: "Ben" });
    expect(await there(asha)).not.toHaveProperty("open");
    await ben.undo(undo);
    expect(await there(asha)).toMatchObject({ open: true });
    expect(await said(asha.here("trips.booking.update.v1", { trip: lisbon, item, bookedBy: "Zoe" }))).toBe("There is no person called “Zoe”.");
  });
  it("is told with what comes next while nobody did", async () => {
    await asha.here("trips.booking.add.v1", { trip: lisbon, type: "train", title: "Train to Porto", from: "2030-09-13", bookedBy: "" });
    expect((await asha.run("trips.list.v1", {})).next?.plan).toMatchObject([{ text: "Train to Porto", open: true }]);
  });
  it("shows on the plan while nobody did", async () => {
    await ben.here("trips.booking.add.v1", { trip: lisbon, type: "train", title: "Train to Porto", from: "2030-09-13", bookedBy: "" });
    await asha.trips.writer().fresh(lisbon);
    expect((await asha.full(lisbon)).days[1]?.entries).toMatchObject([{ text: "Train to Porto", open: true }]);
  });
  it("is on a trip of one's own only whether it is booked", async () => {
    const own = (await asha.run("trips.add.v1", { name: "Pisa" })).trip.id, { booking } = await asha.run("trips.booking.add.v1", { trip: own, title: "Bus", bookedBy: "" });
    expect(booking).toMatchObject({ open: true });
    expect((await asha.run("trips.booking.update.v1", { trip: own, item: booking.id, willBook: "me" })).booking).not.toHaveProperty("taker");
    const { booking: done, undo } = await asha.run("trips.booking.update.v1", { trip: own, item: booking.id, bookedBy: "me", code: "BUS1" });
    expect(done).toMatchObject({ hasCode: true });
    for (const k of ["open", "who"]) expect(done).not.toHaveProperty(k);
    await asha.undo(undo);
    expect((await asha.full(own)).bookings).toMatchObject([{ title: "Bus", open: true, hasCode: false }]);
    expect(await asha.full(own)).not.toHaveProperty("people");
  });
});

describe("who will book it", () => {
  beforeEach(() => bothHave());
  const pisa = async (who: Mini) => { await who.trips.writer().fresh(lisbon); return (await who.full(lisbon)).bookings.find((b) => b.title === "Hotel in Porto"); };
  const add = async (): Promise<string> => (await asha.here("trips.booking.add.v1", { trip: lisbon, title: "Hotel in Porto", type: "stay", bookedBy: "" })).booking.id;
  const will = async (who: Mini, item: string, willBook: string, instead?: boolean) => { await who.trips.writer().fresh(lisbon); return who.here("trips.booking.update.v1", { trip: lisbon, item, willBook, instead }); }
  it("is the first who says so, also when two do at once, and both see it", async () => {
    const item = await add();
    expect(await pisa(ben)).toMatchObject({ open: true, addedBy: "Asha" });
    const both = await Promise.all([asha, ben].map((who) => said(who.here("trips.booking.update.v1", { trip: lisbon, item, willBook: "me" }))));
    expect(both.filter((r) => r === "it went through")).toHaveLength(1);
    expect(both.find((r) => r !== "it went through")).toMatch(/^(Asha|Ben) will book it already\.$/);
    expect((await pisa(asha))?.taker).toMatch(/^u[12]$/);
    expect((await pisa(asha))?.taker).toBe((await pisa(ben))?.taker);
  });
  it("gives it back, or hands it over to whoever asks for it on purpose", async () => {
    const item = await add();
    await will(ben, item, "me");
    expect(await pisa(asha)).toMatchObject({ taker: "u2" });
    expect(await said(will(asha, item, ""))).toBe("Ben will book it already.");
    await will(asha, item, "me", true);
    expect(await pisa(ben)).toMatchObject({ taker: "u1" });
    const { undo } = await will(asha, item, "");
    expect(await pisa(ben)).not.toHaveProperty("taker");
    await asha.undo(undo);
    expect(await pisa(ben)).toMatchObject({ taker: "u1" });
  });
  it("is over once it is booked, and one undo brings the note back with whoever took it", async () => {
    const item = await add();
    await will(ben, item, "me");
    const { undo } = await ben.here("trips.booking.update.v1", { trip: lisbon, item, bookedBy: "me", from: "2030-09-13", code: "BEN7" });
    expect(await pisa(asha)).toMatchObject({ who: "u2", codeWith: "Ben" });
    for (const k of ["open", "taker"]) expect(await pisa(asha)).not.toHaveProperty(k);
    expect(await said(will(asha, item, "me"))).toBe("“Hotel in Porto” is booked already.");
    await ben.undo(undo);
    expect(await pisa(asha)).toMatchObject({ open: true, taker: "u2", when: "No date yet" });
  });
  it("counts for whoever took it and, while nobody did, for everyone who goes", async () => {
    const item = await add(), left = async (who: Mini) => { await who.trips.writer().fresh(lisbon); return (await who.run("trips.list.v1", {})).next?.toBook; };
    await ben.trips.going(lisbon, true);
    expect([await left(asha), await left(ben)]).toEqual([1, 1]);
    await will(ben, item, "me");
    expect([await left(asha), await left(ben)]).toEqual([undefined, 1]);
    const { booking } = await asha.here("trips.booking.add.v1", { trip: lisbon, title: "Bus", willBook: "Ben" });
    expect(booking).toMatchObject({ open: true, taker: "u2" });
  });
  it("counts for whoever took it when it is for others alone, on every way they are told", async () => {
    await ben.trips.going(lisbon, true); await asha.trips.writer().fresh(lisbon);
    await asha.here("trips.booking.add.v1", { trip: lisbon, title: "Hotel for Ben", type: "stay", willBook: "me", for: ["Ben"] });
    expect((await asha.run("trips.list.v1", {})).next?.toBook).toBe(1);
    expect((await asha.run("trips.next.v1", {})).text).toContain("1 thing to book");
    await ben.trips.writer().fresh(lisbon);
    expect((await ben.run("trips.list.v1", {})).next).not.toHaveProperty("toBook");
  });
  it("keeps a code typed beside a phone number that everyone sees with whoever types it, until they say otherwise", async () => {
    const item = await add(), room = () => JSON.stringify(team.room(`trip.${lisbon}`).get(`b.${item}`)?.value);
    await asha.here("trips.booking.update.v1", { trip: lisbon, item, phone: "+351 5", onlyMe: false });
    expect(await pisa(ben)).toMatchObject({ phone: "+351 5" });
    await ben.here("trips.booking.update.v1", { trip: lisbon, item, bookedBy: "me", code: "SECRET7" });
    expect(room()).not.toContain("SECRET7");
    expect(await pisa(ben)).toMatchObject({ code: "SECRET7", phone: "+351 5", onlyYours: "code" });
    expect(await pisa(asha)).toMatchObject({ phone: "+351 5", codeWith: "Ben", hasCode: false });
    await ben.here("trips.booking.update.v1", { trip: lisbon, item, onlyMe: false });
    expect(await pisa(asha)).toMatchObject({ code: "SECRET7", phone: "+351 5" });
  });
  it("keeps the phone number with everyone when the box is ticked for the new code", async () => {
    const item = await add();
    await asha.here("trips.booking.update.v1", { trip: lisbon, item, phone: "+351 5", onlyMe: false });
    await pisa(ben);
    await ben.here("trips.booking.update.v1", { trip: lisbon, item, bookedBy: "me", code: "SECRET7", onlyMe: true });
    expect(await pisa(asha)).toMatchObject({ phone: "+351 5", codeWith: "Ben" });
  });
});

describe("whom a booking is for", () => {
  beforeEach(async () => { await bothHave(); await ben.trips.going(lisbon, true); await asha.trips.writer().fresh(lisbon); });
  const there = async (who: Mini, title = "Flight to Lisbon") => { await who.trips.writer().fresh(lisbon); return (await who.full(lisbon)).bookings.find((b) => b.title === title); };
  const flight = { trip: "", type: "flight" as const, title: "Flight to Lisbon", from: "2030-09-12", fromTime: "10:15", toTime: "12:40" };
  const dates = async (who: Mini): Promise<string[]> => (await who.host.run(worker, "trips.dates.list.v1", { from: "2030-09-12", to: "2030-09-12" }, { actor: { kind: "app", appId: "dev.mini.schedule" } }) as { dates: { title: string }[] }).dates.map((d) => d.title);

  it("is everyone, until somebody says otherwise: then it comes next for them alone, and the others still see it", async () => {
    await asha.here("trips.booking.add.v1", { ...flight, trip: lisbon });
    expect(await there(ben)).not.toHaveProperty("for");
    const next = async (who: Mini) => (await who.run("trips.list.v1", {})).next?.plan.map((e) => e.text);
    expect(await next(ben)).toEqual(["Flight to Lisbon"]);
    const item = (await there(asha))?.id ?? "", { undo } = await asha.here("trips.booking.update.v1", { trip: lisbon, item, for: ["me"] });
    expect(await there(ben)).toMatchObject({ for: ["u1"] });
    expect([await next(asha), await next(ben)]).toEqual([["Flight to Lisbon"], []]);
    expect((await ben.run("trips.next.v1", {})).plan).not.toContain("Flight to Lisbon");
    expect(JSON.stringify(await ben.run("trips.widget.next.v1", {}))).not.toContain("Flight to Lisbon");
    expect([await dates(asha), await dates(ben)]).toEqual([["Lisbon", "Flight to Lisbon"], ["Lisbon"]]);
    // On the trip itself everyone reads it, with whom it is for.
    expect((await ben.full(lisbon)).days[0]?.entries).toMatchObject([{ text: "Flight to Lisbon", forOthers: ["Asha"] }]);
    expect((await asha.full(lisbon)).days[0]?.entries).toMatchObject([{ forYou: true }]);
    await asha.undo(undo);
    expect(await there(ben)).not.toHaveProperty("for");
  });
  it("takes in who says that it is for them too, also when several do at once", async () => {
    const vic = mini("u3", "Vic");
    await until(async () => (await vic.rows()).some((t) => t.id === lisbon && !t.shared?.unread));
    await vic.trips.going(lisbon, true);
    const { booking: { id: item } } = await asha.here("trips.booking.add.v1", { ...flight, trip: lisbon, for: ["me"] });
    for (const who of [ben, vic]) await there(who);
    await Promise.all([ben, vic].map((who) => who.here("trips.booking.update.v1", { trip: lisbon, item, forMe: true })));
    for (const who of [asha, ben, vic]) expect((await there(who))?.for?.slice().sort()).toEqual(["u1", "u2", "u3"]);
    await ben.here("trips.booking.update.v1", { trip: lisbon, item, forMe: false });
    expect((await there(asha))?.for).not.toContain("u2");
    // From one for everyone, all the others are left.
    const hotel = idOf(await ben.full(lisbon), "Hotel Alma");
    await ben.here("trips.booking.update.v1", { trip: lisbon, item: hotel, forMe: false });
    expect((await there(asha, "Hotel Alma"))?.for?.slice().sort()).toEqual(["u1", "u3"]);
  });
  it("offers free seats in a car, and gives each to one person", async () => {
    const vic = mini("u3", "Vic"), van = { trip: lisbon, type: "car", title: "Van", from: "2030-09-12", fromTime: "08:00" };
    await until(async () => (await vic.rows()).some((t) => t.id === lisbon && !t.shared?.unread));
    for (const who of [ben, vic]) await who.trips.going(lisbon, true);
    expect(await said(asha.here("trips.booking.add.v1", { ...van, freeSeats: 1 }))).toBe("Say who goes in the car first, and then how many seats are free.");
    expect(await said(asha.here("trips.booking.add.v1", { ...flight, trip: lisbon, for: ["me"], freeSeats: 1 }))).toBe("Only a car can have free seats.");
    const { booking: { id: item } } = await asha.here("trips.booking.add.v1", { ...van, for: ["me"], freeSeats: 1 });
    expect(await there(ben, "Van")).toMatchObject({ freeSeats: 1, for: ["u1"] });
    expect((await ben.full(lisbon)).coming?.ways).toMatchObject([{ title: "Van", free: 1, driver: "u1", fits: ["u2", "u3"] }]);
    await there(vic, "Van");
    const take = (who: Mini) => who.here("trips.booking.update.v1", { trip: lisbon, item, forMe: true });
    const both = await Promise.allSettled([take(ben), take(vic)]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(both.find((r) => r.status === "rejected")).toMatchObject({ reason: { message: "No seat is free in “Van” any more." } });
    for (const who of [asha, ben, vic]) expect(await there(who, "Van")).toMatchObject({ freeSeats: 0 });
    expect((await there(asha, "Van"))?.for).toHaveLength(2);
    // Whoever has the seat gives it up, and it is free again.
    const has = both[0]?.status === "fulfilled" ? ben : vic, other = has === ben ? vic : ben;
    await has.here("trips.booking.update.v1", { trip: lisbon, item, forMe: false });
    expect(await there(other, "Van")).toMatchObject({ freeSeats: 1 });
    await take(other);
    // The driver finds room for one more, then offers none any more.
    await there(asha, "Van");
    await asha.here("trips.booking.update.v1", { trip: lisbon, item, freeSeats: 1 });
    expect(await there(other, "Van")).toMatchObject({ freeSeats: 1 });
    await asha.here("trips.booking.update.v1", { trip: lisbon, item, freeSeats: 0 });
    // Whoever has a seat still comes with it.
    expect(await there(other, "Van")).toMatchObject({ freeSeats: 0 });
    // Who stays at home leaves it, and takes it again only while it is free. Whose car it is stays in it, whoever booked it.
    const seats = await other.trips.run((ctx) => giveUpSeats(ctx, lisbon));
    expect(seats).toEqual([{ id: item, title: "Van" }]);
    expect(await asha.trips.run((ctx) => giveUpSeats(ctx, lisbon))).toEqual([]);
    await there(has, "Van");
    await take(has);
    await there(other, "Van");
    expect(await other.trips.run((ctx) => takeSeats(ctx, lisbon, seats))).toBe("No seat is free any more in “Van”.");
    await has.here("trips.booking.update.v1", { trip: lisbon, item, forMe: false });
    await there(other, "Van");
    expect(await other.trips.run((ctx) => takeSeats(ctx, lisbon, seats))).toBeUndefined();
    expect((await there(other, "Van"))?.for).toHaveLength(2);
    // It is only about a car that is for some of them.
    await asha.here("trips.booking.update.v1", { trip: lisbon, item, freeSeats: 2 });
    await asha.here("trips.booking.update.v1", { trip: lisbon, item, for: [] });
    expect(await there(other, "Van")).not.toHaveProperty("freeSeats");
  });
  it("is never nobody, and only people on the trip", async () => {
    const { booking: { id: item } } = await asha.here("trips.booking.add.v1", { ...flight, trip: lisbon, for: ["Ben", "u2"] });
    expect((await there(ben))?.for).toEqual(["u2"]);
    expect(await said(ben.here("trips.booking.update.v1", { trip: lisbon, item, forMe: false }))).toBe("It is for you alone. Say whom it is for instead.");
    expect(await said(asha.here("trips.booking.update.v1", { trip: lisbon, item, for: ["Zoe"] }))).toBe("There is no person called “Zoe”.");
    await asha.here("trips.booking.update.v1", { trip: lisbon, item, for: [] });
    expect(await there(ben)).not.toHaveProperty("for");
  });
  it("means nothing on a trip of one's own, and goes when the sharing stops", async () => {
    await asha.here("trips.booking.add.v1", { ...flight, trip: lisbon, for: ["Ben"] });
    await asha.trips.stop(lisbon);
    expect((await asha.full(lisbon)).bookings.every((b) => !("for" in b))).toBe(true);
    const own = (await asha.run("trips.add.v1", { name: "Pisa" })).trip.id, { booking } = await asha.run("trips.booking.add.v1", { trip: own, title: "Bus", for: ["Ben"] });
    expect(booking).not.toHaveProperty("for");
  });
});

describe("what one person brings for everyone", () => {
  beforeEach(() => bothHave());
  const list = async (who: Mini) => { await who.trips.writer().fresh(lisbon); return ((await who.full(lisbon)).bring ?? []).map((b) => [b.name, b.amount, b.who, b.packed]); };
  const first = async (who: Mini): Promise<string> => (await until(async () => { await who.trips.writer().fresh(lisbon); return (await who.full(lisbon)).bring?.[0]; })).id;
  it("goes to the first who says so, also when two do at once", async () => {
    await addBring(asha.trips.ctx(), lisbon, "2 tents");
    const id = await first(ben);
    expect(await list(ben)).toEqual([["Tents", 2, undefined, false]]);
    const both = await Promise.all([said(updateBring(asha.trips.ctx(), lisbon, id, { who: "u1" })), said(updateBring(ben.trips.ctx(), lisbon, id, { who: "u2" }))]);
    expect(both.filter((r) => r === "it went through")).toHaveLength(1);
    expect(both.find((r) => r !== "it went through")).toMatch(/^(Asha|Ben) brings it already\.$/);
    expect(await list(asha)).toEqual(await list(ben));
  });
  it("from a form gives way to what a teammate did while it was open", async () => {
    await addBring(asha.trips.ctx(), lisbon, "Tent");
    const id = await first(ben), was = (await ben.full(lisbon)).bring?.[0] ?? {}, made: Made = { read: { id: `k.${id}`, was: shownOf(`k.${id}`, was) } };
    await updateBring(ben.trips.ctx(made), lisbon, id, { amount: 2 });
    await updateBring(asha.trips.ctx(), lisbon, id, { who: "u1" });
    expect(await said(updateBring(ben.trips.ctx({ read: { id: `k.${id}`, was: shownOf(`k.${id}`, { ...was, amount: 2 }) } }), lisbon, id, { who: "u2", instead: true }))).toBe("Asha changed this while you had it open. Close it and look at it again.");
    expect(await list(ben)).toEqual([["Tent", 2, "u1", false]]);
  });
  it("is ticked off by whoever brings it, counts for them alone, and starts over with somebody else", async () => {
    await addBring(asha.trips.ctx(), lisbon, "Tent");
    const id = await first(ben);
    expect(await said(tickBring(ben.trips.ctx(), lisbon, id, true))).toBe("Nobody brings it now.");
    await updateBring(ben.trips.ctx(), lisbon, id, { who: "u2" });
    await tickBring(ben.trips.ctx(), lisbon, id, true);
    expect(await list(asha)).toEqual([["Tent", 1, "u2", true]]);
    expect(await said(tickBring(asha.trips.ctx(), lisbon, id, false))).toBe("Ben brings it now.");
    await ben.trips.going(lisbon, true);
    expect((await ben.run("trips.list.v1", {})).next?.packing).toEqual({ packed: 1, total: 1 });
    expect((await ben.run("trips.next.v1", {})).text).toMatch(/All 1 packed\.$/);
    expect((await asha.run("trips.list.v1", {})).next?.packing).toEqual({ packed: 0, total: 1 });
    const { undo } = await updateBring(asha.trips.ctx(), lisbon, id, { who: "u1", instead: true });
    expect(await list(ben)).toEqual([["Tent", 1, "u1", false]]);
    await asha.undo(undo);
    expect(await list(ben)).toEqual([["Tent", 1, "u2", true]]);
  });
  it("can come from the person's own list and go back to it", async () => {
    const diary = (await asha.full(lisbon)).packing.groups[0]?.items[0]?.id ?? "";
    const { undo } = await giveBring(asha.trips.ctx(), lisbon, diary);
    expect(await list(ben)).toEqual([["Diary", 1, "u1", false]]);
    expect((await asha.full(lisbon)).packing.total).toBe(0);
    await asha.undo(undo);
    expect(await list(ben)).toEqual([]);
    expect((await asha.full(lisbon)).packing.groups[0]?.items).toMatchObject([{ name: "Diary" }]);
  });
  it("is on the list once, is taken off and comes back, and only on a trip that is shared", async () => {
    const { undo } = await addBring(asha.trips.ctx(), lisbon, "Tent");
    await first(ben);
    expect(await said(addBring(ben.trips.ctx(), lisbon, "tent"))).toBe("“Tent” is on the list already.");
    await asha.undo(undo);
    expect(await list(ben)).toEqual([]);
    const own = (await asha.run("trips.add.v1", { name: "Pisa" })).trip.id;
    expect(await said(addBring(asha.trips.ctx(), own, "Tent"))).toContain("is not shared any more");
  });
  it("is kept by whoever brings it when the sharing ends", async () => {
    for (const what of ["Tent", "Stove", "Map"]) await addBring(asha.trips.ctx(), lisbon, what);
    await ben.trips.going(lisbon, true);
    await until(async () => (await list(ben)).length === 3);
    const id = async (name: string) => (await ben.full(lisbon)).bring?.find((b) => b.name === name)?.id ?? "";
    await updateBring(ben.trips.ctx(), lisbon, await id("Tent"), { who: "u2" });
    await updateBring(ben.trips.ctx(), lisbon, await id("Stove"), { who: "u1" });
    await ben.here("trips.plan.add.v1", { trip: lisbon, text: "Fado" });
    await asha.trips.writer().fresh(lisbon);
    // An end that does not go through changes nothing of it.
    team.before = (room) => { if (room === "trips") throw Object.assign(new Error("no"), { collabCode: "collab_offline" }); };
    expect(await said(asha.trips.stop(lisbon))).toContain("needs a connection");
    team.before = null;
    expect((await list(asha)).map(([n, , who]) => [n, who])).toEqual([["Tent", "u2"], ["Stove", "u1"], ["Map", undefined]]);
    expect((await asha.full(lisbon)).packing.total).toBe(1);
    await asha.trips.stop(lisbon);
    const names = (t: TripOut) => t.packing.groups.flatMap((g) => g.items.map((i) => i.name)).sort();
    const mine = await asha.full(lisbon);
    expect(mine).not.toHaveProperty("bring");
    expect(names(mine)).toEqual(["Diary", "Map", "Stove"]);
    const [left] = await until(async () => { const r = await ben.rows(); return r.every((t) => t.id !== lisbon) ? r : null; });
    expect(names(await ben.full(left?.id ?? ""))).toEqual(["Tent"]);
    expect(team.room(`trip.${lisbon}`).size).toBe(0);
  });
});

describe("the end of it", () => {
  it("gives the trip back whole, and leaves the others with what they did", async () => {
    await bothHave();
    await ben.trips.going(lisbon, true);
    await ben.here("trips.plan.add.v1", { trip: lisbon, text: "Fado" });
    await ben.here("trips.booking.add.v1", { trip: lisbon, title: "Dinner", code: "BEN1" });
    await ben.run("trips.packing.add.v1", { trip: lisbon, item: "Hat" });
    expect(ben.trips.canStop(lisbon)).toBe(false);
    expect(await said(ben.trips.stop(lisbon))).toContain("Only whoever shared this trip");
    expect(await said(asha.run("trips.delete.v1", { trip: lisbon }))).toBe("“Lisbon” is shared with Mini HQ. Stop sharing it first.");
    // Schedule takes days within the next year only.
    const today = localDay(Date.now()), from = addDays(today, 30), to = addDays(today, 33);
    expect(await putOn(ben.invoke, { id: lisbon, name: "Lisbon", from, to }, today)).toBe(true);
    await asha.trips.stop(lisbon);
    const mine = await asha.full(lisbon);
    expect(mine.trip.shared).toBeUndefined();
    expect(mine.ideas.map((e) => e.text)).toEqual(["Tram 28", "Fado"]);
    expect(mine.bookings.map((b) => [b.title, b.code])).toEqual([["Hotel Alma", "HX7K2P"], ["Dinner", undefined]]);
    expect(mine.packing.total).toBe(1);
    expect(team.room(`trip.${lisbon}`).size + team.room("trips").size).toBe(0);
    const [left, ...more] = await until(async () => { const r = await ben.rows(); return r.every((t) => t.id !== lisbon) ? r : null; });
    expect(more).toEqual([]);
    expect(left).toMatchObject({ name: "Lisbon" });
    expect(left?.shared).toBeUndefined();
    // The days he put on his Schedule are for the trip he has now.
    await until(() => [...ben.calendar.held.values()].some((e) => e.value.from?.back?.params?.trip === left?.id));
    expect(ben.calendar.days).toEqual([`Lisbon ${from}..${to}`]);
    const own = await ben.full(left?.id ?? "");
    expect(own.ideas.map((e) => e.text)).toEqual(["Fado"]);
    expect(own.bookings.map((b) => [b.title, b.code])).toEqual([["Dinner", "BEN1"]]);
    expect(own.packing.total).toBe(1);
    expect(ben.told.join()).toContain("“Lisbon” is not shared with Mini HQ any more.");
    // Shared once more, it is the same trip.
    await asha.trips.share(lisbon, false);
    await until(async () => (await ben.rows()).length === 2);
  });
  it("takes the copy away from someone who lost access, and not from someone without a connection", async () => {
    await bothHave();
    ben.person.now({ online: false });
    await later(20);
    expect((await ben.rows()).map((t) => t.id)).toEqual([lisbon]);
    ben.person.now({ online: true, allowed: false });
    await until(async () => !(await ben.rows()).length);
  });
  it("leaves the trip as it was when the end did not go through", async () => {
    await bothHave();
    const { undo } = await asha.here("trips.remove.v1", { trip: lisbon, items: [idOf(await asha.full(lisbon), "Hotel Alma")] });
    team.before = (room) => { if (room === "trips") throw Object.assign(new Error("no"), { collabCode: "collab_offline" }); };
    expect(await said(asha.trips.stop(lisbon))).toContain("needs a connection");
    team.before = null;
    expect((await asha.rows())[0]?.shared?.mine).toBe(true);
    // What was taken out before comes back as it was, its code still hers alone.
    await asha.undo(undo);
    expect((await asha.full(lisbon)).bookings[0]).toMatchObject({ code: "HX7K2P", onlyYou: true });
    expect(JSON.stringify([...team.room(`trip.${lisbon}`).values()])).not.toContain("HX7K2P");
    expect(await ben.ideas(lisbon)).toEqual(["Tram 28"]);
  });
  it("leaves whoever shared the trip with all of its head when somebody else ends it, and tells who is looking", async () => {
    await asha.run("trips.update.v1", { trip: lisbon, note: "Keys are at the desk" });
    await asha.run("trips.remove.v1", { trip: lisbon, items: (await asha.full(lisbon)).packing.groups.flatMap((g) => g.items.map((i) => i.id)) });
    const vic = mini("u3", "Vic", "owner");
    await bothHave();
    await until(async () => (await vic.rows()).some((t) => t.id === lisbon && !t.shared?.unread));
    ben.trips.show(lisbon);
    await vic.trips.stop(lisbon);
    const [mine] = await until(async () => { const r = await asha.rows(); return r.every((t) => t.id !== lisbon) ? r : null; });
    expect(mine).toMatchObject({ name: "Lisbon", from: "2030-09-12", note: "Keys are at the desk" });
    await until(async () => !(await ben.rows()).length);
    await until(() => ben.told.length);
    expect(ben.told).toEqual(["“Lisbon” is not shared with Mini HQ any more."]);
  });
  it("opens the room of the trip on screen again after it did not open", async () => {
    await bothHave();
    const { collab } = ben.person, room = collab.room.bind(collab);
    let refused = 0;
    collab.room = (async (name: string, o: never) => { if (name !== "trips" && !refused++) throw new Error("no"); return room(name, o); }) as never;
    ben.trips.show(lisbon);
    await until(() => refused);
    await later(5);
    expect(team.openFor("Ben")).toEqual(["trips"]);
    // The view says it with everything it draws.
    ben.trips.show(lisbon);
    await until(() => team.openFor("Ben").includes(`trip.${lisbon}`));
  });
  it("closes its rooms with the view", async () => {
    await bothHave();
    asha.trips.show(lisbon);
    await until(() => team.openFor("Asha").length === 2);
    asha.look(false);
    await until(() => !team.openFor("Asha").length);
    asha.look(true);
    await until(() => team.openFor("Asha").includes("trips"));
  });
});

describe("what the team is told of a change", () => {
  const did = (m: Mini): string[] => m.did.splice(0).map((d) => d.replace(`${lisbon} `, ""));
  beforeEach(async () => { await bothHave(); expect(did(asha)).toEqual(["shared it"]); ben.trips.show(lisbon); });
  it("says what was done and never what is in it, and says it only of the person's own changes", async () => {
    const { undo } = await ben.here("trips.plan.add.v1", { trip: lisbon, text: "Fado" });
    await ben.here("trips.plan.update.v1", { trip: lisbon, item: idOf(await ben.full(lisbon), "Tram 28"), note: "Early" });
    await ben.here("trips.booking.add.v1", { trip: lisbon, type: "other", title: "Dinner" });
    await ben.here("trips.update.v1", { trip: lisbon, from: "2030-09-13", to: "2030-09-16", movePlan: true });
    await ben.here("trips.remove.v1", { trip: lisbon, items: [idOf(await ben.full(lisbon), "Dinner")] });
    await ben.undo(undo!);
    await ben.trips.going(lisbon, true);
    await ben.trips.want(lisbon, idOf(await ben.full(lisbon), "Tram 28"), true);
    expect(did(ben)).toEqual(["added to the plan", "changed the plan", "added a booking", "changed the trip’s details", "deleted a booking", "took a change back", "is going", "picked an idea"]);
    // Not wanting something, or not going, is left for the trip itself to show.
    await ben.trips.want(lisbon, idOf(await ben.full(lisbon), "Tram 28"), false);
    const { item: { id: boat } } = await ben.here("trips.plan.add.v1", { trip: lisbon, text: "Boat trip", day: "2030-09-13" });
    await ben.trips.sitOut(lisbon, boat, true);
    await ben.trips.sitOut(lisbon, boat, false);
    expect(did(ben)).toEqual(["added to the plan", "sits something out"]);
    await ben.trips.going(lisbon, false);
    expect(did(ben)).toEqual([]);
    expect(did(asha)).toEqual([]);
  });
  it("says who brings what for everyone, without the thing or the name", async () => {
    await ben.trips.going(lisbon, true);
    await addBring(ben.trips.ctx(), lisbon, "First-aid kit");
    const kit = (await ben.full(lisbon)).bring?.[0]?.id ?? "";
    await updateBring(ben.trips.ctx(), lisbon, kit, { who: "u2" });
    await tickBring(ben.trips.ctx(), lisbon, kit, true);
    await updateBring(ben.trips.ctx(), lisbon, kit, { amount: 2 });
    await ben.here("trips.remove.v1", { trip: lisbon, items: [kit] });
    expect(did(ben)).toEqual(["is going", "added something to bring", "changed who brings what", "packed something for everyone", "changed what to bring", "took something off the list to bring"]);
  });
  it("tells nothing of what the person keeps to themselves", async () => {
    asha.trips.show(lisbon);
    await asha.here("trips.booking.update.v1", { trip: lisbon, item: idOf(await asha.full(lisbon), "Hotel Alma"), code: "NEW222" });
    await asha.here("trips.packing.add.v1", { trip: lisbon, item: "Letters" });
    const { packing } = await asha.full(lisbon), letters = packing.groups.flatMap((g) => g.items).find((i) => i.name === "Letters")?.id ?? "";
    await asha.here("trips.remove.v1", { trip: lisbon, items: [letters] });
    expect(did(asha)).toEqual([]);
  });
  it("says there is no room left when the shared trip is full, and that something is too long only when it is", async () => {
    const refuse = (detail?: object) => { team.before = () => { throw Object.assign(new Error("no"), { collabCode: "collab_too_large", ...(detail ? { detail } : {}) }); }; };
    refuse({ entries: 2000, bytes: 90_000, maxEntries: 2000, maxRoomBytes: 4_194_304 });
    expect(await said(ben.here("trips.plan.add.v1", { trip: lisbon, text: "Fado" }))).toBe("There is no room left for this. Take something out first, then try again.");
    refuse();
    expect(await said(ben.here("trips.plan.add.v1", { trip: lisbon, text: "Fado" }))).toContain("too long to be shared");
    team.before = null;
  });
  it("tells nothing of a change that was refused, or that waits for a connection", async () => {
    team.before = () => { throw Object.assign(new Error("no"), { collabCode: "collab_forbidden" }); };
    expect(await said(ben.here("trips.plan.add.v1", { trip: lisbon, text: "Fado" }))).toContain("not change it");
    team.before = null;
    await until(() => team.openFor("Ben").length === 2);
    ben.person.now({ online: false });
    await later(5);
    expect(await said(ben.here("trips.plan.add.v1", { trip: lisbon, text: "Castle" }))).toBe("it went through");
    expect(did(ben)).toEqual([]);
  });
});

describe("something that was deleted", () => {
  beforeEach(async () => { await bothHave(true); asha.trips.show(lisbon); ben.trips.show(lisbon); });
  const gone = async (who: Mini) => { const past = who.trips.past(lisbon); await past?.open(); return past?.deleted((of) => who.trips.inRoom(lisbon, of)) ?? []; };
  const fresh = async (): Promise<void> => { for (const who of [asha, ben]) await who.trips.writer().fresh(lisbon); };
  const words = async (who: Mini) => (await gone(who)).map((g) => goneWords(g.of, g.value, "2030-01-01"));

  it("is kept with who deleted it, whatever it was, and comes back for everyone as it was", async () => {
    await ben.trips.going(lisbon, true);
    await fresh();
    await ben.here("trips.plan.add.v1", { trip: lisbon, text: "Boat trip", day: "2030-09-13", time: "10:00" } as never);
    await addBring(ben.trips.ctx(), lisbon, "2 Torch");
    await fresh();
    const was = await asha.full(lisbon), tram = idOf(was, "Tram 28"), hotel = idOf(was, "Hotel Alma");
    await asha.trips.want(lisbon, tram, true);
    const kit = [...team.room(`trip.${lisbon}`).keys()].filter((k) => /^k\./.test(k)).map((k) => k.slice(2)), boat = [...team.room(`trip.${lisbon}`).values()].find((e) => e.value.text === "Boat trip")?.id.slice(2) ?? "";
    await fresh();
    await ben.here("trips.remove.v1", { trip: lisbon, items: [tram, hotel, boat, ...kit] });
    expect((await gone(asha)).every((g) => g.by.name === "Ben" && !g.mine)).toBe(true);
    expect((await words(asha)).sort((a, b) => (a.title < b.title ? -1 : 1))).toEqual([{ title: "2 Torch", line: "To bring for everyone" }, { title: "Boat trip", line: "Fri 13 Sep, 10:00" }, { title: "Hotel Alma", line: "Stay" }, { title: "Tram 28", line: "An idea" }]);
    for (const g of await gone(asha)) await asha.trips.bringBack(lisbon, g);
    await fresh();
    const now = await ben.full(lisbon);
    expect(now.bookings).toMatchObject([{ title: "Hotel Alma", code: "HX7K2P" }]);
    // What somebody said of an idea is still there with it.
    expect(now.ideas).toMatchObject([{ text: "Tram 28", wants: ["Asha"] }]);
    expect(await gone(ben)).toEqual([]);
    expect(asha.did.slice(-4).map((d) => d.slice(lisbon.length + 1)).sort()).toEqual(["brought back a booking", "brought back something to bring", "brought something back to the plan", "brought something back to the plan"]);
  });
  it("comes back once when two people press at the same moment, and an old Undo leaves alone what was changed since", async () => {
    const tram = idOf(await asha.full(lisbon), "Tram 28");
    const removed = await asha.here("trips.remove.v1", { trip: lisbon, items: [tram] });
    await fresh();
    const [[a], [b]] = await Promise.all([gone(asha), gone(ben)]);
    await Promise.all([asha.trips.bringBack(lisbon, a as never), ben.trips.bringBack(lisbon, b as never)]);
    await fresh();
    expect(await ben.ideas(lisbon)).toEqual(["Tram 28"]);
    await ben.here("trips.plan.update.v1", { trip: lisbon, item: tram, text: "Tram 28, early" });
    await fresh();
    expect(await said(asha.undo(removed.undo as Undo))).toMatch(/so it was not undone/);
    expect(await asha.ideas(lisbon)).toEqual(["Tram 28, early"]);
    expect([asha.told, ben.told]).toEqual([[], []]);
  });
  it("is not kept when it was only taken back, and goes for everyone when the trip is not shared any more", async () => {
    const added = await asha.here("trips.plan.add.v1", { trip: lisbon, text: "Castle" });
    await asha.undo(added.undo as Undo);
    expect(await gone(asha)).toEqual([]);
    await asha.here("trips.remove.v1", { trip: lisbon, items: [idOf(await asha.full(lisbon), "Tram 28")] });
    expect(await gone(ben)).toHaveLength(1);
    await asha.trips.stop(lisbon);
    expect(team.room(`trip.${lisbon}-past`).size).toBe(0);
  });
  it("can be deleted without a connection all the same", async () => {
    await until(() => team.openFor("Ben").includes(`trip.${lisbon}`));
    await later(5);
    ben.person.now({ online: false });
    await ben.here("trips.remove.v1", { trip: lisbon, items: [idOf(await ben.full(lisbon), "Tram 28")] });
    expect(await ben.ideas(lisbon)).toEqual([]);
    ben.person.now({ online: true });
    await fresh();
    expect(await asha.ideas(lisbon)).toEqual([]);
  });
});
it("keeps nothing of a code that somebody has for themselves, and gives it back to them with the booking", async () => {
  await bothHave();
  asha.trips.show(lisbon); ben.trips.show(lisbon);
  const code = async (who: Mini) => (await who.full(lisbon)).bookings.find((b) => b.title === "Hotel Alma")?.code;
  await until(() => team.openFor("Ben").includes(`trip.${lisbon}`));
  await ben.here("trips.remove.v1", { trip: lisbon, items: [idOf(await ben.full(lisbon), "Hotel Alma")] });
  expect(team.room(`trip.${lisbon}-past`).size).toBe(1);
  expect(JSON.stringify([...team.room(`trip.${lisbon}-past`).values()])).not.toMatch(/HX7K2P|\+351/);
  await asha.trips.writer().fresh(lisbon);
  const past = ben.trips.past(lisbon);
  await past?.open();
  const [g] = past?.deleted((of) => ben.trips.inRoom(lisbon, of)) ?? [];
  await ben.trips.bringBack(lisbon, g as never);
  await asha.trips.writer().fresh(lisbon);
  expect(await code(asha)).toBe("HX7K2P");
  expect(await code(ben)).toBeUndefined();
});
