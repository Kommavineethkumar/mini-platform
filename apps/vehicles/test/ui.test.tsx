// @vitest-environment happy-dom
// The real view over the real worker, on the test host: what a person sees and presses.
import { createTestHost } from "@mini/sdk/testing";
import { applyMotion, clearGhosts } from "@mini/kit";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

type Listener = (v: unknown) => void;
const shell = vi.hoisted(() => ({ call: (_a: string, _i: unknown): Promise<unknown> => Promise.resolve(), listeners: new Map<string, Set<Listener>>(), setTitle: vi.fn(), view: { params: {} as Record<string, unknown> }, linkable: [] as unknown[], open: undefined as ((key: string) => void) | undefined }));
vi.mock("@mini/sdk", () => {
  const call = (action: string, input: unknown) => shell.call(action, input);
  return { mini: {
    app: { id: "dev.mini.vehicles" }, context: { workspace: "local:ws_1" }, view: shell.view, ui: { setTitle: shell.setTitle }, onActive: () => () => {}, typed: () => ({ call }), call,
    shared: { linkable: (i: unknown) => { shell.linkable.push(i); }, onOpen: (f: (key: string) => void) => { shell.open = f; return () => {}; } },
    on: (name: string, fn: Listener) => { const set = shell.listeners.get(name) ?? new Set(); shell.listeners.set(name, set.add(fn)); return () => set.delete(fn); }, activeInterval: () => () => {},
  } };
});
import { App } from "../src/App";

let host: ReturnType<typeof createTestHost>, restore: () => void, root: HTMLElement;
const settle = async (ms = 0) => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const run = <T = { id: string }>(action: string, input: unknown) => host.run<T>(worker, action, input);
const nameOf = (e: Element) => e.getAttribute("aria-label") ?? e.textContent?.replace(/\u00a0/g, " ").trim() ?? "";
const top = (): ParentNode => [...document.querySelectorAll('[role="dialog"]')].pop() ?? document;
function button(name: string, at: ParentNode = document): HTMLElement {
  const all = [...at.querySelectorAll<HTMLElement>("button,[role=menuitem],[role=radio]")], hit = all.find((b) => nameOf(b) === name) ?? all.find((b) => nameOf(b).includes(name));
  if (!hit) throw new Error(`No “${name}” among ${all.map(nameOf).join(" | ")}`);
  return hit;
}
const press = async (name: string, at: ParentNode = document) => { const b = button(name, at); await act(async () => { b.focus(); b.click(); }); await settle(); };
function field(label: string): HTMLInputElement {
  const el = [...document.querySelectorAll<HTMLInputElement>("input,select")].filter((i) => [...(i.labels ?? [])].some((l) => l.textContent?.startsWith(label)) || i.getAttribute("aria-label") === label).pop();
  if (!el) throw new Error(`No field “${label}”`);
  return el;
}
async function type(label: string, value: string) { const el = field(label); await act(async () => { el.focus(); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); }); return el; }
const enter = async (el: Element) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }); await settle(); };
const text = () => (document.body.textContent ?? "").replace(/\u00a0/g, " ");
const rows = () => [...root.querySelectorAll("li")].map((li) => (li.textContent ?? "").replace(/\u00a0/g, " "));
const mount = async (params = {}) => { shell.view.params = params; await act(async () => { render(<App />, root); }); await settle(); };

beforeEach(() => {
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install();
  shell.call = (a, i) => host.run(worker, a, i); shell.listeners.clear(); shell.setTitle.mockClear(); shell.linkable.length = 0;
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.replaceChildren(); restore(); vi.unstubAllGlobals(); });

describe("the first time", () => {
  it("asks what you drive; a name and Enter are enough", async () => {
    await mount();
    expect(text()).toContain("What do you drive or ride?");
    expect(text()).not.toContain("Recently deleted"); // nothing was deleted yet
    await press("A scooter");
    expect(button("Scooter", top()).getAttribute("aria-checked")).toBe("true");
    await enter(await type("Name", "Activa"));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(root.querySelector("header")?.textContent).toContain("Activa");
    expect(shell.setTitle).toHaveBeenLastCalledWith("Car and bike", "Activa");
  });
});

