// @vitest-environment happy-dom
// A booking from the page the person was on in the Browser: the form over the real worker, on the test host.
import { createTestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker, { type TripOut } from "../src/worker";
import { fakeSchedule } from "./schedule";

type Listener = (v: unknown) => void;
const shell = vi.hoisted(() => ({
  handled: {} as Record<string, (input: unknown) => unknown>,
  call: (_action: string, _input: unknown): Promise<unknown> => Promise.resolve(),
  listeners: new Map<string, Set<Listener>>(), ticks: [] as (() => void)[], setTitle: vi.fn(), params: {} as Record<string, unknown>,
  settings: {} as Record<string, unknown>, cap: (_c: string, _op: string, _args: unknown): Promise<unknown> => Promise.resolve(), apps: [] as unknown, openView: vi.fn(),
}));
vi.mock("@mini/sdk", () => {
  const call = (action: string, input: unknown) => shell.call(action, input);
  const on = (name: string, fn: Listener) => { const set = shell.listeners.get(name) ?? new Set(); shell.listeners.set(name, set.add(fn)); return () => set.delete(fn); };
  return { mini: {
    handle: (name: string, fn: (input: unknown) => unknown) => { shell.handled[name] = fn; return () => { delete shell.handled[name]; }; }, app: { id: "dev.mini.trips" }, context: { workspace: "local:ws_1" }, view: { id: "main", slot: "pane" }, ui: { setTitle: shell.setTitle, openView: shell.openView }, typed: () => ({ call }), call, on,
    activities: { onOpen: () => () => {} }, onViewParams: (fn: Listener) => { fn(shell.params); return on("params", fn); },
    get settings() { return shell.settings; }, cap: (c: string, op: string, args: unknown) => shell.cap(c, op, args),
    updateSettings: async (patch: object) => { shell.settings = { ...shell.settings, ...patch }; return shell.settings; },
    request: async () => { if (shell.apps instanceof Error) throw shell.apps; return shell.apps; },
    activeInterval: (fn: () => void) => { shell.ticks.push(fn); return () => {}; },
  } };
});
vi.mock("../src/browserWatch", () => ({ watcherOf: async () => (web.here ? web.watcher : null) }));
import { App } from "../src/App";
import { fakeWatcher } from "./watcher";

let web: ReturnType<typeof fakeWatcher>;

let host: ReturnType<typeof createTestHost>, plan: ReturnType<typeof fakeSchedule>, restore: () => void, root: HTMLElement, copied: string[];
const settle = async (ms = 0) => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const send = (name: string, v: unknown) => { for (const fn of shell.listeners.get(name) ?? []) fn(v); };
const run = <T = { trip: { id: string } }>(action: string, input: unknown) => { host.clock.advance(1); return host.run<T>(worker, action, input); };
const nameOf = (e: Element) => e.getAttribute("aria-label") ?? (e as HTMLElement).textContent?.replace(/\s+/g, " ").trim() ?? "";
const buttons = () => [...document.querySelectorAll<HTMLElement>("button,[role=menuitem]")];
function button(name: string): HTMLElement {
  const hit = buttons().find((b) => nameOf(b) === name) ?? buttons().find((b) => nameOf(b).startsWith(name));
  if (!hit) throw new Error(`No “${name}” among ${buttons().map(nameOf).join(" | ")}`);
  return hit;
}
const press = async (name: string) => { const b = button(name); await act(async () => { b.focus(); b.click(); }); await settle(20); };
function field(label: string): HTMLInputElement {
  const el = [...document.querySelectorAll<HTMLInputElement>("input,textarea,select")].find((i) => [...(i.labels ?? [])].some((l) => l.textContent?.trim().startsWith(label)) || i.getAttribute("aria-label") === label);
  if (!el) throw new Error(`No field “${label}”`);
  return el;
}
async function type(label: string, value: string) {
  const el = field(label);
  await act(async () => { el.focus(); el.value = value; el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true })); });
  return el;
}
const text = () => root.textContent?.replace(/\u00a0/g, " ").replaceAll(" · , ", " · ") ?? "";
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const save = async () => { await act(async () => { dialog()?.querySelector<HTMLElement>(".btn.primary")?.click(); }); await settle(20); };
const focused = () => nameOf(document.activeElement ?? root);
async function mount(params: Record<string, unknown> = {}) { shell.params = params; await act(async () => { render(<App />, root); }); await settle(20); }
async function tuscany(from = "2027-05-14", to = "2027-05-21") { return (await run("trips.add.v1", { name: "Tuscany", from, to, places: "Florence, Pisa" })).trip.id; }

