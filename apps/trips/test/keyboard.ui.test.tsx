// @vitest-environment happy-dom
// The keyboard alone: one Tab stop for each list, Enter saves from every box, and focus goes somewhere sensible when its control goes.
import { createTestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { fakeSchedule } from "./schedule";

type Listener = (v: unknown) => void;
const shell = vi.hoisted(() => ({
  call: (_action: string, _input: unknown): Promise<unknown> => Promise.resolve(),
  listeners: new Map<string, Set<Listener>>(), ticks: [] as (() => void)[], setTitle: vi.fn(), params: {} as Record<string, unknown>,
  settings: {} as Record<string, unknown>, cap: (_c: string, _op: string, _args: unknown): Promise<unknown> => Promise.resolve(), apps: [] as unknown, openView: vi.fn(),
}));
vi.mock("@mini/sdk", () => {
  const call = (action: string, input: unknown) => shell.call(action, input);
  const on = (name: string, fn: Listener) => { const set = shell.listeners.get(name) ?? new Set(); shell.listeners.set(name, set.add(fn)); return () => set.delete(fn); };
  return { mini: {
    app: { id: "dev.mini.trips" }, context: { workspace: "local:ws_1" }, view: { id: "main", slot: "pane" }, ui: { setTitle: shell.setTitle, openView: shell.openView }, typed: () => ({ call }), call, on,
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
const key = async (el: Element | null, k: string, more: KeyboardEventInit = {}) => { await act(async () => { el?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await settle(20); };
const text = () => root.textContent?.replace(/\u00a0/g, " ") ?? "";
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const focused = () => nameOf(document.activeElement ?? root);
async function mount(params: Record<string, unknown> = {}) { shell.params = params; await act(async () => { render(<App />, root); }); await settle(20); }
async function tuscany(from = "2027-05-14", to = "2027-05-21") { return (await run("trips.add.v1", { name: "Tuscany", from, to, places: "Florence, Pisa" })).trip.id; }

const boxes = () => vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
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
  boxes();
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.replaceChildren(); restore(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const stops = (q: string) => [...root.querySelectorAll<HTMLElement>(`${q} :is(button, input)`)].filter((b) => b.tabIndex === 0);

describe("the packing list", () => {
  it("is one stop for Tab in each group, and the arrow keys work among what is packed too", async () => {
    const id = await tuscany();
    await run("trips.packing.add.v1", { trip: id, items: ["Hat", "Socks", "Map"], group: "Clothes" });
    await run("trips.packing.tick.v1", { trip: id, all: true, packed: true });
    await run("trips.packing.add.v1", { trip: id, items: ["Kite"], group: "Clothes" });
    await mount({ trip: id, tab: "packing" });
    expect(stops(".tr-pack")).toHaveLength(2);
    await press("Left to pack first");
    const packed = [...root.querySelectorAll<HTMLElement>('section[aria-label="Already packed"] input')];
    expect(packed).toHaveLength(3);
    packed[0]?.focus();
    await key(packed[0] ?? root, "ArrowDown");
    expect(document.activeElement).toBe(packed[1]);
    expect(packed.map((b) => b.tabIndex)).toEqual([-1, 0, -1]);
  });
  it("goes back to Add a group when no group is made, and to the group when it is there already", async () => {
    const id = await tuscany();
    await run("trips.packing.add.v1", { trip: id, items: ["Hat"], group: "Clothes" });
    await mount({ trip: id, tab: "packing" });
    await press("Add a group");
    await key(field("Name of the group"), "Escape");
    expect(focused()).toBe("Add a group");
    await press("Add a group");
    await key(await type("Name of the group", "clothes"), "Enter");
    expect(focused()).toBe("Add to Clothes");
  });
  it("keeps the keyboard in the dialog when a list of one's own is deleted", async () => {
    const id = await tuscany();
    await run("trips.packing.add.v1", { trip: id, items: ["Hat"] });
    for (const name of ["Beach", "Snow"]) await run("trips.packing.save.v1", { trip: id, name });
    await mount({ trip: id, tab: "packing" });
    await press("More"); await press("Add from a list");
    await act(async () => { [...document.querySelectorAll<HTMLElement>("[role=radio]")].find((r) => nameOf(r) === "My lists")?.click(); });
    await settle(20);
    await press("Delete the list Beach");
    expect(focused()).toBe("Delete the list Snow");
  });
});

describe("Enter in the forms", () => {
  it.each([
    ["Edit trip", "Edit trip…", 'input[type="date"]'], ["Duplicate trip", "Duplicate trip…", 'input[type="date"]'],
  ])("saves from the date box of %s", async (_name, item, box) => {
    await mount({ trip: await tuscany() });
    await press("More"); await press(item);
    await key(document.querySelector(`[role=dialog] ${box}`), "Enter");
    expect(dialog()).toBeNull();
  });
  it("saves a booking from the box for its time", async () => {
    await mount({ trip: await tuscany(), tab: "bookings" });
    await press("Add booking");
    await type("Title", "Hotel Giotto");
    await key(dialog()?.querySelector('input[type="time"]') ?? null, "Enter");
    expect(dialog()).toBeNull();
    expect(text()).toContain("Hotel Giotto");
  });
  it("saves a plan item from its time, and a thing to pack from how many", async () => {
    const id = await tuscany();
    await run("trips.plan.add.v1", { trip: id, text: "Uffizi", day: "2027-05-15" });
    await run("trips.packing.add.v1", { trip: id, items: ["Hat"] });
    await mount({ trip: id });
    await press("Uffizi");
    await key(dialog()?.querySelector('input[type="time"]') ?? null, "Enter");
    expect(dialog()).toBeNull();
    await press("Packing");
    await press("More for Hat"); await press("Edit…");
    await key(dialog()?.querySelector('input[type="number"]') ?? null, "Enter");
    expect(dialog()).toBeNull();
  });
});

it("brings the focus to the box that something is wrong with", async () => {
  await mount(); await press("Add trip");
  // Asked from the last box, so the first thing missing is far from where the keyboard is.
  await act(async () => { field("Places (optional)").focus(); }); await key(field("Places (optional)"), "Enter");
  await settle(20);
  expect(text() + document.body.textContent).toContain("Give the trip a name"); expect(document.activeElement).toBe(field("Name"));
  await act(async () => { field("Places (optional)").focus(); }); await key(field("Places (optional)"), "Enter"); await settle(20);
  expect(document.activeElement).toBe(field("Name"));
  await type("Name", "Tuscany"); await key(field("Name"), "Enter"); await settle(20);
  expect(document.body.textContent).toContain("Give the first day");
  expect(document.activeElement?.closest("[aria-invalid=true]") ?? document.activeElement).not.toBe(field("Name")); expect(document.activeElement?.closest("[role=dialog]")).not.toBeNull();
  expect((document.activeElement?.getAttribute("aria-label") ?? "") + (document.activeElement?.parentElement?.closest("[aria-label]")?.getAttribute("aria-label") ?? "") + [...((document.activeElement as HTMLInputElement).labels ?? [])].map((l) => l.textContent).join()).toContain("First day");
});

it("shows Alt and the arrows beside the moves they make", async () => {
  const id = await tuscany();
  await run("trips.plan.add.v1", { trip: id, text: "Uffizi", day: "2027-05-15" });
  await mount({ trip: id });
  await press("More for Uffizi");
  expect([...document.querySelectorAll("[role=menuitem]")].map((m) => m.getAttribute("aria-keyshortcuts")).filter(Boolean)).toEqual(["Alt+ArrowDown", "Alt+ArrowUp"]);
});

it("keeps the keyboard in the list after a trip is deleted", async () => {
  const id = await tuscany();
  for (const name of ["Later one", "Later two"]) await run("trips.add.v1", { name, from: "2027-08-01", to: "2027-08-03" });
  const { trip } = await run("trips.add.v1", { name: "Later three", from: "2027-08-05", to: "2027-08-07" });
  await mount({ trip: trip.id });
  expect(id).not.toBe(trip.id);
  await press("More"); await press("Delete trip");
  for (const fn of shell.listeners.get("storage.changed") ?? []) fn({ appId: "dev.mini.trips", workspace: "local:ws_1" });
  await settle(200);
  expect(has("Later three")).toBe(false);
  expect(document.activeElement).not.toBe(document.body);
});

describe("moving something on the plan", () => {
  it("starts on the first day when the menu shows the days", async () => {
    const id = await tuscany("2027-05-14", "2027-05-17");
    await run("trips.plan.add.v1", { trip: id, text: "Lunch", day: "2027-05-14" });
    await mount({ trip: id });
    await press("More for Lunch");
    await press("Move to another day");
    expect(document.activeElement?.getAttribute("role")).toBe("menuitem");
    expect(focused()).toMatch(/15 May/);
  });
});