describe("how fuel use is shown", () => {
  it("is L/100 km for a car in euros, and km/L once that is picked", async () => {
    const { id } = await run("vehicles.vehicle.v1", { name: "Golf", currency: "EUR" });
    for (const [odometer, amount, day] of [[1000, 20, "2026-10-01"], [1500, 30, "2026-11-01"]]) await run("vehicles.fill.v1", { odometer, amount, day });
    await mount();
    expect(root.querySelector("dl")?.textContent).toContain("Fuel used6 L/100 km");
    await press("More"); await press("Change this vehicle");
    const way = field("Show fuel use as") as unknown as HTMLSelectElement;
    expect([...way.options].map((o) => o.textContent)).toEqual(["L/100 km, less is better", "km/L, more is better"]);
    expect(way.value).toBe("per_100");
    // Another window renames it meanwhile: only the choice goes along.
    await run("vehicles.vehicle.v1", { id, name: "Golf 8" });
    await type("Show fuel use as", "per_unit"); await press("Save changes", top());
    expect(root.querySelector("dl")?.textContent).toContain("How far it goes16.7 km/L");
    expect(host.kv.get(id)).toMatchObject({ name: "Golf 8", economy: "per_unit" });
  });
  it("asks nothing where the units leave one way", async () => {
    await run("vehicles.vehicle.v1", { name: "F150", currency: "USD", distance: "mi", fuel: "gal" });
    await mount(); await press("More"); await press("Change this vehicle");
    expect(text()).not.toContain("Show fuel use as");
  });
});

