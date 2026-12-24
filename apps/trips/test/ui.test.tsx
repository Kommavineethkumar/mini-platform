// @vitest-environment happy-dom
// The real view over the real worker, on the test host: what a person sees and presses.
import { createTestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

type Listener = (v: unknown) => void;
const shell = vi.hoisted(() => ({
  call: (_action: string, _input: unknown): Promise<unknown> => Promise.resolve(),
  listeners: new Map<string, Set<Listener>>(), ticks: [] as (() => void)[], setTitle: vi.fn(), params: {} as Record<string, unknown>,
}));
vi.mock("@mini/sdk", () => {
  const call = (action: string, input: unknown) => shell.call(action, input);
  const on = (name: string, fn: Listener) => { const set = shell.listeners.get(name) ?? new Set(); shell.listeners.set(name, set.add(fn)); return () => set.delete(fn); };
  return { mini: {
    app: { id: "dev.mini.trips" }, context: { workspace: "local:ws_1" }, ui: { setTitle: shell.setTitle }, typed: () => ({ call }), call, on,
    onViewParams: (fn: Listener) => { fn(shell.params); return on("params", fn); },
    activeInterval: (fn: () => void) => { shell.ticks.push(fn); return () => {}; },
  } };
});
import { App } from "../src/App";

let host: ReturnType<typeof createTestHost>, restore: () => void, root: HTMLElement, copied: string[];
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
const key = async (el: Element | null, k: string, more: KeyboardEventInit = {}) => { await act(async () => { el?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await settle(20); };
const text = () => root.textContent?.replace(/\u00a0/g, " ") ?? "";
const part = (title: string) => root.querySelector(`section[aria-label="${title}"]`)?.textContent?.replace(/\u00a0/g, " ") ?? "";
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const save = async () => { await act(async () => { dialog()?.querySelector<HTMLElement>(".btn.primary")?.click(); }); await settle(20); };
const focused = () => nameOf(document.activeElement ?? root);
async function mount(params: Record<string, unknown> = {}) { shell.params = params; await act(async () => { render(<App />, root); }); await settle(20); }
async function tuscany(from = "2027-05-14", to = "2027-05-21") { return (await run("trips.add.v1", { name: "Tuscany", from, to, places: "Florence, Pisa" })).trip.id; }

beforeEach(() => {
  host = createTestHost({ manifest, now: new Date(2027, 4, 5, 10) });
  restore = host.clock.install();
  shell.call = (action, input) => host.run(worker, action, input);
  shell.listeners.clear(); shell.ticks.length = 0; shell.setTitle.mockClear();
  copied = [];
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { copied.push(t); } } });
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.replaceChildren(); restore(); vi.unstubAllGlobals(); });

