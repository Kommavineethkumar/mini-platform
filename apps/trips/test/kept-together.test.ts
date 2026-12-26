// Two people, or one person on two computers, change a shared trip at the same moment, without a connection, or with an Undo: what the
// other one did stays. On the rooms as Mini has them (portalRooms.ts), since the simple ones of teamHarness.ts let more through.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { type Invoke, putOn } from "../src/alongside";
import { addBring, updateBring } from "../src/bring";
import { type Made, type Offer, TeamTrips } from "../src/teamRooms";
import worker, { type Actions, type TripOut, type Undo } from "../src/worker";
import { schedule } from "./neighbourApps";
import { type Device, PortalTeam } from "./portalRooms";
import { later } from "./teamHarness";

let team: PortalTeam;
const going: (() => void)[] = [];
class Mini {
  readonly host: TestHost = createTestHost({ manifest });
  readonly told: string[] = [];
  /** What can be pressed beside what was told. */
  readonly offers: Offer[] = [];
  /** Schedule takes no change now. */
  shut = false;
  /** Schedule gives no answer at all. */
  quiet = false;
  readonly trips: TeamTrips;
  readonly calendar = schedule();
  readonly invoke: Invoke = (action, input) => (this.quiet ? new Promise<never>(() => {}) : this.shut && /create|change/.test(action) ? Promise.reject(new Error("Schedule is still opening.")) : (this.calendar.actions[action as keyof Mini["calendar"]["actions"]] as (i: unknown) => Promise<never>)(input));
  constructor(readonly at: Device) {
    this.trips = new TeamTrips({ cap: ((...a: Parameters<TestHost["ctx"]["cap"]>) => this.host.ctx.cap(...a)) as TestHost["ctx"]["cap"], collab: at.collab, invoke: this.invoke, changed: () => {}, tell: (t, offer) => { this.told.push(t); if (offer) this.offers.push(offer); }, did: () => {}, onActive: (cb) => { cb(true); return () => {}; } });
    going.push(this.trips.start());
  }
  run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> { return this.host.run(worker, action, input) as Promise<Awaited<Actions[K]["output"]>>; }
  here<K extends keyof Actions & string>(action: K, input: Actions[K]["input"], made?: Made): Promise<Awaited<Actions[K]["output"]>> {
    return this.trips.run((ctx) => (worker[action] as (i: unknown, c: unknown) => Promise<Awaited<Actions[K]["output"]>>)(input, ctx), made, input as object);
  }
  undo(u: Undo): Promise<unknown> { return this.here(u.action as keyof Actions, u.input as never, { undo: true }); }
  full(trip = lisbon): Promise<TripOut> { return this.run("trips.get.v1", { trip, bookings: true }); }
  async id(title: string): Promise<string> { return (await this.full()).ideas.find((e) => e.text === title)?.id ?? ""; }
}
const mini = (id: string, name: string): Mini => new Mini(team.device(id, name));
async function until<T>(what: string, read: () => Promise<T> | T): Promise<NonNullable<T>> {
  for (let i = 0; i < 900; i++) { const v = await read(); if (v) return v as NonNullable<T>; await later(2); }
  throw new Error(`Never: ${what}`);
}
const said = (p: Promise<unknown>): Promise<string> => p.then(() => "it went through", (e: Error) => e.message);
/** What everyone has: the rows of the trip's room. */
const held = (id: string): Record<string, unknown> | undefined => team.room(`trip.${lisbon}`).get(id)?.value;
const plan = (): string[] => [...team.room(`trip.${lisbon}`)].filter(([id]) => id.startsWith("p.")).map(([, e]) => String(e.value.text)).sort();
const has = (who: Mini, what: string): Promise<boolean> => until(`${what} with ${who.at.name}`, async () => JSON.stringify(await who.full()).includes(what));

