import { checkWidgetData } from "@mini/sdk";
import { createTestHost } from "@mini/sdk/testing";
import { checkActionPreview } from "@mini/types/actionPreview";
import { checkLauncherScreen, launcherActionAllowed, launcherCommandsOf, type LauncherAction, type LauncherItem } from "@mini/types/launcher";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { addDays } from "../src/days";
import worker, { type Actions, type Undo } from "../src/worker";
import { misfit, type Schema } from "./schema";

const TODAY = "2027-05-05";
let host: ReturnType<typeof createTestHost>, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: new Date(2027, 4, 5, 10, 0) }); restore = host.clock.install(); });
afterEach(() => restore());

/** Runs an action as the host does and holds its answer to the manifest. */
async function run<K extends keyof Actions>(action: K, input: Actions[K]["input"]): Promise<Actions[K]["output"]> {
  host.clock.advance(1);
  const out = await host.run<Actions[K]["output"]>(worker, action, input);
  const schema = manifest.actions.find((a) => a.id === action)?.output;
  if (!action.includes("widget") && !action.includes("launcher")) expect(misfit(JSON.parse(JSON.stringify(out)), (schema ?? {}) as Schema), action).toBeNull();
  return out;
}
const undo = (u: Undo | null | undefined) => host.run(worker, u?.action ?? "", u?.input);
const add = async (name = "Tuscany", x: Partial<Actions["trips.add.v1"]["input"]> = {}) => (await run("trips.add.v1", { name, from: "2027-05-14", to: "2027-05-21", ...x })).trip;
const get = (trip?: string, bookings = true) => run("trips.get.v1", { ...(trip ? { trip } : {}), bookings });
const hotel = { type: "stay" as const, title: "Hotel Giotto", from: "2027-05-14", fromTime: "15:00", to: "2027-05-17", toTime: "11:00", code: "HX7K2P", place: "Via Roma 12", phone: "+39 055 123", note: "Late arrival is fine" };

describe("the manifest", () => {
  it("describes exactly the actions the worker has, with previews that hold", () => {
    expect(manifest.actions.filter((a) => a.handler === "worker").map((a) => a.id).sort()).toEqual(Object.keys(worker).sort());
    for (const a of manifest.actions) {
      if (a.sideEffect === "none") continue;
      expect(checkActionPreview((a as { preview?: unknown }).preview, a.input), a.id).toMatchObject({ ok: true });
    }
    expect(launcherCommandsOf(manifest).map((c) => c.id)).toEqual(["open", "pack"]);
  });
});

