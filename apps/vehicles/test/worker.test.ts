import { checkWidgetData } from "@mini/sdk";
import { type DateItem, findDatesProviders, parseDatesList } from "@mini/sdk/dates";
import { createTestHost } from "@mini/sdk/testing";
import { checkLauncherScreen, launcherCommandsOf, type LauncherItem } from "@mini/types/launcher";
import { checkActionPreview } from "@mini/types/actionPreview";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { ENTRIES_MAX } from "../src/core";
import worker, { type Actions, type Added } from "../src/worker";
import { misfit, type Schema } from "./schema";

const AGENT = { actor: { kind: "agent", runId: "r1", appId: "dev.mini.agent" }, task: "r1" } as never;
let host: ReturnType<typeof createTestHost>, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install(); });
afterEach(() => restore());

async function run<K extends keyof Actions>(action: K, input: Actions[K]["input"]): Promise<Actions[K]["output"]> {
  const out = await host.run<Actions[K]["output"]>(worker, action, input), schema = manifest.actions.find((a) => a.id === action)?.output;
  if (!/widget|launcher/.test(action)) expect(misfit(out, (schema ?? {}) as Schema), action).toBeNull();
  return out;
}
const undo = (c: Added) => run("vehicles.restore.v1", { id: String(c.undo?.input.id) });
const add = (name = "Swift", x: Actions["vehicles.vehicle.v1"]["input"] = {}) => run("vehicles.vehicle.v1", { name, currency: "INR", ...x });
const book = (vehicle?: string) => run("vehicles.get.v1", vehicle ? { vehicle } : {});

describe("the manifest", () => {
  it("describes exactly the actions the worker has, and its previews hold", () => {
    expect(manifest.actions.map((a) => a.id).sort()).toEqual(Object.keys((worker as { actions?: object }).actions ?? worker).filter((k) => k.startsWith("vehicles.")).sort());
    for (const a of manifest.actions) if ("preview" in a) expect(checkActionPreview(a.preview as never, a.input as never), a.id).toMatchObject({ ok: true });
    expect(launcherCommandsOf(manifest as never).map((c) => c.title)).toContain("Write down a fill-up");
    for (const w of manifest.widgets) expect(checkWidgetData(w.preview as never)).toBeNull();
  });
});

describe("vehicles", () => {
  it("adds one with what is usual, changes it and never converts a number", async () => {
    const { id } = await add();
    await run("vehicles.fill.v1", { odometer: 1000.5, amount: 35.125, cost: 3500.75 });
    expect((await book()).vehicle).toEqual({ id, name: "Swift", kind: "car", distance: "km", fuel: "l", currency: "INR" });
    const c = await run("vehicles.vehicle.v1", { id, distance: "mi", fuel: "gal" });
    expect((await book()).fills[0]).toMatchObject({ odometer: 1000.5, amount: 35.125, cost: 3500.75 });
    await undo(c);
    expect((await book()).vehicle.distance).toBe("km");
  });
  it("says what is wrong", async () => {
    await add();
    await expect(add("swift")).rejects.toThrow("There is already a vehicle called “swift”.");
    await expect(add(" ")).rejects.toThrow("Give it a name, like Swift or Activa.");
    await expect(add("X", { kind: "boat" })).rejects.toThrow("Say whether it is a car, a scooter or a bike.");
    await expect(add("X", { fuel: "coal" })).rejects.toThrow("Fuel is in l (litres)");
    await expect(add("X", { currency: "QQQ" })).rejects.toThrow("three letters");
    await expect(run("vehicles.vehicle.v1", { id: "car:gone", name: "x" })).rejects.toThrow("That is not here any more.");
  });
  it("takes a new one back only while nothing is written down about it", async () => {
    const added = await add();
    await run("vehicles.fill.v1", { odometer: 1000, amount: 30 });
    await expect(undo(added)).rejects.toThrow("Something is written down about this vehicle now.");
    await undo(await add("Activa"));
    expect((await run("vehicles.list.v1", {})).vehicles.map((v) => v.name)).toEqual(["Swift"]);
  });
  it("comes back whole after a delete, and lets go of all of it after 30 days", async () => {
    const { id } = await add();
    await run("vehicles.fill.v1", { odometer: 1000, amount: 30 });
    await run("vehicles.paper.v1", { what: "Insurance", until: "2027-03-18" });
    const gone = await run("vehicles.delete.v1", { id });
    expect(await run("vehicles.list.v1", {})).toMatchObject({ vehicles: [], coming: [] });
    await undo(gone);
    expect((await book()).fills).toHaveLength(1);
    await run("vehicles.delete.v1", { id });
    restore(); host.clock.advance(31 * 86_400_000); restore = host.clock.install();
    await add("Activa");
    expect([...host.kv.keys()].filter((k) => /^(fill|paper):/.test(k))).toEqual([]);
  });
});

