// @vitest-environment happy-dom
// The keyboard alone: one Tab stop for each list, Enter saves from every box, and focus goes somewhere sensible when its control goes.
import { createTestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

type Listener = (v: unknown) => void;
const shell = vi.hoisted(() => ({
  call: (_action: string, _input: unknown): Promise<unknown> => Promise.resolve(),
  listeners: new Map<string, Set<Listener>>(), ticks: [] as (() => void)[], setTitle: vi.fn(), view: { params: {} as Record<string, unknown> },
  settings: {} as Record<string, unknown>, cap: (_c: string, _op: string, _args: unknown): Promise<unknown> => Promise.resolve(), apps: [] as { id: string; enabled?: boolean }[],
}));
vi.mock("@mini/sdk", () => {
  const call = (action: string, input: unknown) => shell.call(action, input);
  return { mini: {
    app: { id: "dev.mini.bills" }, context: { workspace: "local:ws_1" }, view: shell.view, ui: { setTitle: shell.setTitle, selectionFrom: () => () => {} },
    typed: () => ({ call }), call, request: () => Promise.resolve(shell.apps),
    get settings() { return shell.settings; }, cap: (c: string, op: string, args: unknown) => shell.cap(c, op, args),
    updateSettings: async (patch: object) => { shell.settings = { ...shell.settings, ...patch }; return shell.settings; },
    on: (name: string, fn: Listener) => { const set = shell.listeners.get(name) ?? new Set(); shell.listeners.set(name, set.add(fn)); return () => set.delete(fn); },
    activeInterval: (fn: () => void) => { shell.ticks.push(fn); return () => {}; }, onActive: () => () => {},
  } };
});
import { App } from "../src/App";
import { spendingBeside } from "./neighbour";
import { fakeSchedule } from "./schedule";

let host: ReturnType<typeof createTestHost>, spending: ReturnType<typeof spendingBeside>, schedule: ReturnType<typeof fakeSchedule>, restore: () => void, root: HTMLElement, wide = false;
const settle = async (ms = 0) => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const run = (action: string, input: unknown) => host.run<{ bill: { id: string } }>(worker, action, input);
const nameOf = (e: Element) => e.getAttribute("aria-label") ?? (e as HTMLElement).textContent?.trim() ?? "";
const buttons = () => [...document.querySelectorAll<HTMLElement>("button,[role=menuitem]")];
function button(name: string): HTMLElement {
  const hit = buttons().find((b) => nameOf(b) === name) ?? buttons().find((b) => nameOf(b).startsWith(name));
  if (!hit) throw new Error(`No “${name}” among ${buttons().map(nameOf).join(" | ")}`);
  return hit;
}
const press = async (name: string) => { const b = button(name); await act(async () => { b.focus(); b.click(); }); await settle(); };
const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const add = (name: string, amount: number, x: Record<string, unknown> = {}) => run("bills.add.v1", { name, amount, howOften: "1 month", next: "2026-12-27", ...x });
async function mount() { await act(async () => { render(<App />, root); }); await settle(); }

const boxes = () => vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
beforeEach(async () => {
  spending = spendingBeside(); schedule = fakeSchedule();
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10), caps: schedule.caps, actions: spending.actions });
  restore = host.clock.install();
  shell.call = (action, input) => host.run(worker, action, input);
  shell.settings = {}; shell.cap = (c, op, args) => host.ctx.cap(c, op, args); shell.apps = [];
  shell.listeners.clear(); shell.ticks.length = 0; shell.setTitle.mockClear(); shell.view.params = {};
  wide = false;
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("860") && wide, addEventListener() {}, removeEventListener() {} }));
  await run("bills.currency.set.v1", { currency: "INR" });
  boxes();
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.replaceChildren(); restore(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const stops = () => [...root.querySelectorAll<HTMLElement>(".bi-card button")].filter((b) => b.tabIndex === 0);

describe("the list of bills", () => {
  beforeEach(async () => { await add("Rent", 900, { payMyself: true }); await add("Music", 11, { payMyself: true }); await add("Phone", 20, { payMyself: true }); });

  it("is one stop for Tab, and the stop follows the arrow keys", async () => {
    await mount();
    expect(root.querySelectorAll(".bi-card > li").length).toBeGreaterThan(2);
    const lists = root.querySelectorAll(".bi-card").length;
    expect(new Set(stops().map((b) => b.closest("li"))).size).toBe(lists);
    const first = root.querySelector<HTMLElement>(".bi-card button");
    first?.focus();
    await key(first ?? root, "ArrowDown");
    expect(document.activeElement).not.toBe(first);
    expect(stops()).toContain(document.activeElement);
    expect(first?.tabIndex).toBe(-1);
  });
  it("takes the keyboard to a bill opened with it in a wide pane, and Escape brings it back", async () => {
    wide = true;
    await mount();
    await press("Music");
    expect(document.activeElement?.tagName).toBe("ASIDE");
    await key(document.activeElement ?? root, "Escape");
    await settle(30);
    expect(document.activeElement?.closest("li")?.textContent).toContain("Music");
  });
});

/** The rows Tab stops in, in the lists that `q` finds. */
const stopRows = (q: string) => [...root.querySelectorAll<HTMLElement>(`${q} button`)].filter((b) => b.tabIndex === 0).map((b) => nameOf(b));
const here = () => nameOf(document.activeElement ?? root);

describe("the other two views", () => {
  beforeEach(async () => { for (const [name, amount] of [["Rent", 900], ["Phone", 20], ["Music", 11]] as const) await add(name, amount); });

  it("costs are one stop for Tab, and the arrows, Home and End go from bill to bill", async () => {
    await mount();
    await press("Costs");
    // The kinds open too: they are a list of their own.
    const each = '[aria-labelledby="bi-each"] .bi-bars', kinds = '[aria-labelledby="bi-kinds"] .bi-bars';
    expect(stopRows(kinds)).toHaveLength(1);
    expect(stopRows(each)).toHaveLength(1);
    const first = root.querySelector<HTMLElement>(`${each} button`);
    first?.focus();
    expect(here()).toMatch(/^Rent/);
    await key(document.activeElement ?? root, "ArrowDown");
    expect(here()).toMatch(/^Phone/);
    expect(stopRows(each)).toEqual([here()]);
    await key(document.activeElement ?? root, "End");
    expect(here()).toMatch(/^Music/);
    await key(document.activeElement ?? root, "Home");
    expect(document.activeElement).toBe(root.querySelector(`${kinds} button`));
  });
  it("months are one stop for Tab, and Down goes on into the bills of an open one", async () => {
    await mount();
    await press("By month");
    expect(root.querySelectorAll(".bi-bars > li")).toHaveLength(12);
    expect(stopRows(".bi-bars")).toHaveLength(1);
    const months = [...root.querySelectorAll<HTMLElement>(".bi-bars > li > button")];
    months[0]?.focus();
    await key(months[0] ?? root, "ArrowDown");
    expect(document.activeElement).toBe(months[1]);
    await act(async () => { months[1]?.click(); }); await settle();
    // The open month's bills are a list of their own, with its own stop.
    expect(stopRows(".bi-inside")).toHaveLength(1);
    await key(months[1] ?? root, "ArrowDown");
    expect(document.activeElement?.closest(".bi-inside")).not.toBeNull();
    await key(document.activeElement ?? root, "End");
    expect(document.activeElement).toBe(months[11]);
    await key(months[11] ?? root, "Home");
    expect(document.activeElement).toBe(months[0]);
  });
});

it("stays in Bills when the line for the first bills is put away", async () => {
  await mount();
  const line = document.querySelector<HTMLInputElement>(".bi-line input");
  await act(async () => { if (line) { line.value = "Rent 900"; line.dispatchEvent(new Event("input", { bubbles: true })); } });
  await press("Add");
  await press("Close the line");
  expect(document.querySelector(".bi-line")).toBeNull();
  // The nearest thing left under the line: the ways to look at the bills.
  expect(here()).toBe("Coming up");
});

it("puts the line for more bills away with Escape while it is empty, and keeps what is typed in it", async () => {
  await mount();
  const line = () => document.querySelector<HTMLInputElement>(".bi-line input");
  const type = (v: string) => act(async () => { const el = line(); if (el) { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); } });
  await key(line() ?? document.body, "Escape");
  expect(line()).not.toBeNull(); // the empty screen has nothing to go back to
  await type("Rent 900");
  await press("Add");
  await type("Mus");
  await key(line() ?? document.body, "Escape");
  expect(line()?.value).toBe("Mus");
  await type("");
  await key(line() ?? document.body, "Escape");
  expect(line()).toBeNull();
  expect(here()).toBe("Coming up");
});

it("goes on in the line after the first bill, so the next one is typed without a press", async () => {
  await mount();
  const type = (v: string) => act(async () => { const el = document.querySelector<HTMLInputElement>(".bi-line input"); if (el) { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); } });
  await type("Rent 900");
  await press("Add");
  expect(here()).toBe("A bill in one line");
  expect((document.activeElement as HTMLInputElement).value).toBe("");
});

it("goes from the search box to the first bill found with Down", async () => {
  for (let i = 0; i < 12; i++) await add(`Bill ${i + 1}`, 10);
  await mount();
  const box = [...document.querySelectorAll("input")].find((i) => i.type === "search") as HTMLInputElement;
  await act(async () => { box.focus(); box.value = "Bill 7"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await key(box, "ArrowDown");
  expect(here()).toMatch(/^Bill 7/);
});
