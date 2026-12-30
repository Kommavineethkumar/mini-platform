import { DATES_INTERFACE, findDatesProviders, movedTo, parseDatesList } from "@mini/sdk/dates";
import { createTestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

const SCHEDULE = { actor: { kind: "app" as const, appId: "dev.mini.schedule" } };
let host: ReturnType<typeof createTestHost>, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: new Date(2027, 4, 5, 10) }); restore = host.clock.install(); });
afterEach(() => restore());
const run = <T = { trip: { id: string } }>(action: string, input: unknown = {}) => { host.clock.advance(1); return host.run<T>(worker, action, input); };
const dates = (from: string, to: string, who: object = SCHEDULE) => host.run<{ dates: { title: string }[] }>(worker, "trips.dates.list.v1", { from, to }, who);

it("gives a trip over its days, and what has a time on it, without a code or an address", async () => {
  const { trip } = await run("trips.add.v1", { name: "Tuscany", from: "2027-05-14", to: "2027-05-21", places: "Florence", note: "Passport in the safe" });
  await run("trips.booking.add.v1", { trip: trip.id, type: "flight", title: "LH 1862", code: "HX7K2P", place: "Terminal 2", from: "2027-05-14", fromTime: "09:40", toTime: "11:10" });
  await run("trips.booking.add.v1", { trip: trip.id, type: "stay", title: "Hotel Giotto", from: "2027-05-14", to: "2027-05-21" });
  await run("trips.add.v1", { name: "Lisbon", when: "Some time in autumn" });
  const out = await dates("2027-05-01", "2027-05-31");
  expect(out.dates).toEqual([
    { id: trip.id, title: "Tuscany", day: "2027-05-14", until: "2027-05-21", detail: "Florence", open: { view: "main", params: { trip: trip.id } } },
    expect.objectContaining({ title: "LH 1862", day: "2027-05-14", time: "09:40", minutes: 90, detail: "Tuscany", open: { view: "main", params: { trip: trip.id, tab: "bookings" } } }),
  ]);
  expect(parseDatesList(out)).toEqual(out);
  expect(JSON.stringify(out)).not.toMatch(/HX7K2P|Terminal|safe/);
  expect((await dates("2027-05-20", "2027-06-20")).dates.map((d) => d.title)).toEqual(["Tuscany"]);
  expect((await dates("2027-05-22", "2027-06-20")).dates).toEqual([]);
});
it("says which of it is not booked yet", async () => {
  const { trip } = await run("trips.add.v1", { name: "Tuscany", from: "2027-05-14", to: "2027-05-21" });
  await run("trips.booking.add.v1", { trip: trip.id, type: "stay", title: "Hotel in Pisa", bookedBy: "", from: "2027-05-15", fromTime: "15:00" });
  expect((await dates("2027-05-15", "2027-05-15")).dates).toContainEqual(expect.objectContaining({ title: "Hotel in Pisa: check in", detail: "Not booked yet, Tuscany" }));
});
it("puts what is late to do today and says since when, and moves one that is still ahead", async () => {
  const { trip } = await run("trips.add.v1", { name: "Tuscany", from: "2027-05-14", to: "2027-05-21" });
  await run("trips.todo.add.v1", { trip: trip.id, text: "Renew the passport", day: "2027-05-01" });
  await run("trips.todo.add.v1", { trip: trip.id, text: "Ask for a cat sitter", day: "2027-05-10" });
  const todos = async (from: string, to: string) => (parseDatesList(await dates(from, to))?.dates ?? []).filter((d) => d.id.includes("/todo/"));
  const [late, ahead] = await todos("2027-05-03", "2027-05-12");
  expect(late).toMatchObject({ title: "Renew the passport", day: "2027-05-05", detail: "To do before Tuscany, was due 1 May" });
  expect(late).not.toHaveProperty("move");
  expect(await todos("2027-04-26", "2027-05-02")).toEqual([]);
  expect(ahead).toMatchObject({ title: "Ask for a cat sitter", day: "2027-05-10", move: { action: "trips.todo.update.v1", day: "day" } });
  if (!late || !ahead) throw new Error("both are there");
  const { action, input } = ahead.move as { action: string; input: object };
  await host.run(worker, action, { ...input, ...movedTo(ahead, { day: "2027-05-12" }) }, SCHEDULE);
  expect((await todos("2027-05-03", "2027-05-14")).map((d) => [d.id, d.day])).toEqual([[late.id, "2027-05-05"], [ahead.id, "2027-05-12"]]);
});
it("answers only Schedule and the person", async () => {
  for (const who of [{ actor: { kind: "app", appId: "dev.mini.notes" } }, { actor: { kind: "agent", appId: "dev.mini.agent", runId: "r1" } }, { ...SCHEDULE, task: "run_1" }]) await expect(dates("2027-05-01", "2027-05-31", who)).rejects.toThrow("only for the person and their Schedule");
  await expect(dates("2027-05-01", "2027-05-31", {})).resolves.toMatchObject({ dates: [] });
  await expect(dates("2027-05-31", "2027-05-01")).rejects.toThrow("Give from and to");
});
it("is found by Schedule", () => {
  expect(findDatesProviders(manifest.actions.map((a) => ({ ...a, appId: manifest.id, appName: manifest.name })))).toEqual([{ appId: "dev.mini.trips", appName: "Trips", list: "trips.dates.list.v1" }]);
  expect(manifest.provides).toContainEqual({ id: DATES_INTERFACE, version: "1.0.0" });
});