let asha: Mini, ben: Mini, lisbon: string, tram: string;
beforeEach(async () => {
  team = new PortalTeam();
  asha = mini("u1", "Asha");
  ben = mini("u2", "Ben");
  lisbon = (await asha.run("trips.add.v1", { name: "Lisbon", from: "2030-09-12", to: "2030-09-15" })).trip.id;
  tram = (await asha.run("trips.plan.add.v1", { trip: lisbon, text: "Tram 28" })).item.id;
  await until("the list", () => asha.trips.has("x").then((h) => h === false));
  await asha.trips.share(lisbon, false);
  await until("the trip with Ben", async () => (await ben.run("trips.list.v1", {})).trips.some((t) => t.id === lisbon && !t.shared?.unread));
  for (const m of [asha, ben]) m.trips.show(lisbon);
  await has(ben, "Tram 28");
});
afterEach(() => { for (const stop of going.splice(0)) stop(); });

describe("without a connection", () => {
  it("the plan does not stay moved when the new dates are refused", async () => {
    const [boat, castle] = [(await asha.here("trips.plan.add.v1", { trip: lisbon, text: "Boat trip", day: "2030-09-13" })).item.id, (await asha.here("trips.plan.add.v1", { trip: lisbon, text: "Castle", day: "2030-09-14" })).item.id];
    await has(ben, "Boat trip"); await has(ben, "Castle");
    ben.at.offline();
    await ben.here("trips.update.v1", { trip: lisbon, from: "2030-11-01", to: "2030-11-04", movePlan: true });
    await ben.here("trips.update.v1", { trip: lisbon, from: "2030-12-01", to: "2030-12-04", movePlan: true });
    await asha.here("trips.update.v1", { trip: lisbon, to: "2030-09-16" });
    await asha.here("trips.plan.update.v1", { trip: lisbon, item: castle, note: "Closed on Mondays" });
    ben.at.back();
    await until("Ben to hear of it", () => ben.told.length);
    await until("the plan to be back", async () => { await later(5); return JSON.stringify(held(`p.${boat}`)).includes("2030-09-13"); });
    expect(held("t")).toMatchObject({ dates: ["2030-09-12", "2030-09-16"] });
    expect(held(`p.${boat}`)).toMatchObject({ at: ["2030-09-13", ""] });
    expect(held(`p.${castle}`)).toMatchObject({ at: ["2030-09-14", ""], note: "Closed on Mondays" });
    expect(ben.told).toHaveLength(1);
  });
  it("the plan moves with new dates that nobody else touched", async () => {
    const boat = (await asha.here("trips.plan.add.v1", { trip: lisbon, text: "Boat trip", day: "2030-09-13" })).item.id;
    await has(ben, "Boat trip");
    ben.at.offline();
    await ben.here("trips.update.v1", { trip: lisbon, from: "2030-11-01", to: "2030-11-04", movePlan: true });
    ben.at.back();
    await until("the dates to arrive", async () => { await later(5); return JSON.stringify(held("t")).includes("2030-11-01"); });
    await later(30);
    expect(held(`p.${boat}`)).toMatchObject({ at: ["2030-11-02", ""] });
  });
  it("a delete gives way to what a teammate wrote meanwhile, also after a change of one’s own", async () => {
    ben.at.offline();
    await ben.here("trips.plan.update.v1", { trip: lisbon, item: tram, text: "Tram 28E" });
    await ben.here("trips.remove.v1", { trip: lisbon, items: [tram] });
    await asha.here("trips.plan.update.v1", { trip: lisbon, item: tram, note: "Leaves from Martim Moniz" });
    ben.at.back();
    await until("Ben to hear of it", () => ben.told.length);
    expect(held(`p.${tram}`)).toMatchObject({ note: "Leaves from Martim Moniz" });
  });
  it("a delete can be undone before the connection is back", async () => {
    ben.at.offline();
    const { undo } = await ben.here("trips.remove.v1", { trip: lisbon, items: [tram] });
    expect(await said(ben.undo(undo))).toBe("it went through");
    ben.at.back();
    await ben.here("trips.plan.add.v1", { trip: lisbon, text: "Fado" });
    await until("Fado for everyone", () => plan().includes("Fado"));
    expect(plan()).toEqual(["Fado", "Tram 28"]);
  });
  it("what was deleted can be brought back before the connection is back", async () => {
    ben.at.offline();
    const value = held(`p.${tram}`) as Record<string, unknown>;
    await ben.here("trips.remove.v1", { trip: lisbon, items: [tram] });
    await ben.trips.bringBack(lisbon, { of: `p.${tram}`, value });
    expect((await ben.full()).ideas.map((e) => e.text)).toEqual(["Tram 28"]);
    ben.at.back();
    await ben.here("trips.plan.add.v1", { trip: lisbon, text: "Fado" });
    await until("Fado for everyone", () => plan().includes("Fado"));
    expect(plan()).toEqual(["Fado", "Tram 28"]);
  });
  it("something added and changed again before the connection is back is there for everyone, as changed", async () => {
    ben.at.offline();
    const fado = (await ben.here("trips.plan.add.v1", { trip: lisbon, text: "Fado" })).item.id;
    await ben.here("trips.plan.update.v1", { trip: lisbon, item: fado, note: "Alfama" });
    ben.at.back();
    await until("Fado for everyone", () => held(`p.${fado}`));
    await later(20);
    expect(ben.told).toEqual([]);
    expect(held(`p.${fado}`)).toMatchObject({ text: "Fado", note: "Alfama" });
  });
  it("two changes of one thing both reach everyone, also when the first one says who brings it", async () => {
    await asha.trips.run((ctx) => addBring(ctx, lisbon, "Tent"));
    await has(ben, "Tent");
    const row = [...team.room(`trip.${lisbon}`).keys()].find((k) => k.startsWith("k.")) ?? "", id = row.slice(2);
    ben.at.offline();
    await ben.trips.going(lisbon, true);
    await ben.trips.run((ctx) => updateBring(ctx, lisbon, id, { who: "u2" }));
    await ben.trips.run((ctx) => updateBring(ctx, lisbon, id, { name: "Big tent" }));
    ben.at.back();
    await until("the new name", () => held(row)?.name === "Big tent");
    expect(JSON.stringify(held(row))).toContain("u2");
  });
  it("an undo pressed once the connection is back leaves a teammate’s later change", async () => {
    ben.at.offline();
    const { undo } = await ben.here("trips.plan.update.v1", { trip: lisbon, item: tram, text: "Tram 28E" });
    ben.at.back();
    await until("Ben’s words for everyone", () => held(`p.${tram}`)?.text === "Tram 28E");
    await asha.here("trips.plan.update.v1", { trip: lisbon, item: tram, text: "Tram 12" });
    await has(ben, "Tram 12");
    expect(await said(ben.undo(undo))).toContain("Asha changed this since");
    expect(held(`p.${tram}`)?.text).toBe("Tram 12");
  });
});

