// What is stored but cannot be read is never written over: made-up damage in storage, and the real actions on top of it.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker, { type Actions } from "../src/worker";

let host: TestHost, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: new Date(2027, 4, 5, 10) }); restore = host.clock.install(); });
afterEach(() => restore());
const run = async <K extends keyof Actions & string>(action: K, input: Actions[K]["input"]) => { host.clock.advance(1000); return host.run<Actions[K]["output"]>(worker, action, input); };
const tuscany = async () => {
  const { trip: { id } } = await run("trips.add.v1", { name: "Tuscany", from: "2027-05-14", to: "2027-05-21" });
  await run("trips.booking.add.v1", { trip: id, title: "Hotel Giotto", code: "HX7K2P", from: "2027-05-14" });
  await run("trips.plan.add.v1", { trip: id, text: "Uffizi", day: "2027-05-15" });
  return { id, key: `in:${id}` };
};
const at = (key: string) => host.kv.get(key) as Record<string, Record<string, unknown>[]>;
const said = (what: string) => `${what} could not be read. Nothing was changed, and what was kept is still there. An update of Trips, or a backup, may bring it back.`;

describe("the plan and bookings of a trip, when they cannot be read", () => {
  it.each([["cut short", "{\"v\":1,\"plan\":[{\"id\""], ["from a newer version", { v: 2, days: { "2027-05-14": [{ hotel: "Giotto" }] } }]])("are left as they are, and the person is told: %s", async (_how, value) => {
    const { id, key } = await tuscany();
    host.kv.set(key, structuredClone(value));
    const all = structuredClone([...host.kv]);
    await expect(run("trips.plan.add.v1", { trip: id, text: "Lucca" })).rejects.toThrow(said("What is in “Tuscany”"));
    await expect(run("trips.booking.add.v1", { trip: id, title: "Train" })).rejects.toThrow(said("What is in “Tuscany”"));
    expect([...host.kv]).toEqual(all);
    await run("trips.update.v1", { trip: id, name: "Tuscany in May" });
    await run("trips.delete.v1", { trip: id });
    await run("trips.restore.v1", { id });
    expect(host.kv.get(key)).toEqual(value);
  });
  it("say which part it is, and the other parts go on", async () => {
    const { id, key } = await tuscany(), bookings = { hotels: [{ title: "Hotel Giotto", code: "HX7K2P" }] };
    host.kv.set(key, { ...at(key), bookings });
    await run("trips.plan.add.v1", { trip: id, text: "Lucca" });
    await expect(run("trips.booking.add.v1", { trip: id, title: "Train" })).rejects.toThrow(said("The bookings of “Tuscany”"));
    expect(at(key)).toMatchObject({ bookings }); expect(at(key).plan?.map((p) => p.text)).toEqual(["Uffizi", "Lucca"]);
  });
  it("keep one row or one field that cannot be read beside the others", async () => {
    const { id, key } = await tuscany(), odd = { id: "b_odd", name: "Rental car", code: "RC-1" }, code = { hotel: "HX7K2P", spa: "S1" }, day = { from: "2027-05-15" };
    const was = at(key);
    host.kv.set(key, { ...was, bookings: [odd, { ...was.bookings?.[0], code }], plan: [{ ...was.plan?.[0], day }], ferry: "Livorno" });
    await run("trips.booking.add.v1", { trip: id, title: "Train" });
    await run("trips.plan.add.v1", { trip: id, text: "Lucca" });
    const now = at(key);
    expect(now.bookings).toHaveLength(3); expect(now.bookings).toContainEqual(odd);
    expect(now.bookings?.find((b) => b.title === "Hotel Giotto")).toMatchObject({ code });
    expect(now.plan?.[0]).toMatchObject({ text: "Uffizi", day });
    expect(now).toMatchObject({ ferry: "Livorno" });
  });
});

it("a deleted trip that cannot be read is not thrown away early", async () => {
  const { id } = await tuscany(), { trip } = await run("trips.add.v1", { name: "Lisbon" });
  await run("trips.delete.v1", { trip: id });
  host.kv.set(`gone:${id}`, "{\"v\":1,");
  await run("trips.delete.v1", { trip: trip.id });
  expect(host.kv.get(`gone:${id}`)).toBe("{\"v\":1,");
});

it("a calendar file comes in in one write, and a second time adds nothing twice", async () => {
  const { id } = await tuscany();
  const text = ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", "UID:a@x", "DTSTART;VALUE=DATE:20270516", "SUMMARY:Lucca", "END:VEVENT", "BEGIN:VEVENT", "UID:b@x", "DTSTART;VALUE=DATE:20270517", "SUMMARY:Pisa", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
  const before = host.calls.filter((c) => c.op === "compareExchangeMany").length;
  expect(await run("trips.import.v1", { text, target: id })).toMatchObject({ added: 2 });
  expect(host.calls.filter((c) => c.op === "compareExchangeMany")).toHaveLength(before + 1);
  expect(await run("trips.import.v1", { text, target: id })).toMatchObject({ added: 0 });
});
