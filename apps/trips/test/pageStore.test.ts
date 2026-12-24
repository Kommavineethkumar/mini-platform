import { createTestHost, type TestCaller } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { tripEvents, tripMarkdown } from "../src/files";
import { readContents, readTrip } from "../src/core";
import { rowsFor, toShare, type Whole } from "../src/team";
import worker, { type Actions, type Undo } from "../src/worker";
import { misfit, type Schema } from "./schema";
import { fakeSchedule } from "./schedule";
import { fakeWatcher } from "./watcher";

vi.mock("../src/browserWatch", () => ({ watcherOf: async () => (web.here ? web.watcher : null) }));

const SELF: TestCaller = { actor: { kind: "app", appId: "dev.mini.trips" } }, URL = "https://flights.example.com/AZ1234", HOUR = 3_600_000;
let host: ReturnType<typeof createTestHost>, restore: () => void, plan: ReturnType<typeof fakeSchedule>, web: ReturnType<typeof fakeWatcher>, trip: string, item: string;
async function run<K extends keyof Actions>(action: K, input: Actions[K]["input"], caller?: TestCaller): Promise<Actions[K]["output"]> {
  host.clock.advance(1);
  const out = await host.run<Actions[K]["output"]>(worker, action, input, caller);
  expect(misfit(JSON.parse(JSON.stringify(out)), (manifest.actions.find((a) => a.id === action)?.output ?? {}) as Schema), action).toBeNull();
  return out;
}
const undo = (u: Undo) => host.run(worker, u.action, u.input);
const link = (url = URL) => run("trips.page.set.v1", { trip, item, url });
const page = async () => (await run("trips.pages.list.v1", { trip })).pages[0];
const keep = () => run("trips.pages.keep.v1", {}, SELF);
const change = (was: string, now: string) => web.looked(item, { checked: host.clock.now(), changes: [{ lines: [{ was, now }], at: host.clock.now() }] });

beforeEach(async () => {
  plan = fakeSchedule(); web = fakeWatcher();
  host = createTestHost({ manifest, now: new Date(2027, 4, 5, 10), caps: plan.caps }); restore = host.clock.install();
  trip = (await run("trips.add.v1", { name: "Tuscany", from: "2027-05-14", to: "2027-05-21" })).trip.id;
  item = (await run("trips.booking.add.v1", { trip, type: "flight", title: "Flight to Pisa", from: "2027-05-14", fromTime: "10:15", toTime: "12:40", code: "HX7K2P" })).booking.id;
});
afterEach(() => restore());