describe("trips", () => {
  it("adds, lists with the next one first, and takes back", async () => {
    await add("Lisbon", { from: "2027-08-01", to: "2027-08-03" });
    const r = await run("trips.add.v1", { name: "Tuscany", from: "2027-05-14", to: "2027-05-21", places: "Pisa" });
    await add("Grandma", { from: undefined, to: undefined, when: "Some time in May" });
    await add("Old", { from: "2026-05-01", to: "2026-05-02" });
    const list = await run("trips.list.v1", {});
    expect(list.trips.map((t) => [t.name, t.when])).toEqual([["Tuscany", "In 9 days"], ["Lisbon", "In 12 weeks"], ["Grandma", "Some time in May"], ["Old", "Ended 12 months ago"]]);
    expect(list.next).toEqual({ id: r.trip.id, plan: [], packing: { packed: 0, total: 0 } });
    expect((await run("trips.list.v1", { filter: "past" })).trips.map((t) => t.name)).toEqual(["Old"]);
    expect((await run("trips.list.v1", { filter: "ahead" })).trips).toHaveLength(3);
    await undo(r.undo);
    expect((await run("trips.list.v1", {})).trips[0]?.name).toBe("Lisbon");
  });
  it("rolls over at midnight", async () => {
    await add();
    host.clock.set(new Date(2027, 4, 13, 23, 59));
    expect((await run("trips.list.v1", {})).trips[0]?.when).toBe("Tomorrow");
    host.clock.set(new Date(2027, 4, 14, 0, 1));
    expect((await run("trips.list.v1", {})).trips[0]?.when).toBe("Day 1 of 8");
  });
  it("changes dates without touching the plan, and changes them back", async () => {
    const { id } = await add();
    await run("trips.plan.add.v1", { trip: id, text: "10:00 Uffizi", day: "2027-05-20" });
    const r = await run("trips.update.v1", { trip: "Tuscany", to: "2027-05-17" });
    expect(r.trip.days).toBe(4);
    expect((await get()).outside).toMatchObject([{ text: "Uffizi", day: "2027-05-20" }]);
    await undo(r.undo);
    const t = await get();
    expect(t.outside).toEqual([]);
    expect(t.days[6]?.entries[0]?.text).toBe("Uffizi");
  });
  it("changes one detail back and leaves the ones changed later", async () => {
    const { id } = await add();
    const renamed = await run("trips.update.v1", { trip: id, name: "Umbria" });
    const noted = await run("trips.update.v1", { trip: id, note: "Bring boots", from: "2027-05-15" });
    await undo(renamed.undo);
    expect((await get()).trip).toMatchObject({ name: "Tuscany", note: "Bring boots", from: "2027-05-15" });
    await run("trips.update.v1", { trip: id, places: "Pisa" });
    await undo(noted.undo);
    expect((await get()).trip).toMatchObject({ from: "2027-05-14", to: "2027-05-21", places: "Pisa" });
    expect((await get()).trip.note).toBeUndefined();
  });
  it("brings the words for when it is back with the dates", async () => {
    const { id } = await add("Grandma", { from: undefined, to: undefined, when: "Some time in May" });
    const { undo: back } = await run("trips.update.v1", { trip: id, from: "2027-05-15" });
    await undo(back);
    expect((await get(id)).trip).toMatchObject({ status: "open", when: "Some time in May" });
  });
  it("moves the plan along with the first day when asked, and back", async () => {
    const { trip } = await run("trips.add.v1", { name: "Oslo", from: "2027-06-01", to: "2027-06-03" });
    await run("trips.plan.add.v1", { trip: trip.id, text: "09:30 ferry", day: "2027-06-02" }); await run("trips.plan.add.v1", { trip: trip.id, text: "A sauna" });
    await run("trips.booking.add.v1", { trip: trip.id, title: "Hotel Fjord", from: "2027-06-01" });
    const before = await run("trips.get.v1", { trip: trip.id });
    const { undo, outside } = await run("trips.update.v1", { trip: trip.id, from: "2027-06-29", to: "2027-07-01", movePlan: true });
    expect(outside).toEqual(["Hotel Fjord, 1 Jun"]);
    const after = await run("trips.get.v1", { trip: trip.id });
    expect(after.days.map((d: { entries: unknown[] }) => d.entries.length)).toEqual([0, 1, 0]);
    expect(after.days[1].day).toBe("2027-06-30");
    expect(after.outside.map((e: { text: string }) => e.text)).toEqual(["Hotel Fjord"]); expect(after.ideas).toHaveLength(1);
    await host.run(worker, undo.action, undo.input);
    expect(await run("trips.get.v1", { trip: trip.id })).toEqual(before);
  });
  it("changes only the trip that is named", async () => {
    await add();
    await expect(run("trips.update.v1", { name: "X" } as never)).rejects.toThrow("Say which trip");
    await expect(run("trips.delete.v1", {} as never)).rejects.toThrow("Say which trip");
    await expect(run("trips.get.v1", { trip: "Rome" })).rejects.toThrow("There is no trip called “Rome”.");
    await expect(run("trips.add.v1", {} as never)).rejects.toThrow("Give the trip a name");
  });
  it("deletes with everything in it, and brings it back for 30 days", async () => {
    const { id } = await add();
    await run("trips.booking.add.v1", hotel);
    const r = await run("trips.delete.v1", { trip: id });
    expect([...host.kv.keys()]).toEqual([`gone:${id}`]);
    expect((await run("trips.list.v1", {})).deleted).toEqual([{ id, name: "Tuscany", when: "deleted today" }]);
    await undo(r.undo);
    expect((await get()).bookings[0]?.code).toBe("HX7K2P");
    await run("trips.delete.v1", { trip: id });
    host.clock.set(new Date(2027, 5, 10, 10));
    await expect(run("trips.restore.v1", { id })).rejects.toThrow("no longer be brought back");
    await add("New", { from: "2027-08-01", to: "2027-08-01" });
    await run("trips.delete.v1", { trip: "New" });
    expect([...host.kv.keys()].some((k) => k.includes(id))).toBe(false);
  });
  it("takes along what is put in it at the very moment it goes", async () => {
    const { id } = await add(), { cap } = host.ctx;
    let first = true;
    const slow = { ...host.ctx, cap: async (...a: Parameters<typeof cap>) => {
      if (a[1] === "compareExchangeMany" && first) { first = false; await run("trips.plan.add.v1", { trip: id, text: "Dinner at Mario" }); }
      return cap(...a);
    } } as typeof host.ctx;
    await worker["trips.delete.v1"]({ trip: id }, slow);
    await run("trips.restore.v1", { id });
    expect((await get(id)).ideas.map((e) => e.text)).toEqual(["Dinner at Mario"]);
  });
  it("keeps every deleted trip for its 30 days, however many went", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 35; i++) ids.push((await add(`Trip ${i}`)).id);
    for (const trip of ids) await run("trips.delete.v1", { trip });
    expect((await run("trips.list.v1", {})).deleted).toHaveLength(35);
    expect((await run("trips.restore.v1", { id: ids[33] ?? "" })).trip.name).toBe("Trip 33");
  });
  it("duplicates for another year, without bookings and ticks", async () => {
    await add();
    await run("trips.plan.add.v1", { text: "Dinner", day: "2027-05-15" });
    await run("trips.booking.add.v1", hotel);
    await run("trips.packing.add.v1", { item: "3 socks" });
    await run("trips.packing.tick.v1", { item: "socks" });
    const r = await run("trips.duplicate.v1", { trip: "Tuscany", name: "Tuscany again", from: "2028-05-12" });
    const copy = await get(r.trip.id);
    expect(copy.trip).toMatchObject({ name: "Tuscany again", from: "2028-05-12", to: "2028-05-19" });
    expect(copy.days[1]?.entries.map((e) => e.text)).toEqual(["Dinner"]);
    expect(copy.bookings).toEqual([]);
    expect(copy.packing).toMatchObject({ packed: 0, total: 1 });
    expect((await get("Tuscany again")).trip.id).toBe(r.trip.id);
    await undo(r.undo);
    expect((await run("trips.list.v1", {})).trips).toHaveLength(1);
  });
});

