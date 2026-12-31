// @vitest-environment happy-dom
// Habits as a person uses it: the real view on the real worker, over storage in memory.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  handled: {} as Record<string, (input: unknown) => unknown>,
  listeners: new Map<string, Set<(e: unknown) => void>>(), title: [] as unknown[], tick: () => {}, fail: "" as string,
  settings: {} as Record<string, unknown>, cap: async (_c: string, _op: string, _args: unknown): Promise<unknown> => ({}),
  call: async (_action: string, _input: unknown): Promise<unknown> => ({}),
}));
vi.mock("@mini/sdk", async (orig) => {
  const on = (name: string, fn: (e: unknown) => void) => { const set = fake.listeners.get(name) ?? new Set(); fake.listeners.set(name, set.add(fn)); return () => { set.delete(fn); }; };
  return {
    ...(await orig<typeof import("@mini/sdk")>()),
    mini: {
      handle: (name: string, fn: (input: unknown) => unknown) => { fake.handled[name] = fn; return () => { delete fake.handled[name]; }; }, app: { id: "dev.mini.habits" }, context: { workspace: "w1" }, on, onResync: () => () => {}, onActive: (fn: (a: boolean) => void) => { fn(true); return () => {}; },
      activeInterval: (fn: () => void) => { fake.tick = fn; return () => {}; }, ui: { setTitle: (...a: unknown[]) => { fake.title = a; } },
      get settings() { return fake.settings; }, cap: (c: string, op: string, args: unknown) => fake.cap(c, op, args),
      updateSettings: async (patch: object) => { fake.settings = { ...fake.settings, ...patch }; return fake.settings; },
      typed: () => ({ call: (action: string, input: unknown) => fake.call(action, input) }),
    },
  };
});
import { zipFile } from "@mini/bring/zip";
import { createTestHost } from "@mini/sdk/testing";
import { homeOf } from "@mini/types/region";
import manifest from "../manifest.json";
import { App } from "../src/App";
import { weekLabels } from "../src/HabitPage";
import { dateText, localDay, parseDate } from "../src/days";
import worker, { type Actions } from "../src/worker";
import { fakeSchedule } from "./schedule";

let host: ReturnType<typeof createTestHost>, plan: ReturnType<typeof fakeSchedule>, root: HTMLElement, restore: () => void;
const table = worker as unknown as Record<string, (i: unknown, c: unknown) => Promise<unknown>>;
const run = <K extends keyof Actions & string>(action: K, input: Actions[K]["input"]) => (table[action] as (i: unknown, c: unknown) => Promise<unknown>)(input, host.ctx) as Promise<Actions[K]["output"]>;
const settle = async () => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

/** Where the person is, for the first day of their week. */
const livesIn = (country: string) => { Object.assign(globalThis, { miniHome: homeOf({ country }) }); };
beforeEach(() => {
  livesIn("GB");
  plan = fakeSchedule();
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 9, 0), caps: plan.caps });
  fake.settings = {}; fake.cap = (c, op, args) => host.ctx.cap(c, op, args);
  restore = host.clock.install();
  fake.listeners.clear(); fake.fail = "";
  fake.call = async (action, input) => { if (fake.fail === action) throw new Error("Storage is not available."); return structuredClone(await (table[action] as (i: unknown, c: unknown) => Promise<unknown>)(structuredClone(input), host.ctx)); };
  root = document.createElement("div"); document.body.append(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.replaceChildren(); restore(); });

const need = <T,>(v: T | null | undefined, what: string): T => { if (v === null || v === undefined) throw new Error(`There is no ${what}. There is: ${names().join(" | ")}`); return v; };
const nameOf = (e: Element) => (e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? e.textContent ?? "").replace(/\s+/g, " ").trim();
const controls = () => [...document.querySelectorAll<HTMLElement>("button,input")].filter((e) => !e.closest("[hidden]"));
const names = () => controls().map(nameOf);
const control = (name: string) => need(controls().find((e) => nameOf(e) === name) ?? controls().find((e) => nameOf(e).startsWith(name)), name);
/** A dialog's own button first: the page behind it has one of the same name. */
const inDialog = (name: string) => [...document.querySelectorAll<HTMLElement>("[role=dialog] button")].find((b) => nameOf(b) === name);
const press = async (name: string) => { const e = inDialog(name) ?? control(name); await act(async () => { e.focus(); e.click(); }); await settle(); };
const type = async (name: string, text: string) => { const e = control(name) as HTMLInputElement; await act(async () => { e.focus(); e.value = text; e.dispatchEvent(new Event("input", { bubbles: true })); }); };
const key = async (k: string) => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const open = async () => { act(() => render(<App />, root)); await settle(); };
const text = () => root.textContent ?? "";
const heading = () => root.querySelector("h1")?.textContent;
const rows = () => [...root.querySelectorAll(".habit")].filter((e) => !e.closest("[hidden]")).map((e) => e.querySelector(".habit-name")?.textContent);
const focused = () => (document.activeElement ? nameOf(document.activeElement) : "");
const changed = async () => { await act(async () => { for (const fn of fake.listeners.get("storage.changed") ?? []) fn({ appId: "dev.mini.habits", key: "x" }); await new Promise((r) => setTimeout(r, 160)); }); await settle(); };
const back = (days: number) => dateText(localDay() - days);

