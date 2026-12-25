// @vitest-environment happy-dom
// "Set up my week" on screen (src/ui/SetUpWeek.tsx): the ways to it, one line changed in place, and "Turn on" that makes each routine by
// itself, says which were made and why one was not, and takes all of them back with one press.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { BUILTIN, type Routine } from "../src/core";
import { api } from "../src/ui/api";
import { App } from "../src/ui/App";

const data = vi.hoisted(() => ({ actions: [] as unknown[], routines: [] as unknown[], catalogue: "checked" }));
const refresh = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../src/ui/parts", async (load) => {
  const actual = await load<typeof import("../src/ui/parts")>();
  const { BUILTIN: all } = await import("../src/core");
  return { ...actual, useData: () => ({ ...data, recipes: all, installed: new Set(data.actions.map((a) => (a as { appId: string }).appId)), error: null, routineError: null, refresh }) };
});
vi.mock("../src/ui/useTeam", async (load) => ({ ...(await load<object>()), useTeam: () => null }));

const root = document.createElement("div");
let params: Record<string, unknown>, fails: Record<string, Error>, there: Routine[];
const made: Record<string, unknown>[] = [], calls: string[] = [], toast = vi.fn();
const READS = new Set(["schedule.events.list.v1", "notes.todos.dated.v1", "notes.todos.open.v1", "notes.search.v1", "bills.list.v1", "bills.upcoming.v1", "chores.list.v1"]);
beforeEach(() => {
  params = { setUp: true }; fails = {}; there = []; made.length = 0; calls.length = 0; toast.mockClear(); data.catalogue = "checked"; data.routines = [];
  const ids = [...new Set(BUILTIN.filter((r) => ["day-sheet", "bills-next-week", "chores-this-week", "open-todos", "weekly-wrap-up", "backup-notes"].includes(r.id)).flatMap((r) => r.actions)), "bills.list.v1", "notes.search.v1"].filter((id) => !id.startsWith("recipes.") && !/^(teamboard|focus)/.test(id));
  data.actions = [...new Set(ids)].map((id) => ({ id, appId: `dev.mini.${id.split(".")[0]}`, title: id, sideEffect: READS.has(id) || /backup/.test(id) ? "none" : "local" }));
  vi.spyOn(mini, "isReady", "get").mockReturnValue(true);
  vi.spyOn(mini, "settings", "get").mockReturnValue({});
  vi.spyOn(mini, "on").mockImplementation((() => () => {}) as never);
  vi.spyOn(mini, "view", "get").mockImplementation(() => ({ id: "main", instance: "t", slot: "full-page", params }) as never);
  vi.spyOn(mini.kv, "get").mockResolvedValue(null as never);
  vi.spyOn(mini.kv, "set").mockResolvedValue();
  vi.spyOn(api, "deleted").mockResolvedValue([]);
  vi.spyOn(api, "routines").mockImplementation(async () => there as never);
  vi.spyOn(api, "actions").mockImplementation(async () => data.actions as never);
  vi.spyOn(mini, "call").mockImplementation((async (id: string, input: Record<string, unknown>) => {
    calls.push(id);
    if (id === "bills.list.v1") return { bills: [{}] };
    if (id === "bills.upcoming.v1") return { count: 1, text: "- Rent" };
    if (id === "chores.list.v1") return { chores: [{}] };
    if (id === "schedule.events.list.v1") return { events: [{}] };
    if (id === "notes.search.v1") return { notes: [] };
    if (id === "recipes.routine.create.v1") {
      const why = fails[String(input.recipeId)];
      if (why) throw why;
      made.push(input);
      const r = { id: `rt_${made.length}`, recipeId: input.recipeId, label: input.label, enabled: true, schedule: { kind: "daily", at: "09:00" }, tzOffsetMinutes: 0 };
      there.push(r as never);
      return { routine: r, undo: { action: "recipes.routine.delete.v1", input: { id: r.id } } };
    }
    if (id === "recipes.routine.delete.v1") { there = there.filter((r) => r.id !== input.id); return { deleted: true }; }
    return {};
  }) as never);
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast, toastError() {}, openView() {} } });
  document.body.append(root);
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); });
const show = async () => { await act(() => render(<App />, root)); await settle(); };
const nameOf = (b: Element) => b.getAttribute("aria-label") ?? b.textContent?.trim() ?? "";
const button = (name: string) => { const b = [...document.querySelectorAll<HTMLButtonElement>("button")].find((x) => nameOf(x) === name || nameOf(x).startsWith(`${name}.`)); if (!b) throw new Error(`No button ${name}`); return b; };
const press = async (name: string) => { const b = button(name); await act(() => { b.focus(); b.click(); }); await settle(); };
const sheet = () => document.querySelector<HTMLElement>('[role="dialog"]');
const tick = async (title: string) => { const l = [...document.querySelectorAll("label.mini-check")].find((x) => x.querySelector(".pk-t")?.textContent === title); await act(() => l?.querySelector<HTMLInputElement>("input")?.click()); };
const goBack = () => act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });

