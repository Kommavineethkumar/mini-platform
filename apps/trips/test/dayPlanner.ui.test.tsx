// @vitest-environment happy-dom
// The days in a row, today while the trip is on, dragging to another day, and the nights.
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
import { App } from "../src/App";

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
const has = (name: string) => buttons().some((b) => nameOf(b) === name);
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
/** Whether the box took the paste itself, and not the browser. */
const paste = async (label: string, words: string): Promise<boolean> => {
  const e = new Event("paste", { bubbles: true, cancelable: true });
  Object.assign(e, { clipboardData: { getData: () => words } });
  await act(async () => { field(label).dispatchEvent(e); });
  return e.defaultPrevented;
};
const key = async (el: Element | null, k: string, more: KeyboardEventInit = {}) => { await act(async () => { el?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await settle(20); };
const text = () => root.textContent?.replace(/\u00a0/g, " ").replaceAll(" · , ", " · ") ?? "";
const part = (title: string) => root.querySelector(`section[aria-label="${title}"]`)?.textContent?.replace(/\u00a0/g, " ").replaceAll(" · , ", " · ") ?? "";
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const save = async () => { await act(async () => { dialog()?.querySelector<HTMLElement>(".btn.primary")?.click(); }); await settle(20); };
const focused = () => nameOf(document.activeElement ?? root);
async function mount(params: Record<string, unknown> = {}) { shell.params = params; await act(async () => { render(<App />, root); }); await settle(20); }
async function tuscany(from = "2027-05-14", to = "2027-05-21") { return (await run("trips.add.v1", { name: "Tuscany", from, to, places: "Florence, Pisa" })).trip.id; }

beforeEach(() => {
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


const at = (h: number, m = 0) => host.clock.set(new Date(2027, 4, 15, h, m).getTime());
const chip = (day: string) => root.querySelector<HTMLElement>(`[data-chip="${day}"]`) as HTMLElement;
const row = (words: string) => [...root.querySelectorAll<HTMLElement>("li")].find((l) => l.querySelector(".mini-lr-title")?.textContent === words) as HTMLElement;
// The names as Preact listens for them where the document has no drag of its own, as here.
async function drag(type: string, el: Element) {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(e, { dataTransfer: { setData() {}, effectAllowed: "", dropEffect: "" } });
  await act(async () => { el.dispatchEvent(e); });
  await settle(20);
  return e.defaultPrevented;
}
const inTrip = (id: string) => run<TripOut>("trips.get.v1", { trip: id, bookings: true });

describe("the days in a row", () => {
  it("shows every day with what is on it, and goes to one that is pressed or reached with the arrows", async () => {
    const id = await tuscany("2027-05-14", "2027-05-17");
    await run("trips.plan.add.v1", { trip: id, text: "Uffizi", day: "2027-05-16", time: "09:00" });
    await mount({ trip: id });
    expect(["2027-05-14", "2027-05-16"].map((d) => chip(d).getAttribute("aria-label"))).toEqual(["Friday 14 May, day 1, nothing planned", "Sunday 16 May, day 3, 1 thing"]);
    expect(root.querySelectorAll('.tr-chip[tabindex="0"]')).toHaveLength(1);
    await act(async () => chip("2027-05-14").focus()); await key(chip("2027-05-14"), "ArrowRight"); await key(chip("2027-05-15"), "End");
    expect(document.activeElement).toBe(chip("2027-05-17"));
    await act(async () => chip("2027-05-16").click()); await settle(40);
    expect(document.activeElement?.closest("section")?.getAttribute("aria-label")).toBe("Sunday 16 May");
  });
  it("is not there for a trip of one day", async () => {
    await mount({ trip: await tuscany("2027-05-14", "2027-05-14") });
    expect(root.querySelector(".tr-strip")).toBeNull();
  });
  it("unfolds the days that are over when one of them is asked for", async () => {
    const id = await tuscany("2027-05-13", "2027-05-17"); at(9);
    await mount({ trip: id });
    const fold = () => button("2 earlier days").getAttribute("aria-expanded");
    expect(fold()).toBe("false");
    await act(async () => chip("2027-05-13").click()); await settle(40);
    expect(fold()).toBe("true"); expect(document.activeElement?.closest("section")?.getAttribute("aria-label")).toBe("Thursday 13 May");
    expect(chip("2027-05-15").getAttribute("aria-current")).toBe("date");
  });
});

describe("dragging", () => {
  it("moves a plan item to the day it is let go on, in the row or in the plan, and back with Undo", async () => {
    const id = await tuscany("2027-05-14", "2027-05-17");
    await run("trips.plan.add.v1", { trip: id, text: "Uffizi", day: "2027-05-14", time: "09:00" });
    await mount({ trip: id });
    const from = () => row("Uffizi").querySelector("[draggable]") as Element;
    await drag("DragStart", from());
    expect(await drag("DragOver", chip("2027-05-14"))).toBe(false);
    expect(await drag("DragOver", chip("2027-05-17"))).toBe(true);
    expect(chip("2027-05-17").hasAttribute("data-over")).toBe(true);
    await drag("Drop", chip("2027-05-17"));
    expect(part("Monday 17 May")).toContain("09:00Uffizi"); expect(text()).toContain("Moved to Mon 17 May: Uffizi");
    expect(root.querySelector("[data-dragging]")).toBeNull();
    await press("Undo");
    expect(part("Friday 14 May")).toContain("Uffizi");
    await drag("DragStart", from());
    await drag("Drop", root.querySelector('section[aria-label="Ideas"] h2') as Element);
    expect(part("Ideas")).toContain("Uffizi");
  });
  it("leaves a booking and what comes from elsewhere alone", async () => {
    const id = await tuscany();
    await run("trips.booking.add.v1", { trip: id, title: "Boat trip", type: "ticket", from: "2027-05-14" });
    await mount({ trip: id });
    expect(row("Boat trip").querySelector('[draggable="true"]')).toBeNull();
    expect(await drag("DragOver", chip("2027-05-17"))).toBe(false);
  });
});

describe("the nights", () => {
  it("stand under the days, and a night without a place gets one from there", async () => {
    const id = await tuscany("2027-05-14", "2027-05-17");
    await run("trips.booking.add.v1", { trip: id, title: "Hotel Giotto", type: "stay", from: "2027-05-14", to: "2027-05-16" });
    await mount({ trip: id });
    expect(has("2 nights at Hotel Giotto, from Friday 14 May")).toBe(true);
    await press("Add a place to stay: 1 night without a place to stay");
    expect(dialog()?.textContent).toContain("Check in");
    await type("Title", "Villa Rosa"); await save();
    expect(dialog()).toBeNull();
    expect((await inTrip(id)).nights?.map((n) => [n.title, n.nights])).toEqual([["Hotel Giotto", 2], ["Villa Rosa", 1]]);
    expect(has("Add a place to stay")).toBe(false);
    await press("1 night at Villa Rosa"); await settle(40);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Villa Rosa");
  });
});

describe("today, while the trip is on", () => {
  it("says what is on, what is next, where the person sleeps and how tomorrow starts, and goes along with the clock", async () => {
    const id = await tuscany();
    await run("trips.booking.add.v1", { trip: id, title: "Boat trip", type: "ticket", from: "2027-05-15", fromTime: "10:00", toTime: "12:00", code: "BT42", place: "Pier 3" });
    await run("trips.booking.add.v1", { trip: id, title: "Hotel Giotto", type: "stay", from: "2027-05-14", to: "2027-05-16", toTime: "11:00" });
    for (const [t, day] of [["13:00 Lunch", "2027-05-15"], ["Buy stamps", "2027-05-15"], ["11:30 Market", "2027-05-15"], ["09:30 Train to Pisa", "2027-05-16"]] as const) await run("trips.plan.add.v1", { trip: id, text: t, day });
    at(9, 30);
    await mount({ trip: id });
    const today = () => part("Today");
    expect(today()).toContain("Next, in 30 minutes"); expect(today()).toContain("Boat trip"); expect(today()).toContain("BT42"); expect(today()).toContain("Pier 3");
    expect(today()).toContain("Buy stamps"); expect(today()).toMatch(/Tonight.*Hotel Giotto · Check out tomorrow by 11:00/); expect(today()).toMatch(/Tomorrow.*09:30 Train to Pisa/);
    expect(row("Market").textContent).toContain("Overlaps with “Boat trip”");
    expect(row("Boat trip").dataset.now).toBe("over");
    at(10, 30); await act(async () => { for (const t of shell.ticks) t(); }); await settle();
    expect(today()).toContain("Now, until 12:00"); expect(today()).toMatch(/Then, at 11:30.*Market/);
    expect(row("Market").dataset.now).toBe("over");
    at(20); await act(async () => { for (const t of shell.ticks) t(); }); await settle();
    expect(row("Lunch").dataset.now).toBe("under"); expect(row("Lunch").hasAttribute("data-behind")).toBe(true);
  });
  it("offers a place for tonight, and is not there before the trip", async () => {
    const id = await tuscany();
    await run("trips.booking.add.v1", { trip: id, title: "Hotel Giotto", type: "stay", from: "2027-05-14", to: "2027-05-15" });
    await mount({ trip: id });
    expect(root.querySelector(".tr-today")).toBeNull();
    at(9); await act(async () => { for (const t of shell.ticks) t(); }); await settle(40);
    expect(part("Today")).toContain("No place to stay yet"); expect(part("Today")).toContain("Check out");
    await press("Add a stay");
    expect(dialog()?.textContent).toContain("Check in");
  });
});