describe("the first time", () => {
  it("two habits are ticked for today with two presses", async () => {
    await open();
    expect(heading()).toBe("What do you want to do regularly?");
    await press("Walk: I did it today");
    expect(heading()).toBe("1 of 1 done");
    expect(focused()).toBe("Walk, today");
    await press("Read: I did it today");
    expect(heading()).toBe("2 of 2 done");
    expect(rows().slice(0, 2)).toEqual(["Walk", "Read"]);
    expect(names()).not.toContain("Read: I did it today");
    expect(names()).toContain("Drink water: I did it today");
    expect(fake.title).toEqual(["Habits", "2 of 2 done"]);
  });
  it("adds one for later without a tick, and the picks are gone the next time Habits opens", async () => {
    await open(); await press("Add Walk");
    expect(heading()).toBe("0 of 1 done");
    expect(text()).toContain("Every day");
    act(() => render(null, root)); await open();
    expect(names()).not.toContain("Add Read");
    expect(names()).not.toContain("A habit of your own");
  });
  it("adds a person's own from one line, and keeps the line for the next one", async () => {
    await open();
    await type("A habit of your own", "Piano on Mon and Thu");
    expect(text()).toContain("Piano · Mon and Thu.");
    // It is said as well, once the typing stops.
    await act(async () => { await new Promise((r) => setTimeout(r, 750)); });
    expect([...document.querySelectorAll('[role="status"]')].map((e) => e.textContent)).toContain("Piano, Mon and Thu");
    await key("Enter");
    expect((await run("habits.list.v1", {})).habits[0]).toMatchObject({ name: "Piano", days: ["mon", "thu"], today: { state: "open" } });
    expect((control("A habit of your own") as HTMLInputElement).value).toBe("");
    expect(focused()).toBe("A habit of your own");
    await type("A habit of your own", "piano"); await key("Enter");
    expect(text()).toContain("You already have a habit called Piano.");
    expect((control("A habit of your own") as HTMLInputElement).value).toBe("piano");
  });
  it("opens the whole form filled in with what was typed", async () => {
    await open();
    await type("A habit of your own", "Swim 4 times a week"); await press("Change that");
    expect((control("Name") as HTMLInputElement).value).toBe("Swim");
    await press("Add habit");
    expect((await run("habits.list.v1", {})).habits[0]).toMatchObject({ name: "Swim", every: "week", times: 4 });
  });
  it("is ready for the keyboard when it is asked to start, and leaves a list with habits as it is", async () => {
    await open();
    const ask = async () => { await act(async () => { for (const fn of fake.listeners.get("params") ?? []) fn({ startWith: "first" }); }); await settle(); };
    await ask(); await ask();
    expect(focused()).toBe("A habit of your own");
    expect((await run("habits.list.v1", {})).habits).toEqual([]);
    await press("Read: I did it today"); (document.activeElement as HTMLElement).blur(); await ask();
    expect(document.activeElement).toBe(document.body);
  });
  it("adds one from the form with the keyboard, and goes to it", async () => {
    await open();
    await press("Choose days, an amount or a start date");
    expect(focused()).toBe("Name");
    await key("Enter");
    expect(document.body.textContent).toContain("Give the habit a name, such as Read or Walk.");
    await type("Name", "Practise the piano");
    await press("A number of times a week");
    await press("4");
    // Escape asks before what was typed is lost.
    await key("Escape"); await press("Discard");
    await act(async () => { await new Promise((r) => setTimeout(r, 40)); }); await settle();
    expect(document.querySelector("[role=dialog]")).toBeNull();
    await press("Choose days, an amount or a start date"); await type("Name", "Practise the piano"); await press("On chosen days"); await press("Wednesday"); await press("Thursday");
    await act(async () => { control("Name").focus(); }); await key("Enter");
    expect(document.querySelector("[role=dialog]")).toBeNull();
    expect((await run("habits.list.v1", {})).habits[0]).toMatchObject({ name: "Practise the piano", days: ["mon", "thu", "fri"] });
    expect(focused()).toContain("Practise the piano");
  });
  it("says in the form why a habit cannot be saved, and keeps what was typed", async () => {
    await run("habits.add.v1", { name: "Read" });
    await open(); await press("Add habit"); await type("Name", "read"); await press("Add habit");
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("You already have a habit called Read. Give this one another name.");
    expect((control("Name") as HTMLInputElement).value).toBe("read");
  });
});