beforeEach(() => {
  web = fakeWatcher();
  plan = fakeSchedule();
  host = createTestHost({ manifest, now: new Date(2027, 4, 5, 10), caps: plan.caps });
  shell.settings = {}; shell.apps = []; shell.openView.mockClear(); shell.cap = (c, op, args) => host.ctx.cap(c, op, args);
  restore = host.clock.install();
  shell.call = (action, input) => host.run(worker, action, input);
  shell.listeners.clear(); shell.ticks.length = 0; shell.setTitle.mockClear();
  copied = [];
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { copied.push(t); } } });
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.replaceChildren(); restore(); vi.unstubAllGlobals(); });


const URL = "https://air.example.com/trip/1";
const OUT = { type: "flight", title: "Flight AI 121, Chennai to Frankfurt", start: "2027-05-14T22:40+05:30", end: "2027-05-15T04:15+02:00", code: "HX7K2P" };
const ON = { type: "flight", title: "Flight LH 306, Frankfurt to Pisa", start: "2027-05-15T07:05+02:00", end: "2027-05-15T08:35+02:00", code: "HX7K2P" };
const hand = async (bookings: unknown[], more = {}) => { await act(async () => { send("intent", { intent: "pick.booking", data: { title: "Your trip", url: URL, bookings, ...more }, from: "dev.mini.browser" }); }); await settle(30); };
const bookings = async (trip: string) => (await run<TripOut>("trips.get.v1", { trip, bookings: true })).bookings;
const trips = async () => (await run<{ trips: { id: string; name: string; from?: string; to?: string }[] }>("trips.list.v1", {})).trips;
const picked = () => (field("Trip") as unknown as HTMLSelectElement).selectedOptions[0]?.textContent;
const said = () => (dialog()?.textContent ?? "").replace(/\u00a0/g, " ").replaceAll(" · , ", " · ");
const tick = async (label: string) => { await act(async () => { field(label).click(); }); await settle(); };