describe("the plan", () => {
  it("adds from a typed line, to the next trip when none is named", async () => {
    await add();
    const r = await run("trips.plan.add.v1", { text: "9:30 train to Pisa", day: "2027-05-15" });
    expect(r).toMatchObject({ item: { text: "Train to Pisa", time: "09:30", day: "2027-05-15" }, where: "Sat 15 May" });
    expect(await run("trips.plan.add.v1", { text: "Gelato" })).toMatchObject({ where: "Ideas" });
    expect(await run("trips.plan.add.v1", { text: "Lucca", day: "2027-06-15", time: "8 am" })).toMatchObject({ item: { time: "08:00" }, where: "15 Jun, which is not one of the trip's days" });
    await undo(r.undo);
    expect((await get()).days[1]?.entries).toEqual([]);
    await expect(run("trips.plan.add.v1", { text: " " })).rejects.toThrow("Say what it is");
    await expect(run("trips.plan.add.v1", { text: "X", day: "Friday" })).rejects.toThrow("must be a date");
    await expect(run("trips.plan.add.v1", {} as never)).rejects.toThrow("Say what it is");
  });
  it("moves, edits and takes out, each with a way back", async () => {
    await add();
    await run("trips.plan.add.v1", { text: "10:00 Uffizi", day: "2027-05-15", note: "Door 1" });
    const moved = await run("trips.plan.update.v1", { item: "uffizi", day: "2027-05-16" });
    expect(moved).toMatchObject({ where: "Sun 16 May", item: { time: "10:00", note: "Door 1" } });
    await undo(moved.undo);
    expect((await get()).days[1]?.entries).toHaveLength(1);
    const { item } = await run("trips.plan.update.v1", { item: moved.item.id, day: "", time: "" });
    expect(item).toEqual({ id: item.id, text: "Uffizi", note: "Door 1" });
    const gone = await run("trips.remove.v1", { items: [item.id] });
    expect(gone.removed).toEqual(["Uffizi"]);
    await undo(gone.undo);
    expect((await get()).ideas.map((e) => e.text)).toEqual(["Uffizi"]);
    await expect(run("trips.plan.update.v1", { item: "Rome", day: "" })).rejects.toThrow("There is no plan item called “Rome”.");
    await expect(run("trips.remove.v1", { items: [] })).rejects.toThrow("Give the ids");
  });
  it("keeps every change when several arrive at once", async () => {
    await add();
    await Promise.all(Array.from({ length: 10 }, (_, i) => run("trips.plan.add.v1", { text: `Thing ${i}` })));
    expect((await get()).ideas).toHaveLength(10);
  });
});

describe("bookings", () => {
  it("shows on the plan, on the day it starts and the day it ends", async () => {
    await add();
    await run("trips.booking.add.v1", hotel);
    const t = await get();
    expect(t.days[0]?.entries).toMatchObject([{ kind: "booking", text: "Hotel Giotto", time: "15:00", what: "Check in", code: "HX7K2P" }]);
    expect(t.days[3]?.entries).toMatchObject([{ kind: "booking", time: "11:00", what: "Check out" }]);
  });
  it("gives codes, phones, addresses and notes only when asked for them", async () => {
    await add();
    const added = await run("trips.booking.add.v1", hotel);
    const changed = await run("trips.booking.update.v1", { item: "giotto", toTime: "10:00" });
    for (const out of [await get(undefined, false), await run("trips.get.v1", {}), added, changed, await run("trips.list.v1", {}), await run("trips.widget.next.v1", {})]) expect(JSON.stringify(out)).not.toMatch(/HX7K2P|055|Via Roma|Late arrival/);
    expect((await run("trips.get.v1", {})).bookings[0]).toMatchObject({ title: "Hotel Giotto", hasCode: true });
    expect((await get()).bookings[0]).toMatchObject({ code: hotel.code, phone: hotel.phone, place: hotel.place, note: hotel.note, toTime: "10:00" });
    await undo(changed.undo);
    expect((await get()).bookings[0]?.toTime).toBe("11:00");
  });
  it("refuses with a sentence that says what to do", async () => {
    await add();
    await expect(run("trips.booking.add.v1", {} as never)).rejects.toThrow("Give the booking a title");
    await expect(run("trips.booking.add.v1", { title: "X", from: "2027-05-14", fromTime: "25:00" })).rejects.toThrow("must be a time, like 09:30");
    await expect(run("trips.booking.update.v1", { item: "none" })).rejects.toThrow("There is no booking called “none”.");
  });
});

