// Trips and the Browser together, each with its own real worker, manifest and storage, over pages like the ones a booking has. Only the
// web, the clock and Mini's schedule are made up here.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import browserManifest from "../../browser/manifest.json";
import { watchActions } from "../../browser/src/watch/worker";
import manifest from "../manifest.json";
import worker, { type Actions } from "../src/worker";
import { misfit, type Schema } from "./schema";

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const URL = "https://airport.example.com/departures/az1234";
/** Enough words that it is a page, and what an airport puts around the flight. */
const around = "<nav>Flights Parking Shops</nav><p>Find your departure below and allow two hours to reach the gate on foot.</p><p>Liquids go into a clear bag of at most one litre.</p><p>Need help? Ask at the information desk in the main hall.</p>";
const page = (body: string): string => `<html><head><title>AZ 1234</title></head><body>${around}${body}<footer>Rome airport</footer></body></html>`;
const flight = (o: { status?: string; time?: string; gate?: string; clock?: string }): string => page(`<h1>AZ 1234 Rome to Pisa</h1><p>Local time ${o.clock ?? "08:00"}</p><dl><dt>Status</dt><dd>${o.status ?? "On time"}</dd><dt>Departure</dt><dd>${o.time ?? "10:15"}</dd><dt>Gate</dt><dd>${o.gate ?? "B12"}</dd></dl><p>Last updated 2 minutes ago</p>`);

let trips: TestHost, browser: TestHost, handsOver: boolean, web: { body: string; status?: number }, fetched: number, told: { text: string }[], restore: (() => void)[], trip: string, item: string;
/** Mini's schedule, as one app has it. */
function schedule() {
  const all = new Map<string, { id: string; action: string; every: number; at: number }>();
  return { all, cap: (op: string, a: { id: string; action: string; every: string }) => {
    if (op === "list") return { schedules: [...all.values()].map((s) => ({ id: s.id, enabled: true, spec: { kind: "every", minutes: s.every } })) };
    if (op === "remove") return { removed: all.delete(a.id) };
    const every = Number.parseInt(a.every, 10) * (a.every.endsWith("h") ? 60 : 1);
    all.set(a.id, { id: a.id, action: a.action, every, at: Date.now() + every * MINUTE });
    return {};
  } };
}
let ours: ReturnType<typeof schedule>, theirs: ReturnType<typeof schedule>;
const T = { kind: "app" as const, appId: "dev.mini.trips" }, B = { kind: "app" as const, appId: "dev.mini.browser" };

beforeEach(async () => {
  web = { body: flight({}) }; fetched = 0; told = []; handsOver = true; ours = schedule(); theirs = schedule();
  const now = new Date(2027, 4, 5, 10), notify = (op: string, a: { text: string }) => { if (op === "dnd") return { on: false, until: null }; told.push(a); return { ok: true }; };
  browser = createTestHost({ manifest: browserManifest, now, capabilities: undefined, grants: ["net.fetch", "schedule", "actions.invoke", "notify", "storage.kv"], caps: {
    notify, schedule: theirs.cap as never, "net.fetch": (_op, a) => { fetched++; return { status: web.status ?? 200, url: a.url, headers: { "content-type": "text/html; charset=utf-8" }, body: web.body, size: web.body.length }; },
    "actions.invoke": () => ({ actions: manifest.actions.map((a) => ({ id: a.id, appId: T.appId })) }),
  }, actions: { "trips.pages.keep.v1": (input) => { if (!handsOver) throw new Error("Trips is busy"); return trips.run(worker, "trips.pages.keep.v1", input, { actor: B }); } } });
  trips = createTestHost({ manifest, now, caps: { notify, schedule: ours.cap as never, "actions.invoke": () => ({ actions: browserManifest.actions.map((a) => ({ id: a.id, appId: B.appId })) }) },
    actions: Object.fromEntries(browserManifest.actions.filter((a) => a.id.startsWith("browser.watch.")).map((a) => [a.id, (input: unknown) => {
      // Mini asks the person each time another app reads what is theirs (crates/mini-host/src/release.rs): a run in the background would wait for that.
      if ((a as { reads?: string }).reads === "sealed") throw new Error(`${a.id} asks the person`);
      if (!manifest.capabilities.some((c) => c.id === "actions.invoke" && (c as { actions?: string[] }).actions?.includes(a.id))) throw new Error(`Trips does not declare ${a.id}`);
      const wrong = misfit(JSON.parse(JSON.stringify(input)), a.input as Schema);
      if (wrong) throw new Error(`${a.id}: ${JSON.stringify(wrong)}`);
      return browser.run(watchActions, a.id, input, { actor: T });
    }])) });
  restore = [trips.clock.install()];
  trip = (await run("trips.add.v1", { name: "Tuscany", from: "2027-05-14", to: "2027-05-21" })).trip.id;
  item = (await run("trips.booking.add.v1", { trip, type: "flight", title: "Flight to Pisa", from: "2027-05-14", fromTime: "10:15", toTime: "11:20", code: "HX7K2P" })).booking.id;
});
afterEach(() => { for (const r of restore) r(); });
const run = <K extends keyof Actions>(action: K, input: Actions[K]["input"]): Promise<Actions[K]["output"]> => trips.run(worker, action, input);
const link = () => run("trips.page.set.v1", { trip, item, url: URL });
const linked = async () => (await run("trips.pages.list.v1", { trip })).pages[0];
/** Lets time go by, with every scheduled run on the way, until `to`. */
async function until(to: number, each?: () => void): Promise<void> {
  for (;;) {
    const due = [...[...ours.all.values()].map((s) => ({ s, host: trips, w: worker as object, actor: T })), ...[...theirs.all.values()].map((s) => ({ s, host: browser, w: watchActions as object, actor: B }))].sort((a, b) => a.s.at - b.s.at)[0];
    if (!due || due.s.at > to) break;
    trips.clock.set(due.s.at); each?.();
    due.s.at += due.s.every * MINUTE;
    await due.host.run(due.w, due.s.action, {}, { actor: due.actor });
  }
  trips.clock.set(to);
}
const at = (day: number, hour: number, minute = 0) => new Date(2027, 4, day, hour, minute).getTime();