describe("today", () => {
  it("ticks and unticks in place, and folds away what is not due", async () => {
    for (const name of ["Read", "Walk"]) await run("habits.add.v1", { name });
    await run("habits.add.v1", { name: "Piano", days: ["fri"] });
    await open();
    expect(rows()).toEqual(["Read", "Walk"]);
    await press("Read, today");
    expect(control("Read, today").getAttribute("aria-checked")).toBe("true");
    expect(heading()).toBe("1 of 2 done");
    expect(rows()).toEqual(["Read", "Walk"]);
    expect(root.querySelector("[role=status]")?.textContent).toBe("Read: done. 1 of 2 done.");
    await press("Read, today");
    expect(heading()).toBe("0 of 2 done");
    await press("Not today (1)");
    expect(rows()).toEqual(["Read", "Walk", "Piano"]);
    expect(text()).toContain("Next tomorrow");
  });
  it("counts an amount up with quick presses and corrects it with the minus", async () => {
    await run("habits.add.v1", { name: "Drink water", amount: 3, unit: "glasses" });
    await open();
    expect(names().some((n) => n.startsWith("Take one away"))).toBe(false);
    await act(async () => { for (let i = 0; i < 4; i++) control("Add one to Drink water").click(); });
    await settle();
    expect(text()).toContain("4 of 3 glasses");
    expect(heading()).toBe("1 of 1 done");
    await press("Take one away from Drink water"); await press("Take one away from Drink water");
    expect(control("Add one to Drink water, 2 of 3 glasses")).toBeTruthy();
    expect((await run("habits.today.v1", {})).habits[0]?.today.amount).toBe(2);
  });
  it("puts a past day right from its mark", async () => {
    const { habit } = await run("habits.add.v1", { name: "Read", from: back(5) });
    await run("habits.tick.v1", { id: habit.id, date: back(1) });
    await open();
    await press("Tuesday 22 December: not done");
    await press("Done");
    expect(control("Tuesday 22 December: done")).toBeTruthy();
    expect(text()).toContain("2 days in a row");
    await press("Monday 21 December: not done"); await press("Skipped");
    expect(control("Monday 21 December: skipped")).toBeTruthy();
  });
  it("skips today and takes it back, and skips all that is left with one undo", async () => {
    for (const name of ["Read", "Walk", "Swim"]) await run("habits.add.v1", { name });
    await open();
    await press("More for Read"); await press("Skip today");
    expect(heading()).toBe("0 of 2 done, 1 skipped");
    expect(text()).toContain("Skipped today");
    await press("More for Read"); await press("Do not skip today");
    await press("Walk, today"); await press("More"); await press("Skip the rest of today");
    expect(heading()).toBe("1 of 1 done, 2 skipped");
    await press("Undo");
    expect(heading()).toBe("1 of 3 done");
  });
  it("moves a habit and keeps the keyboard on it", async () => {
    for (const name of ["A", "B", "C"]) await run("habits.add.v1", { name });
    await open();
    await press("More for A");
    expect(names()).not.toContain("Move up");
    await press("Move down");
    expect(rows()).toEqual(["B", "A", "C"]);
    expect(focused()).toBe("More for A");
    expect((await run("habits.list.v1", {})).habits.map((h) => h.name)).toEqual(["B", "A", "C"]);
  });
  it("pauses with an undo, and starts again from the menu", async () => {
    await run("habits.add.v1", { name: "Read" });
    await open();
    await press("More for Read"); await press("Pause until I start again");
    expect(heading()).toBe("Nothing due today");
    expect(text()).toContain("Paused today");
    await press("Undo");
    expect(heading()).toBe("0 of 1 done");
    await press("More for Read"); await press("Pause until I start again"); await press("More for Read"); await press("Start again");
    expect(heading()).toBe("0 of 1 done");
  });
  it("shows a pause that is still to come, brings it back with Undo, and calls it off from the menu", async () => {
    const { habit } = await run("habits.add.v1", { name: "Read" });
    await run("habits.update.v1", { id: habit.id, pausedFrom: "2027-01-04", pausedUntil: "2027-01-11" });
    const planned = async () => (await run("habits.list.v1", {})).habits[0]?.nextPause;
    await open();
    expect(heading()).toBe("0 of 1 done"); expect(text()).toContain("paused from Monday 4 January");
    await press("More for Read"); await press("Pause until I start again"); await press("Undo");
    expect(await planned()).toEqual({ from: "2027-01-04", until: "2027-01-11" });
    await press("More for Read"); await press("Call off the planned pause");
    expect(await planned()).toBeUndefined(); expect(text()).not.toContain("4 January"); expect(heading()).toBe("0 of 1 done");
  });
  it("deletes with an undo, and the keyboard goes to the next habit", async () => {
    for (const name of ["Read", "Walk"]) await run("habits.add.v1", { name });
    await run("habits.tick.v1", { name: "Read" });
    await open();
    await press("More for Read"); await press("Delete");
    expect(rows()).toEqual(["Walk"]);
    expect(focused()).toBe("More for Walk");
    await press("Undo");
    expect(rows()).toEqual(["Read", "Walk"]);
    expect(heading()).toBe("1 of 2 done");
  });
  it("brings a deleted habit back long after its message has gone, also when it was the only one", async () => {
    await run("habits.add.v1", { name: "Read" }); await run("habits.tick.v1", { name: "Read" });
    await open();
    await press("More"); expect(names()).not.toContain("Deleted habits"); await key("Escape");
    await press("More for Read"); await press("Delete"); await press("Dismiss");
    expect(heading()).toBe("What do you want to do regularly?");
    await press("More"); await press("Deleted habits");
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("Deleted today");
    await press("Bring back Read");
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("Nothing left to bring back.");
    await press("Close");
    expect(heading()).toBe("1 of 1 done");
  });
  it("takes an amount in one go, for today and for a day before", async () => {
    const { habit } = await run("habits.add.v1", { name: "Piano", amount: 30, unit: "minutes", from: back(3) });
    await run("habits.add.v1", { name: "Read" });
    await open();
    await press("More for Read"); expect(names()).not.toContain("Enter an amount…"); await key("Escape");
    const select = vi.spyOn(HTMLInputElement.prototype, "select");
    await press("More for Piano"); await press("Enter an amount…");
    expect(select).toHaveBeenCalled(); // so that typing 20 is not 3020
    select.mockRestore();
    expect((control("How much you did") as HTMLInputElement).value).toBe("30");
    await type("How much you did", ""); await press("Save");
    expect(control("How much you did").getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(control("How much you did").getAttribute("aria-describedby") ?? "")?.textContent).toBe("Give a whole number, or 0 for none.");
    await type("How much you did", "20"); await act(async () => { control("How much you did").focus(); }); await key("Enter");
    expect(document.querySelector("[role=dialog]")).toBeNull();
    expect(text()).toContain("20 of 30 minutes");
    await press("Tuesday 22 December: not done"); await press("Enter an amount…"); await press("Save");
    expect(control("Tuesday 22 December: done")).toBeTruthy();
    expect((await run("habits.history.v1", { id: habit.id, weeks: 1 })).days.at(1)).toMatchObject({ date: "2026-12-22", amount: 30 });
  });
  it("shows a refusal and puts the row back as it is stored", async () => {
    await run("habits.add.v1", { name: "Read" });
    await open();
    fake.fail = "habits.tick.v1";
    await press("Read, today");
    expect(root.querySelector("[role=alert]")?.textContent).toBe("Storage is not available.");
    expect(heading()).toBe("0 of 1 done");
    fake.fail = "";
    await press("Read, today");
    expect(root.querySelector("[role=alert]")).toBeNull();
    expect(heading()).toBe("1 of 1 done");
  });
});