it("opens from Start here, from the search and from the Routines tab's More, and only reads until it is told to", async () => {
  params = {};
  await show();
  expect(document.querySelector(".rc-sec.start .rc-grid")?.previousElementSibling?.textContent).toMatch(/^Set up my week/);
  await act(() => document.querySelector<HTMLElement>(".sw-open")?.click());
  await settle();
  expect(sheet()?.textContent).toContain("Bills due in the next 7 days");
  expect(calls.every((c) => READS.has(c))).toBe(true);
  expect(button("Turn on 3").disabled).toBe(false);
  await press("Close");
  expect(sheet()).toBeNull();
  await press("More");
  expect(document.body.textContent).not.toContain("Set up my week…");
});

it("makes what is ticked one by one, with the time changed in place, and says why one was not made", async () => {
  await show();
  fails["chores-this-week"] = new Error("Mini can’t schedule this just now.");
  await press("Every Monday at 09:00");
  expect(sheet()?.textContent).toContain("Its own part of the note “Bills to pay”");
  await press("Daily");
  await tick("Today on one page");
  expect(button("Turn on 2")).toBeTruthy();
  await press("Turn on 2");
  expect(made).toEqual([expect.objectContaining({ recipeId: "bills-next-week", label: "Bills due in the next 7 days", daily: "09:00", notify: "toast", inputs: {} })]);
  expect(made[0]).not.toHaveProperty("days");
  expect(sheet()?.textContent).toMatch(/Turned on 1 routine.*Bills due in the next 7 days.*First run .*Chores for this week.*Not turned on\. Mini can’t schedule this just now\./s);
  await press("Undo");
  expect(there).toEqual([]);
  expect(toast).toHaveBeenLastCalledWith("Took back 1 routine");
  expect(document.activeElement).toBe(button("Turn on 2")); // as it was, to change and try again
});

it("stays on screen while the lists are read again, and does not make a second one that came meanwhile", async () => {
  await show();
  there = [{ id: "x", recipeId: "bills-next-week", enabled: true, schedule: { kind: "daily", at: "07:00" }, tzOffsetMinutes: 0, label: "B" } as never];
  refresh.mockImplementationOnce(async () => { data.catalogue = "pending"; });
  await press("Turn on 3");
  await act(() => render(<App />, root));
  expect(sheet()?.textContent).toMatch(/Turned on 2 routines.*Bills due in the next 7 days.*Not turned on\. It is on already\./s);
  await press("Undo all");
  expect(there.map((r) => r.id)).toEqual(["x"]);
});

it("says a wrong time at its line and makes nothing", async () => {
  await show();
  await press("Every Monday at 09:00");
  const said = document.querySelector('.sw-more > [role="status"]');
  expect(said?.textContent).toBe("");
  await press("Mon").catch(() => press("Monday"));
  // Read out as it goes wrong, not only once Turn on is pressed.
  expect(said?.isConnected).toBe(true);
  expect(said?.textContent).toMatch(/day/i);
  await press("Turn on 3");
  expect(made).toEqual([]);
  expect(sheet()?.querySelector('[role="alert"]')?.textContent).toMatch(/^Bills due in the next 7 days: /);
});

it("shows what one would do with what is there, and Escape goes back to the list before it closes it", async () => {
  await show();
  await press("Every Monday at 09:00");
  await press("See what it would do");
  expect(sheet()?.textContent).toContain("Would update 1 note. Nothing has changed yet.");
  expect(calls).not.toContain("notes.append.v1");
  await goBack();
  expect(nameOf(document.activeElement as Element)).toBe("See what it would do");
  expect(sheet()?.textContent).toContain("Turn on 3");
  await goBack();
  expect(sheet()).toBeNull();
});