describe("the packing list", () => {
  it("adds what is not there yet, where it usually goes", async () => {
    await add();
    const r = await run("trips.packing.add.v1", { items: ["3 socks", "Passport", "Snorkel", "socks"] });
    expect(r.added.map((a) => [a.name, a.amount, a.group])).toEqual([["Socks", 3, "Clothes"], ["Passport", 1, "Papers and money"], ["Snorkel", 1, "Other"]]);
    expect(r.there).toEqual(["Socks"]);
    const again = await run("trips.packing.add.v1", { item: "SOCKS" });
    expect(again).toMatchObject({ added: [], there: ["SOCKS"], progress: { total: 3 } });
    expect(again.undo).toBeUndefined();
    await undo(r.undo);
    expect((await get()).packing.total).toBe(0);
    await expect(run("trips.packing.add.v1", {})).rejects.toThrow("Say what to pack");
    await expect(run("trips.packing.add.v1", { item: "" })).rejects.toThrow("Say what to pack");
  });
  it("ticks one, unticks all for the way home, and takes both back", async () => {
    await add();
    await run("trips.packing.add.v1", { items: ["Hat", "Map", "Kite"] });
    expect(await run("trips.packing.tick.v1", { item: "hat" })).toMatchObject({ changed: ["Hat"], progress: { packed: 1, total: 3 } });
    expect((await run("trips.packing.tick.v1", { item: "hat" })).undo).toBeNull();
    await run("trips.packing.tick.v1", { item: "map" });
    const home = await run("trips.packing.tick.v1", { all: true, packed: false });
    expect(home.progress).toEqual({ packed: 0, total: 3 });
    await undo(home.undo);
    expect((await get()).packing.packed).toBe(2);
    await expect(run("trips.packing.tick.v1", { item: "boat" })).rejects.toThrow("There is no thing on the packing list called “boat”.");
    await expect(run("trips.packing.tick.v1", {})).rejects.toThrow("Say which thing");
    // Several by name too, and what fits nothing is said.
    await expect(run("trips.packing.tick.v1", { items: ["boat", "oars"] })).rejects.toThrow("There is no thing on the packing list called “boat”.");
    expect(await run("trips.packing.tick.v1", { items: ["Hat", "boat"], packed: false })).toMatchObject({ missing: ["boat"] });
  });
  it("starts from questions, with the nights and the flight taken from the trip", async () => {
    await add();
    await run("trips.booking.add.v1", { type: "flight", title: "Flight" });
    await run("trips.packing.add.v1", { item: "2 socks" });
    const r = await run("trips.packing.start.v1", { from: "questions", weather: "warm", extras: ["beach"] });
    expect(r).toMatchObject({ there: 1, progress: { packed: 0 } });
    const items = (await get()).packing.groups.flatMap((g) => g.items);
    expect(items.find((i) => i.name === "Socks")?.amount).toBe(2);
    expect(items.find((i) => i.name === "Underwear")?.amount).toBe(8);
    expect(items.some((i) => i.name === "Boarding pass")).toBe(true);
    await undo(r.undo);
    expect((await get()).packing.total).toBe(1);
    await expect(run("trips.packing.start.v1", {} as never)).rejects.toThrow("Say where the list comes from");
    await expect(run("trips.packing.start.v1", { from: "questions", nights: -1 })).rejects.toThrow("Nights can be");
    await expect(run("trips.packing.start.v1", { from: "questions", extras: ["skiing"] })).rejects.toThrow("Extras can be");
  });
  it("starts from an earlier trip or an own list, unticked", async () => {
    await add("Lisbon", { from: "2027-01-01", to: "2027-01-03" });
    await run("trips.packing.add.v1", { trip: "Lisbon", items: ["3 socks", "Kite"] });
    await run("trips.packing.tick.v1", { trip: "Lisbon", item: "kite" });
    const saved = await run("trips.packing.save.v1", { trip: "Lisbon", name: "City trip" });
    expect(saved).toMatchObject({ list: { name: "City trip", count: 2 }, replaced: false });
    await add();
    expect(await run("trips.packing.lists.v1", {})).toMatchObject({ lists: [{ name: "City trip" }], trips: [{ name: "Lisbon", count: 2 }] });
    const r = await run("trips.packing.start.v1", { from: "trip", source: "Lisbon" });
    expect(r).toMatchObject({ added: 2, progress: { packed: 0, total: 2 } });
    expect(await run("trips.packing.start.v1", { from: "list", source: "city" })).toMatchObject({ added: 0, there: 2 });
    await expect(run("trips.packing.start.v1", { from: "list", source: "none" })).rejects.toThrow("There is no list called “none”.");
  });
  it("keeps, replaces and deletes an own list, each with a way back", async () => {
    await add();
    await expect(run("trips.packing.save.v1", { name: "Weekend" })).rejects.toThrow("nothing on the packing list");
    await run("trips.packing.add.v1", { items: ["Hat"] });
    await run("trips.packing.save.v1", { name: "Weekend" });
    await run("trips.packing.add.v1", { items: ["Map"] });
    const again = await run("trips.packing.save.v1", { name: "weekend" });
    expect(again).toMatchObject({ replaced: true, list: { count: 2 } });
    // Kept once more since: the list of then would be gone.
    await run("trips.packing.add.v1", { items: ["Torch"] });
    const third = await run("trips.packing.save.v1", { name: "Weekend" });
    await expect(undo(again.undo)).rejects.toThrow("The list “Weekend” was changed again since, so it was left as it is.");
    await undo(third.undo);
    await undo(again.undo);
    const gone = await run("trips.packing.forget.v1", { list: "Weekend" });
    expect((await run("trips.packing.lists.v1", {})).lists).toEqual([]);
    await undo(gone.undo);
    expect((await run("trips.packing.lists.v1", {})).lists).toMatchObject([{ name: "Weekend", count: 1 }]);
    await expect(run("trips.packing.save.v1", { name: " " })).rejects.toThrow("Give the list a name");
  });
  it("changes a thing, but not into one that is there", async () => {
    await add();
    await run("trips.packing.add.v1", { items: ["Hat", "Map"] });
    const r = await run("trips.packing.update.v1", { item: "hat", name: "Sun hat", amount: 2, group: "Beach" });
    expect(r.item).toMatchObject({ name: "Sun hat", amount: 2, group: "Beach" });
    await undo(r.undo);
    expect((await get()).packing.groups.flatMap((g) => g.items.map((i) => i.name))).toEqual(["Hat", "Map"]);
    await expect(run("trips.packing.update.v1", { item: "hat", name: "map" })).rejects.toThrow("“map” is on the list already.");
  });
});