describe("a flight's page, from the link to the landing", () => {
  it("shows a new gate and time beside the booking, says that something changed, and changes no booking", async () => {
    const r = await link();
    expect(r.page).toMatchObject({ state: "ok", every: 720 });
    expect(fetched).toBe(1);
    await until(at(14, 8, 5));
    // Days of looks with another clock on the page each time are no news.
    expect(told).toEqual([]);
    web.body = flight({ gate: "C2", clock: "08:20" }); await until(at(14, 8, 40));
    web.body = flight({ gate: "C9", time: "11:05", status: "Delayed", clock: "08:50" }); await until(at(14, 9, 20));
    const p = await linked();
    expect(p?.news).toMatchObject({ times: 2, fromTime: "11:05" });
    expect(p?.news?.lines).toEqual([{ was: "Gate B12", now: "Gate C9" }, { was: "Status On time", now: "Status Delayed" }, { was: "Departure 10:15", now: "Departure 11:05" }]);
    expect((await run("trips.get.v1", { trip, bookings: true })).bookings[0]).toMatchObject({ fromTime: "10:15" });
    expect(told.map((t) => t.text)).toEqual(["The page of a booking changed", "The page of a booking changed"]);
    expect(told[0]).toMatchObject({ action: "Open", view: { viewId: "main", params: { trip, tab: "bookings" } } });
  });
  it("tells of a new gate in the night only when they ticked it, and else after the quiet hours of the Browser", async () => {
    await run("trips.booking.update.v1", { trip, item, fromTime: "06:15", toTime: "07:20" });
    await link(); await until(at(13, 23)); web.body = flight({ gate: "C2" }); await until(at(14, 3)); web.body = flight({ gate: "C9" });
    await until(at(14, 7, 50));
    expect((await linked())?.news?.lines).toEqual([{ was: "Gate B12", now: "Gate C9" }]);
    expect(told).toEqual([]);
    await until(at(14, 9, 1));
    expect(told.map((t) => t.text)).toEqual(["The page of a booking changed"]);
  });
  it("tells of it in the last 4 hours when they ticked it, once for each change", async () => {
    await run("trips.booking.update.v1", { trip, item, fromTime: "06:15", toTime: "07:20" });
    await run("trips.page.set.v1", { trip, item, url: URL, anyHour: true });
    await until(at(13, 23)); web.body = flight({ gate: "C2" }); await until(at(14, 2, 10));
    expect(told).toEqual([]);
    await until(at(14, 3, 20)); expect(told).toMatchObject([{ op: "start", priority: "urgent" }]);
    web.body = flight({ gate: "C9" }); await until(at(14, 3, 50));
    expect(told).toHaveLength(2);
    await until(at(14, 12)); expect(told).toHaveLength(2);
    expect(JSON.stringify(told)).not.toMatch(/Pisa|Gate|airport|HX7K2P/);
  });
  it("still says that something changed when the Browser could not hand it over", async () => {
    await link(); await until(at(12, 10)); handsOver = false; web.body = flight({ gate: "C2" }); await until(at(12, 14)); handsOver = true; await until(at(12, 15, 30));
    expect((await linked())?.news).toMatchObject({ lines: [], more: true });
    expect(told.map((t) => t.text)).toEqual(["The page of a booking changed"]);
    web.body = flight({ gate: "C9" }); await until(at(12, 20));
    expect((await linked())?.news).toMatchObject({ lines: [{ was: "Gate C2", now: "Gate C9" }], more: true, times: 2 });
  });
  it("is looked at most on its last hours, never sooner than 15 minutes, and not at all after it", async () => {
    await link();
    const looks: number[] = [], count = () => { while (looks.length < fetched) looks.push(Date.now()); };
    await until(at(20, 0), count); count();
    for (let i = 1; i < looks.length; i++) expect((looks[i] ?? 0) - (looks[i - 1] ?? 0)).toBeGreaterThanOrEqual(14 * MINUTE);
    const on = (from: number, to: number) => looks.filter((t) => t >= from && t < to).length;
    expect(on(at(6, 0), at(7, 0))).toBeLessThanOrEqual(3);
    expect(on(at(14, 7), at(14, 10))).toBeGreaterThanOrEqual(10);
    expect(on(at(16, 0), at(20, 0))).toBe(0);
    expect(looks.length).toBeLessThan(150);
    expect([ours.all.size, theirs.all.size]).toEqual([0, 0]);
    expect(await browser.run(watchActions, "browser.watch.list.v1", {})).toMatchObject({ watches: [] });
  });
  it("gives the Browser no code of the booking, and nothing of the page goes into the trip", async () => {
    await run("trips.booking.update.v1", { trip, item, title: "Pisa HX7K2P" });
    await link();
    expect(JSON.stringify([...browser.kv])).not.toMatch(/HX7K2P|Tuscany/);
    web.body = flight({ gate: "C2 ROSSI" }); await until(at(6, 10));
    expect(JSON.stringify([...trips.kv].filter(([k]) => !k.startsWith("page:")))).not.toMatch(/ROSSI|airport\.example/);
    expect(JSON.stringify(told)).not.toMatch(/ROSSI|HX7K2P|Pisa|Tuscany|airport/);
    expect(told).toHaveLength(1);
  });
  it("stops with the trip, and starts again when it comes back", async () => {
    await link();
    const { undo } = await run("trips.delete.v1", { trip }), before = fetched;
    await until(at(9, 0));
    expect(fetched - before).toBeLessThanOrEqual(1);
    await trips.run(worker, undo.action, undo.input);
    await until(at(10, 0));
    expect(fetched - before).toBeGreaterThan(1);
  });
});