describe("with a car", () => {
  beforeEach(async () => { await run("vehicles.vehicle.v1", { name: "Swift", currency: "INR" }); });
  it("writes down a fill-up and shows how far it goes only once it is known", async () => {
    await mount();
    await press("Add fill-up");
    await type("Odometer", "23,010"); await type("Litres", "30"); await enter(await type("Cost", "3,120"));
    expect(rows()).toEqual(["30 L · ₹3,12024 Dec · 23,010 km"]);
    expect(text()).toContain("How far it goes shows after two full tanks");
    await press("Add fill-up");
    expect(text()).toContain("Last time it showed 23,010 km");
    await type("Odometer", "23460"); await type("Litres", "25"); await type("Cost", "2,612.50");
    expect(text()).toContain("₹104.50 for each litre");
    await press("Add fill-up", top());
    expect(rows()[0]).toBe("30 L · ₹3,12024 Dec · 23,010 km".replace("30 L · ₹3,120", "25 L · ₹2,612.50").replace("23,010 km", "23,460 km18 km/L"));
    expect(root.querySelector("dl")?.textContent?.replace(/\u00a0/g, " ")).toBe("How far it goes18 km/LFuel cost₹5.81 per kmOdometer23,460 kmSpent in 2026₹5,732.50");
  });
  it("takes an odometer with a point for the thousands and litres with three decimals after a comma", async () => {
    await mount();
    await press("Add fill-up");
    await type("Odometer", "23.010"); await type("Litres", "35,125"); await press("Add fill-up", top());
    expect(rows()).toEqual(["35.125 L24 Dec · 23,010 km"]);
    // A number that was kept before with decimals stays as it is while nobody types over it.
    const { id } = await run("vehicles.fill.v1", { odometer: 100.125, amount: 1.5, day: "2026-12-01" });
    await act(async () => { for (const f of shell.listeners.get("visibility") ?? []) f(true); }); await settle(100);
    await press("1.5 L"); await type("Litres", "2"); await press("Save changes", top());
    expect((await run<{ fills: { id: string; odometer: number; amount: number }[] }>("vehicles.get.v1", {})).fills.find((f) => f.id === id)).toMatchObject({ odometer: 100.125, amount: 2 });
  });
  it("keeps the form open with what is wrong, and what was typed", async () => {
    await mount();
    await press("Add fill-up");
    await press("Add fill-up", top());
    expect(top().querySelector('[role="alert"]')?.textContent).toContain("Type what the odometer shows.");
    await type("Odometer", "12a"); await press("Add fill-up", top());
    expect(top().textContent).toContain("Type the odometer as a number, like 23410.");
    expect(field("Odometer").value).toBe("12a");
  });
  it("keeps what was changed elsewhere in an entry that is open", async () => {
    const f = await run("vehicles.fill.v1", { odometer: 1000, amount: 30 }), w = await run("vehicles.work.v1", { what: "Service", note: "At Raj's" });
    await mount();
    await press("30 L");
    await run("vehicles.fill.v1", { id: f.id, cost: 3000, missed: true });
    await type("Litres", "31"); await press("Save changes", top());
    await press("Service");
    await run("vehicles.work.v1", { id: w.id, cost: 5400 });
    await type("Note", ""); await press("Save changes", top());
    expect(text()).toContain("Changed: Service");
    const book = await run<{ fills: object[]; works: object[] }>("vehicles.get.v1", {});
    expect(book).toMatchObject({ fills: [{ odometer: 1000, amount: 31, cost: 3000, missed: true }], works: [{ what: "Service", cost: 5400 }] });
    expect(book.works[0]).not.toHaveProperty("note");
  });
  it("changes, deletes and undoes", async () => {
    await run("vehicles.fill.v1", { odometer: 1000, amount: 30, cost: 3000 });
    await mount();
    await press("30 L");
    await type("Cost", ""); await press("Save changes", top());
    expect(rows()[0]).toMatch(/^30 L24 Dec/);
    await press("Undo");
    expect(rows()[0]).toMatch(/^30 L · ₹3,000/);
    await press("30 L"); await press("Delete", top());
    expect(rows()).toEqual([]);
    expect(document.activeElement).not.toBe(document.body);
    await press("Undo");
    expect(rows()).toHaveLength(1);
  });
  it("adds a paper from a starter, renews it from the day it ends", async () => {
    await mount();
    await press("Insurance");
    await type("Last day", "2027-01-05"); await press("Add", top().querySelector("footer") ?? top());
    await settle();
    if (!rows().length) await press("Add", top());
    expect(rows()).toEqual(["Insurance12 days left · 5 JanSoon"]);
    expect(shell.setTitle).toHaveBeenLastCalledWith("Car and bike", "1 due or soon");
    await press("Insurance12"); await press("1 year on", top());
    expect(field("Last day").value).toBe("2028-01-05");
    await press("Save changes", top());
    expect(rows()[0]).toContain("377 days left · 5 Jan 2028");
  });
  it("keeps the end of the month when it goes on by half a year twice", async () => {
    await mount();
    await press("Road tax"); await type("Last day", "2027-08-31");
    await press("6 months on", top()); expect(field("Last day").value).toBe("2028-02-29");
    await press("6 months on", top()); expect(field("Last day").value).toBe("2028-08-31");
    await press("1 year on", top()); expect(field("Last day").value).toBe("2029-08-31");
    // Another day that is typed is where it goes on from.
    await type("Last day", "2028-02-29"); await press("6 months on", top()); expect(field("Last day").value).toBe("2028-08-29");
  });
  it("offers the odometer for a service, not for insurance", async () => {
    await mount();
    await press("Next service");
    expect(() => field("Or when the odometer shows")).not.toThrow();
    await press("Insurance", top());
    expect(() => field("Or when the odometer shows")).toThrow();
  });
  it("shows a Select only with several, and follows the one a widget opens", async () => {
    const { id } = await run("vehicles.vehicle.v1", { name: "Activa", kind: "scooter" });
    await run("vehicles.work.v1", { vehicle: "Activa", what: "Battery" });
    await mount();
    expect(rows()).toEqual([]);
    await act(async () => { for (const fn of shell.listeners.get("params") ?? []) fn({ vehicle: id }); }); await settle();
    expect(field("Vehicle").value).toBe(id);
    expect(rows()).toEqual(["Battery24 Dec"]);
  });
  it("reads again when something else wrote", async () => {
    await mount();
    await run("vehicles.work.v1", { what: "Service", cost: 5400 });
    await act(async () => { for (const fn of shell.listeners.get("storage.changed") ?? []) fn({ appId: "dev.mini.vehicles", workspace: "local:ws_1", key: "work:x" }); }); await settle(90);
    expect(rows()).toEqual(["Service24 Dec₹5,400"]);
  });
  it("deletes the vehicle with everything, and brings it back", async () => {
    await run("vehicles.work.v1", { what: "Service" });
    await mount();
    await press("More"); await press("Change this vehicle"); await press("Delete", top());
    expect(text()).toContain("What do you drive or ride?");
    expect(button("Recently deleted")).toBeTruthy();
    await press("Undo");
    expect(rows()).toHaveLength(1);
  });
});