describe("the widget", () => {
  const widget = async () => { const w = await run("trips.widget.next.v1", {}); expect(checkWidgetData(w)).toBeNull(); return w; };
  it("has a preview that can be drawn, and a plain sentence for nothing", async () => {
    expect(checkWidgetData(manifest.widgets[0]?.preview)).toBeNull();
    expect((await widget()).empty?.text).toBe("No trip coming up. Open Trips to plan one.");
    await add("Old", { from: "2026-05-01", to: "2026-05-02" });
    expect((await widget()).kind).toBe("empty");
  });
  it("shows the days to go, what is next and the packing", async () => {
    await add();
    expect(await widget()).toMatchObject({ title: "Tuscany", value: 9, unit: "days", subtitle: "days until Tuscany", add: { id: "trips.packing.add.v1" }, glance: { text: "In 9 days" }, items: [{ title: "Nothing planned yet" }] });
    await run("trips.booking.add.v1", hotel);
    await run("trips.plan.add.v1", { text: "20:00 dinner", day: "2027-05-14" });
    await run("trips.packing.add.v1", { items: ["Hat", "Map"] });
    await run("trips.packing.tick.v1", { item: "hat" });
    expect((await widget()).items?.map((i) => [i.title, i.subtitle])).toEqual([["Hotel Giotto", "Fri 14 May, 15:00 · Check in"], ["Packing", "1 of 2 packed"], ["Dinner", "Fri 14 May, 20:00"], ["Hotel Giotto", "Mon 17 May, 11:00 · Check out"]]);
    host.clock.set(new Date(2027, 4, 14, 16));
    expect(await widget()).toMatchObject({ glance: { text: "Day 1 of 8" }, items: [{ title: "Dinner", subtitle: "Today, 20:00" }, { title: "Packing" }, { title: "Hotel Giotto" }] });
  });
  it("set to one trip, it shows that one with what is left to pack, until it is over or deleted", async () => {
    await add();
    const trip = await add("Lisbon", { from: "2027-07-01", to: "2027-07-04" });
    await run("trips.packing.add.v1", { trip: "Lisbon", items: ["Hat", "Map"] });
    await run("trips.packing.tick.v1", { trip: "Lisbon", item: "hat" });
    const one = async (id: string) => { const w = await run("trips.widget.next.v1", { trip: id }); expect(checkWidgetData(w)).toBeNull(); return w; };
    const w = await one(trip.id);
    expect(w).toMatchObject({ title: "Lisbon", unit: "days", chosen: { text: "Lisbon" }, add: { input: { trip: trip.id } } });
    expect(w.items?.map((i) => [i.title, i.subtitle, i.action?.icon])).toEqual([["Packing", "1 of 2 packed", undefined], ["Map", undefined, "check"]]);
    const all = await run("trips.widget.trips.v1", {});
    expect(all.choices.map((c) => [c.label, c.hint])).toEqual([["Tuscany", "In 9 days"], ["Lisbon", expect.stringMatching(/^In /)]]);
    expect(await one("nope")).toMatchObject({ title: "Tuscany", chosen: { gone: "trip" } });
    host.clock.set(new Date(2027, 6, 9, 9));
    expect(await one(trip.id)).toMatchObject({ kind: "empty", chosen: { gone: "trip" } });
    expect((await run("trips.widget.trips.v1", {})).none).toMatch(/^Plan a trip/);
  });
  it("becomes the packing list in the last days: a tick packs, Undo takes it out again", async () => {
    await add();
    await run("trips.booking.add.v1", hotel);
    const first = await widget(), typed = first.add;
    for (const words of ["Hat", "3 socks"]) await host.run(worker, typed?.id ?? "", { ...typed?.input, [typed?.field ?? ""]: words });
    host.clock.set(new Date(2027, 4, 12, 9));
    const w = await widget();
    expect(w).toMatchObject({ kind: "progress", progress: { value: 0, max: 2, label: "packed · in 2 days" }, glance: { text: "In 2 days" } });
    expect(w.items?.map((i) => [i.title, i.action?.label])).toEqual([["Hotel Giotto", undefined], ["Hat", "Packed"], ["3 Socks", "Packed"]]);
    const tick = w.items?.[1]?.action;
    await host.run(worker, tick?.id ?? "", tick?.input);
    expect(await widget()).toMatchObject({ progress: { value: 1, max: 2 }, items: [{ title: "Hotel Giotto" }, { title: "3 Socks" }] });
    await host.run(worker, tick?.undo?.id ?? "", tick?.undo?.input);
    expect(await widget()).toEqual(w);
    await run("trips.packing.tick.v1", { all: true });
    expect((await widget()).kind).toBe("list");
    expect(JSON.stringify(w)).not.toMatch(/HX7K2P|Via Roma/);
  });
  it("keeps the glance short", async () => {
    await add("Grandma", { from: undefined, to: undefined, when: "Some time in May, or early in June if it rains" });
    expect((await widget()).glance?.text).toBe("Next trip");
  });
});