describe("when things change elsewhere", () => {
  it("follows a tick from the launcher or the Agent, without closing the form being filled in", async () => {
    await run("habits.add.v1", { name: "Read" });
    await open();
    await press("Add habit"); await type("Name", "Swim");
    await run("habits.tick.v1", { name: "Read" });
    await changed();
    expect(heading()).toBe("1 of 1 done");
    expect((control("Name") as HTMLInputElement).value).toBe("Swim");
  });
  it("turns to the new day at midnight", async () => {
    await run("habits.add.v1", { name: "Read" }); await run("habits.tick.v1", { name: "Read" });
    await open();
    expect(heading()).toBe("1 of 1 done");
    host.clock.set(new Date(2026, 11, 25, 0, 0, 5));
    await act(async () => { fake.tick(); }); await settle();
    expect(heading()).toBe("0 of 1 done");
    expect(text()).toContain("Friday 25 December");
  });
  it("a press just after midnight still counts for the day on screen", async () => {
    await run("habits.add.v1", { name: "Read" });
    await open();
    host.clock.set(new Date(2026, 11, 25, 0, 0, 5));
    await press("Read, today");
    expect((await run("habits.history.v1", { name: "Read", weeks: 1 })).days.at(-2)).toMatchObject({ date: "2026-12-24", state: "done" });
  });
});