describe("the trips", () => {
  it("starts with one thing to do, and opens the trip that was added", async () => {
    await mount();
    expect(root.querySelectorAll(".btn.primary")).toHaveLength(1);
    await press("Add trip");
    await type("Name", "Tuscany");
    await key(field("Name"), "Enter");
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain("Give the first day");
    await type("First day", "2027-05-14");
    expect(field("Last day").value).toBe("2027-05-14");
    await type("Last day", "2027-05-16");
    await key(field("Name"), "Enter");
    expect(dialog()).toBeNull();
    expect(text()).toContain("In 9 days · 14 to 16 May");
    expect(focused()).toBe("Tuscany");
    expect(shell.setTitle).toHaveBeenLastCalledWith("Trips", "Tuscany: In 9 days");
    await press("Undo");
    expect(text()).toContain("Where to next?");
  });
  it("takes a trip without dates, from a starter", async () => {
    await mount();
    await press("Family visit");
    expect(field("Name").value).toBe("Family visit");
    await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="radio"]')].find((r) => r.textContent === "Not sure yet")?.click(); });
    await type("When, roughly", "Some time in May");
    await save();
    expect(text()).toContain("Some time in May");
    expect(text()).toContain("Add the dates to plan day by day.");
  });
  it("shows the next one large, and folds past ones away", async () => {
    const id = await tuscany();
    await run("trips.add.v1", { name: "Lisbon", from: "2027-08-01", to: "2027-08-03" });
    await run("trips.add.v1", { name: "Copenhagen", from: "2026-08-01", to: "2026-08-03" });
    await run("trips.plan.add.v1", { trip: id, text: "10:15 Flight to Pisa", day: "2027-05-14" });
    await mount();
    expect(part("Tuscany")).toContain("In 9 days");
    expect(part("Tuscany")).toContain("Fri 14 May, 10:15Flight to Pisa");
    expect(text()).toContain("Later");
    expect(button("Past trips (1)").getAttribute("aria-expanded")).toBe("false");
    await press("In 9 days");
    await press("All trips");
    expect(focused()).toContain("Tuscany");
  });
  it("deletes from the menu, and brings back from the toast and from the list of deleted ones", async () => {
    await tuscany();
    await mount();
    await press("In 9 days"); await press("More"); await press("Delete trip");
    expect(text()).toContain("Where to next?");
    await press("Undo");
    expect(part("Tuscany")).toContain("In 9 days");
    await press("In 9 days"); await press("More"); await press("Delete trip");
    await press("More"); await press("Deleted trips…"); await press("Bring back Tuscany");
    expect(part("Tuscany")).toContain("In 9 days");
  });
  it("follows changes made elsewhere, midnight, and a link to a trip", async () => {
    const id = await tuscany();
    await mount();
    await run("trips.update.v1", { trip: id, name: "Tuscany and Umbria" });
    await act(async () => send("storage.changed", { appId: "dev.mini.trips", workspace: "local:ws_1", key: `trip:${id}` })); await settle(80);
    expect(text()).toContain("Tuscany and Umbria");
    host.clock.set(new Date(2027, 4, 6, 0, 1));
    await act(async () => { for (const t of shell.ticks) t(); }); await settle(20);
    expect(text()).toContain("In 8 days");
    await act(async () => send("params", { trip: id, tab: "packing" })); await settle(20);
    expect(text()).toContain("Nothing on the packing list yet");
    await run("trips.delete.v1", { trip: id });
    await act(async () => send("visibility", true)); await settle(80);
    expect(text()).toContain("That trip is not there any more.");
    expect(text()).toContain("Where to next?");
  });
});

describe("when reading fails", () => {
  it("says so, and tries again", async () => {
    const id = await tuscany(), call = shell.call;
    shell.call = () => Promise.reject(new Error("Mini is starting. Try again in a moment."));
    await mount({ trip: id });
    expect(text()).toContain("Mini is starting.");
    await press("All trips");
    shell.call = call;
    await press("Try again");
    expect(part("Tuscany")).toContain("In 9 days");
  });
});