describe("the launcher", () => {
  const screen = async () => { const s = await run("trips.launcher.open.v1", {}); expect(checkLauncherScreen(s)).toBeNull(); return s; };
  const items = (s: unknown) => (s as { sections: { title: string; items: LauncherItem[] }[] }).sections;
  it("says so when there are none", async () => { expect(await screen()).toMatchObject({ sections: [], empty: { title: "No trips yet" } }); });
  it("opens a trip and copies its codes, the next booking first", async () => {
    await add("Old", { from: "2026-05-01", to: "2026-05-02" });
    const { id } = await add();
    await run("trips.booking.add.v1", { ...hotel, title: "Late", from: "2027-05-18", to: "2027-05-19", code: "LATE1" });
    await run("trips.booking.add.v1", hotel);
    await run("trips.packing.add.v1", { items: ["Hat"] });
    const s = await screen(), [ahead, past] = items(s), item = ahead?.items[0];
    expect(past?.items[0]?.title).toBe("Old");
    expect(item).toMatchObject({ title: "Tuscany", subtitle: "In 9 days · 14 to 21 May" });
    expect(item?.detail?.facts).toEqual([{ label: "When", value: "14 to 21 May" }, { label: "Next", value: "Hotel Giotto · Fri 14 May, 15:00" }, { label: "Packing", value: "0 of 1 packed" }]);
    expect(item?.actions?.map((a) => [a.do, a.title])).toEqual([["open", "Open trip"], ["copy", "Copy the code for Hotel Giotto"], ["copy", "Copy the code for Late"], ["open", "Open the packing list"]]);
    expect(item?.actions?.[1]).toMatchObject({ text: "HX7K2P" });
    expect(item?.actions?.[0]).toMatchObject({ params: { trip: id } });
    for (const a of item?.actions ?? []) expect(launcherActionAllowed(manifest, a as LauncherAction), a.title).toBe(true);
  });
  it("finds a trip of long ago and a booking by its name or code, and opens the trip where that is", async () => {
    const { id } = await add();
    await run("trips.booking.add.v1", hotel);
    await run("trips.plan.add.v1", { trip: id, text: "Uffizi gallery" });
    for (let i = 0; i < 45; i++) await add(`Walk ${i}`, { from: "2020-05-01", to: "2020-05-02" });
    const s = await run("trips.launcher.find.v1", { query: "walk" });
    expect(checkLauncherScreen(s)).toBeNull();
    const all = (s as { items: LauncherItem[] }).items, of = (t: string) => all.find((i) => i.title === t);
    expect(all.filter((i) => i.title.startsWith("Walk"))).toHaveLength(45);
    expect(of("Hotel Giotto")).toMatchObject({ subtitle: "Tuscany · Fri 14 May, 15:00", keywords: expect.arrayContaining(["HX7K2P"]), actions: [{ do: "open", params: { trip: id, tab: "bookings" } }, { do: "copy", text: "HX7K2P" }] });
    expect(of("Uffizi gallery")).toMatchObject({ subtitle: "Tuscany · Idea", actions: [{ params: { trip: id, tab: "plan" } }] });
    const asked = await worker["trips.launcher.find.v1"]({ query: "giotto" }, host.ctxFor({ actor: { kind: "agent", runId: "r", appId: "dev.mini.agent" } }));
    expect(JSON.stringify(asked)).not.toContain("HX7K2P");
  });
  it("hands no code to an agent that asks for the screen", async () => {
    await add();
    await run("trips.booking.add.v1", hotel);
    const out = await worker["trips.launcher.open.v1"]({}, host.ctxFor({ actor: { kind: "agent", runId: "r", appId: "dev.mini.agent" } }));
    expect(JSON.stringify(out)).not.toContain("HX7K2P");
  });
  it("adds to the packing list of the next trip, or of the one that is named", async () => {
    await add("Lisbon", { from: "2027-08-01", to: "2027-08-03" });
    await add();
    await run("trips.packing.add.v1", { item: "2 hats" });
    await run("trips.packing.add.v1", { item: "Map", trip: "lisbon" });
    expect([(await get("Tuscany")).packing.total, (await get("Lisbon")).packing.total]).toEqual([1, 1]);
  });
});