describe("a booking linked to its page", () => {
  it("is watched under its title until it is over, and says so", async () => {
    const r = await link("flights.example.com/AZ1234");
    expect(r.page).toEqual({ item, url: URL, site: "flights.example.com", state: "waiting", every: 720 });
    expect([...web.watches.values()]).toEqual([{ key: item, url: URL, name: "Flight to Pisa", every: 720, until: expect.any(Number) }]);
    expect(plan.entries.get("pages")).toMatchObject({ action: "trips.pages.keep.v1" });
    await undo(r.undo);
    expect(await page()).toBeUndefined();
    expect(web.watches.size).toBe(0);
    expect(plan.entries.size).toBe(0);
  });
  it("is looked at more often as the day comes near, and not after it", async () => {
    await link();
    const seen: number[] = [];
    for (let day = 5; day < 18; day++) for (let hour = 0; hour < 24; hour++) { host.clock.set(new Date(2027, 4, day, hour, 30)); if (plan.entries.has("pages")) await keep(); const w = web.watches.get(item); if (w && w.every !== seen.at(-1)) seen.push(w.every); }
    expect(seen).toEqual([720, 180, 60, 15, 60]);
    expect(web.watches.size).toBe(0);
    expect(web.dropped).toEqual([item]);
    expect(plan.entries.size).toBe(0);
    // Told only when something about it changed.
    expect(web.sets).toBe(5);
    expect(await page()).toEqual({ item, url: URL, site: "flights.example.com", state: "waiting" });
  });
  it("shows what changed beside the booking and leaves the booking as it is, until the person says so", async () => {
    await link();
    const before = await run("trips.get.v1", { trip, bookings: true });
    host.clock.advance(HOUR); change("Departs 10:15", "Departs 10:40"); host.clock.advance(HOUR); change("Departs 10:40", "Departs 11:05");
    expect((await page())?.news).toMatchObject({ lines: [{ was: "Departs 10:15", now: "Departs 11:05" }], times: 2, fromTime: "11:05" });
    expect(await run("trips.get.v1", { trip, bookings: true })).toEqual(before);
    await run("trips.page.seen.v1", { trip, item });
    expect((await page())?.news).toBeUndefined();
    host.clock.advance(HOUR); change("Departs 11:05", "Gate B12");
    expect((await page())?.news).toMatchObject({ lines: [{ was: "Departs 11:05", now: "Gate B12" }], times: 1 });
  });
  it("follows the booking to a new day, and is let go with the booking and with the trip until they come back", async () => {
    await link();
    const until = web.watches.get(item)?.until ?? 0;
    await run("trips.booking.update.v1", { trip, item, from: "2027-05-15" }); await keep();
    expect(web.watches.get(item)?.until).toBe(until + 24 * HOUR);
    const gone = await run("trips.remove.v1", { trip, items: [item] }); await keep();
    expect(web.watches.size).toBe(0);
    await undo(gone.undo); await keep();
    expect(web.watches.size).toBe(1);
    const cancelled = await run("trips.delete.v1", { trip }); await keep();
    expect(web.watches.size).toBe(0);
    expect(host.kv.has(`page:${item}`)).toBe(true);
    await undo(cancelled.undo); await keep();
    expect(web.watches.get(item)).toMatchObject({ url: URL });
    await run("trips.delete.v1", { trip }); await keep();
    host.clock.advance(31 * 24 * HOUR); await keep();
    expect(host.kv.has(`page:${item}`)).toBe(false);
    await keep();
    expect(plan.entries.size).toBe(0);
  });
  it("says when a page asks for a sign-in, and when the person ended the watch in the Browser", async () => {
    await link();
    web.looked(item, { state: "signin", checked: host.clock.now() });
    expect(await page()).toMatchObject({ state: "signin", every: 720 });
    web.end(item);
    expect(await page()).toMatchObject({ state: "ended" });
    await keep(); expect(web.watches.size).toBe(0);
    expect((await link()).page).toMatchObject({ state: "waiting", every: 720 });
  });
  it("forgets what an earlier page said when it gets another one", async () => {
    await link(); host.clock.advance(HOUR); change("a", "b"); await page();
    const r = await link("https://example.org/other");
    expect(r.page).toMatchObject({ site: "example.org", state: "waiting" });
    expect(r.page?.news).toBeUndefined();
    await undo(r.undo);
    expect((await page())?.url).toBe(URL);
  });
  it("keeps nothing that the Browser did not take, and refuses what cannot be watched", async () => {
    web.refuses = new Error("There are too many watches.");
    await expect(link()).rejects.toThrow("too many watches");
    expect(await page()).toBeUndefined();
    web.refuses = null;
    await expect(link("localhost:8080")).rejects.toThrow("everyone can open");
    const other = (await run("trips.booking.add.v1", { trip, title: "Dinner" })).booking.id;
    await expect(run("trips.page.set.v1", { trip, item: other, url: URL })).rejects.toThrow("its day first");
    host.clock.set(new Date(2027, 4, 20)); await expect(link()).rejects.toThrow("is over");
    web.here = false; await expect(link()).rejects.toThrow("Browser is needed");
    expect(await run("trips.pages.list.v1", { trip })).toEqual({ can: false, pages: [] });
  });
});

describe("what stays with the person", () => {
  const SECRET = "https://airline.example.com/manage?ref=HX7K2P&name=ROSSI";
  it("answers nobody else", async () => {
    await link(SECRET);
    for (const caller of [{ actor: { kind: "app" as const, appId: "dev.mini.agent" } }, { task: "t1" }] satisfies TestCaller[]) {
      await expect(run("trips.pages.list.v1", { trip }, caller)).rejects.toThrow("Only you");
      await expect(run("trips.page.set.v1", { trip, item, url: "" }, caller)).rejects.toThrow("Only you");
      await expect(run("trips.page.seen.v1", { trip, item }, caller)).rejects.toThrow("Only you");
    }
    await expect(run("trips.pages.keep.v1", {})).rejects.toThrow("Only Trips itself");
    expect((await page())?.hasCode).toBe(true);
  });
  it("tells the Browser no code but the address the person gave", async () => {
    await run("trips.booking.update.v1", { trip, item, title: "Pisa HX7K2P" });
    await link();
    expect(JSON.stringify([...web.watches.values()])).not.toContain("HX7K2P");
  });
  it("puts neither the page nor what it says in the team's room, a file, a copy, a list, the widget or a notice", async () => {
    await link(SECRET); host.clock.advance(HOUR); change("Seat 14A ROSSI", "Seat 20C ROSSI"); await page();
    const head = readTrip(host.kv.get(`trip:${trip}`));
    if (!head) throw new Error("No trip");
    const whole: Whole = { trip: head, contents: readContents(host.kv.get(`in:${trip}`)) };
    const out = [
      rowsFor(toShare(whole, { id: "u1", name: "Ann" }, true)), tripEvents(whole.trip, whole.contents, true), tripMarkdown(whole.trip, whole.contents, true, "2027-05-05"),
      await run("trips.get.v1", { trip, bookings: true }), await run("trips.list.v1", {}), await run("trips.next.v1", {}), await host.run(worker, "trips.widget.next.v1", {}), await host.run(worker, "trips.launcher.open.v1", {}),
      await run("trips.duplicate.v1", { trip }), [...host.kv].filter(([k]) => !k.startsWith("page:")), plan.told, [...plan.entries.values()],
    ];
    for (const o of out) expect(JSON.stringify(o)).not.toMatch(/airline\.example|ROSSI|Seat/);
    expect([...host.kv.keys()].filter((k) => k.startsWith("page:"))).toEqual([`page:${item}`]);
  });
});