describe("what the page works out by itself", () => {
  beforeEach(async () => { await run("vehicles.vehicle.v1", { name: "Swift", currency: "INR" }); });
  const figure = (name: string) => [...root.querySelectorAll("dl > div")].find((d) => d.querySelector("dt")?.textContent === name)?.textContent?.replace(/\u00a0/g, " ").slice(name.length);

  it("says what this year cost, how much of it was fuel, and how many entries have no cost", async () => {
    await run("vehicles.fill.v1", { odometer: 900, amount: 30, cost: 9000, day: "2025-12-30" });
    await mount();
    expect(figure("Spent in 2026")).toBeUndefined();
    // Until something is written down in the new year, the one that ended stays in sight.
    expect(figure("Spent in 2025")).toBe("₹9,000");
    await run("vehicles.fill.v1", { odometer: 1000, amount: 30, cost: 3000 }); await run("vehicles.fill.v1", { odometer: 1400, amount: 30 }); await run("vehicles.work.v1", { what: "Service", cost: 5400.5 });
    await act(async () => { for (const fn of shell.listeners.get("storage.changed") ?? []) fn({ appId: "dev.mini.vehicles", workspace: "local:ws_1", key: "work:x" }); }); await settle(90);
    expect(figure("Spent in 2026")).toBe("₹8,400.50₹3,000 on fuel, 1 has no cost"); expect(figure("Spent in 2025")).toBeUndefined();
  });

  it("says while the odometer is typed how far it went, and when the number is lower than last time", async () => {
    await run("vehicles.fill.v1", { odometer: 23010, amount: 30 });
    await mount();
    await press("Add fill-up");
    await type("Odometer", "2346");
    expect(top().textContent).toContain("Last time it showed 23,010 km, which is more");
    await type("Odometer", "23460");
    expect(top().textContent).toContain("450 km since last time");
    expect(top().textContent).not.toContain("km/L");
    await type("Litres", "25");
    expect(top().textContent).toContain("450 km since last time, 18 km/L");
    // Without a full tank nothing is known about how far a litre goes.
    await press("Filled to the top", top()).catch(async () => { await act(async () => { field("Filled to the top").click(); }); });
    expect(top().textContent).not.toContain("km/L");
  });

  it("names what is due on the other vehicles, and goes there", async () => {
    const { id } = await run("vehicles.vehicle.v1", { name: "Activa", kind: "scooter" });
    await run("vehicles.paper.v1", { vehicle: "Activa", what: "Insurance", until: "2026-12-21" }); await run("vehicles.paper.v1", { vehicle: "Activa", what: "Road tax", until: "2028-01-01" });
    await mount();
    await press("Activa: Insurance, 3 days ago");
    expect(field("Vehicle").value).toBe(id);
    expect(root.querySelector(".vh-others")).toBeNull();
  });

  it("asks for the next service once one is written down, on the row that is there, counted from the day it was done", async () => {
    await run("vehicles.fill.v1", { odometer: 20000, amount: 30 });
    await run("vehicles.paper.v1", { what: "Next service", until: "2027-02-01", atOdometer: 21000 });
    await mount();
    await press("Add work done"); await press("Service", top()); await type("Date", "2026-12-20"); await press("Add work", top());
    await press("Set the next one");
    expect(top().textContent).toContain("When is the next one?");
    await press("In 6 months", top());
    expect(field("Due on").value).toBe("2027-06-20");
    await press("10,000 km from now", top());
    expect(field("Or when the odometer shows").value).toBe("30000");
    await press("Save changes", top());
    expect(rows().filter((r) => r.startsWith("Next service"))).toEqual(["Next service178 days left · 20 Jun · 10,000 km left · at 30,000 km"]);
  });

  it("offers a first one after a service, and nothing after work without a next time", async () => {
    await mount();
    await press("Add work done"); await press("Tyres", top()); await press("Add work", top());
    expect(text()).not.toContain("Set the next one");
    await press("Add work done"); await press("Service", top()); await press("Add work", top());
    await press("Set the next one");
    expect(field("What runs out").value).toBe("Next service");
  });

  it("offers the words used before, leaves out papers that are there, and says how far it went since a piece of work", async () => {
    await run("vehicles.work.v1", { what: "Chain oil", odometer: 1000 }); await run("vehicles.work.v1", { what: "service" }); await run("vehicles.fill.v1", { odometer: 1650, amount: 10 });
    await run("vehicles.paper.v1", { what: "Insurance", until: "2027-06-01" });
    await mount();
    expect(rows()).toContain("Chain oil24 Dec · 1,000 km · 650 km since");
    const chips = () => [...top().querySelectorAll('[role="group"] button')].map((b) => b.textContent);
    await press("Add work done");
    expect(chips()).toEqual(["Service", "Tyres", "Battery", "Brakes", "Repair", "Chain oil"]);
    await press("Cancel", top()); await press("Add what runs out");
    expect(chips()).toEqual(["Pollution check", "Road tax", "Licence", "Next service"]);
  });
});