describe("the plan", () => {
  it("adds line after line under a day, by keyboard", async () => {
    await mount({ trip: await tuscany() });
    expect(text()).toContain("Press Add beside a day");
    await press("Add to Sat 15 May");
    await type("Add to Sat 15 May", "13:00 lunch"); await key(document.activeElement, "Enter");
    expect(document.activeElement?.tagName).toBe("INPUT");
    await type("Add to Sat 15 May", "9:30 train to Pisa"); await key(document.activeElement, "Enter");
    expect(part("Sat 15 May")).toMatch(/09:30Train to Pisa.*13:00Lunch/);
    await key(document.activeElement, "Escape");
    expect(focused()).toBe("Add to Sat 15 May");
    expect(document.querySelector("input")).toBeNull();
  });
  it("moves an item by menu, by keyboard and to Ideas, with a way back", async () => {
    const id = await tuscany();
    await run("trips.plan.add.v1", { trip: id, text: "Uffizi", day: "2027-05-15" });
    await mount({ trip: id });
    await press("More for Uffizi"); await press("Move to Sun 16 May");
    expect(part("Sun 16 May")).toContain("Uffizi");
    expect(focused()).toBe("Uffizi");
    await key(document.activeElement, "ArrowUp", { altKey: true });
    expect(part("Sat 15 May")).toContain("Uffizi");
    await press("More for Uffizi"); await press("Move to another day…"); await press("Fri 21 May");
    expect(part("Fri 21 May")).toContain("Uffizi");
    await press("More for Uffizi");
    expect(has("Move to Sat 22 May")).toBe(false);
    await press("Move to Ideas");
    expect(part("Ideas")).toContain("Uffizi");
    await press("Undo"); // the newest message is on top
    expect(part("Fri 21 May")).toContain("Uffizi");
  });
  it("edits in a form, and gives the keyboard to the next row after a delete", async () => {
    const id = await tuscany();
    for (const t of ["10:00 Uffizi", "12:00 Lunch"]) await run("trips.plan.add.v1", { trip: id, text: t, day: "2027-05-15" });
    await mount({ trip: id });
    await press("10:00Uffizi");
    await type("Note", "Door 1"); await type("Time", "11:00");
    await save();
    expect(part("Sat 15 May")).toContain("11:00UffiziDoor 1");
    await press("More for Uffizi"); await press("Delete");
    expect(part("Sat 15 May")).not.toContain("Uffizi");
    expect(focused()).toBe("More for Lunch");
  });
  it("opens at today while the trip is on, with the days before it folded", async () => {
    const id = await tuscany("2027-05-03", "2027-05-08");
    await run("trips.plan.add.v1", { trip: id, text: "Arrive", day: "2027-05-03" });
    await mount({ trip: id });
    expect(part("Wed 5 May")).toContain("Today");
    const fold = button("2 earlier days");
    expect(fold.getAttribute("aria-expanded")).toBe("false");
    expect(root.querySelector('section[aria-label="Mon 3 May"]')?.closest("[hidden]")).not.toBeNull();
  });
  it("keeps what falls outside new dates, and offers to move it", async () => {
    const id = await tuscany();
    await run("trips.plan.add.v1", { trip: id, text: "Lucca", day: "2027-05-20" });
    await mount({ trip: id });
    await press("More"); await press("Edit trip…");
    await type("Last day", "2027-05-17");
    await save();
    expect(part("Outside these dates")).toContain("Lucca20 May");
    expect(document.body.textContent).toContain("1 thing on the plan is now outside these dates.");
    await press("Move Lucca to another day"); await press("Mon 17 May");
    expect(part("Mon 17 May")).toContain("Lucca");
    expect(text()).not.toContain("Outside these dates");
  });
  it("copies the plan as text, with codes only when ticked", async () => {
    const id = await tuscany();
    await run("trips.booking.add.v1", { trip: id, type: "stay", title: "Hotel Giotto", from: "2027-05-14", fromTime: "15:00", code: "HX7K2P" });
    await mount({ trip: id });
    await press("More"); await press("Copy the plan…"); await press("Copy");
    expect(copied[0]).toContain("Fri 14 May\n15:00 Hotel Giotto (check in)");
    expect(copied[0]).not.toContain("HX7K2P");
    await press("More"); await press("Copy the plan…");
    await act(async () => field("Include booking codes").click());
    await press("Copy");
    expect(copied[1]).toContain("code HX7K2P");
  });
  it("duplicates the trip, a year on, and opens the copy", async () => {
    const id = await tuscany("2026-05-14", "2026-05-16");
    await run("trips.plan.add.v1", { trip: id, text: "Uffizi", day: "2026-05-15" });
    await mount({ trip: id });
    await press("More"); await press("Duplicate trip…");
    expect(field("First day").value).toBe("2027-05-14");
    await save();
    expect(text()).toContain("In 9 days · 14 to 16 May");
    expect(part("Sat 15 May")).toContain("Uffizi");
  });
});

