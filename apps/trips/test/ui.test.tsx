// @vitest-environment happy-dom
// The real view over the real worker, on the test host: what a person sees and presses.
import { createTestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker, { type TripOut } from "../src/worker";
import costsManifest from "../../sharedcosts/manifest.json";
import { tripAsked } from "../../sharedcosts/src/trip";
import costsWorker from "../../sharedcosts/src/worker";
import { schedule } from "./neighbourApps";
import { fakeSchedule } from "./schedule";

type Listener = (v: unknown) => void;
const shell = vi.hoisted(() => ({
  handled: {} as Record<string, (input: unknown) => unknown>,
  call: (_action: string, _input: unknown): Promise<unknown> => Promise.resolve(),
  listeners: new Map<string, Set<Listener>>(), ticks: [] as (() => void)[], setTitle: vi.fn(), params: {} as Record<string, unknown>,
  sent: [] as unknown[], reply: { ok: true, status: "opened" } as unknown,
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
    intents: { send: async (o: unknown) => { shell.sent.push(o); return shell.reply; } },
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
  shell.sent.length = 0; shell.reply = { ok: true, status: "opened" };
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
  it("takes the days of the next trip from its name too, and leaves days chosen by hand alone", async () => {
    await tuscany(); await mount();
    await press("Add trip");
    await type("Name", "Lisbon 3 to 7 June");
    expect(dialog()?.textContent).toContain("Lisbon, 3 to 7 June, 4 nights");
    expect([field("First day").value, field("Last day").value]).toEqual(["2027-06-03", "2027-06-07"]);
    await key(field("Name"), "Enter");
    expect(dialog()).toBeNull(); expect(focused()).toBe("Lisbon"); expect(text()).toContain("3 to 7 June");
    await press("All trips"); await press("Add trip");
    await type("Name", "Rome 10 to 12 June"); await type("Last day", "2027-06-14");
    expect([field("Name").value, field("First day").value, field("Last day").value]).toEqual(["Rome", "2027-06-10", "2027-06-14"]);
    await type("Name", "Rome 1 to 2 July");
    expect(field("First day").value).toBe("2027-06-10");
    await type("Name", "Rome"); await type("First day", ""); await type("Last day", ""); await type("Name", "Rome 31 June");
    await key(field("Name"), "Enter");
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain("June has 30 days.");
  });
  it("makes a trip with its days and a packing list from one line", async () => {
    await mount();
    await type("Where to and when", "Lisbon 3 to 7 June");
    expect(text()).toContain("Lisbon, 3 to 7 June, 4 nights");
    await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="radio"]')].find((r) => r.textContent === "Warm")?.click(); });
    await act(async () => { field("Where to and when").form?.requestSubmit(); }); await settle(20);
    expect(focused()).toBe("Lisbon");
    expect(text()).toContain("In 4 weeks");
    expect(text()).toMatch(/Added: Lisbon.*With \d\d things to pack/);
    for (const day of ["Thu 3 Jun", "Mon 7 Jun"]) expect(text()).toContain(day);
    await press("Packing");
    expect(text()).toContain("Sun hat");
    await press("Undo");
    expect(text()).toContain("Where to next?");
  });
  it("starts from a line with days that can be typed over, and can leave the packing list out", async () => {
    await mount();
    await press("Weekend away");
    expect(field("Where to and when").value).toBe("Weekend away 14 to 16 May");
    await act(async () => { document.querySelector<HTMLElement>('.tr-first input[type="checkbox"]')?.click(); });
    await press("Make trip"); await settle(20);
    expect(text()).toContain("In 9 days · 14 to 16 May");
    await press("Packing");
    expect(text()).toContain("Nothing on the packing list yet");
  });
  it("has the line ready when Mini asks for the first step, and leaves trips alone", async () => {
    await mount({ startWith: "first" });
    expect(focused()).toBe("Where to and when");
    await tuscany(); await act(async () => { render(null, root); }); await mount({ startWith: "first" });
    expect(part("Tuscany")).toContain("In 9 days");
    expect(root.querySelector(".tr-first")).toBeNull(); expect(dialog()).toBeNull();
  });
  it("takes a trip without dates", async () => {
    await mount();
    await press("Add trip");
    await type("Name", "Family visit");
    await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="radio"]')].find((r) => r.textContent === "Not sure yet")?.click(); });
    await type("When, roughly", "Some time in May");
    await save();
    expect(text()).toContain("Some time in May");
    expect(text()).toContain("Add the dates to plan day by day.");
  });
  it("finds the list as it was left on the way back from a past trip", async () => {
    await tuscany();
    await run("trips.add.v1", { name: "Kyoto", from: "2025-04-01", to: "2025-04-09" });
    await mount();
    await press("Past trips (1)");
    const page = root.querySelector("main") as HTMLElement;
    page.scrollTop = 900;
    await press("Kyoto");
    expect(page.scrollTop).toBe(0);
    await press("All trips");
    expect([button("Past trips (1)").getAttribute("aria-expanded"), page.scrollTop, focused()]).toEqual(["true", 900, expect.stringMatching(/^Kyoto/)]);
    // The next page starts at its top, as each one does.
    await press("In 9 days"); await press("All trips");
    expect(button("Past trips (1)").getAttribute("aria-expanded")).toBe("true");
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
    await press("Add to Saturday 15 May");
    await type("Add to Saturday 15 May", "13:00 lunch"); await key(document.activeElement, "Enter");
    expect(document.activeElement?.tagName).toBe("INPUT");
    await type("Add to Saturday 15 May", "9:30 train to Pisa"); await key(document.activeElement, "Enter");
    expect(part("Saturday 15 May")).toMatch(/09:30Train to Pisa.*13:00Lunch/);
    await key(document.activeElement, "Escape");
    expect(focused()).toBe("Add to Saturday 15 May");
    expect(document.querySelector("input")).toBeNull();
  });
  it("moves an item by menu, by keyboard and to Ideas, with a way back", async () => {
    const id = await tuscany();
    await run("trips.plan.add.v1", { trip: id, text: "Uffizi", day: "2027-05-15" });
    await mount({ trip: id });
    await press("More for Uffizi"); await press("Move to Sun 16 May");
    expect(part("Sunday 16 May")).toContain("Uffizi");
    expect(focused()).toBe("Uffizi");
    await key(document.activeElement, "ArrowUp", { altKey: true });
    expect(part("Saturday 15 May")).toContain("Uffizi");
    await press("More for Uffizi"); await press("Move to another day…"); await press("Fri 21 May");
    expect(part("Friday 21 May")).toContain("Uffizi");
    await press("More for Uffizi");
    expect(has("Move to Sat 22 May")).toBe(false);
    await press("Move to Ideas");
    expect(part("Ideas")).toContain("Uffizi");
    await press("Undo"); // the newest message is on top
    expect(part("Friday 21 May")).toContain("Uffizi");
  });
  it("edits in a form, and gives the keyboard to the next row after a delete", async () => {
    const id = await tuscany();
    for (const t of ["10:00 Uffizi", "12:00 Lunch"]) await run("trips.plan.add.v1", { trip: id, text: t, day: "2027-05-15" });
    await mount({ trip: id });
    await press("10:00Uffizi");
    await type("Note", "Door 1"); await type("Time", "11:00");
    await save();
    expect(part("Saturday 15 May")).toContain("11:00UffiziDoor 1");
    await press("More for Uffizi"); await press("Delete");
    expect(part("Saturday 15 May")).not.toContain("Uffizi");
    expect(focused()).toBe("More for Lunch");
  });
  it("opens at today while the trip is on, with the days before it folded", async () => {
    const id = await tuscany("2027-05-03", "2027-05-08");
    await run("trips.plan.add.v1", { trip: id, text: "Arrive", day: "2027-05-03" });
    await mount({ trip: id });
    expect(part("Wednesday 5 May")).toContain("Today");
    const fold = button("2 earlier days");
    expect(fold.getAttribute("aria-expanded")).toBe("false");
    expect(root.querySelector('section[aria-label="Monday 3 May"]')?.closest("[hidden]")).not.toBeNull();
  });
  it("keeps what falls outside new dates, and offers to move it", async () => {
    const id = await tuscany();
    await run("trips.plan.add.v1", { trip: id, text: "Lucca", day: "2027-05-20" });
    await mount({ trip: id });
    await press("More"); await press("Edit trip…");
    await type("Last day", "2027-05-17");
    await save();
    expect(part("Outside these dates")).toContain("Lucca20 May");
    expect(document.body.textContent).toContain("Outside the new dates: 1 thing");
    await press("Move Lucca to another day"); await press("Mon 17 May");
    expect(part("Monday 17 May")).toContain("Lucca");
    expect(text()).not.toContain("Outside these dates");
  });
  it("takes the plan along when the whole trip moves, and says so first", async () => {
    const id = await tuscany();
    await run("trips.plan.add.v1", { trip: id, text: "10:15 Train", day: "2027-05-15" });
    await mount({ trip: id });
    await press("More"); await press("Edit trip…");
    expect(dialog()?.textContent).not.toContain("Move the plan along");
    await type("First day", "2027-05-28");
    expect(field("Last day").value).toBe("2027-06-04"); // as long as it was
    expect(dialog()?.textContent).toContain("1 thing on the plan goes 14 days later. Bookings keep their dates.");
    await save();
    expect(part("Saturday 29 May")).toContain("10:15Train");
    await press("Undo");
    expect(part("Saturday 15 May")).toContain("10:15Train");
    // One day more in front is not another trip: the plan stays, unless the person says so.
    await press("More"); await press("Edit trip…"); await type("First day", "2027-05-13");
    expect(dialog()?.querySelector<HTMLInputElement>("input[type=checkbox]")?.checked).toBe(false);
    await save();
    expect(part("Saturday 15 May")).toContain("10:15Train");
  });
  it("takes the days of what is to do before along with the trip, but not of what is done", async () => {
    const id = await tuscany(), due = async () => ((await run("trips.get.v1", { trip: id })) as unknown as TripOut).todo?.map((t) => `${t.text} ${t.day}`).sort();
    await run("trips.todo.add.v1", { trip: id, text: "Visa", day: "2027-05-10" });
    const { item } = (await run("trips.todo.add.v1", { trip: id, text: "Money", day: "2027-05-08" })) as unknown as { item: { id: string } };
    await run("trips.todo.update.v1", { trip: id, item: item.id, done: true });
    await mount({ trip: id });
    await press("More"); await press("Edit trip…"); await type("First day", "2027-05-28");
    expect(dialog()?.textContent).toContain("The day for 1 thing to do before goes 14 days later. Bookings keep their dates.");
    await save();
    expect(await due()).toEqual(["Money 2027-05-08", "Visa 2027-05-24"]);
    await press("Undo");
    expect(await due()).toEqual(["Money 2027-05-08", "Visa 2027-05-10"]);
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
    expect(part("Saturday 15 May")).toContain("Uffizi");
  });
});

