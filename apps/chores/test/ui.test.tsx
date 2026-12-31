// @vitest-environment happy-dom
// The real view over the real worker, on the test host: what a person sees and presses.
import { applyMotion } from "@mini/kit";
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
  listeners: new Map<string, Set<Listener>>(), ticks: [] as (() => void)[], setTitle: vi.fn(), view: { params: {} as Record<string, unknown> },
  settings: {} as Record<string, unknown>, cap: (_c: string, _op: string, _args: unknown): Promise<unknown> => Promise.resolve(),
}));
const drawn = vi.hoisted(() => [] as string[]);
/** The words a row says are made each time it is drawn. */
vi.mock("../src/days", async (real) => { const days = await real<typeof import("../src/days")>(); return { ...days, spokenDates: (said: string) => { drawn.push(said.split(",")[0] ?? ""); return days.spokenDates(said); } }; });
vi.mock("@mini/sdk", () => {
  const call = (action: string, input: unknown) => shell.call(action, input);
  return { mini: {
    handle: (name: string, fn: (input: unknown) => unknown) => { shell.handled[name] = fn; return () => { delete shell.handled[name]; }; }, app: { id: "dev.mini.chores" }, context: { workspace: "local:ws_1" }, view: shell.view, ui: { setTitle: shell.setTitle },
    typed: () => ({ call }), call,
    get settings() { return shell.settings; }, cap: (c: string, op: string, args: unknown) => shell.cap(c, op, args),
    updateSettings: async (patch: object) => { shell.settings = { ...shell.settings, ...patch }; return shell.settings; },
    on: (name: string, fn: Listener) => { const set = shell.listeners.get(name) ?? new Set(); shell.listeners.set(name, set.add(fn)); return () => set.delete(fn); },
    activeInterval: (fn: () => void) => { shell.ticks.push(fn); return () => {}; },
  } };
});
import { App } from "../src/App";

let host: ReturnType<typeof createTestHost>, plan: ReturnType<typeof fakeSchedule>, restore: () => void, root: HTMLElement, wide = false;
const settle = async (ms = 0) => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const send = (name: string, v: unknown) => { for (const fn of shell.listeners.get(name) ?? []) fn(v); };
const run = (action: string, input: unknown) => host.run<{ chore: { id: string } }>(worker, action, input);
const nameOf = (e: Element) => e.getAttribute("aria-label") ?? (e as HTMLElement).textContent?.trim() ?? "";
const buttons = () => [...document.querySelectorAll<HTMLElement>("button,[role=menuitem]")];
function button(name: string): HTMLElement {
  const hit = buttons().find((b) => nameOf(b) === name) ?? buttons().find((b) => nameOf(b).startsWith(name));
  if (!hit) throw new Error(`No “${name}” among ${buttons().map(nameOf).join(" | ")}`);
  return hit;
}
const has = (name: string) => buttons().some((b) => nameOf(b) === name);
const press = async (name: string) => { const b = button(name); await act(async () => { b.focus(); b.click(); }); await settle(); };
async function type(label: string, value: string) {
  const el = [...document.querySelectorAll<HTMLInputElement>("input,textarea")].find((i) => [...(i.labels ?? [])].some((l) => l.textContent === label) || i.getAttribute("aria-label") === label);
  if (!el) throw new Error(`No field “${label}”`);
  await act(async () => { el.focus(); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
  return el;
}
const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const text = () => root.textContent ?? "";
const group = (title: string) => [...root.querySelectorAll("section")].find((s) => s.querySelector("h2")?.textContent === title)?.textContent ?? "";
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
async function mount() { await act(async () => { render(<App />, root); }); await settle(); }

beforeEach(() => {
  plan = fakeSchedule();
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10), caps: plan.caps });
  shell.settings = {}; shell.cap = (c, op, args) => host.ctx.cap(c, op, args);
  restore = host.clock.install();
  shell.call = (action, input) => host.run(worker, action, input);
  shell.listeners.clear(); shell.ticks.length = 0; shell.setTitle.mockClear(); shell.view.params = {};
  wide = false;
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("860") && wide, addEventListener() {}, removeEventListener() {} }));
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.replaceChildren(); restore(); vi.unstubAllGlobals(); });

/** What is animated during `work`, on a page where every element stands under the one before it. */
async function moving(work: () => Promise<void>): Promise<Element[]> {
  const proto = HTMLElement.prototype as unknown as { animate?: unknown }, seen: Element[] = [];
  proto.animate = function (this: Element) { seen.push(this); const a = { cancel() {}, onfinish: null as null | (() => void), finished: Promise.resolve() }; setTimeout(() => a.onfinish?.(), 0); return a; };
  const box = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const y = [...document.querySelectorAll("*")].indexOf(this);
    return { left: 0, top: y, right: 100, bottom: y + 10, width: 100, height: 10, x: 0, y, toJSON: () => ({}) } as DOMRect;
  });
  applyMotion("full");
  try { await work(); } finally { applyMotion("system"); box.mockRestore(); delete proto.animate; }
  return seen;
}