describe("costs and mileage", () => {
  const slot = (name: string) => top().querySelector<HTMLElement>(`[aria-label^="${name}"]`);
  it("shows a year by month, what a month was made of, and the years together", async () => {
    await run("vehicles.vehicle.v1", { name: "Swift", currency: "INR" });
    await mount();
    expect(text()).not.toContain("Costs and mileage");
    for (const [day, odometer, cost] of [["2025-01-02", 1000, 3000], ["2026-10-04", 1540, 3300], ["2026-11-10", 1990, 3150], ["2026-12-01", 2500, 3240]] as const) await run("vehicles.fill.v1", { day, odometer, amount: 30, cost });
    await run("vehicles.work.v1", { what: "Service", day: "2026-11-12", cost: 5400 });
    await act(async () => { for (const fn of shell.listeners.get("storage.changed") ?? []) fn({ appId: "dev.mini.vehicles", workspace: "local:ws_1", key: "work:x" }); }); await settle(90);
    await press("Costs and mileage");
    expect(top().querySelector('[role="status"]')?.textContent?.replace(/\u00a0/g, " ")).toContain("₹12,090 more than by this day in 2025");
    // The newest month is open; the others are a press away, and an empty one is no button.
    expect(slot("December 2026")?.getAttribute("aria-pressed")).toBe("true");
    expect(slot("March 2026")?.tagName).toBe("LI");
    await act(async () => { slot("November 2026")?.click(); }); await settle();
    const list = () => [...top().querySelectorAll(".vh-card li")].map((l) => (l.textContent ?? "").replace(/\u00a0/g, " "));
    expect(list()).toEqual(["Service12 Nov₹5,400", "30 L10 Nov · 15 km/L₹3,150"]);
    expect(top().textContent).toContain("Lowest 15 km/L on 10 Nov, highest 18 km/L on 4 Oct.");
    await press("All years", top());
    await press("See the months of 2026", top());
    expect(button("2026", top()).getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).not.toBe(document.body);
    // An entry opens its own form.
    await press("30 L", top());
    expect(top().textContent).toContain("Change the fill-up");
  });
});

describe("linked to something in another app", () => {
  it("opens a vehicle from its link, tells Mini which one is on screen, and says so when it is gone", async () => {
    const { id } = await run("vehicles.vehicle.v1", { name: "Swift", currency: "INR" }), { id: other } = await run("vehicles.vehicle.v1", { name: "Activa", currency: "INR" });
    await mount();
    expect(shell.linkable.at(-1)).toEqual({ key: `mine:${id}`, title: "Swift" });
    const go = async (key: string) => { await act(async () => { shell.open?.(key); }); await settle(); };
    await go(`mine:${other}`);
    expect(shell.linkable.at(-1)).toEqual({ key: `mine:${other}`, title: "Activa" });
    await go(id); await go("mine:car:gone");
    expect(text()).toContain("That vehicle is not there any more.");
    await press("Add fill-up"); await go(`mine:${id}`);
    expect(text()).toContain("Finish or close what is open in Car and bike first.");
    expect(shell.linkable.at(-1)).toEqual({ key: `mine:${other}`, title: "Activa" });
  });
});

