// @vitest-environment happy-dom
// The tickets of a booking, in the real view over the real worker: adding one, showing it at the counter, and taking it back.
import { createTestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";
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
vi.mock("../src/photo", async (real) => ({ ...(await real<typeof import("../src/photo")>()), readShot: async (f: File) => (f.name.endsWith(".txt") ? null : { large: "data:image/jpeg;base64,/9j/AAAA", small: "data:image/jpeg;base64,/9j/BBBB", ratio: 0.5 }) }));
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
const press = async (name: string) => { const b = button(name); await act(async () => { b.focus(); b.click(); }); await settle(20); };
const key = async (el: Element | null, k: string, more: KeyboardEventInit = {}) => { await act(async () => { el?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await settle(20); };
const text = () => root.textContent?.replace(/\u00a0/g, " ").replaceAll(" · , ", " · ") ?? "";
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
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

// A browser's elements know these; Preact listens for "drop" only where they do.
for (const on of ["ondrop", "ondragover", "ondragleave"]) if (!(on in HTMLElement.prototype)) Object.defineProperty(HTMLElement.prototype, on, { configurable: true, writable: true, value: null });
const file = (name: string, type = "image/jpeg") => new File(["x"], name, { type });
const choose = async (...names: string[]) => {
  const input = [...document.querySelectorAll<HTMLInputElement>("input[data-tickets]")].at(-1) as HTMLInputElement;
  Object.defineProperty(input, "files", { configurable: true, value: names.map((n) => file(n)) });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(40);
};
const give = async (el: Element | null, kind: "drop" | "paste", ...files: File[]) => {
  const e = Object.assign(new Event(kind, { bubbles: true, cancelable: true }), { [kind === "drop" ? "dataTransfer" : "clipboardData"]: { files, types: ["Files"] } });
  await act(async () => { el?.dispatchEvent(e); }); await settle(40);
  return e;
};
const flight = async (trip: string, title = "Flight to Pisa", more: object = {}) => (await run<{ booking: { id: string } }>("trips.booking.add.v1", { trip, title, type: "flight", from: "2027-05-14", ...more })).booking.id;
const names = () => buttons().map(nameOf);
const card = (id: string) => document.querySelector<HTMLElement>(`li[data-id="${id}"]`);
const tickets = (trip: string, id: string) => (host.kv.get(`ticket:${trip}/${id}`) as { photos: unknown[] } | undefined)?.photos.length ?? 0;

describe("the tickets of a booking", () => {
  it("shows nothing of it until one is added, then opens it with one press", async () => {
    const id = await tuscany(), b = await flight(id); await mount({ trip: id, tab: "bookings" });
    expect(names().join()).not.toMatch(/ticket/i);
    await press("More for Flight to Pisa"); await press("Add a ticket…"); await choose("pass.png");
    expect(text()).toContain("Added a ticket to Flight to Pisa"); expect(text()).toContain("It stays here, also without a connection.");
    await press("Show the ticket of Flight to Pisa");
    expect(dialog()?.querySelector("img")?.getAttribute("src")).toBe("data:image/jpeg;base64,/9j/AAAA");
    expect(dialog()?.textContent).not.toContain("Only you see");
    await press("Done");
    expect(dialog()).toBeNull();
    // Nothing that reads trips is given it.
    expect(JSON.stringify(await run("trips.get.v1", { trip: id, bookings: true }))).not.toMatch(/9j|ticket:/);
    await press("Undo");
    expect(tickets(id, b)).toBe(0); expect(names().join()).not.toMatch(/Show the ticket/);
  });
  it("goes through several with the arrows, adds one there, and takes one off and back", async () => {
    const id = await tuscany(), b = await flight(id); await mount({ trip: id, tab: "bookings" });
    await press("More for Flight to Pisa"); await press("Add a ticket…"); await choose("a.png", "b.png");
    await press("Show 2 tickets of Flight to Pisa");
    expect(dialog()?.textContent).toContain("Ticket 1 of 2");
    await key(dialog()?.querySelector("figure") ?? null, "ArrowRight");
    expect(dialog()?.textContent).toContain("Ticket 2 of 2");
    await press("More for this ticket"); await press("Add another…"); await choose("c.png");
    expect(tickets(id, b)).toBe(3);
    await press("More for this ticket"); await press("Remove this ticket");
    expect(tickets(id, b)).toBe(2);
    await press("Undo");
    expect(tickets(id, b)).toBe(3);
  });
  it("closes with its last ticket", async () => {
    const id = await tuscany(); await flight(id); await mount({ trip: id, tab: "bookings" });
    await press("More for Flight to Pisa"); await press("Add a ticket…"); await choose("a.png");
    await press("Show the ticket"); await press("More for this ticket"); await press("Remove this ticket");
    expect(dialog()).toBeNull();
  });
  it("takes a dropped picture and a pasted one, and says what to do with a PDF or a file it cannot open", async () => {
    const id = await tuscany(), b = await flight(id), other = await flight(id, "Flight home"); await mount({ trip: id, tab: "bookings" });
    expect((await give(card(b)?.querySelector("h2") ?? null, "drop", file("a.png"))).defaultPrevented).toBe(true);
    expect([tickets(id, b), tickets(id, other)]).toEqual([1, 0]);
    card(other)?.focus();
    await give(card(other), "paste", file("b.png"));
    expect([tickets(id, b), tickets(id, other)]).toEqual([1, 1]);
    await give(card(b), "drop", file("pass.pdf", "application/pdf"));
    expect(text()).toContain("A PDF cannot be kept here. Open it, take a screenshot of the ticket and add that.");
    await give(card(b), "drop", file("notes.txt", "text/plain"));
    expect(text()).toContain("“notes.txt” cannot be opened here"); expect(tickets(id, b)).toBe(1);
  });
  it("keeps four of a booking, and says how many were left out", async () => {
    const id = await tuscany(), b = await flight(id); await mount({ trip: id, tab: "bookings" });
    await give(card(b), "drop", ...["a", "b", "c", "d", "e", "f"].map((n) => file(`${n}.png`)));
    expect(tickets(id, b)).toBe(4); expect(text()).toContain("2 pictures left out: a booking keeps up to 4");
    await press("More for Flight to Pisa");
    expect(names().join()).not.toMatch(/Add another ticket/);
    await give(card(b), "drop", file("g.png"));
    expect(text()).toContain("A booking keeps up to 4 pictures. Remove one first.");
  });
  it("goes with a deleted booking and comes back with its Undo", async () => {
    const id = await tuscany(), b = await flight(id); await mount({ trip: id, tab: "bookings" });
    await give(card(b), "drop", file("a.png"));
    await press("More for Flight to Pisa"); await press("Delete");
    expect(card(b)).toBeNull();
    await press("Undo");
    expect(names()).toContain("Show the ticket of Flight to Pisa");
  });
  it("is one press away on the day, over the plan", async () => {
    const id = await tuscany("2027-05-05", "2027-05-08"), b = await flight(id, "Flight to Pisa", { from: "2027-05-05", fromTime: "12:00" }); await mount({ trip: id, tab: "bookings" });
    await give(card(b), "drop", file("a.png"));
    await press("Plan");
    await press("Show the ticket of Flight to Pisa");
    expect(dialog()?.querySelector("img")).not.toBeNull();
  });
});