describe("changing a chore", () => {
  it("keeps what was changed elsewhere while its form was open", async () => {
    const { chore: { id } } = await run("chores.add.v1", { name: "Clean the oven", rhythm: "1 month", lastDone: "2026-12-01" });
    await mount(); await press("More for Clean the oven"); await press("Edit…"); await type("What needs doing", "Clean the big oven");
    await run("chores.update.v1", { id, notes: "Use the blue spray", place: "Kitchen", rhythm: "2 months" });
    await press("Save changes");
    expect(await run("chores.last.v1", { id })).toMatchObject({ chore: { name: "Clean the big oven", notes: "Use the blue spray", place: "Kitchen", rhythm: "every 2 months" } });
  });
});

describe("a day it keeps", () => {
  const box = (label: string) => document.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`);
  const pick = async (label: string, v: string) => { const el = box(label); if (!el) throw new Error(`No “${label}”`); await act(async () => { el.value = v; el.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(); };
  it("is read from the name, chosen beside how often, and goes with another unit", async () => {
    await run("chores.add.v1", { name: "Sheets", rhythm: "2 weeks", lastDone: "2026-12-22" });
    await mount(); await press("Add chore"); await type("What needs doing", "Bins out every Monday");
    expect(box("Which day of the week")?.value).toBe("Monday");
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("It is due next on Mon 28 Dec.");
    await act(async () => { document.querySelector<HTMLElement>('[role="dialog"] .btn.primary')?.click(); }); await settle();
    expect(await run("chores.last.v1", { name: "Bins out" })).toMatchObject({ chore: { rhythm: "every Monday", due: "2026-12-28" } });
    await press("More for Sheets"); await press("Edit…");
    expect(box("Which day of the week")?.value).toBe("");
    await pick("Days, weeks, months or years", "month"); await pick("Which day of the month", "the 15th"); await press("Save changes");
    expect(await run("chores.last.v1", { name: "Sheets" })).toMatchObject({ chore: { rhythm: "every 2 months on the 15th" } });
    await press("More for Sheets"); await press("Edit…"); await pick("Days, weeks, months or years", "year");
    expect(box("Which day of the month")).toBeNull();
  });
  it("says when it is first due by its months too", async () => {
    await mount(); await press("Add chore"); await type("What needs doing", "Mow every Monday");
    await press("May");
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("It is due next on Mon 3 May.");
    await press("Today");
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("It is due next on Mon 3 May.");
  });
});

describe("a chore marked done", () => {
  it("is seen to go to its new group once its message is gone, and stays in its place till then", async () => {
    await run("chores.add.v1", { name: "Water the plants", rhythm: "3 days", lastDone: "2026-12-01" });
    // Also last before and first after: the order alone does not say that it moved.
    await run("chores.add.v1", { name: "Clean the oven", rhythm: "1 month", lastDone: "2026-10-01" });
    await run("chores.add.v1", { name: "Service the boiler", rhythm: "1 year", lastDone: "2026-11-01" });
    await mount();
    await press("Mark Water the plants done");
    expect(group("Due")).toContain("Water the plants");
    const row = () => [...root.querySelectorAll("li")].find((li) => !li.closest("[data-exit]") && li.textContent?.includes("Water the plants"));
    const seen = await moving(async () => { await press("Dismiss"); await settle(180); });
    expect(group("Due")).not.toContain("Water the plants");
    expect(seen).toContain(row());
  });
});

describe("a long list", () => {
  it("draws only the row that changed again", async () => {
    for (let i = 0; i < 30; i++) await run("chores.add.v1", { name: `Chore ${i}`, rhythm: "1 week", lastDone: "2026-12-20" });
    await mount();
    drawn.length = 0;
    await press("Add chore");
    await key(await type("What needs doing", "Descale the kettle"), "Enter");
    expect(group("Due")).toContain("Descale the kettle");
    expect([...new Set(drawn)]).toEqual(["Descale the kettle"]);
    drawn.length = 0;
    await press("Mark Chore 7 done");
    expect(has("Chore 7, marked done")).toBe(true);
    expect([...new Set(drawn)]).toEqual(["Chore 7"]);
  });

  it("does what its list asks for now, from a row that was drawn long ago", async () => {
    for (const name of ["Sweep", "Mop"]) await run("chores.add.v1", { name, rhythm: "1 week", lastDone: "2026-12-20" });
    await mount();
    await press("Mark Sweep done");
    await press("Mark Mop done");
    await press("Mop, marked done");
    expect((await run("chores.last.v1", { name: "Mop" }) as unknown as { total: number }).total).toBe(2);
    expect(has("Sweep, marked done")).toBe(true);
  });
});

describe("first run", () => {
  it("offers one thing to do, and adds a chore with Enter", async () => {
    await mount();
    expect(root.querySelectorAll(".btn.primary")).toHaveLength(1);
    await press("Add chore");
    const name = await type("What needs doing", "Descale the kettle");
    await key(name, "Enter");
    expect(dialog()).toBeNull();
    expect(group("Due")).toContain("Descale the kettle");
    expect(group("Due")).toContain("Not done yet");
    expect(text()).toContain("Added: Descale the kettle");
    expect(shell.setTitle).toHaveBeenLastCalledWith("Chores", "1 due");
    await press("Undo");
    expect(text()).toContain("When did I last do that?");
  });
  it("asks when a starter was last done instead of guessing, and the answer adds it", async () => {
    await mount();
    await press("Change the water filter");
    expect(text()).toContain("Change the water filter · Every 3 months");
    expect(text()).toContain("When did you last do it?");
    await press("Today");
    expect(group("Later")).toContain("Due 24 Mar");
    expect(text()).toContain("Next: Change the water filter, on 24 Mar");
  });
  it("adds one from a line with Enter, says when it is due, and keeps the line for the next one", async () => {
    await mount(); await settle(20);
    const field = () => root.querySelector<HTMLInputElement>(".ch-start input");
    expect(document.activeElement).toBe(field());
    await key(await type("What needs doing, and how often", "Water the plants every 3 days, last done Monday"), "Enter"); await settle(20);
    expect(group("Due")).toContain("Water the plants");
    expect(group("Due")).toContain("Due today");
    expect(field()?.value).toBe("");
    expect(document.activeElement).toBe(field());
    await type("What needs doing, and how often", "Polish the taps weekly"); await press("I don't know");
    expect(group("Due")).toContain("Polish the taps");
    // The next time there are chores, and nothing to start with.
    await act(async () => { render(null, root); }); await mount();
    expect(field()).toBeNull();
  });
  it("says beside the line why it cannot be added, and keeps it", async () => {
    await mount();
    await key(await type("What needs doing, and how often", "Water the plants every 900 days"), "Enter");
    expect(root.querySelector('.ch-start [role="alert"]')?.textContent).toContain("How often can be from 1 to");
    expect(root.querySelector<HTMLInputElement>(".ch-start input")?.value).toBe("Water the plants every 900 days");
  });
  it("is ready to type in when it is asked to start, and leaves a list with chores as it is", async () => {
    shell.view.params = { startWith: "first" };
    await mount(); await settle(20);
    expect(document.activeElement).toBe(root.querySelector(".ch-start input"));
    await run("chores.add.v1", { name: "Water the plants", rhythm: "3 days" });
    await act(async () => { render(null, root); }); await mount(); await act(async () => { send("params", { startWith: "first" }); }); await settle(20);
    expect(root.querySelector(".ch-start")).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });
  it("keeps what was typed when something is wrong, and says it beside it", async () => {
    await mount();
    await press("Add chore");
    await act(async () => { dialog()?.querySelector<HTMLElement>(".btn.primary")?.click(); }); await settle();
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain("Give the chore a name");
  });
  it("adds several ideas in one press", async () => {
    await mount();
    await press("More ideas");
    for (const n of ["Wash the bed sheets", "Service the car"]) await act(async () => { [...document.querySelectorAll<HTMLLabelElement>("label.mini-check")].find((l) => l.textContent?.startsWith(n))?.querySelector("input")?.click(); });
    await press("Add 2 chores");
    expect(text()).toContain("2 due");
    await press("More"); await press("Ideas");
    expect([...document.querySelectorAll<HTMLInputElement>("label.mini-check input:disabled")]).toHaveLength(2);
  });
});

describe("adding from the form", () => {
  it("reads how often and the last time from the words, and names the chore without them", async () => {
    await mount();
    await press("Add chore");
    const name = await type("What needs doing", "Water the plants every 3 days, last done Monday");
    expect(dialog()?.textContent).toContain("It is added as “Water the plants”, every 3 days, last done 21 Dec.");
    expect(dialog()?.querySelector<HTMLInputElement>(".ch-every input")?.value).toBe("3");
    await key(name, "Enter");
    expect(group("Due")).toContain("Water the plantsDue today · every 3 days · last done 21 Dec");
  });
  it("leaves what was chosen by hand alone, and keeps all the words when that is wanted", async () => {
    await mount();
    await press("Add chore");
    await type("Every how many", "5");
    await type("What needs doing", "Read the paper daily");
    expect(dialog()?.querySelector<HTMLInputElement>(".ch-every input")?.value).toBe("5");
    await press("Keep all of it as the name");
    expect(dialog()?.textContent).not.toContain("It is added as");
    await act(async () => { dialog()?.querySelector<HTMLElement>(".btn.primary")?.click(); }); await settle();
    expect(group("Due")).toContain("Read the paper dailyNot done yet · every 5 months");
  });
  it("goes back to where it began when the words are taken out again", async () => {
    await mount();
    await press("Add chore");
    await type("What needs doing", "Sweep every 2 weeks, done yesterday"); await type("What needs doing", "Sweep");
    expect(dialog()?.querySelector<HTMLInputElement>(".ch-every input")?.value).toBe("1");
    expect(dialog()?.textContent).toContain("It starts under Due");
  });
  it("stays open for the next one, in the same place, and says what was added", async () => {
    await mount();
    await press("Add chore");
    await press("More details");
    await type("Place or group", "Garage");
    await type("What needs doing", "Sweep the floor weekly");
    await press("Add and start another"); await settle(20);
    expect(dialog()?.textContent).toContain("Added: Sweep the floor");
    const name = document.activeElement as HTMLInputElement;
    expect(name.value).toBe("");
    await key(await type("What needs doing", "Check the tyres"), "Enter");
    expect(dialog()).toBeNull();
    const { chores } = await run("chores.list.v1", {}) as unknown as { chores: { name: string; place: string; rhythm: string }[] };
    expect(chores.map((c) => `${c.name}, ${c.place}, ${c.rhythm}`).sort()).toEqual(["Check the tyres, Garage, every month", "Sweep the floor, Garage, every week"]);
  });
  it("closes without a question once everything typed was added", async () => {
    await mount();
    await press("Add chore");
    await type("What needs doing", "Sweep"); await press("Add and start another"); await settle(20);
    await key(document.activeElement ?? root, "Escape");
    expect(dialog()).toBeNull();
  });
});

describe("the list", () => {
  beforeEach(async () => {
    await run("chores.add.v1", { name: "Change the water filter", rhythm: "3 months", lastDone: "2026-09-21", place: "Kitchen" });
    await run("chores.add.v1", { name: "Back up the laptop", rhythm: "1 week", lastDone: "2026-12-18", place: "Devices" });
    await run("chores.add.v1", { name: "Service the boiler", rhythm: "1 year", lastDone: "2026-11-01", place: "Home" });
  });

  it("groups by when, and shows only the groups that hold something", async () => {
    await mount();
    expect(group("Due")).toContain("Due 3 days ago · every 3 months · last done 21 Sep · Kitchen");
    expect(group("Soon")).toContain("Back up the laptop");
    expect(group("Later")).toContain("Service the boiler");
    expect(text()).not.toContain("Paused");
    expect(document.querySelector('[type="search"]')).toBeNull();
  });
  it("marks done where it stands, once, keeps the keyboard there, and undoes it", async () => {
    await mount();
    await press("Mark Change the water filter done");
    expect(nameOf(document.activeElement ?? root)).toBe("Change the water filter, marked done");
    expect(group("Due")).toContain("Due 24 Mar"); // in its place while Undo is on screen
    await press("Change the water filter, marked done");
    expect((await host.run<{ total: number }>(worker, "chores.last.v1", { name: "water" })).total).toBe(2);
    await press("Undo");
    expect(group("Due")).toContain("Due 3 days ago");
  });
  it("takes a day before today and a note, by keyboard", async () => {
    await mount();
    await press("More for Change the water filter");
    await press("Done on another day…");
    await type("Day it was done", "2026-12-20");
    await key(await type("Note (optional)", "Type C-150"), "Enter");
    expect(group("Later")).toContain("last done 20 Dec");
    await press("Change the water filter");
    expect(dialog()?.textContent).toContain("Type C-150");
    expect(dialog()?.textContent).toContain("20 December 2026");
  });
  it("puts off, says so, and undoes it", async () => {
    await mount();
    await press("More for Change the water filter");
    await press("Put off a week");
    expect(group("Due")).toBe("");
    expect(group("Soon")).toContain("Put off to 31 Dec");
    await press("Undo");
    expect(group("Due")).toContain("Change the water filter");
  });
  it("puts off until a day of one's own choosing, by keyboard", async () => {
    await mount();
    await press("Change the water filter");
    await press("Not now"); await press("Until a day…");
    await key(await type("Due again on", "2026-12-20"), "Enter");
    expect(text() + document.body.textContent).toContain("Give a day after today to put it off to.");
    await key(await type("Due again on", "2027-01-09"), "Enter");
    expect(group("Later")).toContain("Put off to 9 Jan");
    await press("Undo");
    expect(group("Due")).toContain("Change the water filter");
  });
  it("takes back a Done long after its message has gone", async () => {
    await mount();
    await press("More for Back up the laptop");
    expect(has("Not done today")).toBe(false);
    await press("Back up the laptop"); await press("Close");
    await press("Mark Back up the laptop done"); await press("Dismiss");
    await press("More for Back up the laptop"); await press("Not done today");
    expect(group("Soon")).toContain("last done 18 Dec");
    await press("Undo");
    expect(group("Later")).toContain("last done today");
  });
  it("shows a chore that was just added, whatever was looked for before", async () => {
    await mount();
    const places = document.querySelector<HTMLSelectElement>('select[aria-label="Place"]');
    await act(async () => { if (places) { places.value = "Kitchen"; places.dispatchEvent(new Event("change", { bubbles: true })); } });
    await press("Add chore");
    await key(await type("What needs doing", "Wash the car"), "Enter");
    expect(group("Due")).toContain("Wash the car");
  });
  it("saves with Enter from the number and the date boxes too", async () => {
    await mount();
    await press("Add chore");
    await type("What needs doing", "Wash the car");
    await key(await type("Every how many", "3"), "Enter");
    expect(dialog()).toBeNull();
    expect(group("Due")).toContain("every 3 months");
    await press("More for Wash the car"); await press("Done on another day…");
    await key(await type("Day it was done", "2026-12-22"), "Enter");
    expect(dialog()).toBeNull();
    expect(group("Later")).toContain("last done 22 Dec");
  });
  it("deletes with a way back, from the toast and from Deleted chores", async () => {
    await mount();
    await press("More for Change the water filter"); await press("Delete");
    expect(group("Due")).toBe("");
    expect(document.activeElement).not.toBe(document.body);
    await press("Undo");
    expect(group("Due")).toContain("Change the water filter");
    await press("More for Change the water filter"); await press("Delete");
    await press("More"); await press("Deleted chores");
    await press("Bring back Change the water filter");
    expect(group("Due")).toContain("Change the water filter");
  });
  it("pauses out of sight and turns on again", async () => {
    await mount();
    await press("More for Back up the laptop"); await press("Pause");
    expect(group("Soon")).toBe("");
    await press("Paused (1)");
    await press("Turn on Back up the laptop again");
    expect(group("Soon")).toContain("Back up the laptop");
  });
  it("moves between rows with the arrow keys, on the same control", async () => {
    await mount();
    const from = button("Mark Change the water filter done");
    from.getClientRects = () => [{}] as unknown as DOMRectList;
    for (const li of root.querySelectorAll("li")) li.getClientRects = () => [{}] as unknown as DOMRectList;
    from.focus();
    await key(from, "ArrowDown");
    expect(nameOf(document.activeElement ?? root)).toBe("Mark Back up the laptop done");
    await key(document.activeElement ?? root, "ArrowUp");
    expect(document.activeElement).toBe(from);
  });
  it("filters by place, and searches once there are more than ten", async () => {
    for (let i = 0; i < 8; i++) await run("chores.add.v1", { name: `Chore ${i}`, rhythm: "1 week" });
    await mount();
    const places = document.querySelector<HTMLSelectElement>('select[aria-label="Place"]');
    await act(async () => { if (places) { places.value = "Kitchen"; places.dispatchEvent(new Event("change", { bubbles: true })); } });
    expect(root.querySelectorAll(".ch-card > li")).toHaveLength(1);
    await type("Search chores", "zzz");
    expect(text()).toContain("No chores fit “zzz”");
    await press("Show all");
    expect(root.querySelectorAll(".ch-card > li")).toHaveLength(11);
  });
  it("adds what was looked for and is not there, in the place on show", async () => {
    for (let i = 0; i < 8; i++) await run("chores.add.v1", { name: `Chore ${i}`, rhythm: "1 week" });
    await mount();
    const places = document.querySelector<HTMLSelectElement>('select[aria-label="Place"]');
    await act(async () => { if (places) { places.value = "Kitchen"; places.dispatchEvent(new Event("change", { bubbles: true })); } });
    await type("Search chores", "clean the oven");
    await press("Add “Clean the oven”");
    await key(await type("What needs doing", "Clean the oven"), "Enter");
    expect((await run("chores.last.v1", { name: "Clean the oven" }) as unknown as { chore: { place: string } }).chore.place).toBe("Kitchen");
    expect(text()).toContain("Clean the oven");
  });
  it("shows a paused chore that is searched for, without a second press", async () => {
    for (let i = 0; i < 8; i++) await run("chores.add.v1", { name: `Chore ${i}`, rhythm: "1 week" });
    await mount();
    await press("More for Service the boiler"); await press("Pause");
    expect(button("Paused (1)").getAttribute("aria-expanded")).toBe("false");
    await type("Search chores", "boiler");
    expect(button("Paused (1)").getAttribute("aria-expanded")).toBe("true");
    await type("Search chores", "");
    expect(button("Paused (1)").getAttribute("aria-expanded")).toBe("false");
  });
  it("takes a note on what was just marked done, from its message", async () => {
    await mount();
    await press("Mark Change the water filter done");
    await press("Add a note");
    expect(dialog()?.textContent).toContain("Note on today");
    await key(await type("Note", "Type C-150"), "Enter");
    expect(text()).toContain("Note kept: Change the water filter");
    expect((await run("chores.last.v1", { name: "water" }) as unknown as { history: unknown[] }).history[0]).toEqual({ date: "2026-12-24", note: "Type C-150" });
  });
  it("says the day beside words that count from today", async () => {
    await mount();
    await press("Change the water filter");
    expect(dialog()?.querySelector(".ch-state")?.textContent).toBe("Due 3 days ago · Mon 21 Dec");
    await press("Close"); await press("Service the boiler");
    expect(dialog()?.querySelector(".ch-state")?.textContent).toBe("Due 1 Nov 2027");
  });
  it("corrects an entry of the history and removes one, with undo", async () => {
    wide = true;
    await mount();
    await press("Change the water filter");
    expect(root.querySelector("aside")?.getAttribute("aria-label")).toBe("Change the water filter");
    await press("Change 21 September 2026");
    await type("Day it was done", "2026-11-21");
    await press("Save changes");
    expect(group("Later")).toContain("last done 21 Nov");
    await press("Change 21 November 2026"); await press("Remove");
    expect(root.querySelector("aside")?.textContent).toContain("No dates yet");
    await press("Undo");
    expect(has("Change 21 November 2026")).toBe(true);
    await key(button("Close"), "Escape");
    expect(root.querySelector("aside")).toBeNull();
  });
  it("edits a chore with its details in sight", async () => {
    await mount();
    await press("More for Service the boiler"); await press("Edit…");
    expect(button("More details").getAttribute("aria-expanded")).toBe("true");
    expect(dialog()?.textContent).not.toContain("Last done");
    await press("April");
    await press("Save changes");
    await press("Service the boiler");
    expect(dialog()?.textContent).toContain("Every year, only April");
  });
  it("follows a change made elsewhere, a chore asked for, and the turn of the day", async () => {
    await mount();
    await run("chores.done.v1", { name: "water filter" });
    send("storage.changed", { appId: "dev.mini.chores", workspace: "local:ws_1", key: "chore:x" });
    await settle(80);
    expect(group("Due")).toBe("");
    const { chore } = await run("chores.last.v1", { name: "boiler" });
    await act(async () => send("params", { chore: chore.id })); await settle();
    expect(dialog()?.getAttribute("aria-label")).toBe("Service the boiler");
    host.clock.set(new Date(2026, 11, 25, 0, 0, 5));
    await act(async () => { for (const tick of shell.ticks) tick(); }); await settle();
    expect(group("Due")).toContain("Back up the laptop");
  });
  it("shows the host's words when the list cannot be read, and when a change fails", async () => {
    const real = shell.call;
    shell.call = () => Promise.reject(new Error("Chores has not been allowed to use storage.kv."));
    await mount();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("has not been allowed");
    shell.call = real;
    send("visibility", true); await settle(80);
    shell.call = (a, i) => (a === "chores.done.v1" ? Promise.reject(new Error("Try again in a moment.")) : real(a, i));
    await press("Mark Change the water filter done");
    expect(text()).toContain("Try again in a moment.");
    expect(has("Mark Change the water filter done")).toBe(true);
  });
});

describe("bringing in a file", () => {
  it("shows a file brought in from Mini in the same window, adds nothing by itself, and is turned away while a window is open", async () => {
    await mount();
    const bring = async (id: string): Promise<unknown> => { let said: unknown; await act(async () => { said = shell.handled["file.bring"]?.({ id, file: new File(["Task,Days,Last done\nVacuum,7,2026-12-20\n"], "list.csv") }); }); await settle(20); return said; };
    expect(await bring("1")).toEqual({ taken: true });
    const shown = (document.querySelector('[role="dialog"]')?.textContent ?? "").replace(/\s+/g, " ");
    expect(shown).toContain("1 chore to add.");
    expect(await bring("2")).toEqual({ taken: false, why: "Finish or close what is open in Chores first." });
  });
  it("starts on the empty screen, adds a list, and takes it back from the window later", async () => {
    const choose = async (content: string) => {
      const input = document.querySelector<HTMLInputElement>("input[type=file]");
      Object.defineProperty(input, "files", { configurable: true, value: [new File([content], "list.csv")] });
      await act(async () => { input?.dispatchEvent(new Event("change", { bubbles: true })); });
      await settle(20);
    };
    const words = () => (document.body.textContent ?? "").replace(/\s+/g, " ");
    await mount();
    await press("Import it");
    await choose("Task,Days,Last done\nVacuum,7,2026-12-20\nMop,sometimes,\n");
    expect(words()).toContain("1 chore to add.");
    expect(words()).toContain("1 row does not say how often in words Chores knows.");
    await press("Add 1 chore");
    expect(words()).toContain("Added 1 chore from list.csv.");
    expect(words()).toContain("Vacuum");
    await press("More"); await press("Import chores");
    expect(words()).toContain("Last import: 1 chore from list.csv");
    await press("Take them back");
    expect([...document.querySelectorAll(".mini-toast button")].map((b) => b.textContent)).not.toContain("Undo");
    expect(words()).toContain("Took back 1 chore from list.csv.");
    expect(words()).toContain("When did I last do that?");
  });
});

describe("the morning reminder", () => {
  const toggle = () => act(async () => { dialog()?.querySelector<HTMLElement>('[role="switch"]')?.click(); });
  beforeEach(async () => { await run("chores.add.v1", { name: "Wash the car", rhythm: "1 month" }); });
  it("is off until it is turned on, with a time, and says so in the menu", async () => {
    await mount();
    expect(plan.entries.size).toBe(0);
    await press("More"); await press("Remind me in the morning");
    expect(dialog()?.textContent).toContain("Only while Mini is open.");
    await type("Time", ""); await press("Save");
    const time = document.querySelector('[role="dialog"] input[type="time"]');
    expect([time?.getAttribute("aria-invalid"), document.getElementById(time?.getAttribute("aria-describedby") ?? "")?.textContent]).toEqual(["true", "Give a time, like 09:00."]);
    await key(await type("Time", "07:30"), "Enter");
    expect(dialog()).toBeNull();
    expect(plan.entries.get("morning")?.spec.at).toBe("07:30");
    expect(shell.settings).toEqual({ remind: true, remindAt: "07:30" });
    expect(text()).toMatch(/Reminder on, at 0?7:30/);
    await press("More");
    expect(button("Remind me in the morning").getAttribute("aria-current")).toBe("true");
    await press("Remind me in the morning"); await toggle(); await press("Save");
    expect(plan.entries.size).toBe(0);
    expect(text()).toContain("Reminder off");
  });
  it("stays off, and says why, when Mini does not allow it", async () => {
    host.revoke("schedule");
    await mount();
    await press("More"); await press("Remind me in the morning"); await press("Save");
    expect(dialog()?.textContent).toContain("Chores is not allowed to use reminders and schedules");
    expect(shell.settings).toEqual({});
  });
  it("follows a change made in Settings, and is put back in the schedule when the view opens", async () => {
    shell.settings = { remind: true, remindAt: "09:00" };
    await mount();
    expect(plan.entries.get("morning")?.spec.at).toBe("09:00");
    await act(async () => { send("settings", { remind: false, remindAt: "09:00" }); }); await settle();
    expect(plan.entries.size).toBe(0);
  });
});

describe("to a screen reader (a11y)", () => {
  const statuses = () => [...document.querySelectorAll('.sr-only[role="status"]')].map((n) => n.textContent).filter(Boolean);
  it("reads a row as one sentence with its dates in full, in a list that keeps its role", async () => {
    await run("chores.add.v1", { name: "Descale the kettle", rhythm: "2 months", place: "Kitchen", lastDone: "2026-12-20" });
    await run("chores.add.v1", { name: "Air the attic", rhythm: "1 month", lastDone: "2026-12-20" });
    await mount();
    expect(has("Descale the kettle, Due 20 February, every 2 months, last done 20 December, Kitchen")).toBe(true);
    expect([...root.querySelectorAll("ul")].every((l) => l.getAttribute("role") === "list")).toBe(true);
  });
  it("says that a chore has opened beside the list, and nothing where it opens as a dialog", async () => {
    await run("chores.add.v1", { name: "Descale the kettle", rhythm: "2 months", lastDone: "2026-12-20" });
    await mount();
    await press("Descale the kettle");
    expect(statuses()).toEqual([]);
    await press("Close");
    wide = true;
    await act(async () => { render(null, root); }); await mount();
    await press("Descale the kettle");
    expect(statuses()).toEqual(["Descale the kettle is open beside the list"]);
    expect(root.querySelector(".ch-history")?.getAttribute("role")).toBe("list");
  });
  it("says how many chores fit a place", async () => {
    for (const [name, place] of [["Mop", "Kitchen"], ["Descale", "Kitchen"], ["Air", "Attic"]]) await run("chores.add.v1", { name, place, rhythm: "1 month", lastDone: "2026-12-20" });
    await mount();
    expect(statuses()).toEqual([]);
    const place = root.querySelector<HTMLSelectElement>('select[aria-label="Place"]');
    if (!place) throw new Error("No choice of place");
    await act(async () => { place.value = "Kitchen"; place.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(statuses()).toEqual(["2 chores fit"]);
  });
  it("ties a missing name to its field and goes there", async () => {
    await mount();
    await press("Add chore");
    await act(async () => { dialog()?.querySelector<HTMLElement>(".df .btn.primary")?.click(); }); await settle();
    const field = document.activeElement as HTMLInputElement;
    expect(field.labels?.[0]?.textContent).toBe("What needs doing");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(field.getAttribute("aria-describedby") ?? "")?.textContent).toMatch(/^Give the chore a name/);
    await type("What needs doing", "Mop");
    const every = await type("Every how many", "");
    await act(async () => { dialog()?.querySelector<HTMLElement>(".df .btn.primary")?.click(); }); await settle();
    expect(every.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(every.getAttribute("aria-describedby") ?? "")?.textContent).toMatch(/^Say how often/);
  });
  it("lists the deleted chores and says when one is back", async () => {
    const { chore } = await run("chores.add.v1", { name: "Mop", rhythm: "1 week" });
    await run("chores.delete.v1", { id: chore.id });
    await mount();
    await press("Deleted chores");
    expect(dialog()?.querySelectorAll('ul[role="list"] > li')).toHaveLength(1);
    await press("Bring back Mop");
    expect(statuses()).toEqual(["Brought back: Mop"]);
  });
  it("reads the history again when the first try failed", async () => {
    const real = shell.call;
    shell.call = (a, i) => (a === "chores.last.v1" ? Promise.reject(new Error("Mini was busy.")) : real(a, i));
    wide = true;
    await run("chores.add.v1", { name: "Change the water filter", rhythm: "6 months" });
    await mount();
    await press("Change the water filter");
    expect(text()).toContain("The history could not be read");
    shell.call = real;
    await press("Try again");
    expect(text()).not.toContain("could not be read");
    expect(root.querySelector(".ch-page")?.textContent).toContain("History");
  });
  it("says while it is typed that a name is taken, and brings the keyboard to a missing number", async () => {
    await run("chores.add.v1", { name: "Change the water filter", rhythm: "6 months" });
    await mount();
    await press("Add chore");
    await type("What needs doing", "change the WATER filter ");
    expect(dialog()?.textContent).toContain("You have a chore with this name already.");
    await type("What needs doing", "Change the air filter");
    expect(dialog()?.textContent).not.toContain("with this name already");
    await type("Every how many", "");
    await key(await type("What needs doing", "Change the air filter"), "Enter");
    expect(dialog()?.textContent).toContain("Say how often");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Every how many");
  });
});

describe("the year", () => {
  const picture = () => root.querySelector(".ch-page .ch-year");
  it("shows on a chore's page the days it was done, in words too, and says the usual gap once", async () => {
    wide = true;
    const { chore } = await run("chores.add.v1", { name: "Mop", rhythm: "1 week", lastDone: "2026-12-01" });
    await mount();
    await press("Mop");
    expect(picture()?.querySelector("p")?.textContent).toBe("Done once.");
    for (const date of ["2026-11-10", "2026-11-17", "2026-11-24"]) await run("chores.done.v1", { id: chore.id, date });
    send("visibility", true); await settle(80);
    expect(picture()?.querySelector("p")?.textContent).toBe("Done 4 times, usually every week.");
    expect(picture()?.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("When it was done: 3 in November and 1 in December.");
    expect([...(picture()?.querySelectorAll("i[data-done]") ?? [])].map((i) => i.getAttribute("title"))).toEqual(["10 November 2026", "17 November 2026", "24 November 2026", "1 December 2026"]);
    expect(root.querySelector(".ch-page")?.textContent).not.toContain("Really done");
  });
  it("shows months for a chore done rarely, and no picture for one with no days", async () => {
    wide = true;
    await run("chores.add.v1", { name: "Service the boiler", rhythm: "1 year", lastDone: "2026-03-01" });
    await run("chores.add.v1", { name: "Sweep the attic", rhythm: "1 year" });
    await mount();
    await press("Service the boiler");
    expect([...(picture()?.querySelectorAll(".ch-month") ?? [])].map((m) => m.textContent).join(" ")).toBe("Jan Feb 1Mar Apr May Jun Jul Aug Sep Oct Nov Dec");
    await press("Sweep the attic");
    expect(root.querySelector(".ch-page h3")?.textContent).toBe("History");
    expect(picture()).toBeNull();
  });
  it("shows every chore from the More menu, another year, and opens one from there with the keyboard", async () => {
    const mop = await run("chores.add.v1", { name: "Mop", rhythm: "1 week", lastDone: "2026-11-24" });
    await run("chores.done.v1", { id: mop.chore.id, date: "2026-12-01" });
    await run("chores.add.v1", { name: "Service the boiler", rhythm: "1 year", lastDone: "2025-03-01" });
    await run("chores.add.v1", { name: "Air the beds", rhythm: "1 week", lastDone: "2026-12-20" });
    await mount();
    await press("More"); await press("The year");
    expect(dialog()?.querySelector('[role="status"]')?.textContent).toBe("Done 3 times in 2026, across 2 chores.");
    expect(dialog()?.querySelector(".ch-yr-sums")?.getAttribute("aria-label")).toBe("All together: 1 in November, 2 in December");
    expect(has("Mop, done 2 times: 1 in November and 1 in December")).toBe(true);
    button("Air the beds, done once").focus();
    await key(button("Air the beds, done once"), "ArrowDown");
    expect(nameOf(document.activeElement as Element)).toContain("Mop, done 2 times");
    await press("No dates in 2026 (1)");
    expect(has("Service the boiler")).toBe(true);
    await press("2025");
    expect(dialog()?.querySelector('[role="status"]')?.textContent).toBe("Done once in 2025.");
    await press("Service the boiler, done once");
    expect(dialog()?.textContent).toContain("History");
    expect(dialog()?.textContent).toContain("Service the boiler");
  });
  it("says what to do when nothing has a date yet, and reads again after a failure", async () => {
    await run("chores.add.v1", { name: "Mop", rhythm: "1 week" });
    await mount();
    const real = shell.call;
    shell.call = (a, i) => (a === "chores.year.v1" ? Promise.reject(new Error("Mini was busy.")) : real(a, i));
    await press("More"); await press("The year");
    expect(dialog()?.textContent).toContain("Mini was busy.");
    shell.call = real;
    await press("Try again");
    expect(dialog()?.textContent).toContain("No dates yet");
  });
});
