// Something on the plan that one of them sits out: gone from what comes near that person, and still on the plan for everyone.
import { createTestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { duplicate, emptyContents, forSelf, readContents, sitsOut, type Contents, type Trip } from "../src/core";
import { layOut, planText, sitText } from "../src/plan";
import { fromRoom, goingRow, rowsFor, toOwn, toShare, tripProblem, votesRow, changesFrom, onDay } from "../src/team";
import worker, { type Actions } from "../src/worker";
import { fakeSchedule } from "./schedule";
import { misfit, type Schema } from "./schema";

const ASHA = { id: "u1", name: "Asha" }, BEN = { id: "u2", name: "Ben" }, CARA = { id: "u3", name: "Cara" }, ID = "trip000001";
const TEAM = { scope: "w:1", project: "", place: "Mini HQ", by: ASHA, self: BEN };
const BOAT = "plan000001", LUNCH = "plan000002", WALK = "plan000003";
const trip: Trip = { v: 1, id: ID, name: "Lisbon", from: "2027-05-14", to: "2027-05-17" };
const contents: Contents = {
  ...emptyContents(),
  plan: [{ id: BOAT, text: "Boat trip", day: "2027-05-14", time: "10:00" }, { id: LUNCH, text: "Lunch", day: "2027-05-14", time: "13:00" }, { id: WALK, text: "Walk" }],
};
/** The trip as Ben has it, with what the others and he said. */
function shared(out: [typeof BEN, string[]][], going = [ASHA, BEN, CARA], c = contents) {
  const s = toShare({ trip, contents: c }, ASHA, false), rows = [...rowsFor(s), ...going.map(goingRow), ...out.map(([who, ids]) => votesRow("s", who, ids))];
  const back = fromRoom(ID, rows, TEAM, emptyContents());
  if (!back) throw new Error("No trip");
  return back;
}

describe("sitting something out", () => {
  it("is read from each one's own entry, and is nobody's change to the thing", () => {
    const back = shared([[BEN, [BOAT, "gone000001"]], [ASHA, [BOAT]]]), [boat, lunch] = back.contents.plan;
    expect(boat?.out).toEqual([ASHA, BEN]);
    expect(lunch?.out).toBeUndefined();
    expect(changesFrom(back, { ...back, contents: { ...back.contents, plan: back.contents.plan.map(({ out: _out, ...p }) => p) } })).toEqual([]);
    expect(readContents(JSON.parse(JSON.stringify(back.contents)))).toEqual(back.contents);
    // Whatever a teammate's Mini wrote there.
    for (const ids of [undefined, BOAT, [4, null, "../x"]]) expect(fromRoom(ID, [...rowsFor({ trip, contents }), goingRow(BEN), { id: "s.u2", value: { ids } }], TEAM, emptyContents())?.contents.plan[0]?.out).toBeUndefined();
    expect(tripProblem("s.u2", "x")).not.toBeNull();
    expect(tripProblem("s.u2", { ids: [] })).toBeNull();
    expect([onDay({ at: ["2027-05-14", ""] }), onDay({ at: ["", ""] }), onDay({}), onDay(null)]).toEqual([true, false, false, false]);
  });
  it("is over for whoever is not going, and back when they go after all", () => {
    expect(shared([[BEN, [BOAT]], [CARA, [BOAT]]], [ASHA, BEN]).contents.plan[0]?.out).toEqual([BEN]);
    expect(shared([[CARA, [BOAT]]]).contents.plan[0]?.out).toEqual([CARA]);
  });
  it("goes with the thing to another day, and says nothing while it is an idea", () => {
    const on = (day?: string) => { const { day: _day, ...boat } = contents.plan[0] ?? { id: BOAT, text: "Boat trip" }, plan = [{ ...boat, ...(day ? { day } : {}) }]; return shared([[BEN, [BOAT]]], undefined, { ...contents, plan }).contents; };
    expect(sitsOut(on("2027-05-16").plan[0] ?? {}, "u2")).toBe(true);
    expect(sitsOut(on().plan[0] ?? {}, "u2")).toBe(false);
    expect(forSelf(on(), "u2").plan).toHaveLength(1);
    expect(layOut(trip, on(), "2027-05-01", "u2").ideas).toEqual([{ kind: "item", id: BOAT, text: "Boat trip", time: "10:00", addedBy: "Asha" }]);
  });
  it("leaves only that person's own view of the trip", () => {
    const { contents: c } = shared([[BEN, [BOAT]]]);
    expect(forSelf(c, "u2").plan.map((p) => p.text)).toEqual(["Lunch", "Walk"]);
    expect(forSelf(c, "u1")).toBe(c);
    expect(forSelf(c, undefined)).toBe(c);
  });
  it("is gone from a copy of the trip, and from a trip of one's own again", () => {
    const back = shared([[BEN, [BOAT]]]);
    expect(JSON.stringify(toOwn(back))).not.toContain('"out"');
    expect(JSON.stringify(duplicate(back.trip, back.contents, "trip000002", "Again", "2028-05-14", (n) => `${n}`))).not.toContain('"out"');
  });
  it("is said in words, the person first", () => {
    const of = (iSitOut: boolean, ...sitOut: string[]) => sitText({ ...(iSitOut ? { iSitOut: true as const } : {}), ...(sitOut.length ? { sitOut } : {}) });
    expect([of(false), of(true), of(false, "Asha"), of(true, "Asha"), of(false, "Asha", "Ben"), of(false, "Asha", "Ben", "Cara", "Dan")])
      .toEqual(["", "You sit this out", "Asha sits this out", "You and Asha sit this out", "Asha and Ben sit this out", "Asha, Ben and 2 more sit this out"]);
  });
  it("leaves the plan as text whole: it is sent to others", () => {
    const { contents: c } = shared([[BEN, [BOAT]]]), text = planText({ name: "Lisbon", when: "In 9 days", status: "ahead" }, layOut(trip, c, "2027-05-05", "u2"), false);
    expect(text).toContain("10:00 Boat trip\n13:00 Lunch");
    expect(text).not.toContain("sit");
  });
});

describe("what the worker says to who sits it out", () => {
  let host: ReturnType<typeof createTestHost>, mini: ReturnType<typeof fakeSchedule>, restore: () => void;
  /** The same trip, kept by Ben's Mini, or by Asha's. */
  async function kept(self: typeof BEN, now: Date): Promise<void> {
    mini = fakeSchedule();
    host = createTestHost({ manifest, now, caps: mini.caps });
    restore = host.clock.install();
    const { trip: t, contents: c } = shared([[BEN, [BOAT]]]);
    await host.ctx.cap("storage.kv", "set", { key: `trip:${ID}`, value: { ...t, team: { ...t.team, self } } });
    await host.ctx.cap("storage.kv", "set", { key: `in:${ID}`, value: c });
  }
  const run = async <K extends keyof Actions & string>(action: K, input: Actions[K]["input"], caller?: object): Promise<Awaited<Actions[K]["output"]>> => {
    const out = await host.run(worker, action, input, caller) as Awaited<Actions[K]["output"]>;
    if (!action.includes("widget")) expect(misfit(JSON.parse(JSON.stringify(out)), (manifest.actions.find((a) => a.id === action)?.output ?? {}) as Schema), action).toBeNull();
    return out;
  };
  const near = async (): Promise<Record<string, string[]>> => ({
    list: ((await run("trips.list.v1", {})).next?.plan ?? []).map((e) => e.text),
    text: (await run("trips.next.v1", {})).plan.split("\n").filter((l) => l.startsWith("- ")),
    dates: (await run("trips.dates.list.v1", { from: "2027-05-14", to: "2027-05-14" }, { actor: { kind: "app", appId: "dev.mini.schedule" } })).dates.map((d) => d.title),
    widget: ((await run("trips.widget.next.v1", {})).items ?? []).map((i) => i.title),
  });
  beforeEach(() => { restore = () => {}; });
  afterEach(() => restore());

  it("leaves it out of what is next, the widget and Schedule, for that person alone", async () => {
    await kept(BEN, new Date(2027, 4, 5, 10));
    expect(await near()).toEqual({ list: ["Lunch"], text: ["- 13:00 Lunch", "- Walk"], dates: ["Lisbon", "Lunch"], widget: ["Lunch"] });
    restore();
    await kept(ASHA, new Date(2027, 4, 5, 10));
    expect(await near()).toEqual({ list: ["Boat trip", "Lunch"], text: ["- 10:00 Boat trip", "- 13:00 Lunch", "- Walk"], dates: ["Lisbon", "Boat trip", "Lunch"], widget: ["Boat trip", "Lunch"] });
  });
  it("counts it in the morning only for who comes along", async () => {
    for (const [who, text] of [[BEN, "1 thing on your trip's plan today"], [ASHA, "2 things on your trip's plan today"]] as const) {
      await kept(who, new Date(2027, 4, 14, 9));
      await run("trips.remind.v1", {}, { actor: { kind: "app", appId: "dev.mini.trips" }, settings: { remind: true, remindAt: "09:00" } });
      expect(mini.told.map((t) => t.text)).toEqual([text]);
      restore();
    }
  });
  it("still has it on the plan, and says who does not come", async () => {
    await kept(BEN, new Date(2027, 4, 5, 10));
    expect((await run("trips.get.v1", { trip: ID })).days[0]?.entries).toEqual([{ kind: "item", id: BOAT, text: "Boat trip", day: "2027-05-14", time: "10:00", addedBy: "Asha", iSitOut: true }, { kind: "item", id: LUNCH, text: "Lunch", day: "2027-05-14", time: "13:00", addedBy: "Asha" }]);
    restore();
    await kept(ASHA, new Date(2027, 4, 5, 10));
    expect((await run("trips.get.v1", { trip: ID })).days[0]?.entries[0]).toMatchObject({ text: "Boat trip", sitOut: ["Ben"] });
  });
});
