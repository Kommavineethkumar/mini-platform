// @vitest-environment happy-dom
// What a screen reader is told in the view: headings in order with the days in full, facts without the drawn dots, counts with what
// they count, errors that belong to their field, and one short line for what is added. The real view over the real worker, as in
// ui.test.tsx.
import { createTestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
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
/** The name as it is read out: nothing that is hidden from a screen reader. */
const nameOf = (e: Element | null | undefined) => {
  const c = e?.cloneNode(true) as HTMLElement | undefined;
  for (const x of c?.querySelectorAll("[aria-hidden=true]") ?? []) x.remove();
  return (c?.getAttribute("aria-label") ?? c?.textContent ?? "").replace(/\s+/g, " ").trim();
};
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
const key = async (el: Element | null, k: string, more: KeyboardEventInit = {}) => { await act(async () => { el?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await settle(20); };
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const save = async () => { await act(async () => { dialog()?.querySelector<HTMLElement>(".btn.primary")?.click(); }); await settle(20); };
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
const said = () => [...document.querySelectorAll('[role="status"], p[aria-live]')].map(nameOf).filter(Boolean);
const headings = () => [...root.querySelectorAll("h1, h2, h3, [role=heading]")].map((h) => `${h.getAttribute("aria-level") ?? h.tagName.slice(1)} ${nameOf(h)}`);
const reason = (el: Element) => nameOf(document.getElementById(el.getAttribute("aria-describedby") ?? ""));

it("the page without trips has a first heading", async () => {
  await mount();
  expect(headings()).toEqual(["1 Where to next?"]);
});

it("the days are second headings, said in full, and what stands on them are lists", async () => {
  const id = await tuscany("2027-05-14", "2027-05-15");
  await run("trips.booking.add.v1", { trip: id, title: "Hotel Giotto", from: "2027-05-14", code: "HX7K2P" });
  await mount({ trip: id });
  expect(headings()).toEqual(["1 Tuscany", "2 Friday 14 May", "2 Saturday 15 May", "2 Ideas"]);
  expect(root.querySelector("ul")?.getAttribute("role")).toBe("list");
  expect(nameOf(root.querySelector("li button"))).toBe("Hotel GiottoBooking, Code HX7K2P");
  await press("Bookings");
  expect(headings()).toEqual(["1 Tuscany", "2 Still to book", "2 Hotel Giotto"]);
  expect(root.querySelector("ul")?.getAttribute("role")).toBe("list");
});

it("a thing on the plan with nothing more to say has no empty line under it", async () => {
  const id = await tuscany();
  await run("trips.plan.add.v1", { trip: id, text: "Uffizi", day: "2027-05-15" });
  await mount({ trip: id });
  expect(nameOf(root.querySelector("li button"))).toBe("Uffizi");
  expect(root.querySelector(".tr-lines")).toBeNull();
});

it("what is typed onto the plan or the list is said, and what is there already is an error of the line", async () => {
  const id = await tuscany();
  await run("trips.packing.add.v1", { trip: id, items: ["Hat"], group: "Clothes" });
  await mount({ trip: id, tab: "packing" });
  await press("Add to Clothes");
  await type("Add to Clothes", "3 socks"); await key(document.activeElement, "Enter");
  expect(said()).toContain("Added: 3 socks");
  await type("Add to Clothes", "hat"); await key(document.activeElement, "Enter");
  expect(field("Add to Clothes").getAttribute("aria-invalid")).toBe("true");
  expect(reason(field("Add to Clothes"))).toBe("“Hat” is on the list already.");
});

it("a packing list says how many of a thing without the ×, and its counts say what they count, whole", async () => {
  const id = await tuscany();
  await run("trips.packing.add.v1", { trip: id, items: ["Hat", "3 socks"], group: "Clothes" });
  await mount({ trip: id, tab: "packing" });
  const boxes = [...root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
  expect(boxes.map((b) => nameOf(b.labels?.[0]))).toEqual(["Hat", "Socks, 3"]);
  expect(nameOf(root.querySelector(".tr-part .tr-aside"))).toBe("0 of 2 packed");
  await act(async () => { boxes[0]?.click(); }); await settle(20);
  expect(said()).toEqual(["1 of 2 packed"]);
  expect(root.querySelector("[role=status] span")).toBeNull();
});

it("a trip without a name, or without its first day, is an error of that field", async () => {
  await mount();
  await press("Add trip");
  await save();
  expect(field("Name").getAttribute("aria-invalid")).toBe("true");
  expect(reason(field("Name"))).toBe("Give the trip a name, like “Tuscany”.");
  expect(field("First day").getAttribute("aria-invalid")).toBeNull();
  await type("Name", "Oslo");
  await save();
  expect(field("Name").getAttribute("aria-invalid")).toBeNull();
  expect(field("First day").getAttribute("aria-invalid")).toBe("true");
  expect(reason(field("First day"))).toBe("Give the first day, or pick “Not sure yet”.");
});