describe("at the same moment", () => {
  /** Both press before either hears of the other. */
  const crossing = async (first: () => Promise<unknown>, second: () => Promise<unknown>): Promise<[string, string]> => {
    const on = [asha.at.behind(), ben.at.behind()], out: [string, string] = [await said(first()), await said(second())];
    for (const go of on) go();
    await later(20);
    return out;
  };
  it("an undo takes back only what it did, and a teammate’s change to the rest stays", async () => {
    const { undo } = await ben.here("trips.plan.update.v1", { trip: lisbon, item: tram, text: "Tram 28E" });
    await has(asha, "Tram 28E");
    expect(await crossing(() => asha.here("trips.plan.update.v1", { trip: lisbon, item: tram, note: "Martim Moniz" }), () => ben.undo(undo))).toEqual(["it went through", "it went through"]);
    expect(held(`p.${tram}`)).toMatchObject({ text: "Tram 28", note: "Martim Moniz" });
  });
  it("an undo of something added leaves it once a teammate changed it", async () => {
    const { undo } = await ben.here("trips.plan.add.v1", { trip: lisbon, text: "Fado" });
    await has(asha, "Fado");
    const fado = await asha.id("Fado"), [, second] = await crossing(() => asha.here("trips.plan.update.v1", { trip: lisbon, item: fado, note: "Booked for 21:00" }), () => ben.undo(undo!));
    expect(second).toContain("changed this at the same moment");
    expect(held(`p.${fado}`)).toMatchObject({ note: "Booked for 21:00" });
  });
  it("the plan moves with the dates, or not at all", async () => {
    const day = (await asha.here("trips.plan.add.v1", { trip: lisbon, text: "Boat trip", day: "2030-09-13" })).item.id;
    await has(ben, "Boat trip");
    const [first, second] = await crossing(() => asha.here("trips.update.v1", { trip: lisbon, from: "2030-10-01", to: "2030-10-04", movePlan: true }), () => ben.here("trips.update.v1", { trip: lisbon, from: "2030-11-01", to: "2030-11-04", movePlan: true }));
    expect(first).toBe("it went through");
    expect(second).toContain("changed this at the same moment");
    expect(held("t")).toMatchObject({ dates: ["2030-10-01", "2030-10-04"] });
    expect(held(`p.${day}`)).toMatchObject({ at: ["2030-10-02", ""] });
  });
  it("nothing of the plan moves when only the dates were changed by somebody else", async () => {
    const day = (await asha.here("trips.plan.add.v1", { trip: lisbon, text: "Boat trip", day: "2030-09-13" })).item.id;
    await has(ben, "Boat trip");
    await crossing(() => asha.here("trips.update.v1", { trip: lisbon, to: "2030-09-16" }), () => ben.here("trips.update.v1", { trip: lisbon, from: "2030-11-01", to: "2030-11-04", movePlan: true }));
    expect(held("t")).toMatchObject({ dates: ["2030-09-12", "2030-09-16"] });
    expect(held(`p.${day}`)).toMatchObject({ at: ["2030-09-13", ""] });
  });
  it("the list of shared trips says what the trip says, when one renames it and the other sets its dates", async () => {
    // Ben’s list has the new name already, and the trip itself is a moment behind.
    const hears = ben.at.behind(`trip.${lisbon}`);
    await asha.here("trips.update.v1", { trip: lisbon, name: "Lisbon and Porto" });
    await ben.here("trips.update.v1", { trip: lisbon, to: "2030-09-18" });
    hears();
    expect(held("t")).toMatchObject({ name: "Lisbon and Porto", dates: ["2030-09-12", "2030-09-18"] });
    expect(team.room("trips").get(lisbon)?.value).toMatchObject({ name: "Lisbon and Porto", dates: ["2030-09-12", "2030-09-18"] });
  });
  it("what somebody writes while the sharing stops comes along to whoever keeps the trip", async () => {
    let once = true;
    const hears = ben.at.behind();
    team.before = async (room, from, ops) => {
      // Ben’s idea and Ben’s note reach the room just before it is emptied.
      if (!once || room !== `trip.${lisbon}` || from !== asha.at || !ops.some((o) => o.op === "del")) return;
      once = false;
      await ben.here("trips.plan.add.v1", { trip: lisbon, text: "Fado" });
      await ben.here("trips.plan.update.v1", { trip: lisbon, item: tram, note: "Martim Moniz" });
    };
    await asha.trips.stop(lisbon);
    hears();
    const own = await asha.full();
    expect(own.trip.shared).toBeUndefined();
    expect(own.ideas.map((e) => [e.text, e.note]).sort()).toEqual([["Fado", undefined], ["Tram 28", "Martim Moniz"]]);
    expect([...team.room(`trip.${lisbon}`)]).toEqual([]);
  });
  it("what somebody writes while the owner’s copy is being saved comes along too", async () => {
    // Ben changes the tram as the trip leaves the list, and once more each time that Asha’s computer saves her copy.
    const { cap } = asha.host.ctx, hears = ben.at.behind("trips"), notes = ["Platform 2", "Before nine"];
    const writes = async (note: string): Promise<void> => { expect(await said(ben.here("trips.plan.update.v1", { trip: lisbon, item: tram, note }))).toBe("it went through"); };
    let ending = false;
    team.before = async (room, from, ops) => { if (ending || room !== "trips" || from !== asha.at || !ops.some((o) => o.op === "del")) return; ending = true; await writes("Martim Moniz"); };
    asha.host.ctx.cap = (async (capability: string, op: string, args: Record<string, unknown>) => {
      const note = ending && op === "compareExchangeMany" ? notes.shift() : undefined;
      if (note) await writes(note);
      return cap(capability, op, args);
    }) as typeof cap;
    await asha.trips.stop(lisbon);
    hears();
    expect(notes).toEqual([]);
    expect((await asha.full()).ideas.map((e) => [e.text, e.note])).toEqual([["Tram 28", "Before nine"]]);
    expect([...team.room(`trip.${lisbon}`)]).toEqual([]);
  });
  it("what comes after the owner took everything along is not said to be there", async () => {
    const hears = ben.at.behind();
    await asha.trips.stop(lisbon);
    const late = said(ben.here("trips.plan.add.v1", { trip: lisbon, text: "Fado" }));
    await until("Ben’s idea in the room", () => plan().includes("Fado"));
    hears();
    expect(await late).toBe("“Lisbon” is not shared with you any more.");
    expect((await asha.full()).ideas.map((e) => e.text)).toEqual(["Tram 28"]);
  });
});

