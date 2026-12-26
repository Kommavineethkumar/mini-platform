// @vitest-environment happy-dom
// The page of a booking, as a person sees it: linking it, what it says beside the plan and the booking, and putting that away. And on a
// trip that a team shares, that nothing of it reaches the others.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { TeamTrips } from "../src/teamRooms";
import worker from "../src/worker";
import { fakeSchedule } from "./schedule";
import { later, Team } from "./teamHarness";
import { fakeWatcher } from "./watcher";

const shell = vi.hoisted(() => ({
  call: null as null | ((action: string, input: unknown) => Promise<unknown>), cap: null as null | ((...a: unknown[]) => Promise<unknown>),
  collab: undefined as unknown, params: {} as Record<string, unknown>, did: [] as string[], sent: [] as unknown[],
}));
vi.mock("@mini/sdk", async (orig) => {
  const call = (action: string, input: unknown): Promise<unknown> => shell.call?.(action, input) ?? Promise.reject(new Error("No host")), off = () => () => {};
  return {
    ...await orig<typeof import("@mini/sdk")>(),
    mini: {
      call, typed: () => ({ call }), cap: (...a: unknown[]) => shell.cap?.(...a), request: () => Promise.resolve([]), ui: { setTitle: () => {}, openView: () => {} }, app: { id: "dev.mini.trips" }, context: { workspace: "local:ws_1" }, view: { id: "main", slot: "pane" }, settings: {},
      get collab() { return shell.collab; }, on: off, activities: { onOpen: () => () => {} }, onViewParams: (f: (v: unknown) => void) => { f(shell.params); return () => {}; }, onActive: (f: (v: boolean) => void) => { f(true); return () => {}; }, activeInterval: off,
      intents: { send: async (i: unknown) => { shell.sent.push(i); return { ok: true }; } },
      shared: { show: () => {}, did: (words: string) => { shell.did.push(words); }, onOpen: () => () => {} },
    },
  };
});
vi.mock("../src/browserWatch", () => ({ watcherOf: async () => (web.here ? web.watcher : null) }));
import { App } from "../src/App";

const URL = "https://flights.example.com/AZ1234";
let host: TestHost, web: ReturnType<typeof fakeWatcher>, restore: () => void, root: HTMLElement, trip: string, item: string;
const settle = async (): Promise<void> => { for (let i = 0; i < 12; i++) await act(async () => { await later(2); }); };
const text = (): string => (document.body.textContent ?? "").replace(/[\s\u00a0]+/g, " ").replaceAll(" · , ", " · ");
const nameOf = (e: Element): string => (e.getAttribute("aria-label") ?? e.textContent ?? "").trim();
const names = (): string[] => [...document.querySelectorAll("button, [role=menuitem], [role=tab]")].map(nameOf);
const press = async (name: string): Promise<void> => {
  const b = [...document.querySelectorAll<HTMLElement>("button, [role=menuitem], [role=tab]")].find((e) => nameOf(e) === name);
  if (!b) throw new Error(`No “${name}” among ${names().join(" | ")}`);
  await act(async () => { b.click(); }); await settle();
};
const field = (label: string): HTMLInputElement => {
  const el = [...document.querySelectorAll<HTMLInputElement>("input")].find((i) => i.getAttribute("aria-label") === label || [...(i.labels ?? [])].some((l) => l.textContent?.trim().startsWith(label)));
  if (!el) throw new Error(`No field “${label}”`);
  return el;
};
const type = async (label: string, value: string): Promise<void> => { const el = field(label); await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const run = <T,>(action: string, input: object) => { host.clock.advance(1); return host.run<T>(worker, `trips.${action}.v1`, input); };
const booking = async () => (await run<{ bookings: { fromTime?: string }[] }>("get", { trip, bookings: true })).bookings[0];
async function open(tab: string): Promise<void> { shell.params = { trip, tab }; await act(async () => { render(<App />, root); }); await settle(); }
async function link(url = URL): Promise<void> { await press("More for Flight to Pisa"); await press("Watch its page…"); await type("Address of the page", url); await press("Watch page"); }
const change = (was: string, now: string): void => { host.clock.advance(60_000); web.looked(item, { checked: host.clock.now(), changes: [{ lines: [{ was, now }], at: host.clock.now() }] }); };

beforeEach(async () => {
  web = fakeWatcher(); shell.did = []; shell.sent = []; shell.collab = undefined;
  host = createTestHost({ manifest, now: new Date(2027, 4, 5, 10), caps: fakeSchedule().caps }); restore = host.clock.install();
  shell.cap = host.ctx.cap as never;
  shell.call = (action, input) => host.run(worker, action, input);
  trip = (await run<{ trip: { id: string } }>("add", { name: "Tuscany", from: "2027-05-14", to: "2027-05-21" })).trip.id;
  item = (await run<{ booking: { id: string } }>("booking.add", { trip, type: "flight", title: "Flight to Pisa", from: "2027-05-14", fromTime: "10:15", toTime: "12:40", code: "HX7K2P" })).booking.id;
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); document.body.replaceChildren(); restore(); });