describe("a habit's own page", () => {
  it("shows how it is going, and any day of it can be put right from the keyboard", async () => {
    const { habit } = await run("habits.add.v1", { name: "Read", from: back(40) });
    for (let d = 1; d <= 22; d++) await run("habits.tick.v1", { id: habit.id, date: back(d) });
    await open();
    await press("Read, 22 days in a row");
    expect(heading()).toBe("Read");
    expect(document.activeElement).toBe(root.querySelector("h1"));
    expect(root.querySelector(".stats")?.textContent).toContain("22 of 30");
    expect(root.querySelector("#weeks-text")?.textContent).toBe("In the last 13 weeks: done on 22 days and not done on 18 days.");
    const stops = [...root.querySelectorAll<HTMLElement>(".cal button")].filter((b) => b.tabIndex === 0);
    expect(stops.map(nameOf)).toEqual(["Thursday 24 December: not done yet"]);
    await act(async () => { stops[0]?.focus(); });
    await key("ArrowUp"); await key("ArrowUp"); await key("ArrowUp"); await key("ArrowUp"); await key("Home");
    expect(focused()).toBe("Monday 23 November: not done");
    await act(async () => { (document.activeElement as HTMLElement).click(); }); await settle();
    await press("Done");
    expect(control("Monday 23 November: done")).toBeTruthy();
    await press("Back");
    expect(focused()).toContain("Read");
  });
  it("starts its weeks on the day the person's weeks do, as Schedule does, and tells the worker", async () => {
    livesIn("US");
    // A Sunday, a Monday and a Wednesday, and one on the Saturday before.
    const { habit } = await run("habits.add.v1", { name: "Run", times: 3, from: "2026-12-01" });
    for (const date of ["2026-12-19", "2026-12-20", "2026-12-21", "2026-12-23"]) await run("habits.tick.v1", { id: habit.id, date });
    await open();
    expect(text()).toContain("3 of 3 this week");
    await press("Run, 3 of 3 this week");
    expect([...root.querySelectorAll(".cal thead th")].map((h) => h.textContent)).toEqual(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]);
    const last = [...root.querySelectorAll(".cal tbody tr")].at(-1);
    expect([...last?.querySelectorAll("button") ?? []].map((b) => b.textContent)).toEqual(["20", "21", "22", "23", "24"]);
  });
  it("says how much of an amount is done, and takes it there too", async () => {
    await run("habits.add.v1", { name: "Drink water", amount: 8, unit: "glasses" });
    await open(); await press("Drink water");
    expect(text()).toContain("0 of 8 glasses today");
    await press("Enter an amount"); await type("How much you did", "3"); await press("Save");
    expect(text()).toContain("3 of 8 glasses today");
  });
  it("edits, stops, and starts again with the history kept", async () => {
    await run("habits.add.v1", { name: "Read", from: back(3) }); await run("habits.add.v1", { name: "Walk" });
    await run("habits.tick.v1", { name: "Read", date: back(1) });
    await open();
    await press("Read"); await press("Edit"); await type("Name", "Read a book"); await press("Save changes");
    expect(heading()).toBe("Read a book");
    await press("More"); await press("Stop tracking");
    expect(rows()).toEqual(["Walk"]);
    await press("More"); await press("Stopped habits");
    expect(heading()).toBe("Stopped habits");
    await press("Read a book");
    expect(text()).toContain("Stopped today");
    await press("Start again"); await press("Back");
    expect(rows()).toEqual(["Read a book", "Walk"]);
  });
  it("says that a stopped habit is tracked again, and leads to it from the list it left", async () => {
    for (const name of ["Read", "Walk", "Sing"]) await run("habits.add.v1", { name });
    for (const name of ["Read", "Walk"]) await run("habits.update.v1", { habit: name, stopped: true });
    await open();
    await press("More"); await press("Stopped habits");
    await press("Start Read again");
    expect(heading()).toBe("Stopped habits");
    expect(document.body.textContent).toContain("Read is tracked again.");
    await press("Show it");
    expect(heading()).toBe("0 of 2 done");
    expect(document.activeElement?.closest("[data-habit]")?.querySelector(".habit-name")?.textContent).toBe("Read");
    // The last one of the list: the list closes by itself, so there is nothing to show.
    await press("More"); await press("Stopped habits"); await press("Start Walk again");
    expect(heading()).toBe("0 of 3 done");
    expect(document.body.textContent).toContain("Walk is tracked again.");
    expect(names()).not.toContain("Show it");
  });
  it("says its three numbers and what the colours mean once a day counts, not as three zeros before", async () => {
    await run("habits.add.v1", { name: "Read" });
    await open(); await press("Read");
    await settle();
    expect(document.querySelector(".cal")).not.toBeNull();
    expect(text()).not.toContain("in a row now");
    expect(document.querySelector(".legend")).toBeNull();
    await run("habits.tick.v1", { name: "Read" });
    render(null, root); await open(); await press("Read"); await settle();
    expect(text()).toContain("in a row now");
    expect(text()).toContain("in the last 30 days");
    expect(document.querySelector(".legend")?.textContent).toContain("Done");
  });
  it("opens from a widget or a link, and goes back to the list when the habit is not there", async () => {
    const { habit } = await run("habits.add.v1", { name: "Read" });
    await open();
    await act(async () => { for (const fn of fake.listeners.get("params") ?? []) fn({ habit: habit.id }); }); await settle();
    expect(heading()).toBe("Read");
    await act(async () => { for (const fn of fake.listeners.get("params") ?? []) fn({ habit: "h_gone" }); }); await settle();
    expect(heading()).toBe("0 of 1 done");
  });
});

describe("files", () => {
  const input = () => need(document.querySelector<HTMLInputElement>("input[type=file]"), "file input");
  const choose = async (file: File) => {
    Object.defineProperty(input(), "files", { configurable: true, value: [file] });
    await act(async () => { input().dispatchEvent(new Event("change", { bubbles: true })); });
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); }); await settle();
  };
  const words = () => (document.body.textContent ?? "").replace(/\s+/g, " ");
  it("shows a file brought in from Mini in the same window, adds nothing by itself, and is turned away while a window is open", async () => {
    await open();
    const bring = async (id: string): Promise<unknown> => { let said: unknown; await act(async () => { said = fake.handled["file.bring"]?.({ id, file: new File(["Date,Run,Read\n2026-12-24,2,\n2026-12-23,2,2\n"], "Checkmarks.csv") }); }); await act(async () => { await new Promise((r) => setTimeout(r, 30)); }); await settle(); return said; };
    expect(await bring("1")).toEqual({ taken: true });
    const shown = (document.querySelector('[role="dialog"]')?.textContent ?? "").replace(/\s+/g, " ");
    expect(shown).toContain("habit");
    expect(await bring("2")).toEqual({ taken: false, why: "Finish or close what is open in Habits first." });
  });
  it("brings in Loop's own file from the empty screen, and takes it back", async () => {
    await open();
    await press("Import them");
    await choose(new File([zipFile([["Habits.csv", "Position,Name,Question,Description,NumRepetitions,Interval,Color\n001,Run,,,3,7,#ff0000\n"], ["Checkmarks.csv", "Date,Run,\n2026-12-24,2,\n2026-12-23,1,\n2026-12-22,2,\n"], ["Scores.csv", "x"], ["001 Run/Checkmarks.csv", "2026-12-24,2\n"]])], "Loop Habits CSV 2026-12-24.zip"));
    expect(words()).toContain("1 habit to add, with 2 days marked.");
    expect(words()).toContain("3 times a week");
    await press("Add 1 habit");
    expect(words()).toContain("Added 1 habit.");
    expect(names()).toContain("Undo");
    await press("Undo");
    expect(words()).toContain("Took back 1 habit from Loop Habits CSV 2026-12-24.zip.");
    expect(heading()).toBe("What do you want to do regularly?");
  });
  it("taken back from the window, the message that offered Undo goes with it", async () => {
    await open();
    await press("Import them");
    await choose(new File(["Date,Run,Read\n2026-12-24,2,\n2026-12-23,2,2\n"], "Checkmarks.csv"));
    await press("Add 2 habits");
    expect(names()).toContain("Undo");
    await press("More"); await press("Import");
    await press("Take them back");
    expect(words()).toContain("Took back 2 habits");
    expect(names()).not.toContain("Undo");
  });
  it("says why a file cannot be read", async () => {
    await open();
    await press("Import them");
    await choose(new File([zipFile([["notes.txt", "hello"]])], "a.zip"));
    expect(words()).toContain("There is no list of habits in this file.");
    await choose(new File(["just words"], "a.csv"));
    expect(words()).toContain("This is not a file that Habits can read.");
  });
});