it("serves a person with years of trips quickly, reading only what it shows", async () => {
  for (let i = 0; i < 120; i++) await add(`Trip ${i}`, { from: addDays(TODAY, -3000 + i * 25), to: addDays(TODAY, -2990 + i * 25) });
  const before = host.calls.length;
  await run("trips.widget.next.v1", {});
  expect(host.calls.length - before).toBeLessThanOrEqual(2);
});

describe("what is still to book", () => {
  it("is a booking that nobody made yet, counts with what comes next, and is one change to book", async () => {
    await add();
    const { booking } = await run("trips.booking.add.v1", { title: "Hotel in Pisa", type: "stay", from: "2027-05-15", bookedBy: "" });
    expect(booking).toMatchObject({ open: true });
    expect((await run("trips.list.v1", {})).next).toMatchObject({ toBook: 1 });
    expect((await run("trips.next.v1", {})).text).toBe("Tuscany, in 9 days, 14 to 21 May. 1 thing to book.");
    const done = await run("trips.booking.update.v1", { item: "pisa", bookedBy: "me", fromTime: "15:00", code: "P1" });
    expect(done.booking).toMatchObject({ hasCode: true, when: "Sat 15 May, 15:00" });
    expect((await run("trips.get.v1", {})).bookings[0]).not.toHaveProperty("open");
    expect((await run("trips.list.v1", {})).next).not.toHaveProperty("toBook");
    await host.run(worker, done.undo.action, done.undo.input);
    expect((await run("trips.get.v1", {})).bookings).toMatchObject([{ title: "Hotel in Pisa", open: true, hasCode: false }]);
  });
});