describe("the page of a booking", () => {
  it("is linked from the booking's menu, says how it is doing, opens, and stops", async () => {
    await open("bookings");
    await link();
    expect(text()).toContain("Watching flights.example.com · twice a day");
    await press("More for Flight to Pisa"); await press("Open its page");
    expect(shell.sent).toEqual([{ intent: "open.url", data: { url: URL, again: true } }]);
    await press("More for Flight to Pisa");
    expect(names()).not.toContain("Watch its page…");
    await press("Stop watching its page");
    expect(text()).not.toContain("Watching flights.example.com");
    await press("Undo");
    expect(text()).toContain("Watching flights.example.com");
  });
  it("keeps the way back to a page that is not watched, watches it from there, and lets it go", async () => {
    await run("page.set", { trip, item, url: URL, watch: false });
    await open("bookings");
    expect(text()).toContain("From flights.example.com"); expect(text()).not.toContain("Watching flights");
    await press("Open the page of Flight to Pisa on flights.example.com");
    expect(shell.sent).toEqual([{ intent: "open.url", data: { url: URL, again: true } }]);
    await press("More for Flight to Pisa");
    expect(names()).not.toContain("Stop watching its page"); expect(names()).not.toContain("How it is watched…");
    await press("Watch its page…"); await press("Watch page");
    expect(text()).toContain("Watching flights.example.com");
    await press("More for Flight to Pisa"); await press("Stop watching its page");
    expect(text()).toContain("From flights.example.com");
    await press("More for Flight to Pisa"); await press("Remove the link to its page");
    expect(text()).not.toContain("flights.example.com");
    await press("Undo");
    expect(text()).toContain("From flights.example.com"); expect(text()).not.toContain("Watching flights");
  });
  it("is not offered without a watcher, nor for a booking without a day", async () => {
    web.here = false;
    await open("bookings"); await press("More for Flight to Pisa");
    expect(names()).not.toContain("Watch its page…");
  });
  it("warns of the booking code in an address, and says why one is refused", async () => {
    await open("bookings"); await press("More for Flight to Pisa"); await press("Watch its page…");
    await type("Address of the page", "https://airline.example.com/?ref=HX7K2P");
    expect(text()).toContain("This address has your booking code in it");
    await type("Address of the page", "my flight"); await press("Watch page");
    expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toContain("not the address of a web page");
  });
  it("shows what changed beside the plan and on the booking, and changes nothing until the person saves", async () => {
    await run("page.set", { trip, item, url: URL });
    change("Departs 10:15", "Departs 10:40"); change("Departs 10:40", "Departs 11:05");
    await open("plan");
    expect(text()).toContain("Its page now says “Departs 11:05”");
    await press("Bookings");
    expect(text()).toContain("“Departs 11:05”, was “Departs 10:15”");
    expect(text()).toContain("changed 2 times");
    expect((await booking())?.fromTime).toBe("10:15");
    await press("Change the time to 11:05…");
    expect(field("Leaves, time").value).toBe("11:05");
    expect(text()).toContain("Check it before you save.");
    expect((await booking())?.fromTime).toBe("10:15");
    await press("Save changes");
    expect((await booking())?.fromTime).toBe("11:05");
    expect(text()).not.toContain(", was “");
  });
  it("puts the news away when it was seen, with the booking as it was", async () => {
    await run("page.set", { trip, item, url: URL });
    change("Gate B12", "Gate C2");
    await open("bookings");
    expect(names()).toContain("Change the booking…");
    await press("Mark as seen: Flight to Pisa");
    expect(text()).not.toContain("Gate C2");
    expect(text()).toContain("Watching flights.example.com");
  });
  it("has a tick for the last hours before a flight, off until the person sets it, that can be changed later", async () => {
    const TICK = "Tell me at any hour in the last 4 hours before it leaves";
    await open("bookings"); await press("More for Flight to Pisa"); await press("Watch its page…");
    expect(field(TICK).checked).toBe(false);
    expect(text()).toContain("It can sound at night, even with Do Not Disturb on.");
    await type("Address of the page", URL); await press("Watch page");
    expect(text()).not.toContain("can sound at night");
    await press("More for Flight to Pisa"); await press("How it is watched…");
    expect(field("Address of the page").value).toBe(URL);
    await act(async () => { field(TICK).click(); }); await press("Save");
    expect(text()).toContain("twice a day · can sound at night");
    await press("More for Flight to Pisa"); await press("How it is watched…");
    expect(field(TICK).checked).toBe(true);
  });
  it("has no such tick for a museum, nor for a flight without a time", async () => {
    await run("booking.add", { trip, title: "Museum", from: "2027-05-16", fromTime: "10:00" }); await run("booking.add", { trip, type: "flight", title: "Way home", from: "2027-05-21" });
    await open("bookings");
    for (const what of ["Museum", "Way home"]) { await press(`More for ${what}`); await press("Watch its page…"); expect(text()).not.toContain("at any hour"); await press("Cancel"); }
  });
  it("says that something changed when it is not known what", async () => {
    await run("page.set", { trip, item, url: URL }); host.clock.advance(60_000); web.looked(item, { changes: [{ lines: [], at: host.clock.now() }] });
    await open("plan"); expect(text()).toContain("Its page changed");
    await press("Bookings"); expect(text()).toContain("Something on the page changed");
  });
  it("says when the page asks for a sign-in", async () => {
    await run("page.set", { trip, item, url: URL });
    web.looked(item, { state: "signin", checked: host.clock.now() });
    await open("bookings");
    expect(text()).toContain("flights.example.com asks for a sign-in, so Mini cannot read this page");
  });
});