describe("a habit that ticks itself", () => {
  const offer = (...ids: string[]) => { const cap = fake.cap; fake.cap = (c, op, args) => (c === "actions.invoke" ? Promise.resolve({ actions: ids.map((id) => ({ id })) }) : cap(c, op, args)); };
  const choose = async (label: string, value: string) => { const e = [...document.querySelectorAll("select")].find((x) => nameOf(x) === label || x.labels?.[0]?.textContent === label); if (!e) throw new Error(`no ${label}`); await act(async () => { e.value = value; e.dispatchEvent(new Event("change", { bubbles: true })); }); };
  const answered = (n: number) => { host.ctx.invoke = async <T,>() => ({ days: [{ date: back(0), decks: [{ id: "d", name: "Spanish verbs", answers: n }] }] }) as T; };
  it("is set in its details, is ticked at once for what was done today, and says so with a way back", async () => {
    offer("flashcards.answered.v1"); answered(3);
    await open();
    await press("Choose days, an amount or a start date"); await type("Name", "Spanish"); await press("More details");
    expect([...document.querySelectorAll("select option")].map((o) => o.textContent)).toEqual(["No, I tick it myself", "When I answer cards in Flashcards"]);
    await choose("Tick it for me", "flashcards"); await type("Only decks with this in their name", "spanish"); await press("Add habit"); await settle();
    expect(heading()).toBe("1 of 1 done");
    expect(document.body.textContent).toContain("Spanish ticked, from Flashcards.");
    await press("Undo");
    expect(heading()).toBe("0 of 1 done");
    await act(async () => { window.dispatchEvent(new Event("focus")); }); await settle();
    expect(heading()).toBe("0 of 1 done");
    answered(4);
    await act(async () => { window.dispatchEvent(new Event("focus")); }); await settle();
    expect(heading()).toBe("1 of 1 done");
    await press("Spanish");
    expect(text()).toContain("Ticks itself when you answer cards in a deck with “spanish” in its name.");
    await press("Edit"); await choose("Tick it for me", "none"); await press("Save changes");
    expect(text()).not.toContain("Ticks itself");
  });
  it("follows Workouts by the day alone, so it asks for no name", async () => {
    offer("flashcards.answered.v1", "workouts.days.v1"); let trained = 0;
    host.ctx.invoke = async <T,>() => ({ days: [{ date: back(0), workouts: trained }] }) as T;
    await open();
    await press("Choose days, an amount or a start date"); await type("Name", "Exercise"); await press("More details");
    expect([...document.querySelectorAll("select option")].map((o) => o.textContent)).toEqual(["No, I tick it myself", "When I answer cards in Flashcards", "When I finish a workout in Workouts"]);
    // A name typed for the decks is not carried over to an app that tells none.
    await choose("Tick it for me", "flashcards"); await type("Only decks with this in their name", "spanish"); await choose("Tick it for me", "workouts");
    expect(document.body.textContent).not.toContain("in their name");
    await press("Add habit"); await settle();
    expect(heading()).toBe("0 of 1 done");
    trained = 1;
    await act(async () => { window.dispatchEvent(new Event("focus")); }); await settle();
    expect(heading()).toBe("1 of 1 done");
    expect(document.body.textContent).toContain("Exercise ticked, from Workouts.");
    await press("Exercise");
    expect(text()).toContain("Ticks itself when you finish a workout in Workouts.");
  });
  it("is not offered when none of the apps is there", async () => {
    offer("notes.list.v1");
    await open();
    await press("Choose days, an amount or a start date"); await press("More details");
    expect(document.querySelector("select")).toBeNull();
  });
});

