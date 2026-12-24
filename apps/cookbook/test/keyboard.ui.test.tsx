// @vitest-environment happy-dom
// The keyboard alone: one Tab stop for each list, Enter saves from every box, and focus goes somewhere sensible when its control goes.

import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

const h = vi.hoisted(() => ({
  host: null as unknown as TestHost, title: "" as string | undefined, params: {} as Record<string, unknown>, listeners: new Map<string, Set<(e: unknown) => void>>(), refuse: null as string | null, copied: "",
  apps: [] as unknown, notes: [] as { text: string }[], opened: [] as unknown[], handoff: undefined as unknown, answer: null as Promise<void> | null,
}));
vi.mock("@mini/sdk", () => {
  const call = async (action: string, input: unknown) => {
    if (h.refuse && action.includes(h.refuse)) throw new Error("Mini is not answering. Try again in a moment.");
    if (action === "notes.create.v1") { await h.answer; h.notes.push(input as { text: string }); return { id: `n_${h.notes.length}` }; }
    return JSON.parse(JSON.stringify(await h.host.run(worker, action, input)));
  };
  const on = (name: string, fn: (e: unknown) => void) => { const set = h.listeners.get(name) ?? new Set(); h.listeners.set(name, set.add(fn)); return () => set.delete(fn); };
  return { mini: { call, typed: () => ({ call }), on, onViewParams: (fn: (p: unknown, handoff?: unknown) => void) => { fn(h.params, h.handoff); return on("params", fn); }, context: { workspace: "local:ws_1" }, request: async () => h.apps, ui: { setTitle: (_name: string, state?: string) => { h.title = state; }, openView: (o: unknown) => { h.opened.push(o); } } } };
});
import { App } from "../src/App";
import type { Desk } from "../src/api";
import type { DishRow } from "../src/dish";
import { ShareDishesDialog } from "../src/DishesTab";
import type { TeamDishes } from "../src/useTeamDishes";

const root = document.createElement("div");
document.body.append(root);
let restore: () => void;
const settle = async (): Promise<void> => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
async function open(params: Record<string, unknown> = {}): Promise<void> { h.params = params; await act(async () => { render(<App />, root); }); await settle(); }
const run = <T = unknown>(action: string, input: unknown): Promise<T> => h.host.run<T>(worker, action, input);
const add = async (name: string, ingredients: string[] = ["2 onions"], over = {}): Promise<string> => (await run<{ dish: { id: string } }>("cookbook.dish.add.v1", { name, ingredients, steps: ["Chop.", "Fry for 10 minutes.", "Eat."], ...over })).dish.id;

const boxes = () => vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
beforeEach(() => {
  boxes();
  h.host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = h.host.clock.install();
  Object.assign(h, { title: "", params: {}, refuse: null, copied: "", apps: [], notes: [], opened: [], handoff: undefined, answer: null }); h.listeners.clear();
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { h.copied = t; } } });
});
afterEach(async () => { await act(async () => { render(null, root); }); restore(); vi.restoreAllMocks(); });

const nameOf = (e: Element): string => (e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? e.textContent ?? "").replace(/\s+/g, " ").trim();
const controls = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>("button, input, textarea, select, [role=option]")];
const fits = (e: Element, name: string | RegExp): boolean => (typeof name === "string" ? nameOf(e) === name : name.test(nameOf(e)));
function find(name: string | RegExp): HTMLElement {
  const hit = controls().find((e) => fits(e, name));
  if (!hit) throw new Error(`No control named ${name}. There are: ${controls().map(nameOf).join(" | ")}`);
  return hit;
}
/** A key as the browser gives it: Enter presses the button that has the focus, and sends the form of a field. */
const key = async (k: string, init: KeyboardEventInit = {}): Promise<void> => {
  const at = (document.activeElement ?? document.body) as HTMLElement;
  await act(async () => {
    if (!at.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init })) || k !== "Enter") return;
    if (at.tagName === "BUTTON") at.click();
    if (at.tagName === "INPUT") at.closest("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await settle();
};
it("goes from dish to dish with the arrows, with one stop for Tab in the list", async () => {
  for (const name of ["Apple pie", "Bread", "Curry"]) await add(name);
  await open();
  const rows = [...document.querySelectorAll<HTMLElement>(".rows li")].map((li) => [...li.querySelectorAll<HTMLElement>("button")]);
  expect(rows.map((r) => r.map((b) => b.tabIndex))).toEqual([[0, 0], [-1, -1], [-1, -1]]);
  rows[0]?.[0]?.focus();
  await key("ArrowDown");
  expect(document.activeElement).toBe(rows[1]?.[0]);
  expect(rows.map((r) => r.map((b) => b.tabIndex))).toEqual([[-1, -1], [0, 0], [-1, -1]]);
  await key("End");
  expect(document.activeElement).toBe(rows[2]?.[0]);
});