describe("a small thing at the same moment", () => {
  it("one who says that they bring it, and another who gives it a new name: both are kept", async () => {
    await asha.trips.run((ctx) => addBring(ctx, lisbon, "Tent"));
    await has(ben, "Tent");
    const row = [...team.room(`trip.${lisbon}`).keys()].find((k) => k.startsWith("k.")) ?? "", id = row.slice(2);
    await ben.trips.going(lisbon, true);
    for (const m of [asha, ben]) await until("Ben going", async () => (await m.full()).people?.length === 2);
    const hears = ben.at.behind();
    await asha.trips.run((ctx) => updateBring(ctx, lisbon, id, { name: "Big tent" }));
    const second = said(ben.trips.run((ctx) => updateBring(ctx, lisbon, id, { who: "u2" })));
    await later(30);
    hears();
    expect(await second).toBe("it went through");
    expect(held(row)).toMatchObject({ name: "Big tent", brought: [{ id: "u2", name: "Ben" }, false] });
  });
});

describe("one person on two computers", () => {
  let laptop: Mini;
  beforeEach(async () => {
    laptop = mini("u2", "Ben");
    await until("the trip on the laptop", async () => (await laptop.run("trips.list.v1", {})).trips.some((t) => t.id === lisbon && !t.shared?.unread));
    laptop.trips.show(lisbon);
    await has(laptop, "Tram 28");
  });
  it("keeps what they said on each, also without a connection on one", async () => {
    const fado = (await asha.here("trips.plan.add.v1", { trip: lisbon, text: "Fado" })).item.id, castle = (await asha.here("trips.plan.add.v1", { trip: lisbon, text: "Castle" })).item.id;
    for (const m of [ben, laptop]) await has(m, "Castle");
    laptop.at.offline();
    await laptop.trips.want(lisbon, tram, true);
    await laptop.trips.want(lisbon, fado, true);
    await ben.trips.want(lisbon, castle, true);
    laptop.at.back();
    await until("the laptop to be through", async () => { await later(5); return laptop.told.length || JSON.stringify(held("w.u2")).includes(fado); });
    expect(JSON.stringify(held("w.u2"))).toContain(castle);
  });
});