describe("bookings", () => {
  it("adds one, guesses its kind from the title, copies its code and shows it on the plan", async () => {
    await mount({ trip: await tuscany(), tab: "bookings" });
    await press("Add booking");
    await type("Title", "Hotel Giotto");
    expect(field("Kind").value).toBe("stay");
    await type("Check in, day", "2027-05-14"); await type("Check in, time", "15:00"); await type("Check out, day", "2027-05-17"); await type("Booking code", "HX7K2P");
    await save();
    expect(text()).toContain("Fri 14 May, 15:00 to Mon 17 May");
    expect(text()).toContain("Times are local to each place.");
    await press("Copy the code of Hotel Giotto");
    expect(copied).toEqual(["HX7K2P"]);
    expect(button("Copy the code of Hotel Giotto").textContent).toBe("Copied");
    await act(async () => [...document.querySelectorAll<HTMLElement>('[role="tab"]')][0]?.click()); await settle(20);
    expect(part("Fri 14 May")).toContain("Booking · Check in · Code HX7K2P");
    expect(has("More for Hotel Giotto")).toBe(false);
    await press("15:00Hotel Giotto");
    expect(focused()).toBe("Hotel Giotto");
    expect(text()).toContain("Paste a booking");
  });
  it("fills the form from a pasted mail, says what was not found, and saves nothing by itself", async () => {
    await mount({ trip: await tuscany(), tab: "bookings" });
    await press("Paste a booking");
    await type("Text of the confirmation mail", "Your booking at Hotel Giotto is confirmed.\nCheck-in: 14 May from 15:00\nCheck-out: 17 May until 11:00");
    await press("Read the text");
    expect(field("Title").value).toBe("Hotel Giotto");
    expect(field("Check in, day").value).toBe("2027-05-14");
    expect(field("Booking code").value).toBe("");
    expect(dialog()?.textContent).toContain("Not found: the booking code.");
    expect(dialog()?.textContent).toContain("The text gives no year.");
    expect((await run<{ bookings: unknown[] }>("trips.get.v1", {})).bookings).toEqual([]);
    await press("Back to the text");
    expect(field("Text of the confirmation mail").value).toContain("Hotel Giotto");
    await press("Read the text");
    await save();
    expect(text()).toContain("Fri 14 May, 15:00 to Mon 17 May, 11:00");
  });
  it("deletes one with a way back", async () => {
    const id = await tuscany();
    await run("trips.booking.add.v1", { trip: id, title: "Museum", code: "M1" });
    await mount({ trip: id, tab: "bookings" });
    await press("More for Museum"); await press("Delete");
    expect(text()).toContain("What you need at the counter");
    await press("Undo");
    expect(text()).toContain("M1");
  });
});

