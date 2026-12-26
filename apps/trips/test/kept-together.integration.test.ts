// Three people on one shared trip, each with their own Mini and one Portal between them (tools/e2e/two-people.ts): what one of them does
// stays when another deletes, undoes, loses the connection or stops the sharing at the same moment. The same as kept-together.test.ts,
// with the Portal as it is.
import type { Mini } from "@mini/sdk";
import { afterEach, expect, it } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";
import { type Invoke, putOn } from "../src/alongside";
import { addDays, localDay } from "../src/days";
import { type Offer, TeamTrips } from "../src/teamRooms";
import worker, { type Actions, type TripOut, type Undo } from "../src/worker";
import { schedule } from "./neighbourApps";

const APP = "dev.mini.trips";
type Team = Awaited<ReturnType<typeof team>>;
type Who = ReturnType<Team["of"]>;
const going: (() => void)[] = [];
let t: Team | null = null;
afterEach(async () => { for (const stop of going.splice(0)) stop(); await t?.end(); t = null; calendars.clear(); });

/** Each person's Schedule: its own code, in memory. Its screen is what answers in Mini, and there is none here. */
const calendars = new Map<string, ReturnType<typeof schedule>>();
const calendarOf = (name: string) => { const there = calendars.get(name) ?? schedule(); calendars.set(name, there); return there; };
const via = (name: string): Invoke => (action, input) => (calendarOf(name).actions[action as keyof ReturnType<typeof schedule>["actions"]] as (i: unknown) => Promise<never>)(input);
/** The open app of one person, without its page: a second one of the same person is another window. */
async function open(who: Who) {
  const mini: Mini = await who.mini(APP), told: string[] = [], offers: Offer[] = [];
  const trips = new TeamTrips({ cap: mini.cap, collab: mini.collab, invoke: via(who.name), changed: () => {}, tell: (text, offer) => { told.push(text); if (offer) offers.push(offer); }, did: () => {}, onActive: (cb) => { cb(true); return () => {}; } });
  going.push(trips.start());
  const here = <K extends keyof Actions & string>(action: K, input: Actions[K]["input"], undo = false): Promise<Awaited<Actions[K]["output"]>> =>
    trips.run((ctx) => (worker[action] as (i: unknown, c: unknown) => Promise<Awaited<Actions[K]["output"]>>)(input, ctx), undo ? { undo } : {}, input as object);
  const full = (trip: string): Promise<TripOut> => who.action("trips.get.v1", { trip, bookings: true });
  return {
    name: who.name, trips, told, offers, here, full, undo: (u: Undo) => here(u.action as keyof Actions, u.input as never, true),
    /** Their copy of the trip says this, and says it no more. */
    has: (trip: string, what: string) => until(`“${what}” with ${who.name}`, async () => JSON.stringify(await full(trip)).includes(what)),
    lost: (trip: string, what: string) => until(`no “${what}” with ${who.name}`, async () => !JSON.stringify(await full(trip)).includes(what)),
  };
}
type Open = Awaited<ReturnType<typeof open>>;
const said = (p: Promise<unknown>): Promise<string> => p.then(() => "it went through", (e: Error) => e.message);
const idea = async (who: Open, trip: string, text: string) => (await who.full(trip)).ideas.find((e) => e.text === text);

