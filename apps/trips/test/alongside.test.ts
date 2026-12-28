// A trip and what stands in Mini's other apps because of it: its days on the person's Schedule go along when they change it here, and an
// assistant is told what to change there, as calls that work as they are. Schedule's own code answers, and Shared costs' own worker.
import { createTestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import costsManifest from "../../sharedcosts/manifest.json";
import costsWorker from "../../sharedcosts/src/worker";
import manifest from "../manifest.json";
import { type Also, eventsFor, handOn, type Invoke, putOn, standing, takeOff } from "../src/alongside";
import worker, { type Actions } from "../src/worker";
import { schedule } from "./neighbourApps";
import { misfit, type Schema } from "./schema";

const AGENT = { actor: { kind: "agent", runId: "r1", appId: "dev.mini.agent" }, task: "r1" } as never;
let calendar: ReturnType<typeof schedule>, costs: ReturnType<typeof createTestHost>, host: ReturnType<typeof createTestHost>, restore: () => void;
/** The calls that Schedule does not take now: it is still opening, say. */
const refused = new Set<string>();
beforeEach(() => {
  const now = new Date(2027, 4, 5, 10, 0);
  refused.clear();
  calendar = schedule();
  costs = createTestHost({ manifest: costsManifest, now });
  host = createTestHost({ manifest, now, actions: { ...Object.fromEntries(Object.entries(calendar.actions).map(([id, does]) => [id, (input: unknown) => (refused.has(id) ? Promise.reject(new Error("Schedule is still opening.")) : does(input))])), "sharedcosts.groups.list.v1": (input) => costs.run(costsWorker, "sharedcosts.groups.list.v1", input) } });
  restore = host.clock.install();
});
afterEach(() => restore());

async function run<K extends keyof Actions>(action: K, input: Actions[K]["input"], who?: typeof AGENT): Promise<Actions[K]["output"]> {
  host.clock.advance(1);
  const out = await host.run<Actions[K]["output"]>(worker, action, input, who);
  expect(misfit(JSON.parse(JSON.stringify(out)), manifest.actions.find((a) => a.id === action)?.output as Schema), action).toBeNull();
  return out;
}
/** Makes the calls an answer gave, as an assistant that takes all of them would. */
async function make(also: Also[] | undefined, more: Record<string, unknown> = {}): Promise<void> {
  for (const { action, input } of also ?? []) {
    if (action.startsWith("sharedcosts.")) await costs.run(costsWorker, action, { ...input, ...more });
    else expect(await calendar.actions[action as keyof typeof calendar.actions](input)).toMatchObject({ [action.includes("create") ? "created" : action.includes("change") ? "changed" : "removed"]: true });
  }
}
const groups = async () => (await costs.run<{ groups: { id: string; name: string; trip?: string; settleBy?: string; archived: boolean }[] }>(costsWorker, "sharedcosts.groups.list.v1", { archived: true })).groups;
const GOA = { name: "Goa", from: "2027-05-14", to: "2027-05-18" };

describe("a whole trip in one call", () => {
  it("adds everything that was said about it, each as its own action would, and takes it all back at once", async () => {
    const r = await run("trips.add.v1", {
      ...GOA, plan: [{ text: "09:30 beach walk", day: "2027-05-15" }, { text: "Spice farm" }],
      bookings: [{ type: "flight", title: "Flight to Goa", from: "2027-05-14", fromTime: "07:10" }, { type: "stay", title: "Hotel near Palolem", from: "2027-05-14", to: "2027-05-18", bookedBy: "" }],
      todo: [{ text: "Tell the neighbour", day: "2027-05-12" }], packing: { items: ["2 swimsuits", "sunscreen"], weather: "warm", extras: ["beach"] },
    }, AGENT);
    expect(r.with).toMatchObject({ plan: 2, bookings: 2, todo: 1 });
    const t = await run("trips.get.v1", { trip: r.trip.id });
    expect(t.days[1]?.entries).toMatchObject([{ text: "Beach walk", time: "09:30" }]);
    expect(t.ideas).toMatchObject([{ text: "Spice farm" }]);
    expect(new Map(t.bookings.map((b) => [b.title, !!b.open]))).toEqual(new Map([["Flight to Goa", false], ["Hotel near Palolem", true]]));
    expect(t.todo).toMatchObject([{ text: "Tell the neighbour", day: "2027-05-12" }]);
    const names = t.packing.groups.flatMap((g) => g.items.map((i) => i.name));
    expect(names).toContain("Sunscreen");
    // What they named is not on the ready list a second time.
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(names.length);
    expect(t.packing.total).toBeGreaterThan(5);
    await host.run(worker, r.undo!.action, r.undo!.input);
    expect((await run("trips.list.v1", {})).trips).toEqual([]);
  });
  it("moves with its first day: the plan, what is still to book and what to do before it, but nothing that is booked or done", async () => {
    const { trip } = await run("trips.add.v1", { ...GOA, plan: [{ text: "Beach", day: "2027-05-15" }], bookings: [{ type: "flight", title: "Flight", from: "2027-05-14" }, { type: "stay", title: "Hotel", from: "2027-05-14", to: "2027-05-18", bookedBy: "" }], todo: [{ text: "Neighbour", day: "2027-05-12" }, { text: "Visa", day: "2027-05-10" }] });
    await run("trips.todo.update.v1", { trip: trip.id, item: "Visa", done: true });
    const days = async () => { const t = await run("trips.get.v1", { trip: trip.id }); return { plan: [...t.days.flatMap((d) => d.entries), ...t.outside].filter((e) => e.kind === "item").map((e) => e.day), booked: Object.fromEntries(t.bookings.map((b) => [b.title, [b.from, b.to]])), todo: Object.fromEntries((t.todo ?? []).map((x) => [x.text, x.day])) }; };
    const before = await days(), r = await run("trips.update.v1", { trip: trip.id, from: "2027-05-21", to: "2027-05-25", movePlan: true });
    expect(r.moved).toBe(3);
    expect(await days()).toEqual({ plan: ["2027-05-22"], booked: { Flight: ["2027-05-14", undefined], Hotel: ["2027-05-21", "2027-05-25"] }, todo: { Neighbour: "2027-05-19", Visa: "2027-05-10" } });
    await host.run(worker, r.undo.action, r.undo.input);
    expect(await days()).toEqual(before);
  });
  it("adds nothing when a part of it cannot be", async () => {
    for (const bad of [{ plan: [{ text: "" }] }, { bookings: [{ title: "Hotel", from: "soon" }] }, { todo: [{ text: "x", day: "May" }] }, { plan: "beach" }, { packing: { nights: 999 } }]) {
      await expect(run("trips.add.v1", { ...GOA, ...bad } as never), JSON.stringify(bad)).rejects.toThrow();
    }
    expect((await run("trips.list.v1", {})).trips).toEqual([]);
  });
  it("a name alone still makes an empty trip, and a list of things alone brings no others", async () => {
    expect(await run("trips.add.v1", { name: "Oslo" })).not.toHaveProperty("with");
    expect((await run("trips.add.v1", { name: "Rome", packing: { items: ["passport"] } })).with).toMatchObject({ packing: 1 });
    expect((await run("trips.add.v1", { name: "Pune", packing: { usual: true } })).with?.packing).toBeGreaterThan(5);
  });
});

describe("for an assistant", () => {
  const setUp = async () => {
    const { trip, also } = await run("trips.add.v1", GOA, AGENT);
    await make(also, { people: ["Asha", "Ravi"] });
    return trip;
  };
  it("offers its days on Schedule and a group for its costs, as calls that work", async () => {
    const trip = await setUp();
    expect(calendar.days).toEqual(["Goa 2027-05-14..2027-05-18"]);
    expect(await groups()).toMatchObject([{ name: "Goa", trip: trip.id }]);
    // Nothing is written there by itself, and a person who adds a trip is told none of it.
    expect(host.invoked.map((i) => i.action).filter((a) => !/origin\.events|groups\.list/.test(a))).toEqual([]);
    expect(await run("trips.add.v1", { name: "Oslo", from: "2027-06-01" })).not.toHaveProperty("also");
  });
  it("new dates: names the event and the day to settle up by, and nothing once they are right", async () => {
    const trip = await setUp(), [g] = await groups();
    await costs.run(costsWorker, "sharedcosts.cost.add.v1", { group: g?.id, what: "Hotel", amount: 900 });
    await costs.run(costsWorker, "sharedcosts.group.update.v1", { group: g?.id, settleBy: "2027-05-25" });
    const r = await run("trips.update.v1", { trip: trip.id, from: "2027-05-21", to: "2027-05-25", movePlan: true }, AGENT);
    expect(r.also?.map((a) => a.action)).toEqual(["schedule.event.change.v1", "sharedcosts.group.update.v1"]);
    await make(r.also);
    expect(calendar.days).toEqual(["Goa 2027-05-21..2027-05-25"]);
    expect((await groups())[0]?.settleBy).toBe("2027-06-01");
    expect(await run("trips.update.v1", { trip: trip.id, places: "Palolem" }, AGENT)).not.toHaveProperty("also");
    // Another name goes to both.
    const named = await run("trips.update.v1", { trip: trip.id, name: "Goa with friends" }, AGENT);
    await make(named.also);
    expect([calendar.days, (await groups())[0]?.name]).toEqual([["Goa with friends 2027-05-21..2027-05-25"], "Goa with friends"]);
    // Taking the change back says again what to change.
    await make((await host.run<Actions["trips.update.v1"]["output"]>(worker, named.undo.action, named.undo.input, AGENT)).also);
    expect(calendar.days).toEqual(["Goa 2027-05-21..2027-05-25"]);
  });
  it("a dropped trip: its event and an empty group go, and a group with costs in it is for the person to say", async () => {
    const trip = await setUp();
    const gone = await run("trips.delete.v1", { trip: trip.id }, AGENT);
    expect(gone.also?.map((a) => a.action)).toEqual(["schedule.event.remove.v1", "sharedcosts.group.delete.v1"]);
    await make(gone.also);
    expect([calendar.days, await groups()]).toEqual([[], []]);
    const again = await setUp(), [g] = await groups();
    await costs.run(costsWorker, "sharedcosts.cost.add.v1", { group: g?.id, what: "Hotel", amount: 900 });
    const { also } = await run("trips.delete.v1", { trip: again.id }, AGENT);
    expect(also?.[1]).toMatchObject({ action: "sharedcosts.group.update.v1", input: { archived: true }, why: expect.stringMatching(/still owed.*only when they say so/i) });
  });
  it("a trip that comes back has its group in the archive, and gets no second one", async () => {
    const trip = await setUp(), [g] = await groups();
    await costs.run(costsWorker, "sharedcosts.cost.add.v1", { group: g?.id, what: "Hotel", amount: 900 });
    await make((await run("trips.delete.v1", { trip: trip.id }, AGENT)).also);
    expect(await groups()).toMatchObject([{ archived: true }]);
    await make((await run("trips.restore.v1", { id: trip.id }, AGENT)).also);
    expect(await groups()).toMatchObject([{ id: g?.id, archived: false, trip: trip.id }]);
  });
  it("without those apps, or when they do not answer, the trip is changed all the same", async () => {
    const alone = createTestHost({ manifest, now: new Date(2027, 4, 5, 10, 0) });
    const { trip } = await alone.run<Actions["trips.add.v1"]["output"]>(worker, "trips.add.v1", GOA, AGENT);
    const r = await alone.run<Actions["trips.update.v1"]["output"]>(worker, "trips.update.v1", { trip: trip.id, from: "2027-05-15" }, AGENT);
    expect([r.trip.from, r.also]).toEqual(["2027-05-15", undefined]);
  });
});

describe("when the person changes it themselves", () => {
  const there: Invoke = (action, input) => calendar.actions[action as keyof typeof calendar.actions](input) as never;
  const onCalendar = async () => {
    const { trip } = await run("trips.add.v1", GOA);
    await calendar.actions["schedule.event.create.v1"]({ title: "Goa", date: GOA.from, until: GOA.to, from: { app: "dev.mini.trips", title: "Goa", view: "main", params: { trip: trip.id } } });
    return trip;
  };
  it("its days on their Schedule go along, there and back", async () => {
    const trip = await onCalendar();
    const r = await run("trips.update.v1", { trip: trip.id, from: "2027-05-21", to: "2027-05-25" });
    expect([r.schedule, calendar.days]).toEqual(["Changed on your Schedule too", ["Goa 2027-05-21..2027-05-25"]]);
    await host.run(worker, r.undo.action, r.undo.input);
    expect(calendar.days).toEqual(["Goa 2027-05-14..2027-05-18"]);
    const gone = await run("trips.delete.v1", { trip: trip.id });
    expect([gone.schedule, calendar.days]).toEqual(["Taken off your Schedule too", []]);
    expect([(await run("trips.restore.v1", { id: trip.id })).schedule, calendar.days]).toEqual(["Back on your Schedule too", ["Goa 2027-05-14..2027-05-18"]]);
    // Without dates there is nothing to show there.
    expect([(await run("trips.update.v1", { trip: trip.id, from: "", when: "Some time in June" })).schedule, calendar.days]).toEqual(["Taken off your Schedule too", []]);
  });
  it("leaves days they changed on Schedule as they are, and says so", async () => {
    const trip = await onCalendar(), id = [...calendar.held.keys()][0];
    await calendar.actions["schedule.event.change.v1"]({ id, until: "2027-05-19" });
    expect((await run("trips.update.v1", { trip: trip.id, from: "2027-05-21", to: "2027-05-25" })).schedule).toContain("as you set them");
    expect(calendar.days).toEqual(["Goa 2027-05-14..2027-05-19"]);
  });
  it("an hour set aside for the trip is theirs: it stays when the trip moves or goes, and is not taken for its days", async () => {
    const trip = await onCalendar(), hour = { title: "Goa", kind: "build", start: new Date(2027, 4, 10, 16).getTime(), end: new Date(2027, 4, 10, 17).getTime(), host: { id: "me", name: "Me" }, attendees: [], from: { app: "dev.mini.trips", title: "Goa", back: { view: "main", params: { trip: trip.id } } } };
    calendar.held.set("hour", { id: "hour", value: hour as never, seq: 99, by: "me", at: 0 });
    expect((await run("trips.update.v1", { trip: trip.id, from: "2027-05-21", to: "2027-05-25" })).schedule).toBe("Changed on your Schedule too");
    await run("trips.delete.v1", { trip: trip.id });
    expect([...calendar.held.keys()]).toEqual(["hour"]);
    await run("trips.restore.v1", { id: trip.id });
    expect(calendar.days).toEqual(["Goa 2027-05-10..2027-05-10", "Goa 2027-05-21..2027-05-25"]);
    // Alone there, it is not the trip.
    await run("trips.update.v1", { trip: trip.id, from: "" });
    expect(await standing(there, { ...GOA, id: trip.id }, "2027-05-05")).toBe("none");
  });
  it("come back when the change that took them off is undone, and only then", async () => {
    const trip = await onCalendar(), gone = await run("trips.update.v1", { trip: trip.id, from: "" });
    expect([gone.schedule, calendar.days]).toEqual(["Taken off your Schedule too", []]);
    const back = await host.run<Actions["trips.update.v1"]["output"]>(worker, gone.undo.action, gone.undo.input);
    expect([back.schedule, calendar.days]).toEqual(["Back on your Schedule too", ["Goa 2027-05-14..2027-05-18"]]);
    // The same for a trip that was moved to days that are over.
    const past = await run("trips.update.v1", { trip: trip.id, from: "2027-04-01", to: "2027-04-03" });
    expect([past.schedule, calendar.days]).toEqual(["Taken off your Schedule too", []]);
    await host.run(worker, past.undo.action, past.undo.input);
    expect(calendar.days).toEqual(["Goa 2027-05-14..2027-05-18"]);
  });
  it("are found from another time zone too, and where the clock changes in between", async () => {
    const trip = { ...GOA, id: (await onCalendar()).id }, [id, held] = [...calendar.held][0] ?? [], was = held?.value;
    if (!id || !held || !was) throw new Error("no event");
    // Put there in India and looked at from Lisbon, from New York, and across the night that is an hour short.
    for (const [from, to] of [[-4.5, -4.5], [-9.5, -9.5], [0, -1], [0, 1]] as const) {
      calendar.held.set(id, { ...held, value: { ...was, start: was.start + from * 3_600_000, end: was.end + to * 3_600_000 } });
      expect(await standing(there, trip, "2027-05-05"), `${from}`).toBe("same");
    }
  });
  it("take the name that a shared trip has now, and can only go once it has no days", async () => {
    const trip = { ...GOA, id: (await onCalendar()).id };
    expect(await standing(there, trip, "2027-05-05")).toBe("same");
    // Schedule does not say the title of an event that is only theirs, but one that moves takes the name along.
    expect(await putOn(there, { ...trip, name: "Goa with friends", to: "2027-05-19" }, "2027-05-05")).toBe(true);
    expect(calendar.days).toEqual(["Goa with friends 2027-05-14..2027-05-19"]);
    expect(await standing(there, { id: trip.id, name: "Goa" }, "2027-05-05")).toBe("same");
  });
  it("does not add another set of days when Schedule cannot say what is already there", async () => {
    const trip = await onCalendar(), ids = [...calendar.held.keys()], writes: string[] = [];
    const next = { ...trip, to: "2027-05-19" };
    const busy: Invoke = (action, input) => {
      if (action === "schedule.origin.events.v1") return Promise.reject(new Error("Schedule is still opening."));
      writes.push(action);
      return there(action, input);
    };
    expect(await putOn(busy, next, "2027-05-05")).toBe(false);
    expect(writes).toEqual([]);
    expect(calendar.days).toEqual(["Goa 2027-05-14..2027-05-18"]);
    expect([...calendar.held.keys()]).toEqual(ids);
    expect(await putOn(there, next, "2027-05-05")).toBe(true);
    expect(calendar.days).toEqual(["Goa 2027-05-14..2027-05-19"]);
    expect([...calendar.held.keys()]).toEqual(ids);
  });

  it("can put days on a confirmed empty Schedule after a refused read", async () => {
    const { trip } = await run("trips.add.v1", GOA);
    const busy: Invoke = (action, input) => action === "schedule.origin.events.v1" ? Promise.reject(new Error("Schedule is still opening.")) : there(action, input);
    expect(await putOn(busy, trip, "2027-05-05")).toBe(false);
    expect(calendar.days).toEqual([]);
    expect(await putOn(there, trip, "2027-05-05")).toBe(true);
    expect(calendar.days).toEqual(["Goa 2027-05-14..2027-05-18"]);
  });

  it("are for the trip that stays theirs when a shared one ends, as they set them", async () => {
    const trip = await onCalendar(), id = [...calendar.held.keys()][0];
    await calendar.actions["schedule.event.change.v1"]({ id, until: "2027-05-19" });
    await handOn(there, trip.id, { ...GOA, id: "own" });
    expect(calendar.days).toEqual(["Goa 2027-05-14..2027-05-19"]);
    expect([await standing(there, { ...GOA, id: trip.id }, "2027-05-05"), await standing(there, { ...GOA, id: "own", to: "2027-05-19" }, "2027-05-05")]).toEqual(["none", "same"]);
  });
  it("keep the name and the notes that they gave them on Schedule when a shared one ends", async () => {
    const trip = await onCalendar(), id = [...calendar.held.keys()][0] ?? "";
    await calendar.actions["schedule.event.change.v1"]({ id, title: "Goa, out of office", notes: "Ask Vic to water the plants" });
    expect(await handOn(there, trip.id, { ...GOA, id: "own" })).toBe(true);
    expect([...calendar.held.values()].map((e) => [e.id, e.value.title, e.value.notes, e.value.from?.back?.params])).toEqual([[id, "Goa, out of office", "Ask Vic to water the plants", { trip: "own" }]]);
  });
  it("stay as they are when Schedule does not take it, and that is said", async () => {
    const trip = await onCalendar(), was = JSON.stringify([...calendar.held.values()]);
    const busy: Invoke = (action, input) => (/create|change/.test(action) ? Promise.reject(new Error("Schedule is still opening.")) : there(action, input));
    expect(await handOn(busy, trip.id, { ...GOA, id: "own" })).toBe(false);
    expect(JSON.stringify([...calendar.held.values()])).toBe(was);
    // One from before Schedule knew this: it has nothing to change, and says so.
    const old: Invoke = (action, input) => there(action, action.includes("change") ? { id: (input as { id: string }).id } : input);
    expect(await handOn(old, trip.id, { ...GOA, id: "own" })).toBe(false);
    expect(JSON.stringify([...calendar.held.values()])).toBe(was);
  });
  it("say so when Schedule does not take them back, and stand there once it does", async () => {
    const trip = await onCalendar(), busy = (...which: string[]) => { refused.clear(); for (const w of which) refused.add(`schedule.event.${w}.v1`); };
    // The Undo of a change that took them off.
    const gone = await run("trips.update.v1", { trip: trip.id, from: "" });
    busy("create");
    const back = await host.run<Actions["trips.update.v1"]["output"]>(worker, gone.undo.action, gone.undo.input);
    expect([back.trip.from, back.schedule, back.missed, calendar.days]).toEqual([GOA.from, "Its days could not be put back on your Schedule", true, []]);
    busy();
    expect(await putOn(there, { ...GOA, id: trip.id }, "2027-05-05")).toBe(true);
    // A deleted trip that comes back.
    await run("trips.delete.v1", { trip: trip.id });
    busy("create");
    expect(await run("trips.restore.v1", { id: trip.id })).toMatchObject({ schedule: "Its days could not be put back on your Schedule", missed: true });
    busy();
    expect(await putOn(there, { ...GOA, id: trip.id }, "2027-05-05")).toBe(true);
    // One that could not be taken off, and was with a second try, comes back with its trip all the same.
    busy("remove");
    expect(await run("trips.delete.v1", { trip: trip.id })).toMatchObject({ schedule: "Its days on your Schedule could not be taken off", missed: true });
    busy();
    await takeOff(there, trip.id);
    expect([(await run("trips.restore.v1", { id: trip.id })).schedule, calendar.days]).toEqual(["Back on your Schedule too", ["Goa 2027-05-14..2027-05-18"]]);
    busy("change");
    expect(await run("trips.update.v1", { trip: trip.id, to: "2027-05-19" })).toMatchObject({ schedule: "Its days on your Schedule could not be changed", missed: true });
  });
  it("a trip that never stood there, or was taken off there, is not put back", async () => {
    const { trip } = await run("trips.add.v1", GOA);
    expect(await run("trips.update.v1", { trip: trip.id, from: "2027-05-13" })).not.toHaveProperty("schedule");
    expect(await run("trips.delete.v1", { trip: trip.id })).not.toHaveProperty("schedule");
    expect(await run("trips.restore.v1", { id: trip.id })).not.toHaveProperty("schedule");
    expect(calendar.days).toEqual([]);
  });
});

describe("a long trip", () => {
  it("is several events, one after the other, and grows and shrinks with the trip", async () => {
    expect(eventsFor({ from: "2027-05-14", to: "2027-06-12" }, "2027-05-05")).toEqual([{ date: "2027-05-14", until: "2027-05-27" }, { date: "2027-05-28", until: "2027-06-10" }, { date: "2027-06-11", until: "2027-06-12" }]);
    expect(eventsFor({ from: "2027-04-01", to: "2027-05-01" }, "2027-05-05")).toEqual([]);
    const { trip, also } = await run("trips.add.v1", { name: "India", from: "2027-05-14", to: "2027-06-12" }, AGENT);
    await make(also?.filter((a) => a.action.startsWith("schedule")));
    expect(calendar.days).toHaveLength(3);
    await run("trips.update.v1", { trip: trip.id, to: "2027-05-30" });
    expect(calendar.days).toEqual(["India 2027-05-14..2027-05-27", "India 2027-05-28..2027-05-30"]);
    await run("trips.update.v1", { trip: trip.id, to: "2027-06-12" });
    expect(calendar.days).toHaveLength(3);
  });
});