it("keeps the fill-ups of a vehicle that was deleted again for 30 days from then on", async () => {
  const later = (days: number): void => { restore(); host.clock.advance(days * 86_400_000); restore = host.clock.install(); };
  const { id } = await add();
  await run("vehicles.fill.v1", { odometer: 1000, amount: 30 });
  // The page's Undo goes by the history.
  await run("vehicles.history.restore.v1", { undo: [(await run("vehicles.delete.v1", { id })).version ?? ""] });
  later(20);
  const { version } = await run("vehicles.delete.v1", { id });
  later(12);
  await add("Activa");
  await run("vehicles.history.restore.v1", { undo: [version ?? ""] });
  expect((await book("Swift")).fills).toHaveLength(1);
});

describe("fill-ups", () => {
  beforeEach(async () => { await add(); });
  it("needs three numbers, and works out the rest", async () => {
    await run("vehicles.fill.v1", { odometer: 1000, amount: 30, cost: 3000, day: "yesterday" });
    const c = await run("vehicles.fill.v1", { odometer: 1450, amount: 25, cost: 2600 });
    expect(c.text).toBe("Swift: 25 L, ₹2,600, at 1,450 km");
    expect(await book()).toMatchObject({ economy: 18, costPerDistance: 5.78, odometer: 1450, fills: [{ day: "2026-12-24", economy: 18, full: true }, { day: "2026-12-23" }] });
  });
  it("changes one, keeps what is left out, takes away what is named, and can be undone", async () => {
    const { id } = await run("vehicles.fill.v1", { odometer: 1000, amount: 30, cost: 3000 });
    const c = await run("vehicles.fill.v1", { id, amount: 31.5, full: false, without: ["cost"] });
    expect((await book()).fills).toMatchObject([{ id, odometer: 1000, amount: 31.5, full: false }]);
    expect((await book()).fills[0]).not.toHaveProperty("cost");
    await undo(c);
    expect((await book()).fills[0]).toMatchObject({ amount: 30, cost: 3000, full: true });
  });
  it("can be corrected after the vehicle's currency was changed to one with fewer decimals", async () => {
    const { id } = await run("vehicles.fill.v1", { odometer: 1000, amount: 30, cost: 12.55 }), w = await run("vehicles.work.v1", { what: "Wash", cost: 3.25 });
    await run("vehicles.vehicle.v1", { id: (await book()).vehicle.id, currency: "JPY" });
    await run("vehicles.fill.v1", { id, amount: 31 });
    await run("vehicles.work.v1", { id: w.id, what: "Wash and wax", cost: 3.25 });
    expect(await book()).toMatchObject({ fills: [{ amount: 31, cost: 12.55 }], works: [{ what: "Wash and wax", cost: 3.25 }] });
    await expect(run("vehicles.fill.v1", { id, cost: 12.5 })).rejects.toThrow("Give the cost as a number, like 1250.");
  });
  it("keeps an amount that was worked out without the noise of fractions", async () => {
    const c = await run("vehicles.fill.v1", { odometer: 1000.1 + 0.2, amount: 24 + 2 * 1.37 });
    expect(c.text).toBe("Swift: 26.74 L, at 1,000.3 km");
    expect((await book()).fills[0]).toMatchObject({ odometer: 1000.3, amount: 26.74 });
  });
  it("does not take back a change that was changed again", async () => {
    const { id } = await run("vehicles.fill.v1", { odometer: 1000, amount: 30 }), first = await run("vehicles.fill.v1", { id, amount: 31 });
    await run("vehicles.fill.v1", { id, amount: 32 });
    await expect(undo(first)).rejects.toThrow("This was changed again since, so it cannot be taken back.");
    expect((await book()).fills[0]?.amount).toBe(32);
  });
  it("an undone delete brings it back once", async () => {
    const { id } = await run("vehicles.fill.v1", { odometer: 1000, amount: 30 }), gone = await run("vehicles.delete.v1", { id });
    expect((await book()).fills).toEqual([]);
    await undo(gone);
    expect((await book()).fills).toHaveLength(1);
    await expect(undo(gone)).rejects.toThrow("That can no longer be brought back.");
  });
  it("says what is missing or cannot be", async () => {
    const bad: [Actions["vehicles.fill.v1"]["input"], string][] = [
      [{ amount: 3 }, "Give what the odometer shows, like 23410."], [{ odometer: 5 }, "Give how much went in, in litres, like 32.5."], [{ odometer: 5, amount: 0 }, "Give how much went in"], [{ odometer: -5, amount: 1 }, "Give the odometer as a number"],
      [{ odometer: 5, amount: 1, cost: 1.234 }, "Give the cost as a number, like 1250.50."], [{ odometer: 5, amount: 1, day: "2026-12-25" }, "That date is still to come."], [{ odometer: 5, amount: 1, day: "2026-02-30" }, "Give the date as year, month and day"], [{ id: "work:a:b", amount: 1 }, "That is not here any more."],
    ];
    for (const [input, words] of bad) await expect(run("vehicles.fill.v1", input), words).rejects.toThrow(words);
    await run("vehicles.fill.v1", { odometer: 1000, amount: 30, day: "yesterday" });
    await expect(run("vehicles.fill.v1", { odometer: 900, amount: 30 })).rejects.toThrow("The odometer already showed 1,000 km on 23 Dec.");
  });
  it("asks which vehicle when there are several, and takes a name", async () => {
    await add("Activa", { kind: "scooter" });
    await expect(run("vehicles.fill.v1", { odometer: 5, amount: 1 })).rejects.toThrow("Say which one: Swift, Activa.");
    await run("vehicles.fill.v1", { vehicle: "activa", odometer: 5, amount: 1 });
    expect([(await book("Swift")).fills.length, (await book("Activa")).fills.length]).toEqual([0, 1]);
  });
  it("says so when there is no more room", async () => {
    const { vehicle: { id } } = await book(), own = id.slice(4);
    for (let i = 0; i < ENTRIES_MAX; i++) host.kv.set(`fill:${own}:${i}`, { v: 1, id: `fill:${own}:${i}`, day: "2020-01-01", odometer: i, amount: 1, full: true, at: i });
    await expect(run("vehicles.fill.v1", { odometer: 5000, amount: 1 })).rejects.toThrow("There is room for 2000 fill-ups");
  });
});