describe("the next trip as text", () => {
  it("is quiet without a trip ahead", async () => {
    await add("Old", { from: "2026-05-01", to: "2026-05-02" });
    expect(await run("trips.next.v1", {})).toEqual({ count: 0, text: "", todo: "", plan: "", packing: "", toPack: 0 });
  });
  it("gives the plan from today on and what is still to pack, and nothing of a booking that only the person should see", async () => {
    await add("Lisbon", { from: "2027-08-01", to: "2027-08-03" });
    await add();
    await run("trips.booking.add.v1", { trip: "Tuscany", ...hotel });
    await run("trips.plan.add.v1", { trip: "Tuscany", text: "9:30 train to Pisa", day: "2027-05-15" });
    await run("trips.plan.add.v1", { trip: "Tuscany", text: "Gelato" });
    await run("trips.packing.add.v1", { trip: "Tuscany", items: ["3 socks", "Passport"] });
    await run("trips.packing.tick.v1", { trip: "Tuscany", item: "Passport" });
    const r = await run("trips.next.v1", {});
    expect(r).toMatchObject({ count: 1, trip: { name: "Tuscany", from: "2027-05-14", to: "2027-05-21" }, daysLeft: 16, toPack: 1, text: "Tuscany, in 9 days, 14 to 21 May. 1 of 2 packed." });
    expect(r.plan).toBe("### Fri 14 May\n\n- 15:00 Hotel Giotto (check in)\n\n### Sat 15 May\n\n- 09:30 Train to Pisa\n\n### Mon 17 May\n\n- 11:00 Hotel Giotto (check out)\n\n### Ideas\n\n- Gelato");
    expect(r.packing).toBe("### Clothes\n\n- [ ] 3 Socks");
    for (const secret of [hotel.code, hotel.place, hotel.phone, hotel.note]) expect(JSON.stringify(r)).not.toContain(secret);
  });
  it("has no days to count for a trip without dates", async () => {
    await add("Grandma", { from: undefined, to: undefined, when: "Some time in May" });
    const r = await run("trips.next.v1", {});
    expect(r.text).toBe("Grandma, some time in May.");
    expect("daysLeft" in r).toBe(false);
  });
});

describe("trips.linked.items.v1", () => {
  const ask = (input: Actions["trips.linked.items.v1"]["input"], actor: { kind: string; appId?: string }) => worker["trips.linked.items.v1"](input, { ...host.ctx, actor, task: undefined } as never);
  const PERSON = { kind: "app", appId: "dev.mini.platform" };
  it("names trips by their key or by words, with their dates and nothing of what is in them", async () => {
    const { id } = await add("Tuscany", { places: "Pisa", note: "Bring boots" }), open = await add("Grandma", { from: undefined, to: undefined, when: "Some time in May" });
    const row = { key: `mine:${id}`, title: "Tuscany", kind: "Trip", detail: "14 to 21 May", state: { label: "Ahead", tone: "progress" }, facts: [{ label: "When", value: expect.stringMatching(/^In /) }] };
    expect(await ask({ keys: [`mine:${id}`, id, "mine:gone"] }, PERSON)).toEqual({ items: [row] });
    expect(await ask({ query: "tuscany" }, { kind: "agent" })).toEqual({ items: [row] });
    expect(await ask({ query: "grandma" }, PERSON)).toEqual({ items: [{ key: `mine:${open.id}`, title: "Grandma", kind: "Trip", detail: "Some time in May", state: { label: "No dates yet" } }] });
    await run("trips.delete.v1", { trip: id });
    expect(await ask({ keys: [`mine:${id}`] }, PERSON)).toEqual({ items: [] });
  });
  it("refuses another app", async () => { await expect(ask({ query: "tuscany" }, { kind: "app", appId: "dev.acme.spy" })).rejects.toMatchObject({ code: "forbidden" }); });
});

it("takes changes to one trip back newest first, and makes them again", async () => {
  const { id } = await add(), all = async () => ({ ...(await get(id)), deleted: (await run("trips.list.v1", {})).deleted });
  const stands = [await all()], undos: Undo[] = [];
  const keep = async (r: { undo?: Undo | null }) => { if (r.undo) undos.unshift(r.undo); stands.push(await all()); };
  const { booking, undo: booked } = await run("trips.booking.add.v1", { trip: id, ...hotel });
  await keep({ undo: booked });
  await keep(await run("trips.booking.update.v1", { trip: id, item: booking.id, toTime: "10:00" }));
  await keep(await run("trips.booking.update.v1", { trip: id, item: booking.id, toTime: "09:00", note: "Early" }));
  await keep(await run("trips.plan.add.v1", { trip: id, text: "Boboli gardens" }));
  await keep(await run("trips.remove.v1", { trip: id, items: [booking.id] }));
  await keep(await run("trips.delete.v1", { trip: id }).then(async (r) => { await undo(r.undo); return {}; }));
  stands.pop();
  const turn = async (u: Undo) => (await undo(u) as { undo: Undo }).undo, again: Undo[] = [];
  for (const [i, u] of undos.entries()) { again.unshift(await turn(u)); expect(await all()).toEqual(stands[stands.length - 2 - i]); }
  for (const [i, u] of again.entries()) { await turn(u); expect(await all()).toEqual(stands[i + 1]); }
});

it("a list asked for by a word it does not know is refused, not answered with the trips ahead", async () => {
  await run("trips.add.v1", { name: "Lisbon", from: "2020-03-01", to: "2020-03-04" });
  await expect(run("trips.list.v1", { filter: "old" as never })).rejects.toMatchObject({ code: "invalid_input", message: "“filter” is ahead, past or all." });
  // Left out, empty or null, it is both.
  for (const filter of [undefined, null, "", "past"]) expect((await run("trips.list.v1", { filter: filter as never })).trips.map((t) => t.name), String(filter)).toEqual(["Lisbon"]);
});