describe("on a shared trip", () => {
  it("only the person who linked the page has it: the team's rooms, their copies and what is told never do", async () => {
    const SECRET = "https://airline.example.com/manage?ref=HX7K2P&name=ROSSI", team = new Team(), person = team.person("u1", "Asha");
    const mine = new TeamTrips({ cap: host.ctx.cap, collab: person.collab, changed: () => {}, tell: () => {}, did: () => {}, onActive: (cb) => { cb(true); return () => {}; } });
    const stop = mine.start();
    await mine.has("x"); await mine.share(trip, false); stop();
    shell.collab = person.collab;
    await open("bookings");
    await link(SECRET);
    expect(text()).toContain("Watching airline.example.com");
    change("Departs 10:15 ROSSI", "Departs 11:05 ROSSI");
    await act(async () => { render(null, root); }); await open("bookings");
    expect(text()).toContain("only you see this");
    // The person takes the new time over: that goes to the team, and nothing the page said.
    await press("Change the time to 11:05…"); await press("Save changes");
    const rooms = JSON.stringify([...team.rooms].map(([name, rows]) => [name, [...rows]]));
    expect(rooms).toContain("11:05");
    expect(rooms).not.toMatch(/airline\.example|ROSSI|HX7K2P/);
    expect(shell.did.join()).not.toMatch(/airline|ROSSI|HX7K2P|11:05/);
    const ben = createTestHost({ manifest });
    const his = new TeamTrips({ cap: ben.ctx.cap, collab: team.person("u2", "Ben").collab, changed: () => {}, tell: () => {}, did: () => {}, onActive: (cb) => { cb(true); return () => {}; } });
    const end = his.start();
    // His Mini takes the trip in by itself, in more than one step.
    for (let i = 0; i < 400 && !JSON.stringify([...ben.kv]).includes("Flight to Pisa"); i++) await later(10);
    end();
    expect(JSON.stringify([...ben.kv])).toContain("Flight to Pisa");
    expect(JSON.stringify([...ben.kv])).not.toMatch(/airline\.example|ROSSI|HX7K2P/);
  });
});