describe("what is still to book", () => {
  it("is added with one line, booked from there with one undo, and says so on the trip", async () => {
    const id = await tuscany();
    await mount({ trip: id, tab: "bookings" });
    expect(part("Still to book")).toContain("so nothing is forgotten");
    await press("Add something to book");
    const line = await type("Add something to book", "Hotel in Pisa"); await key(line, "Enter");
    await type("Add something to book", "train to Rome"); await key(line, "Enter");
    expect(document.activeElement).toBe(line);
    expect(part("Still to book")).toContain("Train to Rome");
    // On a trip of one's own there is nobody else to do it.
    expect(text()).not.toMatch(/Nobody|will book it/);
    await press("I booked it: Hotel in Pisa");
    expect([field("Title").value, field("Kind").value]).toEqual(["Hotel in Pisa", "stay"]);
    await type("Booking code", "PISA9");
    await save();
    expect(part("Still to book")).not.toContain("Hotel in Pisa");
    expect(focused()).toContain("Hotel in Pisa");
    expect(text()).toContain("PISA9");
    await press("Undo");
    expect(part("Still to book")).toContain("Hotel in Pisa");
    expect(text()).not.toContain("PISA9");
    await press("More for Hotel in Pisa");
    expect(has("I’ll book it")).toBe(false);
    await press("Edit…");
    expect(dialog()?.textContent).toContain("Edit what to book");
    expect(dialog()?.textContent).not.toContain("Booking code");
    await type("Title", "Hotel in Lucca"); await save();
    expect(part("Still to book")).toContain("Hotel in Lucca");
    await press("More for Train to Rome"); await press("Delete");
    expect(part("Still to book")).not.toContain("Train to Rome");
    // The list of trips says how much is left, and leads there.
    await act(async () => { render(null, root); }); await mount();
    await press("Still to book");
    expect(part("Still to book")).toContain("Hotel in Lucca");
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
    expect(part("Friday 14 May")).toContain("Booking · Check in · Code HX7K2P");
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
  it("takes a flight over the date line that lands the day before it left, and nothing else that ends before it starts", async () => {
    const id = await tuscany(); await mount({ trip: id, tab: "bookings" });
    await press("Add booking"); await type("Title", "Flight to Honolulu");
    await type("Leaves, day", "2027-05-15"); await type("Leaves, time", "00:30"); await type("Arrives, day", "2027-05-14"); await type("Arrives, time", "12:40");
    await save();
    expect(dialog()).toBeNull();
    expect(text()).toContain("Sat 15 May, 00:30 to Fri 14 May, 12:40");
    await press("Add booking"); await type("Title", "Hotel Giotto");
    await type("Check in, day", "2027-05-15"); await type("Check out, day", "2027-05-14"); await save();
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain("It ends before it starts");
  });
  it("asks before Escape throws away a form that was filled in", async () => {
    const id = await tuscany();
    await mount({ trip: id, tab: "bookings" });
    await press("Add booking"); await key(field("Title"), "Escape");
    expect(dialog()).toBeNull();
    await press("Add booking"); await type("Title", "Hotel Giotto"); await key(field("Title"), "Escape");
    expect(text()).toContain("What you typed here will be lost.");
    await press("Keep editing");
    expect(field("Title").value).toBe("Hotel Giotto");
    await key(field("Title"), "Escape"); await press("Discard"); await settle(40);
    expect(dialog()).toBeNull();
    expect(focused()).toBe("Add booking");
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
    expect(part("Clothes")).toContain("Underwear, 8× 8");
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
    expect(part("Clothes")).toContain("Socks, 3× 3");
    await type("Add to Clothes", "Socks"); await key(document.activeElement, "Enter");
    expect(part("Clothes")).toContain("“Socks” is on the list already.");
    expect(field("Add to Clothes").value).toBe("Socks");
    await press("Add a group");
    await type("Name of the group", "Snorkelling"); await key(document.activeElement, "Enter");
    await type("Add to Snorkelling", "Fins"); await key(document.activeElement, "Enter");
    expect(part("Snorkelling")).toContain("Fins");
  });
  it("adds each line of a pasted list as a thing of its own, and keeps what is there already in the box", async () => {
    await mount({ trip: await tuscany(), tab: "packing" });
    await press("Write my own");
    await type("Add to Clothes", "3 socks"); await key(document.activeElement, "Enter");
    await paste("Add to Clothes", "- Hat\n\n2. socks\r\n[ ] 2 power banks");
    const box = field("Add to Clothes, one on each line");
    expect(box.tagName).toBe("TEXTAREA"); expect(document.activeElement).toBe(box); expect(box.value).toBe("- Hat\n2. socks\n[ ] 2 power banks");
    await press("Add 3");
    expect(part("Clothes")).toContain("Hat"); expect(part("Clothes")).toContain("Power banks, 2× 2");
    expect(part("Clothes")).toContain("“Socks” is on the list already.");
    expect(field("Add to Clothes").value).toBe("socks"); expect(document.activeElement).toBe(field("Add to Clothes"));
  });
  it("pastes a list of ideas, times and all, and one line as ever", async () => {
    await mount({ trip: await tuscany() });
    await press("Add an idea");
    expect(await paste("Add an idea", "Boboli gardens")).toBe(false);
    await paste("Add an idea", "• Uffizi\n• 20:00 dinner by the river");
    await key(document.activeElement, "Enter", { ctrlKey: true });
    expect(part("Ideas")).toMatch(/Uffizi.*20:00Dinner by the river/s);
    await paste("Add an idea", Array.from({ length: 61 }, (_, i) => `Idea ${i}`).join("\n"));
    expect(part("Ideas")).toContain("That is 61 lines. Paste at most 60 at a time.");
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
  it("shows a file brought in from Mini in the same window, adds nothing by itself, and is turned away while a window is open", async () => {
    await mount();
    const bring = async (id: string): Promise<unknown> => { let said: unknown; await act(async () => { said = shell.handled["file.bring"]?.({ id, file: new File([FILE], "trip.ics") }); }); await settle(20); return said; };
    expect(await bring("1")).toEqual({ taken: true });
    const shown = (document.querySelector('[role="dialog"]')?.textContent ?? "").replace(/\s+/g, " ");
    expect(shown).toContain("1 booking and 1 thing on the plan to add.");
    expect(await bring("2")).toEqual({ taken: false, why: "Finish or close what is open in Trips first." });
  });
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
    await settle(120);
    expect(document.body.textContent).not.toContain("not there any more");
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
    expect([...document.querySelectorAll(".mini-toast button")].map((b) => b.textContent)).not.toContain("Undo");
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

describe("the morning reminder", () => {
  it("is turned on from the trips' own menu", async () => {
    await tuscany();
    await mount();
    await press("More"); await press("Remind me in the morning");
    await type("Time", ""); await save();
    const time = document.querySelector('[role="dialog"] input[type="time"]');
    expect([time?.getAttribute("aria-invalid"), document.getElementById(time?.getAttribute("aria-describedby") ?? "")?.textContent]).toEqual(["true", "Give a time, like 09:00."]);
    await type("Time", "07:30"); await save();
    expect(plan.entries.get("morning")?.spec.at).toBe("07:30");
    expect(shell.settings).toEqual({ remind: true, remindAt: "07:30" });
  });
});

describe("Schedule", () => {
  const asked: unknown[] = [];
  const answer = (output: unknown) => { const own = shell.call; asked.length = 0; shell.apps = [{ id: "dev.mini.schedule" }]; shell.call = async (action, input) => { if (!action.startsWith("schedule.")) return own(action, input); if (action === "schedule.event.create.v1") asked.push(input); return output; }; };
  let id = "";
  beforeEach(async () => { id = await tuscany(); await run("trips.plan.add.v1", { trip: id, text: "09:30 Uffizi", day: "2027-05-15" }); await run("trips.plan.add.v1", { trip: id, text: "Dinner", day: "2027-05-15" }); });
  it("is not spoken of when it is not here", async () => {
    await mount({ trip: id }); await press("More for Uffizi");
    expect(has("Add to Schedule")).toBe(false);
  });
  it("takes a plan item that has a time, by this computer's time, and says so", async () => {
    answer({ created: true, id: "e9" });
    await mount({ trip: id });
    await press("More for Dinner"); expect(has("Add to Schedule")).toBe(false);
    await key(document.activeElement, "Escape");
    await press("More for Uffizi"); await press("Add to Schedule");
    expect(dialog()?.textContent).toContain("Sat 15 May, 09:30, for 1 hour");
    expect(dialog()?.textContent).toContain("Schedule goes by this computer's time.");
    await save();
    expect(asked).toEqual([{ title: "Uffizi", date: "2027-05-15", time: "09:30", minutes: 60 }]);
    expect(text()).toContain("Added to Schedule: Uffizi");
    await press("Show"); expect(shell.openView).toHaveBeenLastCalledWith({ app: "dev.mini.schedule", view: "main", params: { eventId: "e9", day: "2027-05-15" } });
    expect(text()).not.toContain("Added to Schedule: Uffizi");
  });
  it("takes a booking without its code, and says why when it could not", async () => {
    await run("trips.booking.add.v1", { trip: id, type: "train", title: "Train to Florence", from: "2027-05-14", fromTime: "10:15", toTime: "12:40", code: "HX7K2P" });
    answer({ created: false, message: "That is already on your schedule." });
    await mount({ trip: id, tab: "bookings" });
    await press("More for Train to Florence"); await press("Add to Schedule"); await save();
    expect(asked).toEqual([{ title: "Train to Florence", date: "2027-05-14", time: "10:15", minutes: 145 }]);
    expect(dialog()?.textContent).toContain("That is already on your schedule.");
  });
  it("says why in Schedule's own words when it does not take the days, as for a trip more than a year ahead", async () => {
    const calendar = schedule(), own = shell.call;
    let refuse = (): unknown => ({ created: false, message: "Pick a day within the next year." });
    shell.apps = [{ id: "dev.mini.schedule" }];
    shell.call = async (action, input) => (action === "schedule.event.create.v1" ? refuse() : Object.hasOwn(calendar.actions, action) ? calendar.actions[action as keyof typeof calendar.actions](input) : own(action, input));
    await mount({ trip: id }); await press("More"); await press("Add to Schedule");
    expect(text()).toContain("Its days could not be put on your Schedule. It says: Pick a day within the next year.");
    refuse = () => { throw Object.assign(new Error("Pick a day within the next year."), { code: "invalid_input" }); };
    await press("More"); await press("Add to Schedule");
    expect(text()).toContain("It says: Pick a day within the next year.");
    // Any other failure is not Schedule's word on the trip.
    refuse = () => { throw Object.assign(new Error("worker crashed at line 3"), { code: "worker_error" }); };
    await press("More"); await press("Add to Schedule");
    expect(text()).toContain("Its days could not be put on your Schedule."); expect(text()).not.toContain("line 3");
  });
  it("puts the whole trip there from the menu, says when its days are other ones, and takes it off", async () => {
    const calendar = schedule(), own = shell.call;
    shell.apps = [{ id: "dev.mini.schedule" }];
    shell.call = async (action, input) => (Object.hasOwn(calendar.actions, action) ? calendar.actions[action as keyof typeof calendar.actions](input) : own(action, input));
    await mount({ trip: id }); await press("More"); await press("Add to Schedule");
    expect([calendar.days, text()]).toEqual([["Tuscany 2027-05-14..2027-05-21"], expect.stringContaining("On your Schedule")]);
    await press("Show"); expect(shell.openView).toHaveBeenLastCalledWith({ app: "dev.mini.schedule", view: "main", params: { eventId: "e1", day: "2027-05-14" } });
    // The dates change somewhere that does not reach Schedule, as a teammate's change would.
    await run("trips.update.v1", { trip: id, to: "2027-05-23" }); await act(async () => send("visibility", true)); await settle(80);
    await press("More"); await press("Update on Schedule");
    expect(calendar.days).toEqual(["Tuscany 2027-05-14..2027-05-23"]);
    await press("More"); await press("Take off Schedule");
    expect(calendar.days).toEqual([]);
    await press("More"); expect(has("Add to Schedule")).toBe(true);
  });
});

describe("Shared costs", () => {
  // The other app as its own worker answers, so that what is sent and read here fits it.
  let costs: ReturnType<typeof createTestHost>, id = "";
  const theirs = <T = { group: { id: string } }>(action: string, input: unknown) => costs.run<T>(costsWorker, `sharedcosts.${action}.v1`, input);
  const asked = () => { const { params, ...to } = shell.openView.mock.lastCall?.[0] ?? {}; expect(to).toEqual({ app: "dev.mini.sharedcosts", view: "main" }); return params; };
  beforeEach(async () => {
    costs = createTestHost({ manifest: costsManifest, now: new Date(2027, 4, 5, 10) });
    const own = shell.call;
    shell.call = (action, input) => (action.startsWith("sharedcosts.") ? costs.run(costsWorker, action, input) : own(action, input));
    shell.apps = [{ id: "dev.mini.sharedcosts" }];
    id = await tuscany();
  });
  it("is not spoken of when it is not here, and the plan stands in for the tab", async () => {
    shell.apps = [{ id: "dev.mini.sharedcosts", enabled: false }];
    await run("trips.booking.add.v1", { trip: id, type: "stay", title: "Hotel Giotto" });
    await mount({ trip: id, tab: "costs" });
    expect(has("Costs")).toBe(false);
    expect(text()).toContain("Fri 14 May");
    await press("Bookings"); await press("More for Hotel Giotto");
    expect(has("Add its cost")).toBe(false);
  });
  it("starts the trip's group there, and shows what it holds from then on", async () => {
    await mount({ trip: id, tab: "costs" });
    expect(text()).toContain("Split what this trip costs");
    await press("Start the costs");
    expect(tripAsked(asked())).toEqual({ id, name: "Tuscany", people: [] });
    const { group } = await theirs("group.add", { name: "Tuscany", people: ["Asha"], currency: "EUR", trip: id });
    await theirs("group.add", { name: "Flat", people: ["Ben"], currency: "EUR" });
    await theirs("cost.add", { group: group.id, what: "Dinner", amount: "80", date: "2027-05-04" });
    await theirs("cost.add", { group: "Flat", what: "Rent", amount: "900" });
    await act(async () => { window.dispatchEvent(new Event("focus")); }); await settle(20);
    expect(text()).toContain("€80");
    expect(text()).toContain("1 cost");
    expect(text()).toContain("You get back €40");
    expect(text()).toContain("Only you see these costs");
    expect(part("Latest")).toContain("Dinner");
    expect(root.querySelector('section[aria-label="Latest"] h2')).not.toBeNull();
    expect(text()).not.toMatch(/Rent|€900/);
    expect(root.querySelector(".tr-budget")).toBeNull();
    await theirs("group.update", { group: group.id, budget: 200 });
    await act(async () => { window.dispatchEvent(new Event("focus")); }); await settle(20);
    expect(text()).toContain("€80 of the €200 budget spent, €120 left");
    await press("Add a cost"); expect(tripAsked(asked())?.cost).toEqual({ what: "" });
    await press("Open in Shared costs"); expect(asked()).toEqual({ group: group.id });
  });
  it("calls the phone number of a booking with one press, and only shows what is not clearly one number", async () => {
    await run("trips.booking.add.v1", { trip: id, type: "stay", title: "Hotel Giotto", from: "2027-05-14", phone: "+39 055 123 4567" });
    await run("trips.booking.add.v1", { trip: id, type: "other", title: "Table for two", from: "2027-05-15", phone: "Ask at the desk, ext. 12" });
    await mount({ trip: id, tab: "bookings" });
    const links = [...root.querySelectorAll<HTMLAnchorElement>('a[href^="tel:"]')];
    expect(links.map((a) => [a.getAttribute("href"), nameOf(a), a.textContent, a.target])).toEqual([["tel:+390551234567", "Call Hotel Giotto, +39 055 123 4567", "+39 055 123 4567", "_blank"]]);
    expect(has("Copy the phone number of Hotel Giotto")).toBe(true); expect(text()).toContain("Ask at the desk, ext. 12");
  });
  it("sends what a booking was for and its day, and nothing else of it", async () => {
    await run("trips.booking.add.v1", { trip: id, type: "stay", title: "Hotel Giotto", from: "2027-05-14", code: "HX7K2P", phone: "+39 055 1", place: "Via Roma 6", note: "Ask for Luca" });
    await run("trips.booking.add.v1", { trip: id, type: "flight", title: "Flight to Pisa", from: "2027-05-01" });
    await mount({ trip: id, tab: "bookings" });
    // Its day is still to come: what was paid was paid before it.
    await press("More for Hotel Giotto"); await press("Add its cost");
    expect(asked()).toEqual({ forTrip: { id, name: "Tuscany", people: [], cost: { what: "Hotel Giotto" } } });
    await press("More for Flight to Pisa"); await press("Add its cost");
    expect(tripAsked(asked())?.cost).toEqual({ what: "Flight to Pisa", date: "2027-05-01" });
  });
  it("says when the costs could not be read, and reads them again", async () => {
    const call = shell.call;
    shell.call = (action, input) => (action.startsWith("sharedcosts.") ? Promise.reject(new Error("Shared costs did not answer.")) : call(action, input));
    await mount({ trip: id, tab: "costs" });
    expect(text()).toContain("The costs could not be read");
    expect(text()).toContain("Shared costs did not answer.");
    shell.call = call;
    await press("Try again");
    expect(text()).toContain("Split what this trip costs");
  });
});

describe("text from another app", () => {
  const picked = (label: string) => (field(label) as unknown as HTMLSelectElement).selectedOptions[0]?.textContent;
  const MAIL = "Your booking at Hotel Giotto is confirmed.\nCheck-in: 14 May 2027, 15:00\nCheck-out: 17 May 2027, 11:00\nBooking reference: HX7K2P";
  const hand = async (data: unknown, intent = "share.text") => { await act(async () => { send("intent", { intent, data, from: "dev.mini.notes" }); }); await settle(20); };
  it("waits in Paste a booking for the next trip, which can be changed, and is saved only by the person", async () => {
    await tuscany();
    const { trip } = await run("trips.add.v1", { name: "Lisbon", from: "2027-08-01", to: "2027-08-03" });
    await mount(); await hand({ text: MAIL });
    expect(picked("Trip")).toBe("Tuscany, 14 to 21 May");
    expect(field("Text of the confirmation mail").value).toBe(MAIL);
    await type("Trip", trip.id);
    await press("Read the text");
    expect(field("Booking code").value).toBe("HX7K2P");
    expect((await run<{ bookings: unknown[] }>("trips.get.v1", { trip: trip.id })).bookings).toEqual([]);
    await save();
    expect(dialog()).toBeNull();
    expect(text()).toContain("Hotel Giotto");
    expect(text()).toContain("Added to Lisbon: Hotel Giotto");
    expect(shell.openView).toHaveBeenLastCalledWith({ view: "main", slot: "pane", params: { trip: trip.id, tab: "bookings" } });
  });
  it("asks for the trip first when none is coming up", async () => {
    await mount(); await hand({ text: MAIL });
    expect(dialog()?.textContent).toContain("Add the one this text is for");
    await type("Name", "Tuscany"); await type("First day", "2027-04-14"); await save();
    expect(picked("Trip")).toContain("Tuscany");
    await press("Cancel");
    expect(dialog()).toBeNull();
    expect(shell.openView).toHaveBeenLastCalledWith({ view: "main", slot: "pane", params: {} });
  });
  it("opens as usual when what arrives is nothing it can use", async () => {
    await tuscany(); await mount();
    for (const data of [null, {}, { text: 5 }, { text: "  " }]) await hand(data);
    await hand({ text: "x" }, "share.url");
    expect(dialog()).toBeNull();
  });
});

describe("what moves", () => {
  const keys = () => [...root.querySelectorAll<HTMLElement>("[data-flip-key]")].map((e) => e.dataset.flipKey);
  it("gives every row of the plan a name of its own, that goes with it to another day", async () => {
    const id = await tuscany();
    await run("trips.booking.add.v1", { trip: id, type: "stay", title: "Hotel Giotto", from: "2027-05-14", to: "2027-05-16" });
    await run("trips.plan.add.v1", { trip: id, text: "Climb the tower", day: "2027-05-14" });
    await mount({ trip: id });
    const before = keys(), row = () => root.querySelector<HTMLElement>("li:has([aria-label='More for Climb the tower'])")?.dataset.flipKey;
    expect(before).toHaveLength(3);
    expect(new Set(before).size).toBe(3);
    const was = row();
    await press("More for Climb the tower"); await press("Move to Sat 15 May");
    expect(part("Saturday 15 May")).toContain("Climb the tower");
    expect(row()).toBe(was);
  });
  it("leaves the trips on screen while one is read, and settles it into place", async () => {
    await tuscany();
    await mount();
    const played: Element[] = [];
    vi.spyOn(HTMLElement.prototype, "animate").mockImplementation(function (this: HTMLElement) { played.push(this); return { cancel() {}, finished: Promise.resolve() } as unknown as Animation; });
    let answer = () => {};
    const call = shell.call;
    shell.call = async (action, input) => { if (action === "trips.get.v1") await new Promise<void>((r) => { answer = r; }); return call(action, input); };
    await act(async () => { root.querySelector<HTMLElement>(".tr-main-open")?.click(); }); await settle();
    expect(text()).toContain("Add trip");
    await settle(220);
    expect(root.querySelector(".tr-column")?.getAttribute("aria-busy")).toBe("true");
    expect(text()).not.toContain("Add trip");
    await act(async () => answer()); await settle(20);
    expect(root.querySelector("h1")?.textContent).toBe("Tuscany");
    expect(played).toContain(root.querySelector(".tr-trip-head"));
    vi.restoreAllMocks();
  });
});

describe("a long list, a typed line, and the way back", () => {
  const search = () => root.querySelector<HTMLInputElement>('.tr-search input') as HTMLInputElement;
  const many = async () => { for (const [i, name] of ["Goa", "Munnar", "Paris", "Berlin", "Hampi", "Ooty", "Zürich"].entries()) await run("trips.add.v1", { name, from: `202${i}-03-10`, to: `202${i}-03-12`, ...(name === "Paris" ? { places: "Montmartre" } : {}) }); };
  it("finds a trip by its name, a place or its year, and has no search box for a few", async () => {
    await many(); await mount();
    expect(search()).toBeNull();
    await act(async () => { render(null, root); });
    await tuscany(); await mount();
    await type("Search your trips", "zurich");
    expect([...root.querySelectorAll("li[data-id]")].map((l) => l.textContent)).toEqual([expect.stringContaining("Zürich")]);
    await type("Search your trips", "montmartre");
    expect(text()).toContain("Paris"); expect(text()).not.toContain("Tuscany");
    await type("Search your trips", "nowhere"); expect(text()).toContain("No trip fits “nowhere”");
    await press("Show all trips"); expect(text()).toContain("Past trips (7)");
    await type("Search your trips", "goa"); await key(search(), "ArrowDown"); expect(document.activeElement?.textContent).toContain("Goa");
    await key(search(), "Enter"); expect(root.querySelector("h1")?.textContent).toBe("Goa");
    await press("All trips"); expect(search().value).toBe("goa");
  });
  it("goes back to the trips with Escape, but not from a box or an open menu", async () => {
    const id = await tuscany(); await mount({ trip: id });
    await press("Add an idea"); await key(field("Add an idea"), "Escape");
    expect(root.querySelector("h1")?.textContent).toBe("Tuscany");
    await press("More"); await key(document.activeElement, "Escape");
    expect(root.querySelector("h1")?.textContent).toBe("Tuscany");
    await key(document.activeElement, "Escape");
    expect(root.querySelector("h1")?.textContent).toBe("Trips");
  });
  it("keeps a line that was typed and not added while another tab is looked at, without taking the keyboard", async () => {
    const id = await tuscany(); await mount({ trip: id });
    await press("Add an idea"); await type("Add an idea", "Boat to Capri");
    await press("Packing"); await press("Plan");
    expect(field("Add an idea").value).toBe("Boat to Capri");
    expect(document.activeElement).not.toBe(field("Add an idea"));
    await key(field("Add an idea"), "Enter"); expect(part("Ideas")).toContain("Boat to Capri");
    await press("Packing"); await press("Plan");
    expect(document.querySelector('input[aria-label="Add an idea"]')).toBeNull();
  });
  it("packs several things from one line, and says first which", async () => {
    const id = await tuscany(); await run("trips.packing.add.v1", { trip: id, item: "hat", group: "Clothes" }); await mount({ trip: id, tab: "packing" });
    await press("Add to Clothes"); await type("Add to Clothes", "3 socks, sun hat, Hat");
    expect(text()).toContain("3 things: 3 socks · sun hat · Hat");
    await press("Add 3");
    expect(part("Clothes")).toContain("Socks"); expect(part("Clothes")).toContain("Sun hat");
    // What did not go stays, with why.
    expect(field("Add to Clothes").value).toBe("Hat"); expect(text()).toContain("“Hat” is on the list already.");
  });
  it("shows the time it reads in a plan line", async () => {
    await mount({ trip: await tuscany() });
    await press("Add an idea"); await key(field("Add an idea"), "Escape");
    const day = buttons().map(nameOf).find((n) => /^Add to .*14/.test(n)) ?? "";
    await press(day); await type(day, "lunch at 1pm");
    expect(root.querySelector(".tr-read")?.textContent).toBe("13:00, Lunch");
    await type(day, "a walk"); expect(root.querySelector(".tr-read")).toBeNull();
  });
  it("copies the packing list with what is packed", async () => {
    const id = await tuscany();
    await run("trips.packing.add.v1", { trip: id, items: ["3 socks", "hat"], group: "Clothes" }); await run("trips.packing.add.v1", { trip: id, item: "passport", group: "Papers and money" });
    await run("trips.packing.tick.v1", { trip: id, item: "hat" });
    await mount({ trip: id, tab: "packing" });
    await press("More"); await press("Copy the packing list");
    expect(copied).toEqual(["Clothes\n[ ] Socks × 3\n[x] Hat\n\nPapers and money\n[ ] Passport"]);
    expect(text()).toContain("Copied the packing list");
  });
});

describe("a form that was open while something else changed the same thing", () => {
  /** What the Agent does meanwhile, as the view hears of it. */
  const meanwhile = async (action: string, input: unknown) => { await run(action, input); await act(async () => { send("storage.changed", { appId: "dev.mini.trips", workspace: "local:ws_1" }); }); await settle(90); };
  const now = (trip: string) => run<TripOut>("trips.get.v1", { trip, bookings: true });
  it("sends only what the person changed in it", async () => {
    const trip = await tuscany();
    await run("trips.plan.add.v1", { trip, text: "09:30 Uffizi", day: "2027-05-15" });
    await run("trips.booking.add.v1", { trip, title: "Hotel Giotto", type: "stay", from: "2027-05-14", to: "2027-05-17" });
    await run("trips.packing.add.v1", { trip, items: ["3 socks"], group: "Clothes" });
    await run("trips.todo.add.v1", { trip, text: "Visa", day: "2027-05-10" });
    await mount({ trip });
    await press("More"); await press("Edit trip");
    await type("Places", "Florence, Lucca");
    await meanwhile("trips.update.v1", { trip, name: "Tuscany with Ana", from: "2027-05-15", to: "2027-05-22" });
    await save();
    expect((await now(trip)).trip).toMatchObject({ name: "Tuscany with Ana", places: "Florence, Lucca", from: "2027-05-15", to: "2027-05-22" });
    await press("More for Uffizi"); await press("Edit…");
    await type("Note", "Bring the tickets");
    await meanwhile("trips.plan.update.v1", { trip, item: "Uffizi", time: "11:00", day: "2027-05-16" });
    await save();
    expect((await now(trip)).days.find((d) => d.day === "2027-05-16")?.entries[0]).toMatchObject({ time: "11:00", note: "Bring the tickets" });
    await press("More for Visa"); await press("Edit…");
    await type("What", "Visa for Ana");
    await meanwhile("trips.todo.update.v1", { trip, item: "Visa", day: "2027-05-08" });
    await save();
    expect((await now(trip)).todo?.[0]).toMatchObject({ text: "Visa for Ana", day: "2027-05-08" });
    await press("Bookings"); await press("More for Hotel Giotto"); await press("Edit");
    await type("Booking code", "HX7K2P");
    await meanwhile("trips.booking.update.v1", { trip, item: "Hotel Giotto", to: "2027-05-18", place: "Via Roma 12" });
    await save();
    expect((await now(trip)).bookings[0]).toMatchObject({ code: "HX7K2P", to: "2027-05-18", place: "Via Roma 12" });
    await press("Packing"); await press("More for Socks"); await press("Edit…");
    await type("What", "Warm socks");
    await meanwhile("trips.packing.update.v1", { trip, item: "Socks", amount: 5 });
    await save();
    expect((await now(trip)).packing.groups[0]?.items[0]).toMatchObject({ name: "Warm socks", amount: 5 });
  });
});

describe("a line typed quickly", () => {
  it("keeps the next thing that is typed while the last one is being added", async () => {
    const trip = await tuscany();
    await mount({ trip });
    const call = shell.call;
    let let_go = () => {};
    shell.call = async (action, input) => { if (action === "trips.plan.add.v1") await new Promise<void>((r) => { let_go = r; }); return call(action, input); };
    await press("Add to Friday 14 May");
    await type("Add to Friday 14 May", "Uffizi");
    await key(field("Add to Friday 14 May"), "Enter");
    await type("Add to Friday 14 May", "Uffizi Lunch at Mario");
    let_go();
    await settle(20);
    expect(field("Add to Friday 14 May").value).toBe("Lunch at Mario");
    expect(part("Friday 14 May")).toContain("Uffizi");
  });
});

describe("counting down to a trip", () => {
  const ROW = "Count down to it", menu = async (id: string) => { await act(async () => { render(null, root); }); await mount({ trip: id }); await press("More"); };
  it("hands its name and first day to Countdowns, and nothing else of it", async () => {
    const { id } = (await run("trips.add.v1", { name: "3 May weekend, Rome 2027", from: "2027-05-14", to: "2027-05-21", places: "Rome" })).trip;
    await menu(id); expect(buttons().filter((b) => b.getAttribute("role") === "menuitem").length).toBeLessThanOrEqual(10);
    await press(ROW);
    expect(shell.sent).toEqual([{ intent: "create.countdown", data: { title: "3 May weekend, Rome 2027", date: "2027-05-14" } }]);
    expect(document.body.textContent).not.toContain("Countdowns");
  });
  it("says when Countdowns is not here, and nothing when it is closed without a choice", async () => {
    await menu(await tuscany());
    shell.reply = { ok: false, status: "cancelled" }; await press(ROW); expect(document.body.textContent).not.toContain("Countdowns");
    shell.reply = { ok: false, status: "none" }; await press("More"); await press(ROW);
    expect(document.body.textContent).toContain("Countdowns is not here. Add it from the Library, then try again.");
  });
  it("is offered only while the first day is still to come", async () => {
    // It is 5 May.
    for (const [x, there] of [[{}, false], [{ from: "2027-05-01", to: "2027-05-03" }, false], [{ from: "2027-05-05", to: "2027-05-07" }, false], [{ from: "2027-05-06", to: "2027-05-07" }, true]] as const) {
      await menu((await run("trips.add.v1", { name: "Lisbon", ...x })).trip.id); expect(has("Copy the plan…")).toBe(true); expect(has(ROW)).toBe(there);
    }
  });
});