/** Asha shares Lisbon, with the tram and the castle in it, and everyone has it on screen. */
async function lisbon(from = "2030-09-12", to = "2030-09-15") {
  const all = await team({ people: ["Asha", "Ben", "Cleo"], apps: [APP] });
  t = all;
  const [asha, ben, cleo] = [await open(all.of("Asha")), await open(all.of("Ben")), await open(all.of("Cleo"))];
  const id: string = (await all.of("Asha").action("trips.add.v1", { name: "Lisbon", from, to })).trip.id;
  const [tram, castle] = [(await all.of("Asha").action("trips.plan.add.v1", { trip: id, text: "Tram 28" })).item.id as string, (await all.of("Asha").action("trips.plan.add.v1", { trip: id, text: "Castle" })).item.id as string];
  await until("the list", () => asha.trips.has("x").then((h) => h === false));
  await asha.trips.share(id, false);
  for (const who of [ben, cleo]) { await until(`the trip with ${who.name}`, async () => (await all.of(who.name).action("trips.list.v1", {})).trips.some((x: { id: string }) => x.id === id)); who.trips.show(id); await who.has(id, "Tram 28"); }
  asha.trips.show(id);
  return { t: all, asha, ben, cleo, id, tram, castle };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("what the others changed stays, whatever one of them did without a connection", async () => {
  const { t, asha, ben, cleo, id, tram, castle } = await lisbon(), out = t.of("Ben");
  await cleo.trips.going(id, true);
  await ben.has(id, "Cleo");
  await out.offline();
  // Ben changes the tram and then deletes it, deletes the castle and takes that back, and adds something that he changes again.
  await ben.here("trips.plan.update.v1", { trip: id, item: tram, text: "Tram 28E" });
  await ben.here("trips.remove.v1", { trip: id, items: [tram] });
  const { undo } = await ben.here("trips.remove.v1", { trip: id, items: [castle] });
  expect(await said(ben.undo(undo))).toBe("it went through");
  const fado = (await ben.here("trips.plan.add.v1", { trip: id, text: "Fado" })).item.id;
  await ben.here("trips.plan.update.v1", { trip: id, item: fado, note: "In Alfama" });
  // Meanwhile Asha and Cleo work on the tram.
  await asha.here("trips.plan.update.v1", { trip: id, item: tram, note: "From Martim Moniz" });
  await cleo.has(id, "From Martim Moniz");
  await cleo.here("trips.plan.update.v1", { trip: id, item: tram, text: "Tram 28 or 12" });
  await out.online();
  for (const who of [asha, cleo, ben]) { await who.has(id, "In Alfama"); await who.has(id, "Tram 28 or 12"); }
  for (const who of [asha, cleo, ben]) {
    expect(await idea(who, id, "Tram 28 or 12"), who.name).toMatchObject({ note: "From Martim Moniz" });
    expect(await idea(who, id, "Castle"), who.name).toBeDefined();
    expect(await idea(who, id, "Fado"), who.name).toMatchObject({ note: "In Alfama" });
  }
  expect(ben.told.join()).toMatch(/Your change to .* was not kept, because Cleo changed the trip first/);
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("people who press at the same moment, on several screens, take nothing from each other", async () => {
  const { t, asha, ben, cleo, id, tram, castle } = await lisbon(), second = await open(t.of("Ben"));
  await until("the trip in Ben’s second window", () => second.trips.has(id));
  second.trips.show(id);
  // All three change the same thing, and different things of it.
  const { undo } = await ben.here("trips.plan.update.v1", { trip: id, item: tram, text: "Tram 28E" });
  for (const who of [asha, cleo]) await who.has(id, "Tram 28E");
  expect(await Promise.all([asha.here("trips.plan.update.v1", { trip: id, item: tram, note: "Martim Moniz" }), ben.undo(undo), cleo.here("trips.plan.update.v1", { trip: id, item: castle, note: "Free on Sunday" })].map(said))).toEqual(Array(3).fill("it went through"));
  for (const who of [asha, ben, cleo]) { await who.has(id, "Martim Moniz"); await who.has(id, "Free on Sunday"); await who.lost(id, "Tram 28E"); }
  // Two of them move the trip: one of the moves is made, the whole of it.
  const boat = (await asha.here("trips.plan.add.v1", { trip: id, text: "Boat trip", day: "2030-09-13" })).item.id;
  for (const who of [ben, cleo]) await who.has(id, "Boat trip");
  const moves = await Promise.all([ben.here("trips.update.v1", { trip: id, from: "2030-10-01", to: "2030-10-04", movePlan: true }), cleo.here("trips.update.v1", { trip: id, from: "2030-11-01", to: "2030-11-04", movePlan: true })].map(said));
  expect(moves.filter((m) => m === "it went through").length).toBeGreaterThan(0);
  const room = await until("the same dates for everyone", async () => { const all = await Promise.all([asha, ben, cleo].map((w) => w.full(id))), [one] = all; return one && all.every((x) => x.trip.from === one.trip.from && x.trip.from !== "2030-09-12") ? one : null; });
  const day = room.days.find((d) => d.entries.some((e) => e.id === boat))?.day;
  expect(day).toBe(room.trip.from === "2030-10-01" ? "2030-10-02" : "2030-11-02");
  // Ben says in two windows at once what he wants.
  await Promise.all([ben.trips.want(id, tram, true), second.trips.want(id, castle, true)]);
  await until("both with Asha", async () => (await asha.full(id)).ideas.every((e) => e.wants?.includes("Ben")));
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("a trip that ends takes nobody’s work along, and leaves everyone’s own days on Schedule", async () => {
  // Schedule takes days within the next year.
  const today = localDay(Date.now()), from = addDays(today, 60), to = addDays(today, 63);
  const { t, asha, ben, cleo, id, tram } = await lisbon(from, to), leads = (name: string) => [...calendarOf(name).held.values()].map((e) => [e.value.title, e.value.notes, e.value.from?.back?.params?.trip]);
  for (const name of ["Ben", "Cleo"]) expect(await putOn(via(name), { id, name: "Lisbon", from, to }, today)).toBe(true);
  await via("Ben")("schedule.event.change.v1", { id: [...calendarOf("Ben").held.keys()][0], title: "Out of office", notes: "Vic has the keys" });
  await ben.here("trips.plan.add.v1", { trip: id, text: "Fado" });
  // Asha stops while Cleo writes: she has it, whenever it came.
  const [, wrote] = await Promise.all([asha.trips.stop(id), said(cleo.here("trips.plan.update.v1", { trip: id, item: tram, note: "From Martim Moniz" }))]);
  await until("the end with everyone", () => ben.told.length && cleo.told.length);
  const own = await asha.full(id);
  expect(own.trip.shared).toBeUndefined();
  expect(own.ideas.map((e) => e.text).sort()).toEqual(["Castle", "Fado", "Tram 28"]);
  if (wrote === "it went through") expect(own.ideas.find((e) => e.id === tram)).toMatchObject({ note: "From Martim Moniz" });
  // Ben has a trip of his own now, and his days lead to it as he set them. Nothing of it was Cleo’s: her days wait for her word.
  const [bensOwn] = (await t.of("Ben").action("trips.list.v1", {})).trips;
  await until("Ben’s days", () => leads("Ben")[0]?.[2] === bensOwn.id);
  expect(leads("Ben")).toEqual([["Out of office", "Vic has the keys", bensOwn.id]]);
  expect(leads("Cleo")).toEqual([["Lisbon", undefined, id]]);
  expect(cleo.told).toEqual(["“Lisbon” is not shared with Studio any more. Its days are still on your Schedule."]);
  expect(await cleo.offers[0]?.run()).toBe("Taken off your Schedule: Lisbon");
  expect(leads("Cleo")).toEqual([]);
}, 90_000);