describe("one booking", () => {
  it("fills the form for the trip on those days, and keeps nothing before the press", async () => {
    const id = await tuscany(); await run("trips.add.v1", { name: "Lisbon", from: "2027-05-06", to: "2027-05-08" });
    await mount(); await hand([OUT]);
    expect(dialog()?.getAttribute("aria-label") ?? said()).toContain("Check the booking");
    expect(picked()).toBe("Tuscany, 14 to 21 May");
    expect([field("Title").value, field("Leaves, day").value, field("Leaves, time").value, field("Arrives, day").value, field("Arrives, time").value, field("Booking code").value]).toEqual([OUT.title, "2027-05-14", "22:40", "2027-05-15", "04:15", "HX7K2P"]);
    expect(said()).toContain("UTC+5:30 where it starts, UTC+2 where it ends");
    expect(await bookings(id)).toEqual([]);
    await save();
    expect(dialog()).toBeNull();
    expect(text()).toContain("Added to Tuscany: Flight AI 121");
    expect(await bookings(id)).toMatchObject([{ title: OUT.title, from: "2027-05-14", fromTime: "22:40", to: "2027-05-15", toTime: "04:15", code: "HX7K2P" }]);
    expect(web.sets).toBe(0);
    expect(text()).toContain("From air.example.com");
    expect(shell.openView).toHaveBeenLastCalledWith({ view: "main", slot: "pane", params: { trip: id, tab: "bookings" } });
    await press("Undo");
    expect(await bookings(id)).toEqual([]);
  });
  it("closes without a question, and is not there again at the next start", async () => {
    const id = await tuscany(); await mount(); await hand([OUT]);
    await press("Cancel");
    expect(dialog()).toBeNull();
    expect(await bookings(id)).toEqual([]);
    expect(shell.openView).toHaveBeenLastCalledWith({ view: "main", slot: "pane", params: {} });
  });
  it("makes a new trip with its days when none fits, and one Undo takes both back", async () => {
    await run("trips.add.v1", { name: "Lisbon", from: "2027-08-06", to: "2027-08-08" });
    await mount(); await hand([OUT]);
    expect(picked()).toBe("New trip");
    expect(field("Name of the new trip").value).toBe("Frankfurt");
    await type("Name of the new trip", " ");
    await save();
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain("Give the new trip a name.");
    expect(await trips()).toHaveLength(1);
    await type("Name of the new trip", "Germany"); await save();
    expect((await trips()).find((t) => t.name === "Germany")).toMatchObject({ from: "2027-05-14", to: "2027-05-15" });
    await press("Undo");
    expect((await trips()).map((t) => t.name)).toEqual(["Lisbon"]);
  });
  it("says that it is in a trip already, wherever that is, and can add it again", async () => {
    await tuscany(); const other = (await run("trips.add.v1", { name: "Visit", from: "2027-05-10", to: "2027-05-30" })).trip.id;
    await run("trips.booking.add.v1", { trip: other, type: "flight", title: "To Frankfurt", from: "2027-05-14", fromTime: "22:40", code: "hx7k2p" });
    await mount(); await hand([OUT]);
    expect(said()).toContain("It is in a trip already"); expect(said()).toContain("Visit"); expect(said()).toContain("To Frankfurt");
    await press("Open the booking"); await settle(40);
    expect(dialog()).toBeNull(); expect(root.querySelector("h1")?.textContent).toBe("Visit");
    // The booking itself has the keyboard, among the others of that trip.
    expect(document.activeElement?.closest("li")?.textContent).toContain("To Frankfurt");
    expect(await bookings(other)).toHaveLength(1);
    await hand([OUT]); await press("Add it again");
    expect(picked()).toContain("Visit");
    await save();
    expect(await bookings(other)).toHaveLength(2);
  });
  it("puts a new time in the booking that is there, and Undo brings the old one back", async () => {
    const id = await tuscany();
    await run("trips.booking.add.v1", { trip: id, type: "flight", title: "Flight AI 121", from: "2027-05-14", fromTime: "21:10", note: "Seat 14A", code: "HX7K2P" });
    await mount(); await hand([OUT]);
    expect(said()).toContain("It is in Tuscany already, for Fri 14 May, 21:10. The page says otherwise");
    expect([field("Title").value, field("Leaves, time").value]).toEqual(["Flight AI 121", "22:40"]);
    await save();
    expect(await bookings(id)).toMatchObject([{ title: "Flight AI 121", fromTime: "22:40", toTime: "04:15", note: "Seat 14A" }]);
    await press("Undo");
    expect(await bookings(id)).toMatchObject([{ fromTime: "21:10" }]);
  });
  it("leaves a day open that is not sure, and says why", async () => {
    await run("trips.add.v1", { name: "Lisbon", from: "2027-08-06", to: "2027-08-08" });
    await mount(); await hand([], { lines: ["Your booking at Hotel Giotto is confirmed", "Check-in 05/06/2027", "Check-out 07/06/2027"] });
    expect(field("Title").value).toBe("Hotel Giotto");
    expect(field("Check in, day").value).toBe("");
    expect(said()).toContain("05/06/2027 can be 5 Jun or 6 May, so fill in the day yourself.");
    expect(said()).toContain("Not found: the day, the time, the booking code.");
  });
  it("says so when the page says that it is cancelled", async () => {
    await tuscany(); await mount(); await hand([{ ...OUT, off: "cancelled" }]);
    expect(said()).toContain("The page says that this booking is cancelled.");
  });
  it("opens nothing for what is no booking", async () => {
    await tuscany(); await mount();
    await act(async () => { send("intent", { intent: "pick.booking", data: null, from: "dev.mini.browser" }); }); await settle(20);
    expect(dialog()).toBeNull();
  });
});

describe("the page watch in the same form", () => {
  const WATCH = "Watch this page on air.example.com";
  it("is off until it is ticked, and starts with the booking", async () => {
    const id = await tuscany(); await mount(); await hand([OUT]);
    expect(field(WATCH).checked).toBe(false);
    await tick(WATCH); await save();
    expect([...web.watches.values()].map((w) => w.url)).toEqual([URL]);
    expect(JSON.stringify([...web.watches])).not.toContain("HX7K2P");
    expect(text()).toContain("Its page is watched.");
    expect((await run<{ pages: unknown[] }>("trips.pages.list.v1", { trip: id })).pages).toHaveLength(1);
  });
  it("warns of an address with the code in it", async () => {
    await tuscany(); await mount(); await hand([OUT], { url: `${URL}?pnr=HX7K2P` });
    expect(said()).not.toContain("has your booking code in it");
    await tick(WATCH);
    expect(said()).toContain("This address has your booking code in it.");
  });
  it("is not offered for an address with a sign-in, a booking that is over, or without a watcher", async () => {
    await tuscany(); await mount();
    await hand([OUT], { cut: true }); expect(said()).not.toContain("Watch this page"); await press("Cancel");
    await hand([{ ...OUT, start: "2027-05-01T10:00", end: "2027-05-01T12:00" }]); expect(said()).not.toContain("Watch this page"); await press("Cancel");
    web.here = false;
    await hand([OUT]); expect(said()).toContain("Check the booking"); expect(said()).not.toContain("Watch this page");
  });
  it("keeps the booking when the page cannot be watched, and says so", async () => {
    const id = await tuscany(); await mount(); await hand([OUT]);
    await tick(WATCH); web.here = false; await save();
    expect(await bookings(id)).toHaveLength(1);
    expect(text()).toContain("The page could not be watched.");
  });
});