describe("work and papers", () => {
  beforeEach(async () => { await add(); });
  it("keeps work with its cost and note", async () => {
    const { id } = await run("vehicles.work.v1", { what: " New  tyres ", odometer: 20000, cost: 18400, note: "Two at the front" });
    expect((await book()).works).toMatchObject([{ id, what: "New tyres", cost: 18400, note: "Two at the front", day: "2026-12-24" }]);
    await run("vehicles.work.v1", { id, without: ["note"] });
    expect((await book()).works[0]).not.toHaveProperty("note");
    await expect(run("vehicles.work.v1", {})).rejects.toThrow("Say what was done, like Service or Tyres.");
  });
  it("gives the days left, and the distance left from work or fill-ups", async () => {
    await run("vehicles.paper.v1", { what: "Next service", atOdometer: 30000 });
    expect((await book()).papers[0]?.text).toBe("at 30,000 km");
    await run("vehicles.work.v1", { what: "Service", odometer: 20000 });
    const c = await run("vehicles.paper.v1", { what: "Insurance", until: "2027-01-05" });
    expect(c.text).toBe("Swift: Insurance, 12 days left · 5 Jan");
    expect((await run("vehicles.list.v1", {})).coming.map((x) => `${x.what}: ${x.text}`)).toEqual(["Insurance: 12 days left · 5 Jan", "Next service: 10,000 km left · at 30,000 km"]);
    await expect(run("vehicles.paper.v1", { what: "Tax" })).rejects.toThrow("Give the last day, or what the odometer shows when it is due.");
  });
  it("renews with a new day", async () => {
    const { id } = await run("vehicles.paper.v1", { what: "Insurance", until: "2026-12-20" });
    expect((await book()).papers[0]?.state).toBe("over");
    await run("vehicles.paper.v1", { id, until: "2027-12-20" });
    expect((await book()).papers).toMatchObject([{ what: "Insurance", state: "later" }]);
  });
});