describe("other pages of bookings", () => {
  const change = async (from: string, to: string) => { web.body = page(from); await link(); web.body = page(to); await until(Date.now() + DAY); return (await linked())?.news?.lines; };
  it("a train in a table, a museum's hours, a concert that moved, and a hotel", async () => {
    expect(await change("<table><tr><td>10:15</td><td>Pisa</td><td>Platform 4</td><td>On time</td></tr></table>", "<table><tr><td>10:15</td><td>Pisa</td><td>Platform 7</td><td>On time</td></tr></table>")).toEqual([{ was: "10:15 Pisa Platform 4 On time", now: "10:15 Pisa Platform 7 On time" }]);
    await run("trips.page.set.v1", { trip, item, url: "" });
    expect(await change("<h2>Opening hours</h2><p>Tuesday to Sunday 8:15 to 18:30</p>", "<h2>Opening hours</h2><p>Tuesday to Sunday 8:15 to 13:50</p>")).toEqual([{ was: "Tuesday to Sunday 8:15 to 18:30", now: "Tuesday to Sunday 8:15 to 13:50" }]);
    await run("trips.page.set.v1", { trip, item, url: "" });
    expect(await change("<p>Doors 19:00</p>", "<p>Doors 20:00</p><p>Rescheduled</p>")).toEqual([{ was: "Doors 19:00", now: "Doors 20:00" }, { was: "", now: "Rescheduled" }]);
    await run("trips.page.set.v1", { trip, item, url: "" });
    expect(await change("<dl><dt>Check-in</dt><dd>from 15:00</dd></dl>", "<dl><dt>Check-in</dt><dd>from 16:00</dd></dl>")).toEqual([{ was: "Check-in from 15:00", now: "Check-in from 16:00" }]);
  });
  it("one behind a sign-in says so at once, and one that is gone after a while", async () => {
    web.body = "<html><head><title>Sign in</title></head><body><form><label>Email</label><input type='email'><label>Password</label><input type='password'><button>Sign in</button></form></body></html>";
    expect((await link()).page).toMatchObject({ state: "signin" });
    await run("trips.page.set.v1", { trip, item, url: "" });
    web = { body: "<html><body>Not found</body></html>", status: 404 };
    expect((await link()).page).toMatchObject({ state: "failed" });
  });
});