it("says which keys turn the steps while cooking", async () => {
  await open({ dish: await add("Bread"), cook: true });
  expect(find("Next step").title).toMatch(/^Next step \(.+\)$/);
  expect(find("Back").title).toMatch(/^Step before \(.+\)$/);
});

const press = async (name: string | RegExp): Promise<void> => { const e = find(name); await act(async () => { e.focus(); e.click(); }); await settle(); };
const write = async (name: string, value: string): Promise<void> => { const e = find(name) as HTMLInputElement; await act(async () => { e.focus(); e.value = value; e.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
/** How many dialogs are open, and whether the last one asks. */
const layers = (): [number, boolean] => [document.querySelectorAll('[role="dialog"]').length, (document.body.textContent ?? "").includes("Leave without saving?")];
const box = (): HTMLInputElement => {
  const hit = [...document.querySelectorAll<HTMLInputElement>('[role="dialog"] input[type="checkbox"]')].find((e) => nameOf(e).startsWith("Dal"));
  if (!hit) throw new Error("No box to tick for Dal");
  return hit;
};
const tick = async (): Promise<void> => { await act(async () => { box().focus(); box().click(); }); await settle(); };

it("asks before Escape loses a dish or words chosen for a day, and not after a look at the list", async () => {
  await add("Dal");
  await open({ tab: "week" });
  await press("Plan something for today");
  expect(layers()).toEqual([1, false]);
  await key("Escape");
  expect(layers()).toEqual([0, false]);
  await press("Plan something for today");
  await write("A dish, or a few words of your own", "Soup at Mina's");
  await key("Escape");
  expect(layers()).toEqual([2, true]);
  await press("Keep editing");
  expect(layers()).toEqual([1, false]);
  expect((find("A dish, or a few words of your own") as HTMLInputElement).value).toBe("Soup at Mina's");
  await write("A dish, or a few words of your own", "Dal");
  await key("Enter");
  expect((find("For how many") as HTMLInputElement).value).toBe("4");
  // Another look at the list, with nothing chosen and nothing typed, is where it began.
  await press("Choose another");
  await write("A dish, or a few words of your own", "");
  await key("Escape");
  expect(layers()).toEqual([0, false]);
});

it("does not take the ticks that come with the week for the person's own, and asks once one is changed", async () => {
  const dish = await add("Dal");
  await run("cookbook.week.plan.v1", { dish, date: "2026-12-24" });
  await open({ tab: "week" });
  await press("Add this week to shopping");
  expect(box().checked).toBe(true);
  await key("Escape");
  expect(layers()).toEqual([0, false]);
  await press("Add this week to shopping");
  await tick();
  await key("Escape");
  expect(layers()).toEqual([2, true]);
  await press("Keep editing");
  expect(box().checked).toBe(false);
});

it("asks before Escape loses a change to something on the list", async () => {
  await run("cookbook.shopping.add.v1", { text: "2 onions" });
  await open({ tab: "shopping" });
  const start = async (): Promise<void> => { if (find(/^What .* is for/).getAttribute("aria-expanded") !== "true") await press(/^What .* is for/); await press("Change"); };
  await start();
  await key("Escape");
  expect(layers()).toEqual([0, false]);
  await start();
  await write("Amount", "3 kg");
  await key("Escape");
  expect(layers()).toEqual([2, true]);
  await press("Keep editing");
  expect((find("Amount") as HTMLInputElement).value).toBe("3 kg");
});

it("asks before Escape loses the dishes ticked to share, in whatever order, and not for the one it was opened from", async () => {
  const dishes = ["Bread", "Dal"].map((name): DishRow => ({ id: name, name, serves: 4, minutes: null, tags: [], items: [] })), closed = vi.fn();
  const show = async (one?: DishRow): Promise<void> => { await act(async () => { render(null, root); }); await act(async () => { render(<ShareDishesDialog dishes={dishes} one={one} shared={{ place: "Team", live: true } as TeamDishes} rows={[]} desk={{} as Desk} onDone={closed} onClose={closed} />, root); }); await settle(); };
  await show(dishes[0]);
  await key("Escape");
  expect([closed.mock.calls.length, layers()[1]]).toEqual([1, false]);
  await show();
  await tick();
  await key("Escape");
  expect([closed.mock.calls.length, layers()[1]]).toEqual([1, true]);
  await press("Keep editing");
  expect(box().checked).toBe(true);
  await tick();
  await key("Escape");
  expect(closed).toHaveBeenCalledTimes(2);
});

it("comes back to the button that opened a new dish when Escape leaves it", async () => {
  await add("Bread");
  await open();
  await press("Add dish");
  expect(document.querySelector("h1")?.textContent).toBe("Add dish");
  await key("Escape");
  await settle();
  expect(nameOf(document.activeElement as Element)).toBe("Add dish");
});