describe("the evening reminder", () => {
  it("is off until it is saved, with the switch on already, and turned off again", async () => {
    await run("habits.add.v1", { name: "Read" });
    await open();
    expect(plan.entries.size).toBe(0);
    await press("More"); await press("Remind me in the evening"); await press("Cancel");
    expect(plan.entries.size).toBe(0);
    await press("More"); await press("Remind me in the evening");
    await type("Time", "21:30"); await press("Save");
    expect(plan.entries.get("evening")?.spec.at).toBe("21:30");
    expect(fake.settings).toEqual({ remind: true, remindAt: "21:30" });
    expect(document.body.textContent).toContain("Reminder on, at");
    await press("More");
    expect(control("Remind me in the evening").getAttribute("aria-current")).toBe("true");
    await press("Remind me in the evening"); await press("Evening reminder"); await press("Save");
    expect(plan.entries.size).toBe(0);
    expect(fake.settings).toMatchObject({ remind: false });
  });
});

describe("to a screen reader (a11y)", () => {
  const status = () => root.querySelector('[role="status"]')?.textContent;
  it("offers a day as a box that is ticked or not, and never calls it done before it is", async () => {
    await run("habits.add.v1", { name: "Read" });
    await open();
    const box = () => control("Read, today");
    expect([box().getAttribute("role"), box().getAttribute("aria-checked"), box().hasAttribute("aria-pressed")]).toEqual(["checkbox", "false", false]);
    await press("Read, today");
    expect(box().getAttribute("aria-checked")).toBe("true");
    await press("More for Read"); await press("Delete");
    await run("habits.add.v1", { name: "Walk" }); await run("habits.skip.v1", { name: "Walk" }); await changed();
    expect(control("Walk, today, skipped").getAttribute("aria-checked")).toBe("false");
  });
  it("says where a moved habit stands, and what a past day is now", async () => {
    for (const name of ["Read", "Walk", "Write"]) await run("habits.add.v1", { name, from: back(5) });
    await open();
    await press("More for Read"); await press("Move down");
    expect(status()).toBe("Read moved down, now 2 of 3.");
    await press("More for Read"); await press("Move down");
    expect(status()).toBe("Read moved down, now 3 of 3.");
    await press("Wednesday 23 December: not done"); await press("Done");
    expect(status()).toMatch(/^Wednesday 23 December: done\./);
  });
});

it("says which year a month beside the calendar is in, once two are in view", () => {
  const from = (date: string, weeks: number) => Array.from({ length: weeks }, (_, w) => Array.from({ length: 7 }, (_, d) => (parseDate(date) ?? 0) + w * 7 + d));
  expect(weekLabels(from("2026-11-02", 6))).toEqual(["Nov", "", "", "", "Dec", ""]);
  expect(weekLabels(from("2025-12-08", 10))).toEqual(["Dec", "2025", "", "Jan", "2026", "", "", "Feb", "", ""]);
});

