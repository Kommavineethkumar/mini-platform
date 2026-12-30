// @vitest-environment happy-dom
// The journal of a trip, in the real view over the real worker: writing about a day, photos, and the page that is kept.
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
const shots = vi.hoisted(() => ({ days: {} as Record<string, string | null> }));
vi.mock("../src/photo", async (real) => ({ ...(await real<typeof import("../src/photo")>()), readShot: async (f: File) => (f.name.endsWith(".txt") ? null : { large: "data:image/jpeg;base64,/9j/AAAA", small: "data:image/jpeg;base64,/9j/BBBB", ratio: 1.5 }), takenOn: async (f: File) => shots.days[f.name] ?? null }));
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
const text = () => root.textContent?.replace(/\u00a0/g, " ").replaceAll(" · , ", " · ") ?? "";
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


const choose = async (label: string, names: string[]) => {
  const input = button(label).previousElementSibling as HTMLInputElement;
  Object.defineProperty(input, "files", { configurable: true, value: names.map((n) => new File(["x"], n, { type: "image/jpeg" })) });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(40);
};
const photos = (day: string) => root.querySelector(`section[aria-label="${day}"]`)?.querySelectorAll(".tr-mosaic button").length;

describe("the journal of a trip", () => {
  it("is not there before the trip begins", async () => {
    const id = await tuscany(); await mount({ trip: id });
    expect([...root.querySelectorAll('[role="tab"]')].map(nameOf)).toEqual(["Plan", "Bookings", "Packing"]);
  });
  it("keeps what is written about a day, and gives it back with Undo", async () => {
    const id = await tuscany("2027-05-03", "2027-05-08");
    await run("trips.plan.add.v1", { trip: id, text: "Uffizi, until 11:00", day: "2027-05-04" });
    await mount({ trip: id, tab: "journal" });
    expect(text()).toContain("Start the journal");
    expect([...root.querySelectorAll("section.tr-day")].map((s) => s.getAttribute("data-day"))).toEqual(["2027-05-05", "2027-05-04", "2027-05-03"]);
    await press("Write about Tuesday");
    expect(dialog()?.textContent).toContain("On the plan: Uffizi");
    await type("How was the day?", "Rain, then sun.\nWe walked."); await type("Best moment", "Gelato by the river"); await type("A name for the day", "Under one umbrella");
    await save();
    expect(dialog()).toBeNull();
    expect(text()).toContain("Under one umbrella"); expect(text()).toContain("1 of 3 days told");
    await press("Undo");
    expect(text()).not.toContain("Under one umbrella");
  });
  it("leaves alone what was written in another window, in a form that was open and with Undo", async () => {
    const id = await tuscany("2027-05-03", "2027-05-08"), page = () => host.kv.get(`journal:${id}/2027-05-04`);
    host.kv.set(`journal:${id}/2027-05-04`, { v: 1, day: "2027-05-04", text: "Rain.", photos: [] });
    await mount({ trip: id, tab: "journal" });
    await press("Edit Tuesday"); await type("Best moment", "Gelato");
    host.kv.set(`journal:${id}/2027-05-04`, { v: 1, day: "2027-05-04", text: "Rain, then sun.", photos: [] });
    await save();
    expect(page()).toMatchObject({ text: "Rain, then sun.", best: "Gelato" });
    host.kv.set(`journal:${id}/2027-05-04`, { v: 1, day: "2027-05-04", text: "Rain, then sun.", best: "Gelato by the river", photos: [] });
    await press("Undo");
    expect(page()).toMatchObject({ text: "Rain, then sun.", best: "Gelato by the river" });
  });
  it("puts each photo on the day it was taken, and says which it could not place", async () => {
    const id = await tuscany("2027-05-03", "2027-05-08"); await mount({ trip: id, tab: "journal" });
    shots.days = { "a.jpg": "2027-05-03", "b.jpg": "2027-05-04", "c.jpg": "2027-05-04", "old.jpg": "2020-01-01" };
    await choose("Add photos", ["a.jpg", "b.jpg", "c.jpg", "old.jpg"]);
    expect([photos("Monday 3 May"), photos("Tuesday 4 May"), photos("Wednesday 5 May")]).toEqual([1, 2, 0]);
    expect(text()).toContain("Added 3 photos to 2 days"); expect(text()).toContain("1 photo was not taken on a day of this trip");
    await press("Undo");
    expect(photos("Tuesday 4 May")).toBe(0);
  });
  it("shows a photo large, keeps its words, makes it the cover and takes it off", async () => {
    const id = await tuscany("2027-05-03", "2027-05-08"); await mount({ trip: id, tab: "journal" });
    await choose("Add photos to Monday", ["a.jpg", "b.jpg", "notes.txt"]);
    expect(text()).toContain("“notes.txt” cannot be opened here");
    await press("Open photo 1 of 2");
    await type("Words under this photo", "The tower");
    await key(dialog()?.querySelector(".tr-view") ?? null, "ArrowRight");
    expect(dialog()?.textContent).toContain("Photo 2 of 2");
    await press("More for this photo"); await press("Make it the cover");
    expect(text()).toContain("This photo is the cover now");
    await press("More for this photo"); await press("Remove photo");
    expect(field("Words under this photo").value).toBe("The tower");
    await press("Done");
    expect(photos("Monday 3 May")).toBe(1);
  });
  it("makes a page of a trip that is over, and goes back to the journal with Escape", async () => {
    const id = await tuscany("2027-04-10", "2027-04-12");
    await run("trips.booking.add.v1", { trip: id, type: "stay", title: "Hotel Giotto", from: "2027-04-10", to: "2027-04-12", code: "SECRET1" });
    await run("trips.plan.add.v1", { trip: id, text: "Climb the tower", day: "2027-04-11" });
    await mount({ trip: id, tab: "journal" });
    expect(text()).toContain("How was it?");
    await press("Write about Sunday"); await type("How was the day?", "All the steps."); await type("Best moment", "The view"); await save();
    await press("Open the trip’s page");
    expect(focused()).toBe("Tuscany");
    for (const s of ["10 to 12 April", "3days", "Best moments", "The view", "Where you slept", "Hotel Giotto", "2 nights", "All the steps.", "Climb the tower"]) expect(text()).toContain(s);
    expect(text()).not.toContain("SECRET1");
    await press("Say something about the whole trip"); await type("What do you want to remember?", "Go back in autumn"); await save();
    expect(text()).toContain("Go back in autumn");
    const made: Blob[] = [];
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: (b: Blob) => { made.push(b); return "blob:x"; }, revokeObjectURL: () => {} }));
    await press("Save as a file");
    expect(await made[0]?.text()).toContain("Go back in autumn");
    await key(document.body, "Escape");
    expect(root.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Journal");
  });
});