describe("packing", () => {
  const box = (name: string) => [...root.querySelectorAll<HTMLLabelElement>("label.mini-check")].find((l) => l.textContent?.startsWith(name))?.querySelector("input") as HTMLInputElement;
  const tick = async (name: string) => { await act(async () => { box(name).focus(); box(name).click(); }); await settle(20); };
  it("makes a list from the questions, and takes it back", async () => {
    await mount({ trip: await tuscany(), tab: "packing" });
    await press("Make a list");
    expect(field("How many nights").value).toBe("7");
    await press("Beach");
    await press("Add 3");
    expect(text()).toMatch(/0 of 3\d packed/);
    expect(part("Clothes")).toContain("Underwear, × 8");
    expect(part("Clothes")).toContain("Swimwear");
    await press("Undo");
    expect(text()).toContain("Nothing on the packing list yet");
  });
  it("ticks, shows what is left first on request, and unticks all for the way home", async () => {
    const id = await tuscany();
    await run("trips.packing.add.v1", { trip: id, items: ["Hat", "Socks", "Map"], group: "Clothes" });
    await mount({ trip: id, tab: "packing" });
    await tick("Hat");
    expect(text()).toContain("1 of 3 packed");
    await press("Left to pack first");
    expect(part("Already packed")).toContain("Hat");
    await tick("Socks"); // keeps its place
    expect(part("Clothes")).toContain("Socks");
    expect(document.activeElement).toBe(box("Socks"));
    await tick("Map");
    expect(text()).toContain("All 3 packed");
    await press("Untick all");
    expect(text()).toContain("0 of 3 packed");
    await press("Undo");
    expect(text()).toContain("All 3 packed");
  });
  it("adds under a group, refuses what is there, and takes a group of one's own", async () => {
    await mount({ trip: await tuscany(), tab: "packing" });
    await press("Write my own");
    await type("Add to Clothes", "3 socks"); await key(document.activeElement, "Enter");
    expect(part("Clothes")).toContain("Socks, × 3");
    await type("Add to Clothes", "Socks"); await key(document.activeElement, "Enter");
    expect(part("Clothes")).toContain("“Socks” is on the list already.");
    expect(field("Add to Clothes").value).toBe("Socks");
    await press("Add a group");
    await type("Name of the group", "Snorkelling"); await key(document.activeElement, "Enter");
    await type("Add to Snorkelling", "Fins"); await key(document.activeElement, "Enter");
    expect(part("Snorkelling")).toContain("Fins");
  });
  it("keeps a list of one's own and starts the next trip from it", async () => {
    const id = await tuscany();
    await run("trips.packing.add.v1", { trip: id, items: ["Hat", "Kite"] });
    await run("trips.packing.tick.v1", { trip: id, item: "Hat" });
    const next = (await run("trips.add.v1", { name: "Lisbon", from: "2027-08-01", to: "2027-08-03" })).trip.id;
    await mount({ trip: id, tab: "packing" });
    await press("More"); await press("Save as my list…");
    await type("Name of the list", "Beach week"); await key(document.activeElement, "Enter");
    await act(async () => send("params", { trip: next, tab: "packing" })); await settle(20);
    await press("Make a list");
    await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="radio"]')].find((r) => r.textContent === "My lists")?.click(); });
    expect(dialog()?.textContent).toContain("Beach week2 things");
    await press("Add the list");
    expect(text()).toContain("0 of 2 packed");
  });
});

describe("calendar files", () => {
  const FILE = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:a@x\r\nDTSTART:20270515T093000\r\nSUMMARY:Flight TP 12 Lisbon to Pisa\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:b@x\r\nDTSTART;VALUE=DATE:20270516\r\nSUMMARY:Market\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
  const choose = async (content: string, name = "trip.ics") => {
    const input = document.querySelector<HTMLInputElement>("input[type=file]");
    Object.defineProperty(input, "files", { configurable: true, value: [new File([content], name)] });
    await act(async () => { input?.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle(20);
  };
  it("makes a trip from a file on the empty screen, opens it, and goes back to the list with Undo", async () => {
    await mount();
    await press("Import it");
    await choose(FILE);
    expect(dialog()?.textContent).toContain("1 booking and 1 thing on the plan to add.");
    await press("Add 2 things");
    expect(dialog()).toBeNull();
    expect(text()).toContain("Trip in May 2027");
    expect(text()).toContain("Flight TP 12 Lisbon to Pisa");
    await press("Undo");
    expect(text()).toContain("Where to next?");
    expect(document.body.textContent).toContain("Took back the trip “Trip in May 2027”.");
  });
  it("adds to the open trip, and takes it back later from the window", async () => {
    await mount({ trip: await tuscany() });
    await press("More"); await press("Import a calendar file");
    await choose("hello", "a.txt");
    expect(dialog()?.textContent).toContain("This is not a calendar file.");
    await choose(FILE);
    await press("Add 2 things");
    expect(text()).toContain("Market");
    await press("More"); await press("Import a calendar file"); await press("Take them back");
    expect(text()).not.toContain("Market");
  });
  it("exports with the codes left out until they are asked for", async () => {
    const trip = await tuscany();
    await run("trips.booking.add.v1", { trip, type: "stay", title: "Hotel", from: "2027-05-14", code: "HX7K2P" });
    await mount({ trip });
    await press("More"); await press("Export trip");
    expect(dialog()?.querySelector<HTMLInputElement>("input[type=checkbox]")?.checked).toBe(false);
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    await save();
    expect(click).toHaveBeenCalledOnce();
    click.mockRestore();
    expect(document.body.textContent).toContain("Exported Tuscany.ics");
  });
});