describe("fewer steps", () => {
  const list = async () => (await run("habits.list.v1", {})).habits;
  const add = async (...all: string[]) => { for (const name of all) await run("habits.add.v1", { name }); };
  const alt = async (k: string) => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, altKey: true, bubbles: true, cancelable: true })); }); await settle(); };
  const picked = () => [...document.querySelectorAll<HTMLElement>('[role=dialog] [aria-pressed="true"]')].map(nameOf);

  it("reads days and an amount in the name of a new habit, and shows them as its choices", async () => {
    await add("Read"); await open(); await press("Add habit");
    await type("Name", "Gym on Mon and Thu");
    expect(document.querySelector(".says")?.textContent).toContain("Gym · Mon and Thu.");
    expect(picked()).toEqual(["Monday", "Thursday"]);
    // A day more by hand is on top of what was typed, and the name stays the name.
    await press("Saturday"); await act(async () => { control("Name").focus(); }); await key("Enter");
    expect((await list())[1]).toMatchObject({ name: "Gym", days: ["mon", "thu", "sat"] });
  });
  it("saves what the line said with one Enter, and keeps it all as the name when asked", async () => {
    await add("Read"); await open(); await press("Add habit");
    await type("Name", "Drink water, 8 glasses"); await act(async () => { control("Name").focus(); }); await key("Enter");
    expect((await list())[1]).toMatchObject({ name: "Drink water", every: "day", amount: 8, unit: "glasses" });
    await press("Add habit"); await type("Name", "Review weekly"); await press("Keep it all as the name");
    expect(document.querySelector(".says")?.textContent).toBe("");
    await act(async () => { control("Name").focus(); }); await key("Enter");
    expect((await list())[2]).toMatchObject({ name: "Review weekly", every: "day" });
  });
  it("shows a new habit that is not due today, instead of leaving it folded away", async () => {
    await add("Read"); await open(); await press("Add habit");
    await type("Name", "Swim on Sat"); await act(async () => { control("Name").focus(); }); await key("Enter");
    expect(rows()).toEqual(["Read", "Swim"]);
    expect(focused()).toContain("Swim");
  });
  it("keeps what was changed elsewhere while the form of a habit was open", async () => {
    const { habit: { id } } = await run("habits.add.v1", { name: "Water", amount: 8, unit: "glasses" }); await open(); await press("More for Water"); await press("Edit");
    await type("Name", "Drink water"); await run("habits.update.v1", { id, amount: 6, days: ["mon", "fri"] });
    await act(async () => { control("Name").focus(); }); await key("Enter");
    expect((await list())[0]).toMatchObject({ name: "Drink water", amount: 6, unit: "glasses", every: "days", days: ["mon", "fri"] });
  });
  it("only renames a habit that is there already", async () => {
    await add("Read"); await open(); await press("More for Read"); await press("Edit");
    await type("Name", "Gym on Mon"); await act(async () => { control("Name").focus(); }); await key("Enter");
    expect((await list())[0]).toMatchObject({ name: "Gym on Mon", every: "day" });
  });
  it("pauses one until a day, says which, and goes back to what it was", async () => {
    await add("Read"); await open(); await press("More for Read"); await press("Pause until a day…");
    await type("Start again on", back(-3)); await key("Enter");
    expect((await list())[0]).toMatchObject({ status: "paused", pausedUntil: back(-3) });
    expect(document.body.textContent).toContain("Read is paused until Sunday 27 December.");
    await press("More for Read"); await press("Change when it starts again…");
    expect((control("Start again on") as HTMLInputElement).value).toBe("27/12/2026");
    await type("Start again on", back(0)); await key("Enter");
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("Choose a day that is still to come.");
    await press("Cancel"); if (document.body.textContent?.includes("Leave without saving?")) await press("Leave without saving");
    await press("Undo");
    expect((await list())[0]).toMatchObject({ status: "active" });
  });
  it("pauses every habit at once and starts them all again, and Undo leaves a pause planned for later as it was", async () => {
    await add("Read", "Walk", "Sing");
    await run("habits.update.v1", { habit: "Walk", pausedFrom: back(-10) });
    const was = (await list()).map((h) => h.nextPause);
    await open(); await press("More"); await press("Pause all until a day…"); await press("Pause");
    expect((await list()).map((h) => h.status)).toEqual(["paused", "paused", "paused"]);
    expect(document.body.textContent).toContain("3 habits are paused until Thursday 31 December.");
    await press("Undo");
    expect((await list()).map((h) => h.status)).toEqual(["active", "active", "active"]);
    expect((await list()).map((h) => h.nextPause)).toEqual(was);
    await press("More"); await press("Pause all until a day…"); await press("Pause");
    await press("More"); await press("Start all again");
    expect((await list()).map((h) => h.status)).toEqual(["active", "active", "active"]);
  });
  it("moves a habit to either end in one press, and along with Alt and an arrow", async () => {
    await add("A", "B", "C", "D"); await open();
    await press("More for D"); await press("Move to the top");
    expect(rows()).toEqual(["D", "A", "B", "C"]);
    await press("More for A");
    expect(names()).not.toContain("Move to the top");
    await press("Move to the end");
    expect(rows()).toEqual(["D", "B", "C", "A"]);
    const tick = () => root.querySelector<HTMLElement>(".habit .tick"); tick()?.focus();
    await alt("ArrowDown");
    expect(rows()).toEqual(["B", "D", "C", "A"]);
    expect(focused()).toBe("D, today");
    await alt("ArrowUp"); await alt("ArrowUp");
    expect(rows()).toEqual(["D", "B", "C", "A"]);
  });
  it("adds more to an amount without a sum in the head", async () => {
    await run("habits.add.v1", { name: "Piano", amount: 60, unit: "minutes" }); await run("habits.tick.v1", { name: "Piano", amount: 30 });
    await open(); await press("More for Piano"); await press("Enter an amount…");
    await press("Add it to the 30 so far");
    expect((control("How much more") as HTMLInputElement).value).toBe("30");
    expect(focused()).toBe("How much more");
    await type("How much more", "20");
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("makes 50 of 60 minutes");
    await act(async () => { control("How much more").focus(); }); await key("Enter");
    expect((await list())[0]?.today.amount).toBe(50);
  });
  it("adds more to what was counted elsewhere while the amount was typed", async () => {
    await run("habits.add.v1", { name: "Piano", amount: 60, unit: "minutes" }); await run("habits.tick.v1", { name: "Piano", amount: 30 });
    await open(); await press("More for Piano"); await press("Enter an amount…"); await press("Add it to the 30 so far"); await type("How much more", "20");
    await run("habits.tick.v1", { name: "Piano", add: 5 }); await changed();
    await act(async () => { control("How much more").focus(); }); await key("Enter");
    expect((await list())[0]?.today.amount).toBe(55);
  });
  it("Undo of what another app ticked keeps what was added since, and skips a skipped day again", async () => {
    host = createTestHost({ manifest, now: new Date(2026, 11, 24, 9, 0), caps: plan.caps, actions: { "focus.digest.list.v1": () => ({ digests: [{ title: "Any", focusedMin: 20, completedAt: new Date().toISOString() }] }) } });
    await run("habits.add.v1", { name: "Write", amount: 60, unit: "minutes", ticksWith: { app: "focus" } }); await run("habits.add.v1", { name: "Draw", ticksWith: { app: "focus" } }); await run("habits.skip.v1", { name: "Draw" });
    await open();
    expect((await list()).map((h) => h.today)).toMatchObject([{ amount: 20 }, { state: "done" }]);
    await press("Add one to Write"); await press("Undo");
    expect((await list()).map((h) => h.today)).toMatchObject([{ amount: 1 }, { state: "skipped" }]);
  });
});