/** What starts to move, in order: "comes", "goes", "slides" or "rolls" and its words. Things are laid out by their place in the document. */
function watchMoves(): string[] {
  const seen: string[] = [], place = (el: Element) => [...document.querySelectorAll("*")].filter((n) => !n.closest("[data-exit]")).indexOf(el);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) { const top = place(this); return { x: 0, y: top, left: 0, top, right: 100, bottom: top + 5, width: 100, height: 5, toJSON: () => ({}) } as DOMRect; });
  HTMLElement.prototype.animate = function (this: HTMLElement, frames: Keyframe[]) {
    const from = String(frames[0]?.transform ?? ""), words = (this.textContent ?? "").replace(/\u00a0/g, " ").trim();
    seen.push(`${this.closest("[data-exit]") ? "goes" : /translateY\(-?(?:0\.6em|12px)/.test(from) ? "rolls" : from.startsWith("translate(") ? "slides" : from.startsWith("scale(1.") ? "pops" : "comes"} ${words}`.trim());
    return { cancel() {}, finish() {}, effect: null } as unknown as Animation;
  } as unknown as typeof HTMLElement.prototype.animate;
  vi.stubGlobal("innerHeight", 5000);
  return seen;
}
/** Nobody pressed anything lately: the last thing was a letter typed. */
const stopWatching = () => { clearGhosts(); applyMotion("system"); vi.restoreAllMocks(); vi.unstubAllGlobals(); delete (HTMLElement.prototype as { animate?: unknown }).animate; };

describe("what moves", () => {
  afterEach(stopWatching);
  const save = async () => { await act(async () => { top().querySelector<HTMLElement>(".btn.primary")?.click(); }); await settle(); };
  it("a new fill-up comes, the figures it changes roll, and the rest of the rows push what is under them", async () => {
    await run("vehicles.vehicle.v1", { name: "Swift", currency: "INR" });
    for (let i = 0; i < 6; i++) await run("vehicles.fill.v1", { odometer: 20_000 + i * 450, amount: 30, cost: 3000, full: true, day: `2026-12-0${i + 1}` });
    await mount(); applyMotion("full"); const seen = watchMoves();
    await press("Show all 6"); expect(seen).toContainEqual(expect.stringMatching(/^comes 30 L.*20,000 km/)); expect(seen).toContainEqual(expect.stringMatching(/^slides Work done/));
    seen.length = 0; await press("Add fill-up"); await type("Odometer", "22750"); await type("Litres", "25"); await save();
    expect(seen).toContainEqual(expect.stringMatching(/^comes 25 L/)); expect(seen.filter((s) => s.startsWith("rolls")).length).toBeGreaterThan(0);
  });
  it("another vehicle settles as one, and nothing moves with motion off", async () => {
    await run("vehicles.vehicle.v1", { name: "Swift", currency: "INR" }); await run("vehicles.work.v1", { what: "Service" }); const { id } = await run("vehicles.vehicle.v1", { name: "Activa", currency: "INR" }); await run("vehicles.work.v1", { vehicle: id, what: "New tyres" });
    await mount(); applyMotion("full"); const seen = watchMoves(), here = shell.linkable.at(-1) as { title: string }, other = here.title === "Swift" ? "Activa" : "Swift";
    const choose = async (name: string) => { const s = field("Vehicle") as unknown as HTMLSelectElement; await act(async () => { s.value = [...s.options].find((o) => o.text === name)?.value ?? ""; s.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(); };
    await choose(other); expect(seen.filter((s) => s.includes("Runs out next"))).toHaveLength(1); expect(seen).toHaveLength(1);
    seen.length = 0; applyMotion("off"); await choose(here.title); expect(seen).toEqual([]);
  });
});