describe("the widget", () => {
  const widget = async () => { const w = await run("vehicles.widget.next.v1", {}); expect(checkWidgetData(w as never)).toBeNull(); return w as { kind: string; empty?: { text: string }; items?: { title: string; subtitle: string }[]; footer?: { text: string } }; };
  it("says what to do while there is nothing", async () => {
    expect((await widget()).empty?.text).toContain("Open Car and bike to add your car");
    await add();
    expect((await widget()).empty?.text).toContain("Nothing with a last day yet.");
  });
  it("shows what is next, with the vehicle's name once there are several", async () => {
    await add();
    await run("vehicles.paper.v1", { what: "Insurance", until: "2026-12-20" });
    expect((await widget()).items).toMatchObject([{ title: "Insurance", subtitle: "Overdue · 4 days ago · 20 Dec" }]);
    await add("Activa");
    for (let i = 1; i <= 9; i++) await run("vehicles.paper.v1", { vehicle: "Activa", what: `Paper ${i}`, until: `2027-0${i}-01` });
    const w = await widget();
    expect([w.items?.length, w.items?.[0]?.title, w.items?.[1]?.title, (w as { value?: number }).value]).toEqual([8, "Swift: Insurance", "Activa: Paper 1", 10]);
  });
});

it("writes the same down once when an assistant asks twice, and twice when a person does", async () => {
  await add();
  const asks = [["vehicles.fill.v1", { odometer: 1000, amount: 30, cost: 3000 }], ["vehicles.work.v1", { what: "Oil change", odometer: 1000 }], ["vehicles.paper.v1", { what: "Insurance", until: "2027-06-01" }]] as const;
  for (const [action, input] of asks) {
    const ask = (): Promise<unknown> => (worker[action] as (i: unknown, ctx: unknown) => Promise<unknown>)(input, host.ctxFor(AGENT)), first = await ask() as Added;
    expect(first).not.toHaveProperty("already");
    expect(await ask()).toEqual({ id: first.id, vehicle: first.vehicle, text: first.text, already: true, undo: null });
  }
  const { fills, works, papers } = await book();
  expect([fills, works, papers].map((l) => l.length)).toEqual([1, 1, 1]);
  await run("vehicles.work.v1", asks[1][1]);
  expect((await book()).works).toHaveLength(2);
});

describe("vehicles.linked.items.v1", () => {
  const PERSON = { kind: "app", appId: "dev.mini.platform" }, AGENT = { kind: "agent", appId: "dev.mini.agent" };
  const ask = (input: Actions["vehicles.linked.items.v1"]["input"], actor: object = PERSON) => host.run<Actions["vehicles.linked.items.v1"]["output"]>(worker, "vehicles.linked.items.v1", input, { actor: actor as never });
  it("names one by its key or by words, and leaves out one that was deleted", async () => {
    const { id } = await add();
    await add("Activa", { kind: "scooter" });
    const row = { key: `mine:${id}`, title: "Swift", kind: "Vehicle", detail: "Car" };
    expect(await ask({ keys: [`mine:${id}`, id, "mine:car:gone"] })).toEqual({ items: [row] });
    expect(await ask({ query: "swift" }, AGENT)).toEqual({ items: [row] });
    await run("vehicles.delete.v1", { id });
    expect(await ask({ keys: [`mine:${id}`] })).toEqual({ items: [] });
  });
  it("says for the preview what runs out next", async () => {
    const { id } = await add();
    await run("vehicles.paper.v1", { what: "Road tax", until: "2028-12-30" });
    const item = async () => (await ask({ keys: [`mine:${id}`] })).items[0];
    expect(await item()).toMatchObject({ facts: [{ label: "Runs out next", value: expect.stringMatching(/^Road tax: /) }] });
    expect(await item()).not.toHaveProperty("state");
    await run("vehicles.paper.v1", { what: "Insurance", until: "2026-12-30" });
    expect(await item()).toMatchObject({ state: { label: "Due soon", tone: "progress" }, facts: [{ value: expect.stringMatching(/^Insurance: 6 days left/) }] });
    host.clock.set(new Date(2027, 0, 2, 10));
    expect(await item()).toMatchObject({ state: { label: "Overdue", tone: "warn" } });
  });
  it("refuses another app", async () => { await expect(ask({ query: "swift" }, { kind: "app", appId: "dev.acme.spy" })).rejects.toMatchObject({ code: "forbidden" }); });
});