describe("several bookings", () => {
  it("are one list with a tick each, added in one press and taken back in one", async () => {
    const id = await tuscany();
    await run("trips.booking.add.v1", { trip: id, type: "flight", title: "Flight AI 121", from: "2027-05-14", fromTime: "22:40" });
    await mount(); await hand([OUT, ON, { type: "stay", title: "Hotel Giotto", start: "2027-05-15", end: "2027-05-19", off: "cancelled" }, { type: "ticket", title: "Uffizi", start: "2027-05-16T10:00" }]);
    expect(said()).toContain("4 bookings on this page"); expect(picked()).toContain("Tuscany");
    expect([OUT.title, ON.title, "Hotel Giotto", "Uffizi"].map((t) => field(t).checked)).toEqual([false, true, false, true]);
    expect(said()).toContain("Already in Tuscany."); expect(said()).toContain("The page says that it is cancelled.");
    await press("Change Uffizi"); await type("Title", "Uffizi Gallery"); await press("Done");
    expect(focused()).toBe("Change Uffizi Gallery");
    await press("Add 2 bookings");
    expect((await bookings(id)).map((b) => b.title)).toEqual(["Flight AI 121", ON.title, "Uffizi Gallery"]);
    expect(text()).toContain("Added to Tuscany: 2 bookings");
    await press("Undo");
    expect((await bookings(id)).map((b) => b.title)).toEqual(["Flight AI 121"]);
  });
  it("that are all there already add nothing, and the first one opens, also twice", async () => {
    const id = await tuscany();
    await run("trips.booking.add.v1", { trip: id, type: "stay", title: "Hotel Giotto", from: "2027-05-14" });
    for (const [b, day, fromTime] of [[ON, "2027-05-15", "07:05"], [OUT, "2027-05-14", "22:40"]] as const) await run("trips.booking.add.v1", { trip: id, type: "flight", title: b.title, from: day, fromTime });
    await mount();
    for (let i = 0; i < 2; i++) {
      await hand([OUT, ON]);
      expect(said()).toContain("They are in Trips already."); expect(said()).not.toContain("Add 0");
      await press("Open the first one"); await settle(40);
      expect(dialog()).toBeNull();
      expect(document.activeElement?.closest("li")?.textContent).toContain("Chennai to Frankfurt");
    }
    expect(await bookings(id)).toHaveLength(3);
    await hand([OUT, ON]); await tick(ON.title);
    expect(said()).toContain("Add 1 booking");
  });
  it("a second press after one failed adds only the rest", async () => {
    await mount(); await hand([OUT, ON]);
    expect(field("Name of the new trip").value).toBe("Pisa");
    const call = shell.call; let n = 0;
    shell.call = (action, input) => (action === "trips.booking.add.v1" && ++n === 2 ? Promise.reject(new Error("No room.")) : call(action, input));
    await press("Add 2 bookings");
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain("No room.");
    await press("Add 2 bookings");
    const all = await trips();
    expect(all).toMatchObject([{ name: "Pisa", from: "2027-05-14", to: "2027-05-15" }]);
    expect((await bookings(all[0]?.id ?? "")).map((b) => b.title)).toEqual([OUT.title, ON.title]);
  });
  it("puts a moved time in the one that is there", async () => {
    const id = await tuscany();
    await run("trips.booking.add.v1", { trip: id, type: "flight", title: "Flight LH 306", from: "2027-05-15", fromTime: "06:30", note: "Seat 3C" });
    await mount(); await hand([OUT, ON]);
    expect(said()).toContain("In Tuscany already, for Sat 15 May, 06:30. Saving puts the page’s time there.");
    await press("Add 2 bookings");
    expect(await bookings(id)).toEqual(expect.arrayContaining([expect.objectContaining({ title: "Flight LH 306", fromTime: "07:05", note: "Seat 3C" }), expect.objectContaining({ title: OUT.title })]));
  });
});