describe("the person’s own days on Schedule, once a shared trip is gone for them", () => {
  const leads = (who: Mini): unknown[] => [...who.calendar.held.values()].map((e) => [e.value.title, e.value.from?.back?.params?.trip]);
  const onBens = (): Promise<unknown> => putOn(ben.invoke, { id: lisbon, name: "Lisbon", from: "2030-09-12", to: "2030-09-15" }, "2030-01-01");
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date(2030, 0, 1) }); });
  afterEach(() => { vi.useRealTimers(); });
  it("are for what stays theirs of it, and it says so when Schedule did not take that, with a way to try again", async () => {
    await ben.here("trips.plan.add.v1", { trip: lisbon, text: "Fado" });
    await onBens();
    ben.shut = true;
    await asha.trips.stop(lisbon);
    await until("both to be said", () => ben.told.length === 2);
    expect(ben.told[1]).toBe("The days of “Lisbon” on your Schedule still lead to the shared trip.");
    expect(leads(ben)).toEqual([["Lisbon", lisbon]]);
    ben.shut = false;
    expect(ben.offers.map((o) => o.label)).toEqual(["Try again"]);
    expect(await ben.offers[0]?.run()).toBe("The days of “Lisbon” on your Schedule lead to your own trip now.");
    const own = (await ben.run("trips.list.v1", {})).trips.map((t) => t.id);
    expect(leads(ben)).toEqual([["Lisbon", own[0]]]);
    expect(own).not.toContain(lisbon);
  });
  it("may still be there when Schedule does not answer, and that is said", async () => {
    // Schedule gets 12 seconds; nobody waits for them here.
    const real = globalThis.setTimeout, soon = vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms?: number) => real(fn, ms === 12_000 ? 20 : ms)) as typeof setTimeout);
    try {
      await onBens();
      ben.quiet = true;
      await asha.trips.stop(lisbon);
      await until("it to be said", () => ben.told.length);
      expect(ben.told).toEqual(["“Lisbon” is not shared with Mini HQ any more. Schedule did not answer, so its days may still be there."]);
      ben.quiet = false;
      expect(await ben.offers[0]?.run()).toBe("Taken off your Schedule: Lisbon");
      expect(leads(ben)).toEqual([]);
      expect(await ben.offers[0]?.run()).toBe("None of its days are on your Schedule");
    } finally { soon.mockRestore(); }
  });
  it("say that they may lead to the shared trip when Schedule does not answer and something of it stays theirs", async () => {
    const real = globalThis.setTimeout, soon = vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms?: number) => real(fn, ms === 12_000 ? 20 : ms)) as typeof setTimeout);
    try {
      await ben.here("trips.plan.add.v1", { trip: lisbon, text: "Fado" });
      await onBens();
      ben.quiet = true;
      await asha.trips.stop(lisbon);
      await until("both to be said", () => ben.told.length === 2);
      expect(ben.told[1]).toBe("Schedule did not answer. The days of “Lisbon” on your Schedule may still lead to the shared trip.");
      ben.quiet = false;
      expect(await ben.offers[0]?.run()).toBe("The days of “Lisbon” on your Schedule lead to your own trip now.");
    } finally { soon.mockRestore(); }
  });
  it("stay when nothing of it is theirs, and one press takes them off", async () => {
    await onBens();
    await asha.trips.stop(lisbon);
    await until("it to be said", () => ben.told.length);
    expect(ben.told).toEqual(["“Lisbon” is not shared with Mini HQ any more. Its days are still on your Schedule."]);
    expect(leads(ben)).toEqual([["Lisbon", lisbon]]);
    expect(ben.offers.map((o) => o.label)).toEqual(["Take them off"]);
    expect(await ben.offers[0]?.run()).toBe("Taken off your Schedule: Lisbon");
    expect(leads(ben)).toEqual([]);
  });
});