describe("vehicles.dates.list.v1", () => {
  const SCHEDULE = { actor: { kind: "app" as const, appId: "dev.mini.schedule" } };
  const dates = async (from: string, to: string, who: object = SCHEDULE) => { const out = await host.run<{ dates: DateItem[] }>(worker, "vehicles.dates.list.v1", { from, to }, who); expect(parseDatesList(out)).toEqual(out); return out.dates; };
  it("gives Schedule the last days of papers, what is late today, and none that goes by the odometer alone", async () => {
    const { id } = await add();
    await run("vehicles.paper.v1", { what: "Insurance", until: "2026-12-30" }); await run("vehicles.paper.v1", { what: "Pollution check", until: "2026-12-01" }); await run("vehicles.paper.v1", { what: "Oil", atOdometer: 20_000 });
    const open = { view: "main", params: { vehicle: id } }, seen = await dates("2026-12-20", "2027-01-10");
    expect(seen).toEqual([
      { id: expect.any(String), title: "Swift: Pollution check", day: "2026-12-24", detail: "Last day was 1 Dec", open }, { id: expect.any(String), title: "Swift: Insurance", day: "2026-12-30", detail: "Last day", open },
    ]);
    // Put right to another day, it is still the same date.
    await run("vehicles.paper.v1", { id: String(seen[1]?.id), until: "2027-01-05" });
    expect((await dates("2026-12-20", "2027-01-10"))[1]).toMatchObject({ id: seen[1]?.id, day: "2027-01-05" });
    expect(await dates("2026-11-20", "2026-12-10")).toEqual([]);
    await run("vehicles.delete.v1", { id });
    expect(await dates("2026-12-20", "2027-01-10")).toEqual([]);
  });
  it("is found by Schedule, and answers nobody else", async () => {
    expect(findDatesProviders(manifest.actions.map((a) => ({ ...a, appId: manifest.id, appName: manifest.name })))).toEqual([{ appId: "dev.mini.vehicles", appName: manifest.name, list: "vehicles.dates.list.v1" }]);
    expect(manifest.provides).toContainEqual({ id: "dates.items", version: "1.0.0" });
    for (const who of [{ actor: { kind: "app", appId: "dev.mini.notes" } }, { actor: { kind: "agent", appId: "dev.mini.agent", runId: "r1" } }, { ...SCHEDULE, task: "run_1" }]) await expect(dates("2026-12-01", "2026-12-31", who)).rejects.toThrow();
  });
});

describe("the command bar", () => {
  it("finds a vehicle and what runs out, and opens that vehicle", async () => {
    const find = async () => { const s = await run("vehicles.launcher.find.v1", { query: "ins" }); expect(checkLauncherScreen(s)).toBeNull(); return (s as { sections: { items: LauncherItem[] }[] }).sections.flatMap((x) => x.items); };
    expect(await find()).toEqual([]);
    const { id } = await add();
    await run("vehicles.paper.v1", { what: "Insurance", until: "2026-12-30" });
    await run("vehicles.paper.v1", { what: "Road tax", until: "2028-12-30" });
    const items = await find();
    expect(items.map((i) => i.title)).toEqual(["Swift", "Insurance", "Road tax"]);
    expect(items[0]?.subtitle).toMatch(/^Car · Insurance: /);
    expect(items[1]?.subtitle).toMatch(/^Swift · /);
    for (const i of items) expect(i.actions, i.title).toEqual([{ do: "open", title: "Open the vehicle", view: "main", params: { vehicle: id } }]);
  });
});

describe("what a vehicle cost over time", () => {
  it("answers for a year, for all of them, and for a year that is none", async () => {
    await add();
    await run("vehicles.fill.v1", { odometer: 1000, amount: 30, cost: 3000, day: "2025-12-30" }); await run("vehicles.fill.v1", { odometer: 1600, amount: 40, cost: 4000 }); await run("vehicles.work.v1", { what: "Service", cost: 5400.5 });
    const year = await run("vehicles.costs.v1", { year: 2026 });
    expect(year).toMatchObject({ year: 2026, years: [2026, 2025], total: 9400.5, fuel: 4000, work: 5400.5, withoutCost: 0, distance: 600, economy: 15, pricePerUnit: 100, parts: [{ when: "2026-12", fuel: 4000, work: 5400.5, entries: 2 }] });
    expect(year.answer).toMatch(/^Swift cost .*9,400\.50 in 2026: .* on fuel, .* on work\. It went 15 km\/L\.$/);
    expect((await run("vehicles.costs.v1", {})).parts.map((p) => p.when)).toEqual(["2025", "2026"]);
    await expect(run("vehicles.costs.v1", { year: 26 })).rejects.toMatchObject({ code: "invalid_input" });
  });
});
